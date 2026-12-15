import { describe, expect, it } from "vitest"
import { liveStateOf } from "./dispatch-couriers"
import type { Delivery } from "./lib/dispatch"

const d = (step: Delivery["step"]) => ({ step }) as Delivery
const state = (steps: Delivery["step"][], done: number) =>
  liveStateOf({ deliveries: steps.map(d), done }, undefined, true, "America/Lima", "PE").main

describe("el estado de un repartidor sin su app", () => {
  it("«Todavía no sale» solo si nada suyo salió", () => {
    expect(state(["preparing", "to_ship", "preparing"], 0)).toBe("Todavía no sale")
  })
  it("con una entrega en camino, está en camino", () => {
    expect(state(["on_the_way", "preparing", "to_ship"], 0)).toBe("En camino")
  })
  it("con entregas hechas o una que vuelve, ya salió", () => {
    expect(state(["delivered", "delivered", "preparing", "returning"], 2)).toBe("Ya salió")
    expect(state(["returning", "preparing"], 0)).toBe("Ya salió")
  })
  it("sin entregas pendientes, ya entregó todo", () => {
    expect(state(["delivered", "picked_up"], 2)).toBe("Ya entregó todo")
    expect(state([], 0)).toBe("Sin entregas")
  })
})
