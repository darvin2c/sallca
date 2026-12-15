import { describe, expect, it } from "vitest"
import { dispatchWords } from "./inbox"

describe("«Volver a Despachos · …»", () => {
  it("dice la vista y el día de donde se salió", () => {
    expect(dispatchWords("sort=courier", "America/Lima")).toBe("Repartidores, hoy")
    expect(dispatchWords("view=week&day=2000-01-03", "America/Lima")).toMatch(/^La semana, /)
  })
  it("sin dirección guardada no dice nada", () => {
    expect(dispatchWords("", "America/Lima")).toBeNull()
  })
})
