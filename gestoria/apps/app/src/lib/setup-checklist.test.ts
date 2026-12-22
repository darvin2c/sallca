import { describe, expect, it } from "vitest"
import type { SetupFacts, SetupStepRow } from "./home"
import { setupItems } from "./setup-checklist"

const STEPS = (done: Partial<Record<SetupStepRow["step"], boolean>>): SetupStepRow[] =>
  (["catalog", "payments", "deliveries", "chats", "sofi"] as const).map((step) => ({
    step,
    state: done[step] ? "hecho" : "falta",
    skippable: step === "sofi",
    sells: true,
  }))

const FACTS: SetupFacts = {
  country: "PE",
  sells: "products",
  schedule: "no_hours",
  productsWithStock: 0,
  payments: [],
  chargesOrders: false,
  deliveries: [],
  chats: false,
  lostChats: [],
  sofi: "off",
  triedSofi: false,
  members: 1,
  invitations: 0,
}

const titles = (steps: SetupStepRow[], facts: SetupFacts) =>
  setupItems(steps, facts).map((item) => item.title)

describe("«Lo que falta para vender» según lo que vende la tienda", () => {
  it("con productos queda como siempre: catálogo con stock y cómo entregas", () => {
    expect(titles(STEPS({}), FACTS)).toEqual([
      "Tu catálogo con stock",
      "Cómo te pagan",
      "Cómo entregas",
      "Conecta un chat",
      "Enciende a Sofi",
    ])
  })

  it("con servicios: su catálogo y el horario de atención en vez de las entregas", () => {
    const facts: SetupFacts = { ...FACTS, sells: "services" }
    expect(titles(STEPS({}), facts)).toEqual([
      "Tu catálogo de servicios",
      "Cómo te pagan",
      "Horario de atención",
      "Conecta un chat",
      "Enciende a Sofi",
    ])
    const schedule = setupItems(STEPS({}), facts).find((item) => item.id === "deliveries")
    expect(schedule?.action.path).toBe("/settings/schedule")
    expect(schedule?.activePaths).toEqual(["/settings/schedule"])
  })

  it("dice qué falta del horario: el del local o quién atiende", () => {
    const at = (schedule: SetupFacts["schedule"]) =>
      setupItems(STEPS({}), { ...FACTS, sells: "services", schedule }).find(
        (item) => item.id === "deliveries",
      )
    expect(at("no_hours")?.detail).toMatch(/Cuándo atiende el local/)
    expect(at("no_staff")?.detail).toMatch(/nadie atiende todavía/)
    expect(at("no_staff")?.action.label).toBe("Elegir quién atiende")
  })

  it("hecho, cuenta cuántos servicios hay a la venta", () => {
    const items = setupItems(STEPS({ catalog: true, deliveries: true }), {
      ...FACTS,
      sells: "services",
      schedule: "ready",
      productsWithStock: 3,
    })
    expect(items.find((i) => i.id === "catalog")?.detail).toBe("3 servicios a la venta")
    expect(items.find((i) => i.id === "deliveries")?.detail).toMatch(/horario/)
  })
})
