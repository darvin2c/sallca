import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { expect, it } from "vitest"

/**
 * Un color de letra que no existe en la paleta no falla al armar la app: la letra toma el color de la
 * página, y sobre un verde fuerte queda negra.
 */
const SRC = join(__dirname, "..")
const palette = readFileSync(
  join(SRC, "../../../../shared/packages/ui/src/styles/globals.css"),
  "utf8",
)
/** Ya estaban, sobre fondo claro: se leen. No se suman más. */
const KNOWN = ["warning-foreground", "warning-soft-foreground"]

it("los colores de letra «…-foreground» que usan las pantallas existen en la paleta", () => {
  const missing = readdirSync(SRC, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .flatMap((name) =>
      [...readFileSync(join(SRC, name), "utf8").matchAll(/\btext-([a-z-]+-foreground)\b/g)]
        .flatMap((match) => match[1] ?? [])
        .filter((color) => !KNOWN.includes(color) && !palette.includes(`--color-${color}:`))
        .map((color) => `${name}: text-${color}`),
    )
  expect(missing).toEqual([])
})
