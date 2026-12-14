import { describe, expect, it, vi } from "vitest"
import type { LiveCourier } from "../../../api/src/couriers-live"
import { type DayStop, dayPins } from "./day-pins"

const doc = {
  createElement: (tag: string) => {
    const attributes: Record<string, string> = {}
    return {
      tagName: tag.toUpperCase(),
      textContent: "",
      className: "",
      type: "",
      onclick: null,
      dataset: {} as Record<string, string>,
      style: {} as Record<string, string>,
      attributes,
      setAttribute: (name: string, value: string) => {
        attributes[name] = value
      },
    }
  },
} as unknown as Document

const now = Date.parse("2026-12-14T15:00:00Z")
const stop = (id: string, change: Partial<DayStop> = {}): DayStop => ({
  id,
  point: [-77.02, -12.1],
  tag: "K1",
  label: `Parada de ${id}`,
  onTheWay: false,
  needsSomeone: false,
  ...change,
})
const courier: LiveCourier = {
  id: "kevin",
  name: "Kevin",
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
}
const attrs = (el: HTMLElement) =>
  (el as unknown as { attributes: Record<string, string> }).attributes

describe("dayPins", () => {
  it("dibuja solo las paradas con punto, y después a los repartidores", () => {
    const pins = dayPins(
      [
        stop("a", { tag: "K1" }),
        stop("b", { point: null }),
        stop("c", { tag: "?", needsSomeone: true }),
      ],
      [courier],
      null,
      () => {},
      () => {},
      now,
      doc,
    )
    expect(pins.map((p) => p.element.textContent)).toEqual(["K1", "? !", "Kevin"])
  })

  it("la parada marcada se dice al lector y tocarla avisa cuál es", () => {
    const onStop = vi.fn()
    const [pin] = dayPins([stop("a")], [], "a", onStop, () => {}, now, doc)
    if (!pin) throw new Error("sin punto")
    expect(attrs(pin.element)["aria-pressed"]).toBe("true")
    expect(attrs(pin.element)["aria-label"]).toBe("Parada de a")
    ;(pin.element as unknown as { onclick: () => void }).onclick()
    expect(onStop).toHaveBeenCalledWith("a")
  })

  it("tocar a un repartidor abre su ruta", () => {
    const onCourier = vi.fn()
    const [pin] = dayPins([], [courier], null, () => {}, onCourier, now, doc)
    if (!pin) throw new Error("sin punto")
    ;(pin.element as unknown as { onclick: () => void }).onclick()
    expect(onCourier).toHaveBeenCalledWith("kevin")
  })
})
