import { describe, expect, it } from "vitest"
import { noticeText } from "./orders.js"

describe("avisos a la clienta de una venta de servicio", () => {
  const cita = { code: "SA-0107", totalCents: 4000, kind: "service" }
  it("al cancelar dice «cita» y «venta», nunca «Tu pedido … fue anulado»", () => {
    const text = noticeText(cita, "PEN", "cancelled")
    expect(text).toBe("Tu cita (venta SA-0107) fue cancelada. Si es un error, escríbenos.")
    expect(text).not.toMatch(/pedido|anulado/i)
  })
  it("el pago confirmado no promete que «salga» nada", () => {
    expect(noticeText(cita, "PEN", "payment_confirmed")).not.toMatch(/pedido|salga/i)
  })
  it("un pedido de productos dice lo de siempre", () => {
    expect(noticeText({ code: "0007", totalCents: 100, kind: "product" }, "PEN", "cancelled")).toBe(
      "Tu pedido 0007 fue anulado. Si es un error, escríbenos.",
    )
  })
})
