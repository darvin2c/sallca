// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest"
import type { LiveCourier } from "../../../api/src/couriers-live"
import { type DayStop, dayPins } from "./day-pins"

const now = Date.parse("2026-12-14T15:00:00Z")
const time = (iso: string) => iso.slice(11, 16)
const stop = (id: string, change: Partial<DayStop> = {}): DayStop => ({
  id,
  point: [-77.02, -12.1],
  title: `0003 · Rocío ${id}`,
  step: "En camino",
  label: `Parada de ${id}`,
  needsSomeone: false,
  ...change,
})
const courier = (change: Partial<LiveCourier> = {}): LiveCourier => ({
  id: "kevin",
  name: "Kevin Ramos",
  phone: null,
  lat: -12.11,
  lng: -77.03,
  recordedAt: new Date(now).toISOString(),
  pausedAt: null,
  reason: null,
  accuracy: null,
  mocked: false,
  batteryLow: false,
  stops: [],
  ...change,
})
const pinsOf = (stops: DayStop[], live: LiveCourier[] = [], marked: string | null = null) =>
  dayPins(
    stops,
    live,
    marked,
    () => {},
    () => {},
    now,
    time,
  )

describe("dayPins", () => {
  it("cada parada con su número y su clienta y la etapa debajo; nunca un código", () => {
    const pins = pinsOf([stop("a"), stop("b", { point: null })], [courier()])
    expect(pins.map((p) => p.element.textContent)).toEqual([
      "0003 · Rocío aEn camino",
      "KRKevin Ramos · visto a las 15:00",
    ])
  })

  it("cada pin dice su prioridad para ordenar las etiquetas: la marcada, lo que te toca, el resto", () => {
    const pins = pinsOf([stop("a"), stop("b", { needsSomeone: true }), stop("c")], [courier()], "c")
    expect(pins.map((p) => p.element.dataset.priority)).toEqual(["2", "1", "0", "1"])
    expect(pins.every((p) => p.element.querySelector("[data-label]"))).toBe(true)
  })

  it("la parada marcada se dice al lector y tocarla avisa cuál es", () => {
    const onStop = vi.fn()
    const [pin] = dayPins([stop("a")], [], "a", onStop, () => {}, now, time)
    expect(pin?.element.getAttribute("aria-pressed")).toBe("true")
    expect(pin?.element.getAttribute("aria-label")).toBe("Parada de a")
    pin?.element.click()
    expect(onStop).toHaveBeenCalledWith("a")
  })

  it("tocar a un repartidor lo elige; el que perdió la señal o está en pausa, en ámbar", () => {
    const onCourier = vi.fn()
    const [pin] = dayPins([], [courier()], null, () => {}, onCourier, now, time)
    pin?.element.click()
    expect(onCourier).toHaveBeenCalledWith("kevin")
    const [silent, paused, nowhere] = pinsOf(
      [],
      [
        courier({ recordedAt: new Date(now - 200_000).toISOString() }),
        courier({ pausedAt: new Date(now).toISOString() }),
        courier({ lat: null, lng: null }),
      ],
    )
    expect(silent?.element.className).toContain("border-dashed")
    expect(silent?.element.textContent).toContain("visto a las 14:56")
    expect(paused?.element.textContent).toContain("en pausa desde las 15:00")
    expect(nowhere).toBeUndefined()
  })
})
