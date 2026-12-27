// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Chat } from "./inbox-chat"
import { CustomerPanel } from "./inbox-side"
import type { CustomerDetail } from "./lib/customers"
import type { Balance, OrderDetail } from "./lib/orders"
import type { ConversationView } from "./lib/sofi"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  open: vi.fn(),
  review: vi.fn(),
  orders: {} as Record<string, unknown>,
  customer: null as unknown,
  permissions: [] as string[],
}))

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: mocks.api,
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "s1", currency: "PEN", timeZone: "America/Lima", permissions: mocks.permissions },
  }),
}))
vi.mock("./order/drawer", async (original) => ({
  ...(await original<typeof import("./order/drawer")>()),
  useOrderDrawer: () => ({ open: mocks.open }),
}))
vi.mock("./deliveries", async (original) => ({
  ...(await original<typeof import("./deliveries")>()),
  useDeliveryOptions: () => ({ couriers: [], payments: [], slots: [], isPending: false }),
  useDeliveryAction: () => ({ mutate: mocks.review, isPending: false, isError: false }),
}))
vi.mock("./customer-sections", async (original) => ({
  ...(await original<typeof import("./customer-sections")>()),
  useCustomerSheets: () => ({
    edit: vi.fn(),
    newOrder: vi.fn(),
    order: vi.fn(),
    compare: vi.fn(),
    pick: vi.fn(),
    separate: vi.fn(),
    sheets: null,
  }),
}))
vi.mock("./parts", async (original) => ({
  ...(await original<typeof import("./parts")>()),
  ReceiptImage: () => <img alt="Captura del pago" src="data:," />,
  ReceiptCheckNote: () => null,
}))

afterEach(cleanup)
beforeEach(() => {
  mocks.open.mockReset()
  mocks.review.mockReset()
  mocks.permissions = ["sales.handle", "payments.confirm", "deliveries"]
  mocks.api.mockReset()
  mocks.api.mockImplementation(async (url: string) => {
    if (url.includes("/customers/c1")) return { customer: mocks.customer }
    const id = url.split("/orders/")[1]
    if (id && mocks.orders[id]) return { order: mocks.orders[id] }
    throw new Error(`sin respuesta para ${url}`)
  })
})

const balance: Balance = {
  dueCents: 12000,
  pendingCents: 0,
  confirmedCents: 0,
  overCents: 0,
  paid: false,
  refundedCents: 0,
}

function orderOf(over: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: "o1",
    number: "CR-0012",
    state: "to_pay",
    test: false,
    currency: "PEN",
    customerName: "Rocío Salas",
    flashExpired: false,
    paymentCollection: "upfront",
    deliveryType: "DeliveryModeOwnFleet",
    totalCents: 12000,
    exchangeOf: null,
    returnable: [],
    courierId: null,
    courierName: null,
    lines: [],
    payments: [],
    balance,
    refunds: [],
    ...over,
  } as unknown as OrderDetail
}

const capture = {
  id: "p1",
  status: "to_confirm",
  createdAt: "2026-12-11T14:00:00Z",
  amountCents: 12000,
  methodName: "Yape",
  operation: "00123456",
  hasPhoto: true,
  overIfConfirmedCents: 0,
  holder: null,
}

function summaryOf(order: OrderDetail): ConversationView["orders"][number] {
  return {
    id: order.id,
    number: order.number,
    state: order.state,
    paymentCollection: order.paymentCollection,
    totalCents: order.totalCents,
    currency: "PEN",
    test: false,
    balance: order.balance,
  } as unknown as ConversationView["orders"][number]
}

function customerOf(over: Partial<CustomerDetail> = {}): CustomerDetail {
  return {
    id: "c1",
    name: "Rocío Salas",
    phone: null,
    phones: ["+51 900 000 001"],
    channels: [],
    since: "2026-10-01T10:00:00Z",
    note: "",
    purchases: 0,
    dueCents: 0,
    dueOnDelivery: false,
    orders: [],
    addresses: [],
    members: [],
    history: [],
    repeat: null,
    similar: [],
    ...over,
  } as unknown as CustomerDetail
}

