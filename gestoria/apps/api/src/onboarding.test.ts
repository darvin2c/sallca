/**
 * «Lo que falta» (ADR 0260), sin base: cada paso se marca solo si funciona hoy, se salta solo lo que
 * no aplica a toda tienda y la lista queda lista cuando no falta ninguno. Leer lo guardado se prueba
 * con la base en `setup-list.test.ts`.
 */
import { describe, expect, it } from "vitest"
import {
  CHATS_READY,
  type SetupFacts,
  SKIPPABLE_STEPS,
  setupFinished,
  setupSteps,
} from "./onboarding.js"

/** Una tienda recién creada: solo sus datos (el país lo elige al crearla). */
const NEW: SetupFacts = {
  country: "PE",
  sells: "products",
  schedule: "no_hours",
  productsWithStock: 0,
  payments: [],
  chargesOrders: false,
  deliveries: [],
  chats: null,
  lostChats: [],
  sofi: "off",
  triedSofi: false,
  members: 1,
  invitations: 0,
}

const stateOf = (facts: SetupFacts, skipped: Parameters<typeof setupSteps>[1] = []) =>
  Object.fromEntries(setupSteps(facts, skipped).map((s) => [s.step, s.state]))

describe("cómo va cada paso", () => {
  it("una tienda recién creada: sus datos hechos, lo demás falta y los chats, muy pronto", () => {
    expect(stateOf(NEW)).toEqual({
      details: "hecho",
      catalog: "falta",
      payments: "falta",
      deliveries: "falta",
      chats: "pronto",
      sofi: "falta",
      team: "falta",
    })
    expect(setupFinished(setupSteps(NEW, []))).toBe(false)
  })

  it("cada paso se marca con lo que ya está guardado, nunca a mano", () => {
    const facts: SetupFacts = {
      ...NEW,
      country: null,
      productsWithStock: 18,
      payments: ["Yape", "Plin"],
      chargesOrders: true,
      deliveries: ["Reparto en Lima"],
      sofi: "on",
      invitations: 1,
    }
    expect(stateOf(facts)).toMatchObject({
      details: "falta",
      catalog: "hecho",
      payments: "hecho",
      deliveries: "hecho",
      sofi: "hecho",
      // Invitó a alguien: aunque todavía no acepta, el paso está hecho.
      team: "hecho",
    })
  })

  it("con servicios, «Cómo entregas» es el horario de atención: hecho con horario del local y alguien que atiende", () => {
    const services: SetupFacts = { ...NEW, sells: "services", chargesOrders: true }
    expect(stateOf(services).deliveries).toBe("falta")
    // Una entrega encendida no cuenta: en servicios no hay entregas.
    expect(stateOf({ ...services, deliveries: ["Recojo"] }).deliveries).toBe("falta")
    expect(stateOf({ ...services, schedule: "no_staff" }).deliveries).toBe("falta")
    expect(stateOf({ ...services, schedule: "ready" }).deliveries).toBe("hecho")
    // Con productos, el horario no marca nada.
    expect(stateOf({ ...NEW, schedule: "ready" }).deliveries).toBe("falta")
    // La lista de servicios lleva los mismos cinco pasos.
    expect(
      setupSteps(services, [])
        .filter((s) => s.sells)
        .map((s) => s.step),
    ).toEqual(["catalog", "payments", "deliveries", "chats", "sofi"])
  })

  it("el equipo queda hecho con alguien más, aunque no haya invitaciones", () => {
    expect(stateOf({ ...NEW, members: 2 }).team).toBe("hecho")
  })

  it("se salta lo que no aplica a toda tienda; lo que toda tienda necesita, no", () => {
    expect(SKIPPABLE_STEPS).toEqual(["sofi", "team"])
    const states = stateOf(NEW, ["team", "sofi", "payments"])
    expect(states).toMatchObject({ team: "saltado", sofi: "saltado", payments: "falta" })
    // Hecho manda sobre saltado: si después invita a alguien, está hecho.
    expect(stateOf({ ...NEW, members: 3 }, ["team"]).team).toBe("hecho")
  })

  it("tener algo guardado no basta: tiene que funcionar", () => {
    // Solo efectivo y ningún lugar que acepte pago al recibir: un pedido no tiene cómo pagarse.
    expect(stateOf({ ...NEW, payments: ["Efectivo"], chargesOrders: false }).payments).toBe("falta")
    // Haberla probado no es tenerla atendiendo, y detenida por el plan tampoco atiende.
    expect(stateOf({ ...NEW, triedSofi: true }).sofi).toBe("falta")
    expect(stateOf({ ...NEW, sofi: "stopped" }).sofi).toBe("falta")
    // Encenderla manda sobre «No la uso».
    expect(stateOf({ ...NEW, sofi: "on" }, ["sofi"]).sofi).toBe("hecho")
  })

  it("los datos de la tienda van en la lista solo si de verdad faltan", () => {
    const sells = (facts: SetupFacts) =>
      setupSteps(facts, [])
        .filter((s) => s.sells)
        .map((s) => s.step)
    expect(sells(NEW)).toEqual(["catalog", "payments", "deliveries", "chats", "sofi"])
    expect(sells({ ...NEW, country: null })[0]).toBe("details")
  })

  it("con todo hecho o saltado queda lista; los chats, mientras no se pueden conectar, no cuentan", () => {
    // Sin «Conectar con Facebook» en el servidor, los chats no se ofrecen (`configureChats`).
    expect(CHATS_READY).toBe(false)
    const ready: SetupFacts = {
      ...NEW,
      productsWithStock: 2,
      payments: ["Yape"],
      chargesOrders: true,
      deliveries: ["Recojo en tienda"],
    }
    expect(setupFinished(setupSteps(ready, []))).toBe(false)
    expect(setupFinished(setupSteps(ready, ["sofi", "team"]))).toBe(true)
    // Invitar al equipo no frena la venta: sin él, la lista también queda lista.
    expect(setupSteps(ready, []).find((s) => s.step === "team")?.sells).toBe(false)
    expect(setupFinished(setupSteps(ready, ["sofi"]))).toBe(true)
    // Con los chats ya conectables y sin conectar, falta ese paso.
    expect(setupFinished(setupSteps({ ...ready, chats: false }, ["sofi", "team"]))).toBe(false)
    expect(setupFinished(setupSteps({ ...ready, chats: true }, ["sofi", "team"]))).toBe(true)
  })
})
