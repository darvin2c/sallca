import { describe, expect, it } from "vitest"
import { newServiceProblems } from "./services"

describe("newServiceProblems", () => {
  it("un servicio con nombre, precio y duración va sin avisos", () => {
    expect(newServiceProblems({ name: "Corte", price: "45", duration: "1 h" }, "PEN")).toEqual({})
  })
  it("dice qué falta en palabras simples", () => {
    const problems = newServiceProblems({ name: " ", price: "mucho", duration: "47" }, "PEN")
    expect(problems.name).toBe("Escribe el nombre del servicio")
    expect(problems.price).toContain("Escribe el precio")
    expect(problems.duration).toContain("de 5 en 5")
  })
})