const chat = (over: Partial<Chat> = {}): Chat =>
  ({
    id: "chat-1",
    channel: "instagram",
    name: "Rocío Salas",
    customerId: "c1",
    explicitlyLinked: false,
    lastCustomerAt: null,
    ...over,
  }) as Chat

function renderPanel(orders: OrderDetail[], chatOver: Partial<Chat> = {}) {
  mocks.orders = Object.fromEntries(orders.map((o) => [o.id, o]))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const element = (c: Chat) => (
    <QueryClientProvider client={client}>
      <CustomerPanel
        chat={c}
        orders={orders.map(summaryOf)}
        base="/api/stores/s1"
        busy={false}
        onUnlink={() => {}}
        linked={() => {}}
      />
    </QueryClientProvider>
  )
  const view = render(element(chat(chatOver)))
  return { ...view, again: (c: Chat) => view.rerender(element(c)) }
}

describe("el panel de la clienta: una lista de ítems que se abren en el mismo panel", () => {
  it("sin avatar ni nombre repetidos; con lo que es, los ítems con su resumen y los botones de abajo", async () => {
    mocks.customer = customerOf({
      purchases: 3,
      dueCents: 0,
      orders: [
        {
          id: "o9",
          number: "CR-0009",
          state: "delivered",
          paymentCollection: "upfront",
          totalCents: 45000,
          currency: "PEN",
          balance: { ...balance, dueCents: 0 },
          createdAt: "2026-11-01T10:00:00Z",
        },
      ] as unknown as CustomerDetail["orders"],
      addresses: [{ address: "Av. Primavera 123", deliveryName: "Casa", zone: "Surco" }],
      computed: {
        segment: "frequent",
        why: "compra cada 20 días",
        ordersCount: 3,
        totalCents: 45000,
        categories: [["zapatillas", 3]],
        measures: [],
      } as unknown as CustomerDetail["computed"],
      profile: {
        measureLabel: "Talla",
        facts: { measure: { value: "38" } },
        consent: { state: "yes", quote: null, at: null, channel: null },
        channels: [],
        canCorrect: true,
      } as unknown as CustomerDetail["profile"],
    })
    renderPanel([])
    expect(await screen.findByText(/clienta desde/)).toBeTruthy()
    // El nombre y el canal ya están arriba del chat: no se repiten aquí.
    expect(screen.queryByRole("heading", { name: "Rocío Salas" })).toBeNull()
    expect(screen.getByText("Frecuente")).toBeTruthy()
    expect(screen.getByText(/clienta desde/)).toBeTruthy()
    for (const title of [
      "Pedidos",
      "Lo que sabemos",
      "Lo que Argos sabe y calcula",
      "Todas sus compras",
      "Cuándo se le puede escribir",
    ])
      expect(screen.getByRole("button", { name: new RegExp(title) })).toBeTruthy()
    expect(screen.getByRole("button", { name: /Lo que sabemos/ }).textContent).toContain(
      "Talla 38 · zapatillas · Av. Primavera 123",
    )
    expect(screen.getByRole("button", { name: /Todas sus compras/ }).textContent).toContain(
      "3 compras",
    )
    expect(screen.getByRole("button", { name: /Pedidos/ }).textContent).toContain(
      "Ninguno en curso · no debe nada",
    )
    expect(screen.getByRole("button", { name: "Vender" })).toBeTruthy()
  })

  it("tocar un ítem lo abre en el mismo panel y «Volver» regresa a la lista con el foco en el ítem", async () => {
    mocks.customer = customerOf()
    renderPanel([])
    await screen.findByText(/clienta desde/)
    await userEvent.click(screen.getByRole("button", { name: /Pedidos/ }))
    const title = screen.getByRole("heading", { name: "Pedidos" })
    expect(document.activeElement).toBe(title)
    // Anotar o repetir un pedido solo va en la lista de inicio.
    expect(screen.queryByRole("button", { name: "Vender" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Repetir el último" })).toBeNull()
    expect(screen.queryByRole("button", { name: /Lo que sabemos/ })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Volver" }))
    const item = screen.getByRole("button", { name: /Pedidos/ })
    expect(document.activeElement).toBe(item)
    expect(screen.getByRole("button", { name: "Vender" })).toBeTruthy()
  })

  it("«Lo que sabemos» abre su contenido de siempre, sin acordeones", async () => {
    mocks.customer = customerOf({ note: "Prefiere Shalom." })
    renderPanel([])
    await screen.findByText(/clienta desde/)
    await userEvent.click(screen.getByRole("button", { name: /Lo que sabemos/ }))
    expect(screen.getByRole("heading", { name: "Lo que sabemos" })).toBeTruthy()
    expect(screen.getByText("Prefiere Shalom.")).toBeTruthy()
    expect(screen.getByRole("button", { name: "Editar" })).toBeTruthy()
  })

  it("la venta de una cita «No vino» lo dice, salvo que haya un pago por confirmar", async () => {
    const sale = (id: string, over: Partial<Balance>) => ({
      id,
      number: id,
      step: "to_confirm",
      noShow: true,
      totalCents: 12000,
      currency: "PEN",
      balance: { ...balance, dueCents: 12000, ...over },
      createdAt: "2026-11-01T10:00:00Z",
    })
    mocks.customer = customerOf({
      purchases: 2,
      orders: [
        sale("CR-1", { pendingCents: 0 }),
        sale("CR-2", { dueCents: 8000, pendingCents: 4000 }),
      ] as unknown as CustomerDetail["orders"],
    })
    renderPanel([])
    await screen.findByText(/clienta desde/)
    await userEvent.click(screen.getByRole("button", { name: /Todas sus compras/ }))
    expect(screen.getByText("CR-1").closest("li")?.textContent).toContain("No vino")
    expect(screen.getByText("CR-2").closest("li")?.textContent).toContain("Pago por confirmar")
  })

  it("al cambiar de chat el panel vuelve a la lista", async () => {
    mocks.customer = customerOf()
    const { again } = renderPanel([])
    await screen.findByText(/clienta desde/)
    await userEvent.click(screen.getByRole("button", { name: /Pedidos/ }))
    expect(screen.getByRole("button", { name: "Volver" })).toBeTruthy()
    again(chat({ id: "chat-2" }))
    expect(await screen.findByText(/clienta desde/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Volver" })).toBeNull()
  })

  it("sin ficha: el vínculo, «Ahora» y sus pedidos, sin acciones de la ficha", async () => {
    renderPanel([orderOf()], { customerId: null })
    expect(await screen.findByText("Sin ficha vinculada todavía")).toBeTruthy()
    expect(screen.getByText("Vincular con su ficha")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Vender" })).toBeNull()
  })
})

describe("«Ahora»: lo mismo que «Te toca» del pedido, con su mismo botón", () => {
  it("una captura por confirmar: «Confirmar el pago» abre la misma ventana del pedido", async () => {
    mocks.customer = customerOf()
    renderPanel([
      orderOf({
        state: "to_confirm",
        balance: { ...balance, dueCents: 0, pendingCents: 12000 },
        payments: [capture] as OrderDetail["payments"],
        toDo: {
          kind: "payment",
          when: "today",
          orderId: "o1",
          paymentId: "p1",
          customer: "Rocío Salas",
          method: "Yape",
          amountCents: 12000,
          totalCents: 12000,
          confirmedCents: 0,
          late: false,
          atDoor: null,
          byLink: false,
          expired: false,
        },
      } as unknown as Partial<OrderDetail>),
    ])
    await screen.findByText(/clienta desde/)
    const now = await screen.findByRole("region", { name: "Ahora" })
    expect(now.textContent?.replace(/\s/g, " ")).toContain("Pedido CR-0012 · S/ 120")
    await userEvent.click(within(now).getByRole("button", { name: "Confirmar el pago" }))
    expect(mocks.open).toHaveBeenCalledWith("o1", "confirm", { payment: "p1" })
  })

  it("sin nada que le toque a quien mira, no hay «Ahora»", async () => {
    mocks.customer = customerOf()
    renderPanel([
      orderOf({
        state: "delivered",
        balance: { ...balance, dueCents: 0, confirmedCents: 12000, paid: true },
      }),
    ])
    await screen.findByText(/clienta desde/)
    expect(screen.queryByRole("region", { name: "Ahora" })).toBeNull()
  })
})
