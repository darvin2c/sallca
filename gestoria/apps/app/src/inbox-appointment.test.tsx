// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AppointmentColumn, BookCard } from "./inbox-appointment"
import type { AppointmentDetail } from "./lib/appointments"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  act: vi.fn(),
  switchTo: vi.fn(),
  book: vi.fn(),
  permissions: ["sales.handle", "payments.confirm"] as string[],
}))

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: mocks.api,
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: {
      id: "s1",
      currency: "PEN",
      timeZone: "America/Lima",
      sells: "services",
      permissions: mocks.permissions,
    },
  }),
}))
vi.mock("./inbox-order", () => ({
  useChatOrder: () => ({
    order: { id: "o1", appointmentId: "a1" },
    detail: { isError: false },
    sheet: null,
  }),
}))
vi.mock("./order/drawer", () => ({ useOrderDrawer: () => ({ switchTo: mocks.switchTo }) }))
vi.mock("./agenda-actions", () => ({
  useAppointmentActions: () => ({ open: mocks.act, sheet: null }),
}))
vi.mock("./agenda-book", () => ({
  BookDrawer: (props: { open: boolean; initial?: unknown }) => {
    if (props.open) mocks.book(props.initial)
    return props.open ? <div role="dialog">Cajón de la cita</div> : null
  },
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children, ...rest }: { children?: ReactNode; to?: string }) => (
    <a href={rest.to}>{children}</a>
  ),
}))

afterEach(cleanup)
beforeEach(() => {
  mocks.act.mockReset()
  mocks.switchTo.mockReset()
  mocks.book.mockReset()
  mocks.permissions = ["sales.handle", "payments.confirm"]
  mocks.api.mockReset()
})

const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString()

function appointmentOf(over: Partial<AppointmentDetail> = {}): AppointmentDetail {
  return {
    id: "a1",
    orderId: "o1",
    number: "CR-0031",
    state: "scheduled",
    attendance: "pending",
    place: "local",
    startsAt: iso(-60_000),
    endsAt: iso(44 * 60_000),
    arrivedAt: null,
    cancelReason: null,
    cancelledBy: null,
    outsideHours: false,
    version: 1,
    staffUserId: "u1",
    staffName: "Camila Rojas",
    productId: "p1",
    serviceName: "Corte y brushing",
    durationMinutes: 45,
    orderState: "to_pay",
    customerId: "c1",
    customerName: "Valeria Soto",
    customerPhone: null,
    address: null,
    notes: null,
    conversationId: null,
    totalCents: 8000,
    advanceCents: 0,
    paymentName: null,
    paymentCollection: null,
    currency: "PEN",
    balance: { paid: false, pendingCents: 0, dueCents: 8000, confirmedCents: 0 },
    step: "to_pay",
    label: "Por cobrar",
    path: [
      { key: "to_pay", label: "Por cobrar", status: "current" },
      { key: "to_confirm", label: "Pago por confirmar", status: "todo" },
      { key: "paid", label: "Pagada", status: "todo" },
      { key: "delivered", label: "Atendida", status: "todo" },
    ],
    attendanceLabel: "Asistencia por confirmar",
    timeZone: "America/Lima",
    when: "lunes",
    ...over,
  }
}

function show(appointment: AppointmentDetail) {
  mocks.api.mockImplementation(async () => ({ appointment }))
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <AppointmentColumn orderId="o1" />
    </QueryClientProvider>,
  )
}

