import { describe, expect, it } from "vitest"
import { dispatchWords } from "./inbox"

describe("«Volver a Despachos · …»", () => {
  it("dice la vista y el día de donde se salió", () => {
    expect(dispatchWords("show=couriers", "America/Lima")).toBe("Repartidores, hoy")
    expect(dispatchWords("show=map", "America/Lima")).toBe("Mapa, hoy")
    expect(dispatchWords("", "America/Lima")).toBeNull()
    expect(dispatchWords("day=2000-01-03", "America/Lima")).toMatch(/^Etapas, /)
    // Las direcciones de antes llevan a lo de ahora.
    expect(dispatchWords("sort=courier", "America/Lima")).toBe("Repartidores, hoy")
    expect(dispatchWords("center=map", "America/Lima")).toBe("Mapa, hoy")
    expect(dispatchWords("view=week&day=2000-01-03", "America/Lima")).toMatch(/^La semana, /)
  })
  it("sin dirección guardada no dice nada", () => {
    expect(dispatchWords("", "America/Lima")).toBeNull()
  })
})
