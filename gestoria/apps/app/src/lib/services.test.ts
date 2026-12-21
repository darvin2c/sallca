import { describe, expect, it } from "vitest"
import { durationText, placesText, readMinutes, staffText } from "./services"

describe("durationText", () => {
  it("dice minutos, horas o ambos", () => {
    expect(durationText(45)).toBe("45 min")
    expect(durationText(60)).toBe("60 min")
    expect(durationText(90)).toBe("90 min")
    expect(durationText(120)).toBe("2 h")
    expect(durationText(150)).toBe("2 h 30 min")
  })
})

describe("readMinutes", () => {
  it("entiende las formas de escribir la duración", () => {
    expect(readMinutes("45")).toBe(45)
    expect(readMinutes("45 min")).toBe(45)
    expect(readMinutes("1h")).toBe(60)
    expect(readMinutes("1 h 30")).toBe(90)
    expect(readMinutes("1:30")).toBe(90)
  })
  it("no adivina lo que no se entiende", () => {
    expect(readMinutes("")).toBeNull()
    expect(readMinutes("mucho")).toBeNull()
    expect(readMinutes("1:75")).toBeNull()
  })
})

describe("placesText y staffText", () => {
  it("el local es lo de siempre", () => {
    expect(placesText(["local"])).toBe("En el local")
    expect(placesText(["local", "online"])).toBe("En el local y en línea")
  })
  it("sin elegir, atiende todo el equipo que atiende", () => {
    const names = new Map([
      ["a", "Lucía"],
      ["b", "Camila"],
    ])
    expect(staffText([], names)).toBe("Todo el equipo que atiende")
    expect(staffText(["a", "b"], names)).toBe("Lucía y Camila")
  })
})
