// Uso: node --test scripts/ci-prueba-del-arreglo.test.mjs
import assert from "node:assert/strict"
import { test } from "node:test"
import { decidir } from "./ci-prueba-del-arreglo.mjs"

const codigo = "gestoria/apps/api/src/cash.ts"

test("un arreglo que cambia código sin prueba no pasa, y dice qué hacer", () => {
  const r = decidir({ titulo: "fix(gestoria): la caja cuadra", archivos: [codigo] })
  assert.equal(r.pasa, false)
  assert.match(r.motivo, /cash\.ts/)
  assert.match(r.motivo, /Sin prueba: <motivo>/)
})

test("con su prueba, unitaria o E2E, pasa", () => {
  for (const prueba of [
    "gestoria/apps/api/src/cash.test.ts",
    "shared/packages/ui/src/components/sonner.test.tsx",
    "clinics/e2e/tests/caja.spec.ts",
  ])
    assert.equal(
      decidir({ titulo: "fix(gestoria): x", archivos: [codigo, prueba] }).pasa,
      true,
      prueba,
    )
})

test("sin prueba, una línea «Sin prueba:» con su motivo lo deja pasar con aviso", () => {
  const cuerpo = "## Qué cambia\n\nEl texto del botón.\n\nSin prueba: solo cambia un texto."
  const r = decidir({ titulo: "fix(ui): x", cuerpo, archivos: [codigo] })
  assert.equal(r.pasa, true)
  assert.equal(r.aviso, true)
  assert.equal(
    decidir({ titulo: "fix(ui): x", cuerpo: "Sin prueba:", archivos: [codigo] }).pasa,
    false,
  )
  assert.equal(
    decidir({ titulo: "fix(ui): x", cuerpo: "dice Sin prueba: x en medio", archivos: [codigo] })
      .pasa,
    false,
  )
})

test("lo que no es un arreglo, o no cambia código, no se mira", () => {
  assert.equal(decidir({ titulo: "feat(gestoria): x", archivos: [codigo] }).pasa, true)
  assert.equal(decidir({ titulo: "refactor: x", archivos: [codigo] }).pasa, true)
  for (const archivos of [
    ["docs/development.md"],
    [".claude/skills/odentia-entrega/SKILL.md"],
    ["gestoria/AGENTS.md"],
    ["scripts/ci-alcance.mjs", ".github/workflows/ci.yml"],
  ])
    assert.equal(decidir({ titulo: "fix(ci): x", archivos }).pasa, true, archivos.join())
})

test("cuenta como arreglo fix, fix(…) y fix!, sin importar mayúsculas", () => {
  for (const titulo of ["fix: x", "fix(api): x", "fix!: x", "Fix(api): x", "  fix(api): x"])
    assert.equal(decidir({ titulo, archivos: [codigo] }).pasa, false, titulo)
  assert.equal(decidir({ titulo: "fixture: x", archivos: [codigo] }).pasa, true)
})

test("una página .astro o un estilo .css también es código", () => {
  for (const f of ["clinics/apps/web/src/pages/precios.astro", "gestoria/apps/app/src/styles.css"])
    assert.equal(decidir({ titulo: "fix(web): x", archivos: [f] }).pasa, false, f)
})

test("un archivo auxiliar de E2E, o una prueba borrada o movida, no es la prueba del arreglo", () => {
  const helper = "clinics/e2e/support/login.ts"
  assert.equal(decidir({ titulo: "fix(x): y", archivos: [codigo, helper] }).pasa, false)
  const borrada = "gestoria/apps/api/src/cash.test.ts"
  assert.equal(
    decidir({ titulo: "fix(x): y", archivos: [codigo, borrada], nuevos: [codigo] }).pasa,
    false,
  )
})

test("copiar «<motivo>» del mensaje no cuenta como motivo", () => {
  const r = decidir({ titulo: "fix(x): y", cuerpo: "Sin prueba: <motivo>", archivos: [codigo] })
  assert.equal(r.pasa, false)
  assert.match(r.motivo, /vuelve a correr el CI/)
})
