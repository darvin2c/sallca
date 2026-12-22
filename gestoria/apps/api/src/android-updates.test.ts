import { describe, expect, it, vi } from "vitest"
import { pointerName, type UpdateSource, updateFor, urlSource } from "./android-updates.js"

const RUNTIME = "56c1d0db9eaa0e9abdaf38fabd5264415d03daa8"
const headers = { protocol: "1", platform: "android", runtime: RUNTIME }
const FILES = "https://github.com/x/y/releases/download/reparto-updates"
/** Un puntero como los que quedaron publicados: los bytes firmados van tal cual. */
const published = {
  id: "0b9f3a52-6c1e-4d7a-9f38-2a5d1c7e8b40",
  runtimeVersion: RUNTIME,
  manifest: JSON.stringify({ id: "0b9f3a52-6c1e-4d7a-9f38-2a5d1c7e8b40", runtimeVersion: RUNTIME }),
  signature: 'sig="ZmlybWE=", keyid="main"',
}
const source: UpdateSource = async (name) =>
  name === pointerName(RUNTIME) ? new TextEncoder().encode(JSON.stringify(published)) : null

describe("actualizaciones por aire de la app anterior de Reparto", () => {
  it("sirve el manifiesto firmado tal cual", async () => {
    const reply = await updateFor(source, headers)
    if (reply.status !== 200) throw new Error("sin actualización")
    expect(reply.body).toContain(
      `expo-signature: ${published.signature}\r\n\r\n${published.manifest}\r\n`,
    )
    expect(reply.body.startsWith(`--${reply.boundary}\r\n`)).toBe(true)
  })

  it("no manda nada a otra base nativa, ni a quien ya la tiene", async () => {
    expect(await updateFor(source, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
    const current = published.id.toUpperCase()
    expect(await updateFor(source, { ...headers, current })).toEqual({ status: 204 })
    expect(await updateFor(null, headers)).toEqual({ status: 204 })
    // Un puntero subido con el nombre de otra base no se sirve.
    const pointer = (await source(pointerName(RUNTIME))) ?? new Uint8Array()
    const wrong: UpdateSource = async () => pointer
    expect(await updateFor(wrong, { ...headers, runtime: "otra-base" })).toEqual({ status: 204 })
  })

  it("rechaza pedidos sin protocolo, de otra plataforma o con una base sin forma", async () => {
    const source: UpdateSource = async () => null
    expect((await updateFor(source, { ...headers, protocol: "0" })).status).toBe(400)
    expect((await updateFor(source, { ...headers, platform: "ios" })).status).toBe(400)
    for (const runtime of ["../current", "a/b", "", "x".repeat(65)])
      expect((await updateFor(source, { ...headers, runtime })).status).toBe(400)
  })

  it("sin la publicación o con un puntero dañado, el celular abre con lo que tiene", async () => {
    const broken: UpdateSource = async () => new TextEncoder().encode("{roto")
    expect(await updateFor(broken, headers)).toEqual({ status: 204 })
    const down: UpdateSource = async () => {
      throw new Error("sin red")
    }
    expect(await updateFor(down, headers)).toEqual({ status: 204 })
  })

  it("pregunta a la publicación una vez por minuto y no guarda los errores", async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("x", { status: 500 }))
      .mockResolvedValue(new Response(null, { status: 404 }))
    const source = urlSource(FILES, fetcher)
    await expect(source(pointerName(RUNTIME))).rejects.toThrow()
    expect(await source(pointerName(RUNTIME))).toBeNull()
    expect(await source(pointerName(RUNTIME))).toBeNull()
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(fetcher.mock.calls[0]?.[0]).toBe(`${FILES}/${pointerName(RUNTIME)}`)
  })
})
