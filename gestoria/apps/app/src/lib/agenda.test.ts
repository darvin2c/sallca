import { setFormatRegion } from "@shared/ui-patterns"
import { describe, expect, it } from "vitest"
import {
  agendaSearch,
  closedReason,
  countsByDay,
  dayShortWords,
  dayWords,
  entryOf,
  intersect,
  momentWords,
  rangesOn,
  weekdayOf,
  weekOf,
  weekRangeText,
  workRangesOn,
} from "./agenda"
import type { Appointment } from "./appointments"

// Como la tienda al abrirse (`stores.tsx`): las fechas en español, sea cual sea el idioma de la máquina.
setFormatRegion({ locale: "es-PE", timeZone: "America/Lima", country: "PE" })

const lima = "America/Lima"
const HOURS = [{ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }]

const appointment = (over: Partial<Appointment> = {}): Appointment =>
  ({
    id: "a1",
    orderId: "o1",
    number: "0001",
    state: "scheduled",
    attendance: "pending",
    startsAt: "2026-12-21T15:00:00.000Z",
    endsAt: "2026-12-21T15:45:00.000Z",
    arrivedAt: null,
    customerName: "Diego Flores",
    serviceName: "Corte",
    staffUserId: "u1",
    staffName: "Camila Ríos",
    outsideHours: false,
    label: "Por cobrar",
    attendanceLabel: "Asistencia por confirmar",
    ...over,
  }) as Appointment

describe("la dirección de la Agenda", () => {
  it("conserva el día, la vista y lo del cajón del pedido, y descarta lo demás", () => {
    expect(
      agendaSearch({
        day: "2026-12-21",
        view: "week",
        staff: "u1",
        order: "o1",
        action: "confirm",
        x: "1",
      }),
    ).toEqual({ day: "2026-12-21", view: "week", staff: "u1", order: "o1", action: "confirm" })
    expect(agendaSearch({ day: "ayer", view: "mes" })).toEqual({})
  })
})

describe("el horario de un día", () => {
  it("lunes es 1 y domingo 7; la semana empieza el lunes", () => {
    expect(weekdayOf("2026-12-21")).toBe(1)
    expect(weekdayOf("2026-12-27")).toBe(7)
    expect(weekOf("2026-12-24")[0]).toBe("2026-12-21")
  })

  it("el horario propio se cruza con el del local; un feriado no atiende", () => {
    expect(rangesOn(HOURS, "2026-12-26")).toEqual([])
    expect(
      intersect(
        [{ from: 540, to: 1080 }],
        [
          { from: 600, to: 720 },
          { from: 1000, to: 1200 },
        ],
      ),
    ).toEqual([
      { from: 600, to: 720 },
      { from: 1000, to: 1080 },
    ])
    const agenda = { openingHours: HOURS, holidays: [{ day: "2026-12-25", name: "Navidad" }] }
    const staff = [{ days: [1, 2, 3], opens: 600, closes: 900 }]
    expect(workRangesOn("2026-12-22", agenda, staff)).toEqual([{ from: 600, to: 900 }])
    expect(workRangesOn("2026-12-24", agenda, staff)).toEqual([])
    expect(workRangesOn("2026-12-25", agenda, null)).toEqual([])
    expect(workRangesOn("2026-12-22", agenda, null)).toEqual([{ from: 540, to: 1080 }])
  })

  it("dice por qué un día no atiende: feriado o cerrado", () => {
    const agenda = { openingHours: HOURS, holidays: [{ day: "2026-12-25", name: "Navidad" }] }
    expect(closedReason("2026-12-25", agenda)).toBe("Navidad")
    expect(closedReason("2026-12-27", agenda)).toBe("Cerrado")
    expect(closedReason("2026-12-22", agenda)).toBeNull()
  })
})

describe("la cita en la agenda", () => {
  it("se pinta por quien atiende, con su estado y su texto", () => {
    expect(entryOf(appointment(), lima)).toMatchObject({
      id: "a1",
      columnId: "u1",
      status: "programada",
      title: "Diego Flores",
      subtitle: "Corte",
      stateLabel: "Asistencia por confirmar · Por cobrar",
    })
    expect(entryOf(appointment({ attendance: "confirmed" }), lima).status).toBe("confirmada")
    const arrived = entryOf(appointment({ arrivedAt: "2026-12-21T15:05:00.000Z" }), lima)
    expect(arrived.stage).toBe("llego")
    expect(arrived.stateLabel).toContain("Llegó 10:05")
    expect(entryOf(appointment({ state: "no_show" }), lima).status).toBe("no_asistio")
  })

  it("cuenta las citas de cada día de la tienda, sin las canceladas", () => {
    const counts = countsByDay(
      [
        appointment(),
        appointment({ id: "a2", startsAt: "2026-12-22T03:00:00.000Z" }), // 21 dic, 22:00 en Lima
        appointment({ id: "a3", state: "cancelled" }),
        appointment({ id: "a4", startsAt: "2026-12-22T15:00:00.000Z" }),
      ],
      lima,
    )
    expect(counts.get("2026-12-21")).toBe(2)
    expect(counts.get("2026-12-22")).toBe(1)
  })
})

describe("las fechas en palabras", () => {
  it("dice el momento con el día en palabras, nunca en formato ISO", () => {
    expect(dayWords("2026-12-22")).toBe("martes 22 de diciembre")
    expect(momentWords("2026-12-22T18:00:00.000Z", lima)).toBe("martes 22 de diciembre, 13:00")
  })

  it("dice la semana sin «Semana del…», dentro de un mes o entre dos", () => {
    expect(weekRangeText(weekOf("2026-12-21"))).toBe("21 – 27 de diciembre")
    expect(weekRangeText(weekOf("2026-12-28"))).toBe("28 dic – 3 ene")
  })

  it("dice la fecha corta del celular", () => {
    expect(dayShortWords("2026-12-22")).toBe("mar 22 dic")
  })
})
