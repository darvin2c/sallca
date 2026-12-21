import { describe, expect, it } from "vitest"
import { correctionsOf } from "../order/corrections"
import { salesNoun } from "../orders"
import { serviceSteps, stepLabel } from "./order-steps"
import {
  appointmentParts,
  appointmentText,
  type OrderDetail,
  SERVICE_VIEWS,
  VIEWS,
  viewsOf,
} from "./orders"

/** Ventas de una tienda de servicios: pestañas, columna «Cita», pasos y lo que se puede corregir. */
const TZ = "America/Lima"
// 2026-12-21 10:30 en Lima (UTC-5).
const now = new Date("2026-12-21T15:30:00Z")

describe("la lista de Ventas", () => {
  it("una tienda de servicios tiene sus pestañas; la de productos, las de siempre", () => {
    expect(viewsOf(true).map((v) => v.label)).toEqual([
      "Abiertas",
      "Por cobrar",
      "Pago por confirmar",
      "Atendidas",
      "Anuladas",
      "Todas",
    ])
    expect(viewsOf(false)).toBe(VIEWS)
    expect(SERVICE_VIEWS.map((v) => v.value)).toEqual([
      "open",
      "to_pay",
      "to_confirm",
      "delivered",
      "cancelled",
      "all",
    ])
  })

  it("se llama «Ventas» solo en servicios", () => {
    expect(salesNoun(true).title).toBe("Ventas")
    expect(salesNoun(false).title).toBe("Pedidos")
  })

  it("la columna «Cita» dice el día, la hora y quién atiende", () => {
    const order = {
      appointment: {
        id: "a",
        state: "scheduled" as const,
        attendance: "pending" as const,
        startsAt: "2026-12-21T20:00:00Z",
        endsAt: "2026-12-21T20:45:00Z",
        place: "store",
        staffUserId: "u",
        staffName: "Camila",
      },
    }
    expect(appointmentParts(order, TZ, now)).toEqual(["hoy 15:00", "Camila"])
    expect(appointmentText(order, TZ, now)).toBe("hoy 15:00 · con Camila")
    expect(appointmentParts({ appointment: null }, TZ, now)).toEqual(["Sin cita", null])
  })
})

describe("los pasos de una venta de servicio", () => {
  it("usan las palabras de servicios", () => {
    expect(stepLabel("paid", true)).toBe("Pagada")
    expect(stepLabel("delivered", true)).toBe("Atendida")
    expect(stepLabel("paid")).toBe("Pagado")
  })

  it("marcan lo hecho, lo de ahora y lo que falta, sin empacar ni entregar", () => {
    expect(serviceSteps("to_confirm").map((s) => [s.label, s.status])).toEqual([
      ["Por cobrar", "done"],
      ["Pago por confirmar", "current"],
      ["Pagada", "todo"],
      ["Atendida", "todo"],
    ])
    const cancelled = serviceSteps("cancelled")
    expect(cancelled.at(-1)).toMatchObject({ label: "Anulada", status: "current" })
    expect(cancelled.slice(0, 4).every((s) => s.status === "skipped")).toBe(true)
  })
})

describe("las correcciones de una venta de servicio", () => {
  it("no ofrecen nada de entregar ni de empacar", () => {
    const order = {
      service: true,
      state: "to_pay",
      step: "to_pay",
      packedAt: null,
      deliveryType: "OnSitePickup",
      exchangeOf: null,
      channel: "whatsapp",
      linkConnected: true,
      balance: { dueCents: 5000 },
      cardInDoubt: null,
      issuesInvoices: false,
      invoice: null,
      refunds: [],
      returnable: [],
      moneyIn: false,
    } as unknown as OrderDetail
    const actions = correctionsOf(order, () => true, TZ).map((c) => c.action)
    expect(actions).toEqual(["link", "proof"])
  })
})
