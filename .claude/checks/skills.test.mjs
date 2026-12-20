// Vigila que lo escrito para los agentes (skills, subagentes, reglas y los AGENTS.md) siga siendo
// cierto: que los archivos que cita existan, que una skill no nombre otra que ya no está y que
// Claude y Codex encuentren las mismas. Los límites de tamaño son los oficiales de los dos.
// Lo corre `scripts/ci-alcance.mjs` en cada PR. Aquí: node --test .claude/checks/skills.test.mjs
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"
import { test } from "node:test"
import { fileURLToPath } from "node:url"

process.chdir(fileURLToPath(new URL("../..", import.meta.url)))

const git = (args) => execFileSync("git", args, { encoding: "utf8" }).split("\n").filter(Boolean)
const read = (file) => readFileSync(file, "utf8").replaceAll("\r\n", "\n")

// También lo nuevo que todavía no está en git.
const TEXTS = git(["ls-files", "-co", "--exclude-standard", ".claude", "AGENTS.md", "*/AGENTS.md"])
  .concat("docs/development.md")
  .filter((file) => file.endsWith(".md") && existsSync(file))
const SKILLS = readdirSync(".claude/skills")
const AGENTS = readdirSync(".claude/agents").map((file) => file.replace(/\.md$/, ""))

const ROOTS =
  /^(clinics|gestoria|shared|admin|docs|scripts|infra|patches|\.claude|\.agents|\.github)\//
// Desde la carpeta del archivo que cita: `apps/api/src/…` en gestoria/AGENTS.md. Las que empiezan
// en `src/` no se comprueban, porque no dicen de qué paquete son.
const NEARBY = /^((apps|packages)\/[^/]+|references)\/./
const NOT_A_FILE = /[*<>…{}$|]|\.env|\.local\./

const above = (file) => {
  const dir = dirname(file)
  return dir === "." ? [dir] : [dir, ...above(dir)]
}
const exists = (from, path) =>
  ROOTS.test(path) ? existsSync(path) : above(from).some((dir) => existsSync(join(dir, path)))

const shortcuts = (text) =>
  new Map([...text.matchAll(/`([A-Z]{1,3})` = `([^`]+)`/g)].map((m) => [m[1], m[2]]))
// Las que algún archivo define: `PDF/A-1.pdf` no es una ruta nuestra.
const OURS = new Set(TEXTS.flatMap((file) => [...shortcuts(read(file)).keys()]))

/** Las rutas citadas entre comillas invertidas, enteras o con la abreviatura del archivo. */
function citedPaths(text) {
  const short = shortcuts(text)
  const found = []
  for (const [, cited] of text.matchAll(/`([^`\s]+)`/g)) {
    const [, key, rest] = cited.match(/^([A-Z]{1,3})\/(.+)$/) ?? []
    const path = short.has(key) ? `${short.get(key).replace(/\/$/, "")}/${rest}` : cited
    // Una abreviatura que el archivo no define tampoco lleva a ningún lado.
    const undefinedKey = OURS.has(key) && !short.has(key) && /\.[a-z]+$/.test(rest)
    if (NOT_A_FILE.test(path) || !(ROOTS.test(path) || NEARBY.test(path) || undefinedKey)) continue
    found.push({ cited, path: path.replace(/:\d+(-\d+)?$/, "") })
  }
  return found
}

test("los archivos que se citan existen", () => {
  const dead = TEXTS.flatMap((file) =>
    citedPaths(read(file))
      .filter(({ path }) => !exists(file, path))
      .map(({ cited }) => `${file}: \`${cited}\``),
  )
  assert.deepEqual(dead, [], "Corrige la ruta o quita la línea si lo que describe ya no existe")
})

test("las skills y las voces que se nombran existen", () => {
  const known = new Set([...SKILLS, ...AGENTS])
  const unknown = TEXTS.flatMap((file) =>
    [...read(file).matchAll(/`((?:odentia|negocio|voz)-[a-z]+)`/g)]
      .filter(([, name]) => !known.has(name))
      .map(([, name]) => `${file}: \`${name}\``),
  )
  assert.deepEqual(unknown, [])
})

for (const skill of SKILLS) {
  test(`la skill ${skill} se descubre y cabe`, () => {
    const text = read(`.claude/skills/${skill}/SKILL.md`)
    const head = text.match(/^---\n([\s\S]+?)\n---\n/)?.[1] ?? ""
    assert.equal(head.match(/^name: (.+)$/m)?.[1], skill, "`name` es el nombre de la carpeta")
    const description = head.match(/^description: (.+)$/m)?.[1] ?? ""
    assert.ok(description && description.length <= 1024, "`description`: de 1 a 1024 caracteres")
    assert.doesNotMatch(description, /: /, "«: » sin comillas rompe el YAML: usa una coma")
    assert.ok(text.split("\n").length <= 500, "Más de 500 líneas: pasa el detalle a references/")
    // Codex solo mira .agents/skills: ahí va un enlace, nunca una copia.
    const link = `.agents/skills/${skill}`
    assert.ok(
      existsSync(link) && lstatSync(link).isSymbolicLink(),
      `Falta el enlace: ln -s ../../.claude/skills/${skill} ${link}`,
    )
    assert.equal(realpathSync(link), realpathSync(`.claude/skills/${skill}`))
  })
}

// Números que ya estaban repetidos: hay enlaces a esos archivos y no se renumeran. No crece.
const REPEATED = "0054 0094 0104 0113 0167 0187 0221 0227 0243 0247 0248 0257".split(" ")

test("cada ADR nuevo tiene su número", () => {
  const numbers = readdirSync("docs/decisions").flatMap((file) => file.match(/^\d{4}(?=-)/) ?? [])
  const seen = new Set()
  const again = numbers.filter((n) => seen.size === seen.add(n).size)
  const extra = again.filter((n, i) => !REPEATED.includes(n) || again.indexOf(n) !== i)
  assert.deepEqual(extra, [], "Toma el siguiente número libre (docs/decisions/README.md)")
})