describe("la cita en la Bandeja", () => {
  it("pasada su hora dice «Te toca» con «Llegó», sus pasos y el pie", async () => {
    show(appointmentOf())
    expect(await screen.findByRole("region", { name: "Te toca" })).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Llegó" }))
    expect(mocks.act).toHaveBeenCalledWith("arrived", expect.objectContaining({ id: "a1" }))
    expect(screen.getByRole("list", { name: "Pasos de la cita" })).toBeTruthy()
    expect(screen.getByText("Ver en Agenda")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Cambiar la hora" }))
    expect(mocks.act).toHaveBeenCalledWith("move", expect.objectContaining({ id: "a1" }))
  })

  it("con un pago por confirmar, el botón abre el cajón del pedido", async () => {
    show(
      appointmentOf({
        balance: { paid: false, pendingCents: 4000, dueCents: 8000, confirmedCents: 0 },
      }),
    )
    await userEvent.click(await screen.findByRole("button", { name: "Confirmar el pago" }))
    expect(mocks.switchTo).toHaveBeenCalledWith("o1", "confirm")
  })

  it("el ⋯ ofrece «Cancelar cita» y «No vino» solo pasada la hora", async () => {
    const view = show(appointmentOf())
    await userEvent.click(await screen.findByRole("button", { name: /Más: la cita/ }))
    expect(await screen.findByRole("menuitem", { name: "Cancelar cita" })).toBeTruthy()
    await userEvent.click(screen.getByRole("menuitem", { name: "No vino" }))
    expect(mocks.act).toHaveBeenCalledWith("no_show", expect.objectContaining({ id: "a1" }))
    view.unmount()
    show(appointmentOf({ startsAt: iso(3 * 3_600_000), endsAt: iso(4 * 3_600_000) }))
    await userEvent.click(await screen.findByRole("button", { name: /Más: la cita/ }))
    expect(await screen.findByRole("menuitem", { name: "Cancelar cita" })).toBeTruthy()
    expect(screen.queryByRole("menuitem", { name: "No vino" })).toBeNull()
  })

  it("una cita de otro día sigue sola: sin botón de acción", async () => {
    show(appointmentOf({ startsAt: iso(30 * 3_600_000), endsAt: iso(31 * 3_600_000) }))
    expect(await screen.findByRole("region", { name: "Sigue solo" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Llegó" })).toBeNull()
  })

  it("los pasos son Cita · Pago · Llegada · Atención y ya llegó pasa a «Atendida»", async () => {
    show(appointmentOf({ arrivedAt: iso(-30_000) }))
    const steps = await screen.findByRole("list", { name: "Pasos de la cita" })
    expect(
      Array.from(steps.querySelectorAll("li")).map((li) =>
        li.textContent?.replace(/\W*(hecho|ahora|falta|no llegó)\W*$/i, ""),
      ),
    ).toHaveLength(4)
    expect(steps.textContent).toMatch(/Cita.*Pago.*Llegada.*Atención/)
    expect(screen.getByText("Ahora ·", { exact: false })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Llegó" })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Atendida" }))
    expect(mocks.act).toHaveBeenCalledWith("attended", expect.objectContaining({ id: "a1" }))
  })

  it("atendida con saldo, «Te toca» ofrece «Anotar un pago» del cajón del pedido", async () => {
    show(appointmentOf({ state: "attended", orderState: "delivered" }))
    expect(await screen.findByRole("region", { name: "Te toca" })).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Anotar un pago" }))
    expect(mocks.switchTo).toHaveBeenCalledWith("o1", "proof")
  })

  it("«Cambiar la hora» está solo en el pie, también con «No vino»", async () => {
    show(appointmentOf({ state: "no_show" }))
    await screen.findByRole("region", { name: "Te toca" })
    expect(screen.getAllByRole("button", { name: "Cambiar la hora" })).toHaveLength(1)
  })

  it("«Confirmar asistencia» está en el ⋯ solo antes de que llegue, y nunca dice «Falta S/ 0»", async () => {
    const view = show(
      appointmentOf({
        balance: { paid: false, pendingCents: 0, dueCents: 0, confirmedCents: 8000 },
      }),
    )
    await userEvent.click(await screen.findByRole("button", { name: /Más: la cita/ }))
    expect(await screen.findByRole("menuitem", { name: "Confirmar asistencia" })).toBeTruthy()
    expect(screen.queryByText(/Falta S\/ 0/)).toBeNull()
    expect(screen.queryByText("Falta cobrar")).toBeNull()
    view.unmount()
    show(appointmentOf({ arrivedAt: iso(-30_000) }))
    await userEvent.click(await screen.findByRole("button", { name: /Más: la cita/ }))
    expect(screen.queryByRole("menuitem", { name: "Confirmar asistencia" })).toBeNull()
  })
})

describe("la clienta sin cita", () => {
  it("«Agendar cita» abre el cajón con ella y su chat", async () => {
    render(<BookCard chat={{ id: "chat1", name: "Valeria Soto", customerId: "c1" }} />)
    await userEvent.click(screen.getByRole("button", { name: "Agendar cita" }))
    expect(mocks.book).toHaveBeenCalledWith({
      customer: { id: "c1", name: "Valeria Soto" },
      conversationId: "chat1",
    })
  })
})
