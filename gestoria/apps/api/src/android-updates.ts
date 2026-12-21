import { randomUUID } from "node:crypto"
import { z } from "zod"

/**
 * Las actualizaciones por aire de la app anterior de Reparto (versión 2, ADR 0250): el protocolo 1
 * de `expo-updates` (https://docs.expo.dev/technical-specs/expo-updates-1/).
 *
 * La app de hoy (versión 3, en Flutter, ADR 0263) no las usa y nada nuevo se publica. Esto sigue
 * contestando a los celulares que todavía tienen la 2: lee el último puntero de la publicación
 * `reparto-updates` y sirve tal cual sus bytes firmados. Se quita cuando ninguno la tenga.
 */
/** La huella de la base nativa: 40 hexadecimales hoy; se admite algo más por si cambia. */
export const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
/** Donde quedan publicadas en producción: las descargas de la publicación `reparto-updates`. */
export const RELEASE_FILES = "https://github.com/darvin2c/odentIA/releases/download/reparto-updates"

/** El nombre del puntero de una base dentro de la publicación. */
export const pointerName = (runtime: string) => `runtime-${runtime}.json`

const publishedSchema = z.object({
  id: z.uuid(),
  runtimeVersion: z.string().regex(RUNTIME),
  /** Los bytes exactos que se firmaron. */
  manifest: z.string().max(256 * 1024),
  signature: z.string().max(2048),
})
export type Published = z.infer<typeof publishedSchema>

/** De dónde lee la API un puntero; null si esa base no tiene ninguno. */
export type UpdateSource = (name: string) => Promise<Uint8Array | null>

/**
 * Lee los punteros de una dirección pública (las descargas de la publicación), con un minuto de
 * memoria para no preguntar en cada apertura.
 */
export function urlSource(base: string, fetcher: typeof fetch = fetch): UpdateSource {
  const cache = new Map<string, { until: number; value: Promise<Uint8Array | null> }>()
  return (name) => {
    const hit = cache.get(name)
    if (hit && hit.until > Date.now()) return hit.value
    const value = fetcher(`${base}/${name}`, { signal: AbortSignal.timeout(5000) }).then(
      async (response) => {
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`La publicación respondió ${response.status}`)
        return new Uint8Array(await response.arrayBuffer())
      },
    )
    // Lo que falla no se guarda: la próxima apertura vuelve a preguntar.
    value.catch(() => cache.delete(name))
    // Cualquiera puede mandar bases inventadas: la memoria no crece sin tope.
    if (cache.size >= 200) cache.clear()
    cache.set(name, { until: Date.now() + 60_000, value })
    return value
  }
}

export type UpdateReply =
  | { status: 204 }
  | { status: 400; message: string }
  | { status: 200; body: string; boundary: string }

/** Lo que el celular pide al abrir: la última actualización de su base, si no la tiene ya. */
export async function updateFor(
  source: UpdateSource | null | undefined,
  headers: { platform?: string; runtime?: string; protocol?: string; current?: string },
): Promise<UpdateReply> {
  if (headers.protocol !== "1") return { status: 400, message: "Protocolo no admitido." }
  if (headers.platform !== "android") return { status: 400, message: "Solo Android." }
  const runtime = headers.runtime ?? ""
  if (!RUNTIME.test(runtime)) return { status: 400, message: "Versión nativa no válida." }
  if (!source) return { status: 204 }
  let published: Published
  let manifest: { id: string; runtimeVersion: string }
  try {
    const bytes = await source(pointerName(runtime))
    if (!bytes) return { status: 204 }
    published = publishedSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
    manifest = z
      .object({ id: z.string(), runtimeVersion: z.string() })
      .parse(JSON.parse(published.manifest))
  } catch (error) {
    // Sin la publicación o con un puntero dañado, los celulares abren con lo que tienen.
    console.error("gestoria-api: no se pudo leer la actualización por aire", error)
    return { status: 204 }
  }
  // Lo publicado debe ser de esta base: un puntero mal subido no manda JavaScript a otra.
  if (manifest.runtimeVersion !== runtime || manifest.id !== published.id) return { status: 204 }
  if (headers.current?.toLowerCase() === published.id) return { status: 204 }
  const boundary = `reparto-${randomUUID()}`
  const body = [
    `--${boundary}`,
    'content-disposition: form-data; name="manifest"',
    "content-type: application/json; charset=utf-8",
    `expo-signature: ${published.signature}`,
    "",
    published.manifest,
    `--${boundary}`,
    'content-disposition: form-data; name="extensions"',
    "content-type: application/json",
    "",
    JSON.stringify({ assetRequestHeaders: {} }),
    `--${boundary}--`,
    "",
  ].join("\r\n")
  return { status: 200, body, boundary }
}
