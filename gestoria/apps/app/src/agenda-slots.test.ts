import { describe, expect, it } from "vitest"
import { type FreeSlot, nearestSlots, upcoming } from "./agenda-slots"

const slot = (hour: number): FreeSlot => ({
  startsAt: `2026-12-22T${String(hour + 5).padStart(2, "0")}:00:00.000Z`,
  endsAt: `2026-12-22T${String(hour + 6).padStart(2, "0")}:00:00.000Z`,
  staff: [],
})
const SLOTS = [9, 10, 11, 12, 13, 15, 16, 17].map(slot)

describe("las horas libres que se ofrecen", () => {
  it("no ofrece las horas que ya pasaron", () => {
    const now = Date.parse("2026-12-22T18:42:00.000Z") // 13:42 en Lima
    expect(upcoming(SLOTS, now).map((s) => s.startsAt.slice(11, 13))).toEqual(["20", "21", "22"])
  })

  it("dice las tres más cercanas a una hora que no figura, en orden de reloj", () => {
    const near = nearestSlots(SLOTS, "2026-12-22T19:15:00.000Z") // 14:15, no figura
    expect(near.map((s) => s.startsAt.slice(11, 13))).toEqual(["18", "20", "21"])
  })
})
