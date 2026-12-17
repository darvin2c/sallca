import { describe, expect, it } from "vitest"
import type { OrderDetail } from "../lib/orders"
import { correctionsOf, menuCorrectionsOf } from "./corrections"

const all = () => true

/** Un pedido por empacar, con reparto propio y sin pagos: lo que el ⋯ mira para ofrecer. */
function orderOf(over: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: "o1",
    number: "CR-0049",
    state: "to_ship",
    step: "preparing",
    test: false,
    deliveryType: "DeliveryModeOwnFleet",
    exchangeOf: null,
    returnable: [],
    courierId: "c1",
    courierName: "Kevin Ramos",
    packedAt: null,
    agency: null,
    payments: [],
    balance: { dueCents: 13900, confirmedCents: 0, pendingCents: 0, overCents: 0 },
    linkConnected: false,
    issuesInvoices: false,
    invoice: null,
    refunds: [],
    moneyIn: false,
    cardInDoubt: null,
    channel: "whatsapp",
    createdAt: "2026-12-15T14:00:00Z",
    ...over,
  } as unknown as OrderDetail
}

const actions = (order: OrderDetail, task: Parameters<typeof menuCorrectionsOf>[1] = null) =>
  menuCorrectionsOf(correctionsOf(order, all, "America/Lima"), task).map((c) => c.action)

describe("el ⋯ de «Te toca» ofrece solo lo que tiene sentido en cada paso", () => {
  it("un pedido que no se entregó y vuelve: sin Empacar, Salió ni Cobrar y entregar, y sin repetir «Cambiar el día»", () => {
    const back = orderOf({ step: "returning" })
    const full = correctionsOf(back, all, "America/Lima").map((c) => c.action)
    for (const absurd of ["pack", "shipped", "delivered", "not_delivered", "notify", "courier"])
      expect(full).not.toContain(absurd)
    // «Cambiar el día» sigue en las correcciones (la página y el cajón lo usan), pero no en el ⋯.
    expect(full).toContain("reschedule")
    const menu = actions(back, "reschedule")
    expect(menu).not.toContain("reschedule")
    // Anular y anotar el pago siguen; «Cambiar el pedido» ya está en el pie.
    expect(menu).toEqual(["proof", "cancel"])
    expect(menu).not.toContain("change")
  })

  it("un pedido por empacar: Empacar es su botón; el ⋯ deja «Cambiar el día» (que elige repartidor), el pago y anular", () => {
    const toPack = orderOf()
    expect(actions(toPack, "pack")).toEqual(["reschedule", "proof", "cancel"])
    // Sin botón de «Te toca» (lo ve quien no empaca), Empacar sí está en el ⋯.
    expect(actions(toPack, null)).toContain("pack")
    for (const absurd of ["shipped", "delivered", "notify", "not_delivered"])
      expect(actions(toPack, null)).not.toContain(absurd)
  })

  it("empacado y listo para salir: Salió, Cobrar y entregar y Avisarle aparecen", () => {
    const packed = orderOf({ packedAt: "2026-12-15T15:00:00Z", step: "to_ship" })
    expect(actions(packed, "shipped")).toEqual([
      "reschedule",
      "delivered",
      "notify",
      "proof",
      "cancel",
    ])
  })

  it("en camino: entregar, no se entregó y avisar; ya no se empaca ni sale", () => {
    const onTheWay = orderOf({ state: "on_the_way", step: "on_the_way" })
    const menu = actions(onTheWay, null)
    expect(menu).toEqual(
      expect.arrayContaining(["courier", "delivered", "not_delivered", "notify"]),
    )
    for (const absurd of ["pack", "shipped", "reschedule"]) expect(menu).not.toContain(absurd)
  })

  it("por pagar: sin nada de reparto en mano, con el enlace, anotar el pago y anular", () => {
    const toPay = orderOf({ state: "to_pay", step: "to_pay", linkConnected: true })
    expect(actions(toPay, "confirm")).toEqual(["reschedule", "link", "proof", "cancel"])
  })

  it("«Cambiar el pedido» nunca va en el ⋯ (está en el pie), pero sigue en las correcciones", () => {
    const toPack = orderOf()
    expect(correctionsOf(toPack, all, "America/Lima").map((c) => c.action)).toContain("change")
    expect(actions(toPack, null)).not.toContain("change")
  })
})
