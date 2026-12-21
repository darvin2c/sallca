import { describe, expect, it } from "vitest"
import {
  clockWords,
  daysWords,
  instantIn,
  openingWords,
  payTimingWords,
  percentProblem,
  rangeProblem,
  workWords,
} from "./schedule"

describe("las palabras del horario", () => {
  it("dice los días juntos o uno a uno", () => {
    expect(daysWords([1, 2, 3, 4, 5, 6])).toBe("Lunes a sábado")
    expect(daysWords([1, 3, 5])).toBe("Lunes, miércoles y viernes")
    expect(daysWords([7])).toBe("Domingo")
    expect(daysWords([1, 2, 3, 4, 5, 6, 7])).toBe("Todos los días")
    expect(daysWords([])).toBe("")
  })

  it("dice las horas como se leen", () => {
    expect(clockWords("09:00")).toBe("9:00 a. m.")
    expect(clockWords("00:30")).toBe("12:30 a. m.")
    expect(clockWords("12:00")).toBe("12:00 p. m.")
    expect(openingWords({ days: [1, 2, 3, 4, 5], from: "09:00", to: "18:30" })).toBe(
      "Lunes a viernes, de 9:00 a. m. a 6:30 p. m.",
    )
    expect(openingWords(null)).toBe("Sin horario")
    expect(workWords([])).toBe("Sin horario")
    expect(workWords([{ days: [2, 4], opens: 600, closes: 840 }])).toBe(
      "Martes y jueves, de 10:00 a. m. a 2:00 p. m.",
    )
  })

  it("dice cuándo le pagan", () => {
    expect(payTimingWords("at_store", null)).toBe("En el local")
    expect(payTimingWords("advance", 30)).toBe("Adelanto del 30\u00a0%")
    expect(payTimingWords("upfront", null)).toBe("Todo antes")
  })

  it("revisa lo mismo que el servidor", () => {
    expect(rangeProblem({ days: [], opens: 540, closes: 600 })).toBe("Elige al menos un día")
    expect(rangeProblem({ days: [1], opens: 600, closes: 600 })).toBe(
      "La hora de cierre va después de la de apertura",
    )
    expect(rangeProblem({ days: [1], opens: 540, closes: 600 })).toBeUndefined()
    for (const bad of ["", "0", "100", "5.5", "x"]) expect(percentProblem(bad), bad).toBeDefined()
    expect(percentProblem("50")).toBeUndefined()
  })

  it("pasa un día y una hora de la tienda a su instante", () => {
    // Lima va 5 horas detrás de UTC, sin horario de verano.
    expect(instantIn("2026-12-25", "13:00", "America/Lima")).toBe("2026-12-25T18:00:00.000Z")
    expect(instantIn("2026-12-25", "23:30", "America/Lima")).toBe("2026-12-26T04:30:00.000Z")
  })
})
