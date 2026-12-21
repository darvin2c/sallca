// El paso que instala los plugins del proyecto al abrir Claude Code (.claude/hooks/plugins.mjs).
// Uso: node --test .claude/checks/plugins.test.mjs
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { faltan, requeridos } from "../hooks/plugins.mjs"

const raiz = new URL("../../", import.meta.url)
const settings = JSON.parse(readFileSync(new URL(".claude/settings.json", raiz), "utf8"))

test("pide los plugins encendidos del proyecto, con el commit fijado de su catálogo", () => {
  const lista = requeridos(settings)
  const ids = lista.map((p) => p.id).sort()
  assert.deepEqual(ids, ["ponytail@ponytail", "pstack@cursor-plugins"])
  for (const p of lista) assert.match(p.origen, /^[\w-]+\/[\w-]+@[0-9a-f]{40}$/, p.id)
})

test("no pide uno apagado, ni uno apagado por la persona en su settings.local.json", () => {
  const proyecto = {
    extraKnownMarketplaces: { m: { source: { source: "github", repo: "a/b" } } },
    enabledPlugins: { "x@m": true, "y@m": false, "z@otro": true },
  }
  assert.deepEqual(
    requeridos(proyecto).map((p) => p.id),
    ["x@m"],
  )
  assert.deepEqual(requeridos(proyecto, { enabledPlugins: { "x@m": false } }), [])
  assert.equal(requeridos(proyecto)[0].origen, "a/b")
})

test("falta el que no está instalado, o lo está para otra carpeta", () => {
  const lista = requeridos(settings)
  assert.equal(faltan(lista, []).length, 2)
  const aqui = lista.map((p) => ({ id: p.id, enabled: true }))
  assert.deepEqual(faltan(lista, aqui), [])
  const deOtraCarpeta = lista.map((p) => ({ id: p.id, enabled: false }))
  assert.equal(faltan(lista, deOtraCarpeta).length, 2)
})

test("el hook de inicio corre este paso, y el archivo existe", () => {
  const inicio = settings.hooks?.SessionStart ?? []
  const comandos = inicio.flatMap((h) => h.hooks.map((x) => x.command))
  assert.ok(
    comandos.some((c) => c.includes(".claude/hooks/plugins.mjs")),
    "falta el hook SessionStart",
  )
  assert.ok(existsSync(new URL(".claude/hooks/plugins.mjs", raiz)))
})
