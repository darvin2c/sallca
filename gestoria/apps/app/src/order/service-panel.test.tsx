// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { OrderDetail } from "../lib/orders"
import { Balance, Cart } from "./parts"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

vi.mock("../stores", () => ({
  useStoreContext: () => ({
    store: {
      id: "s1",
      currency: "PEN",
      timeZone: "America/Lima",
      permissions: ["payments.confirm"],
    },
  }),
}))
vi.mock("../parts", async (original) => ({
  ...(await original<typeof import("../parts")>()),
  Photo: () => null,
}))

afterEach(cleanup)

function orderOf(over: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: "o1",
    number: "CR-0031",
    state: "to_pay",
    currency: "PEN",
    totalCents: 8000,
    deliveryCents: 500,
    deliveryListCents: 500,
    deliveryName: "Delivery",
    deliveryZone: "Miraflores",
    deliveryFreeByPolicy: false,
    exchangeOf: null,
    exchangeFeeCents: 0,
    discountCents: 0,
    giftCents: 0,
    marginUsedCents: 0,
    returnCreditCents: 0,
    keptCents: 0,
    priceExpiresAt: null,
    tax: null,
    returns: [],
    charges: [],
    change: null,
    refunds: [],
    payments: [],
    paymentName: "Efectivo",
    paymentCollection: "on_delivery",
    lines: [
      {
        id: "l1",
        productName: "Corte y brushing",
        variantName: "Única",
        quantity: 1,
        unitCents: 8000,
        gift: false,
        promotionName: null,
        photoId: null,
      },
    ],
    balance: {
      dueCents: 8000,
      pendingCents: 0,
      confirmedCents: 0,
      overCents: 0,
      paid: false,
      refundedCents: 0,
    },
    ...over,
  } as unknown as OrderDetail
}

const noop = () => {}
const balance = (order: OrderDetail) => (
  <Balance order={order} onUndo={noop} onWaive={noop} onRefund={noop} />
)

describe("el panel de la venta de un servicio", () => {
  it("el servicio no lleva envío ni carrito", () => {
    render(<Cart order={orderOf({ service: true })} />)
    expect(screen.getByText("El servicio")).toBeTruthy()
    expect(screen.getByText("Corte y brushing")).toBeTruthy()
    expect(screen.queryByText(/Envío/)).toBeNull()
    expect(screen.queryByText("El carrito")).toBeNull()
  })

  it("el cobro habla de servicio: en el local, sin «entregar» ni cargos del viaje", () => {
    render(balance(orderOf({ service: true })))
    expect(screen.getByText("El cobro y los pagos")).toBeTruthy()
    expect(screen.getByText(/En el local/)).toBeTruthy()
    expect(screen.queryByText(/Al recibir/)).toBeNull()
    expect(screen.queryByText(/se entrega/)).toBeNull()
  })

  it("lo que falta cobrar de un adelanto sigue a la vista", () => {
    const order = orderOf({
      service: true,
      paymentCollection: "proof",
      balance: {
        dueCents: 4000,
        pendingCents: 0,
        confirmedCents: 4000,
        overCents: 0,
        paid: false,
        refundedCents: 0,
      } as OrderDetail["balance"],
    })
    render(balance(order))
    expect(screen.getAllByText(/Falta/).length).toBeGreaterThan(0)
    expect(screen.getAllByText(/S\/\s?40/).length).toBeGreaterThan(0)
  })

  it("un pedido de productos no cambia", () => {
    render(
      <>
        <Cart order={orderOf()} />
        {balance(orderOf())}
      </>,
    )
    expect(screen.getByText("El carrito")).toBeTruthy()
    expect(screen.getByText(/Envío/)).toBeTruthy()
    expect(screen.getByText("El saldo y los pagos")).toBeTruthy()
    expect(screen.getAllByText(/Al recibir/).length).toBeGreaterThan(0)
  })
})
