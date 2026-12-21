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
// Un archivo de `.claude/rules/gestoria/` habla de `gestoria/`: sus rutas parten de ahí.
const home = (file) => file.replace(/^\.claude\/rules\//, "")
const exists = (from, path) =>
  ROOTS.test(path)
    ? existsSync(path)
    : [...above(from), ...above(home(from))].some((dir) => existsSync(join(dir, path)))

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

// Claude Code corta un archivo que se carga solo a los 40.000 caracteres (con 200K de contexto), y
// Codex junta los AGENTS.md hasta 32 KiB. La guía pide menos de 200 líneas: más largo se obedece menos.
const INSTRUCTIONS = TEXTS.filter(
  (file) => file.endsWith("AGENTS.md") || file.startsWith(".claude/rules/"),
)

test("cada AGENTS.md y cada regla cabe entera", () => {
  const big = INSTRUCTIONS.flatMap((file) => {
    const text = read(file)
    const lines = text.split("\n").length
    return text.length > 40_000 || lines > 200
      ? [`${file}: ${text.length} caracteres y ${lines} líneas (tope 40.000 y 200)`]
      : []
  })
  assert.deepEqual(big, [], "Pasa lo que vale solo para un tema a `.claude/rules/<área>/<tema>.md`")
})

// Una regla con `paths:` se carga sola al abrir un archivo que coincide; sin `paths:` se carga en
// cada sesión. Un glob que no coincide con nada deja la regla sin cargarse nunca.
const ALWAYS = new Set([".claude/rules/pstack-models.md"])

test("cada regla por tema se carga con algún archivo", () => {
  const wrong = INSTRUCTIONS.filter((file) => file.startsWith(".claude/rules/")).flatMap((file) => {
    const head = read(file).match(/^---\n([\s\S]+?)\n---\n/)?.[1] ?? ""
    const globs = [...head.matchAll(/^\s+- "([^"]+)"$/gm)].map((m) => m[1])
    if (ALWAYS.has(file)) return globs.length ? [`${file}: se carga siempre, sin paths`] : []
    if (!globs.length) return [`${file}: sin paths se cargaría en cada sesión`]
    return globs
      .filter((glob) => git(["ls-files", `:(glob)${glob}`]).length === 0)
      .map((glob) => `${file}: ${glob} no coincide con ningún archivo`)
  })
  assert.deepEqual(wrong, [])
})

// «Los pedidos» de `gestoria/AGENTS.md`: la sección tiene que estar en ese archivo.
test("las secciones que se citan existen", () => {
  const missing = TEXTS.flatMap((file) =>
    [
      ...read(file).matchAll(/((?:«[^»\n]+»(?:, | y | o )?)+),? (?:de|en) `([^`\s]+\.md)`/g),
    ].flatMap(([, names, cited]) => {
      const target = [cited, ...above(file).map((dir) => join(dir, cited))].find((f) =>
        existsSync(f),
      )
      if (!target) return []
      const text = read(target)
      // Un título, una negrita o la etiqueta entre comillas que ese archivo define.
      return [...names.matchAll(/«([^»]+)»/g)]
        .map((m) => m[1])
        .filter(
          (name) =>
            !new RegExp(
              `^#+ ${RegExp.escape(name)}|\\*\\*${RegExp.escape(name)}|«${RegExp.escape(name)}»`,
              "m",
            ).test(text),
        )
        .map((name) => `${file}: «${name}» de \`${cited}\``)
    }),
  )
  assert.deepEqual(missing, [], "Cita el archivo donde está ahora esa sección")
})

// Claude lee a veces solo el principio de una referencia larga: el índice le muestra todo lo que hay.
// Y cada referencia se nombra en su SKILL.md, a un solo nivel, para que no quede escondida tras otra.
const REFERENCES = TEXTS.filter((file) => /^\.claude\/skills\/[^/]+\/references\//.test(file))

test("cada referencia larga tiene su índice al día", () => {
  const wrong = REFERENCES.flatMap((file) => {
    const lines = read(file).split("\n")
    if (lines.length <= 100) return []
    const toc = lines.find((line) => line.startsWith("**Contenido:**"))
    if (!toc) return [`${file}: sin «**Contenido:**» con sus secciones`]
    return lines
      .filter((line) => line.startsWith("## "))
      .map((line) =>
        line
          .slice(3)
          .replace(/\s*\(.*\)\s*$/, "")
          .trim(),
      )
      .filter((head) => !toc.includes(`«${head}»`))
      .map((head) => `${file}: el índice no nombra «${head}»`)
  })
  assert.deepEqual(wrong, [], "Agrega la sección al «**Contenido:**» del principio")
})

test("cada referencia se nombra en su SKILL.md", () => {
  const hidden = REFERENCES.filter((file) => {
    const [, skill] = file.match(/^\.claude\/skills\/([^/]+)\//)
    const name = file.split("/").pop()
    return !read(`.claude/skills/${skill}/SKILL.md`).includes(name)
  })
  assert.deepEqual(hidden, [], "Nómbrala en el SKILL.md de su skill, no solo desde otra referencia")
})

// Una regla se carga solo al abrir un archivo de sus `paths:`. Si nombra un archivo que no está ahí,
// quien edita ese archivo no la ve. Un nombre suelto (`stock.ts`) es el único con ese nombre en el área.
test("cada archivo que una regla nombra la carga", () => {
  const tracked = git(["ls-files"])
  const missing = INSTRUCTIONS.filter(
    (file) => file.startsWith(".claude/rules/") && !ALWAYS.has(file),
  ).flatMap((file) => {
    const text = read(file)
    const head = text.match(/^---\n([\s\S]+?)\n---\n/)
    const globs = [...head[1].matchAll(/^\s+- "([^"]+)"$/gm)].map((m) => m[1])
    const covered = new Set(globs.flatMap((glob) => git(["ls-files", `:(glob)${glob}`])))
    const area = dirname(home(file))
    const inArea = (name) =>
      tracked.filter((f) => f.startsWith(`${area}/`) && f.endsWith(`/${name}`))
    const named = (path) => {
      if (!path.includes("/")) return inArea(path).length === 1 ? inArea(path)[0] : undefined
      const found = [path, ...above(home(file)).map((dir) => join(dir, path))]
      return found.find((f) => tracked.includes(f) && !f.startsWith(".claude/"))
    }
    return [...text.slice(head[0].length).matchAll(/`([^`\s]+)`/g)].flatMap(([, cited]) => {
      const path = cited.replace(/:\d+(-\d+)?$/, "")
      if (
        NOT_A_FILE.test(path) ||
        !/\.[a-z]+$/.test(path) ||
        /AGENTS\.md$|^(\.claude|docs)\//.test(path)
      )
        return []
      const target = named(path)
      return target && !covered.has(target) ? [`${file}: ${target}`] : []
    })
  })
  assert.deepEqual([...new Set(missing)], [], "Suma el archivo a los `paths:` de la regla")
})
