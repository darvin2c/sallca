import { expect, it } from "vitest"
import { openSlots } from "./service-preview"

it("las horas de la vista previa salen del horario del local, sin feriados ni días cerrados", () => {
  const [mon, fri, sun] = openSlots(
    {
      timeZone: "America/Lima",
      openingHours: { days: [1, 2, 3, 4, 5], from: "09:00", to: "12:00" },
      holidays: [{ day: "2026-12-25", name: "Navidad" }],
    },
    ["2026-12-21", "2026-12-25", "2026-12-27"],
    90,
    new Date("2026-12-21T14:45:00Z"), // 9:45 en Lima: con media hora de margen, desde las 10:15
  )
  expect(mon?.slots.map((s) => s.startsAt)).toEqual([])
  expect(fri).toMatchObject({ closed: "Feriado: Navidad", slots: [] })
  expect(sun?.closed).toBe("Cerrado")
  const [tue] = openSlots(
    {
      timeZone: "America/Lima",
      openingHours: { days: [2], from: "09:00", to: "12:00" },
      holidays: [],
    },
    ["2026-12-22"],
    90,
    new Date("2026-12-21T14:45:00Z"),
  )
  // De 60 en 60, y la última termina antes de cerrar.
  expect(tue?.slots.map((s) => s.startsAt)).toEqual([
    "2026-12-22T14:00:00.000Z",
    "2026-12-22T15:00:00.000Z",
  ])
})
