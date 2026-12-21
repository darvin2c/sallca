// El paso que instala los plugins del proyecto al abrir Claude Code (.claude/hooks/plugins.mjs).
// Uso: node --test .claude/checks/plugins.test.mjs
import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { test } from "node:test"
import { EN_TOTAL, instalar, pendientes, requeridos } from "../hooks/plugins.mjs"

const raiz = new URL("../../", import.meta.url)
const settings = JSON.parse(readFileSync(new URL(".claude/settings.json", raiz), "utf8"))
const lista = requeridos(settings)
const PRINCIPAL = "/repo"
const COPIA = "/copias/rama"

/** Los catálogos tal como los fija el proyecto. */
const catalogosFijados = () =>
  lista.map((p) => ({ name: p.catalogo, source: "github", repo: p.fuente, ref: p.ref }))
const instaladosEn = (projectPath, enabled = true) =>
  lista.map((p) => ({ id: p.id, scope: "project", projectPath, enabled }))

/** Un Claude y un git de mentira: responde lo dado y anota cada comando con su carpeta. */
function falso({ instalados = [], catalogos = catalogosFijados(), git = ["", ""], falla } = {}) {
  const llamadas = []
  const estados = [...git]
  const correr = (programa, args, cwd) => {
    const linea = `${programa} ${args.join(" ")}`
    llamadas.push({ linea, cwd })
    if (falla && linea.includes(falla)) throw Object.assign(new Error("x"), { stderr: "sin red\n" })
    if (linea === "claude plugin list --json") return JSON.stringify(instalados)
    if (linea === "claude plugin marketplace list --json") return JSON.stringify(catalogos)
    if (linea.startsWith("git status")) return estados.shift() ?? ""
    return ""
  }
  return { correr, llamadas, lineas: () => llamadas.map((l) => l.linea) }
}

test("pide los plugins encendidos del proyecto, con el commit fijado de su catálogo", () => {
  assert.deepEqual(lista.map((p) => p.id).sort(), ["ponytail@ponytail", "pstack@cursor-plugins"])
  for (const p of lista) assert.match(p.origen, /^[\w.-]+\/[\w.-]+@[0-9a-f]{40}$/, p.id)
})

test("no pide uno apagado en el proyecto ni uno apagado en el settings.local.json", () => {
  const proyecto = {
    extraKnownMarketplaces: { m: { source: { source: "github", repo: "a/b" } } },
    enabledPlugins: { "x@m": true, "y@m": false, "z@otro": true },
  }
  assert.deepEqual(
    requeridos(proyecto).map((p) => p.id),
    ["x@m"],
  )
  assert.deepEqual(requeridos(proyecto, { enabledPlugins: { "x@m": false } }), [])
})

test("con todo instalado en la carpeta principal y los catálogos fijados, no hace nada", () => {
  const f = falso({ instalados: instaladosEn(PRINCIPAL) })
  assert.equal(instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: f.correr }), "")
  assert.ok(f.lineas().every((l) => l.endsWith("--json")))
})

test("uno instalado y apagado se deja apagado", () => {
  assert.deepEqual(
    pendientes(lista, instaladosEn(PRINCIPAL, false), catalogosFijados(), [PRINCIPAL]),
    [],
  )
})

test("instalado para otra carpeta cuenta como que falta, y se instala desde la principal", () => {
  const f = falso({ instalados: instaladosEn("/otro-clon"), catalogos: [] })
  const mensaje = instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: f.correr })
  const claude = f.llamadas.filter((l) => /^claude plugin (install|marketplace add)/.test(l.linea))
  assert.equal(claude.length, 4)
  assert.ok(claude.every((l) => l.cwd === PRINCIPAL && l.linea.endsWith("--scope project")))
  for (const p of lista)
    assert.ok(f.lineas().includes(`claude plugin marketplace add ${p.origen} --scope project`))
  assert.match(mensaje, /instalé ponytail@ponytail.*próxima sesión/)
})

test("un catálogo en otro commit se vuelve a fijar y el plugin se pone al día", () => {
  const catalogos = catalogosFijados().map((c) => ({ ...c, ref: "0".repeat(40) }))
  const f = falso({ instalados: instaladosEn(PRINCIPAL), catalogos })
  const mensaje = instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: f.correr })
  for (const p of lista) {
    assert.ok(f.lineas().includes(`claude plugin marketplace add ${p.origen} --scope project`))
    assert.ok(f.lineas().includes(`claude plugin update ${p.id} --scope project`))
  }
  assert.match(mensaje, /puse al día/)
})

test("el settings de la carpeta principal se devuelve solo si estaba limpio", () => {
  const sucio = falso({ git: ["", " M .claude/settings.json"] })
  instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: sucio.correr })
  assert.ok(sucio.lineas().includes("git checkout -- .claude/settings.json"))

  const nuevo = falso({ git: ["", "?? .claude/settings.json"] })
  instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: nuevo.correr })
  assert.ok(nuevo.lineas().includes("git clean -fq -- .claude/settings.json"))

  const ajeno = falso({ git: [" M .claude/settings.json", " M .claude/settings.json"] })
  instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: ajeno.correr })
  assert.ok(!ajeno.lineas().some((l) => l.startsWith("git checkout") || l.startsWith("git clean")))
})

test("si una instalación falla, sigue con la otra, devuelve el settings y dice qué hacer", () => {
  const f = falso({ falla: "install ponytail", git: ["", " M .claude/settings.json"] })
  const mensaje = instalar({ dir: COPIA, raiz: PRINCIPAL, lista, correr: f.correr })
  assert.match(mensaje, /instalé pstack@cursor-plugins/)
  assert.match(mensaje, /ponytail@ponytail: sin red.*docs\/development\.md/)
  assert.ok(f.lineas().includes("git checkout -- .claude/settings.json"))
})

test("sin tiempo no empieza otra instalación", () => {
  const f = falso()
  const mensaje = instalar({
    dir: COPIA,
    raiz: PRINCIPAL,
    lista,
    correr: f.correr,
    fin: Date.now(),
  })
  assert.ok(!f.lineas().some((l) => l.includes(" install ")))
  assert.match(mensaje, /no alcanzó el tiempo/)
})

test("el hook de inicio corre este paso, con más plazo que el que el paso se da", () => {
  const inicio = settings.hooks?.SessionStart ?? []
  const hook = inicio
    .flatMap((h) => h.hooks)
    .find((x) => x.command.includes(".claude/hooks/plugins.mjs"))
  assert.ok(hook, "falta el hook SessionStart")
  assert.ok(hook.timeout * 1000 >= EN_TOTAL + 30_000, "el hook corta antes que el paso")
  assert.ok(existsSync(new URL(".claude/hooks/plugins.mjs", raiz)))
})
