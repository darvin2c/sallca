// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Agenda, Appointment } from "./lib/appointments"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  navigate: vi.fn(),
  search: {} as Record<string, unknown>,
}))

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: mocks.api,
}))
vi.mock("./lib/fill-height", () => ({ fillHeight: () => undefined }))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: {
      id: "s1",
      currency: "PEN",
      timeZone: "America/Lima",
      sells: "services",
      permissions: ["sales.handle", "payments.confirm", "settings"],
    },
  }),
  StoreHeader: ({
    title,
    primary,
    secondary,
  }: {
    title: string
    primary?: { label: string }
    secondary?: { label: string }
  }) => (
    <header>
      <h1>{title}</h1>
      <button type="button">{primary?.label}</button>
      <button type="button">{secondary?.label}</button>
    </header>
  ),
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
}))

import { AgendaPage } from "./agenda"

const appointment = (over: Partial<Appointment>): Appointment =>
  ({
    id: "a1",
    orderId: "o1",
    number: "0001",
    state: "scheduled",
    attendance: "pending",
    place: "local",
    startsAt: "2026-12-21T15:00:00.000Z",
    endsAt: "2026-12-21T15:45:00.000Z",
    arrivedAt: null,
    customerName: "Diego Flores",
    serviceName: "Corte",
    staffUserId: "u1",
    staffName: "Camila Ríos",
    outsideHours: false,
    version: 1,
    step: "to_pay",
    label: "Por cobrar",
    attendanceLabel: "Asistencia por confirmar",
    balance: { paid: false, pendingCents: 0, dueCents: 4000, confirmedCents: 0 },
    path: [],
    orderState: "to_pay",
    totalCents: 4000,
    currency: "PEN",
    ...over,
  }) as Appointment

const agenda: Agenda = {
  timeZone: "America/Lima",
  today: "2026-12-21",
  from: "2026-12-21",
  to: "2026-12-27",
  view: "week",
  openingHours: [{ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }],
  staff: [
    { userId: "u1", name: "Camila Ríos", workHours: null },
    { userId: "u2", name: "Lucía Paz", workHours: null },
  ],
  appointments: [
    appointment({}),
    appointment({
      id: "a2",
      customerName: "Carla Mendoza",
      staffUserId: "u2",
      staffName: "Lucía Paz",
      startsAt: "2026-12-21T21:00:00.000Z",
      endsAt: "2026-12-21T21:45:00.000Z",
    }),
  ],
  blocks: [],
  holidays: [{ day: "2026-12-25", name: "Navidad" }],
}

function renderAgenda() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <AgendaPage />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(new Date("2026-12-21T15:30:00.000Z"))
  mocks.search = { day: "2026-12-21" }
  mocks.api.mockImplementation(async (path: string) => {
    if (path.includes("/agenda?")) return agenda
    throw new Error(`sin ruta: ${path}`)
  })
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
  Element.prototype.getAnimations ??= () => []
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe("la Agenda de una tienda de servicios", () => {
  it("pide la semana de la tienda y pinta las citas de cada persona que atiende", async () => {
    renderAgenda()
    await waitFor(() => expect(screen.getByRole("button", { name: /Diego Flores/ })).toBeTruthy())
    expect(mocks.api).toHaveBeenCalledWith("/api/stores/s1/agenda?day=2026-12-21&view=week")
    expect(screen.getByRole("button", { name: /Carla Mendoza/ })).toBeTruthy()
    // Sus columnas: una por persona que atiende.
    expect(screen.getAllByText("Camila Ríos").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Lucía Paz").length).toBeGreaterThan(0)
  })

  it("ofrece Día, Semana y Lista, agendar y Horarios", async () => {
    renderAgenda()
    await waitFor(() => expect(screen.getByRole("button", { name: /Diego Flores/ })).toBeTruthy())
    expect(screen.getByRole("button", { name: "Agendar cita" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Horarios" })).toBeTruthy()
    for (const view of ["Día", "Semana", "Lista"])
      expect(screen.getAllByText(view).length).toBeGreaterThan(0)
  })

  it("la tira de la semana dice cuántas citas hay y marca el feriado", async () => {
    renderAgenda()
    await waitFor(() => expect(screen.getByRole("button", { name: /Diego Flores/ })).toBeTruthy())
    expect(screen.getByRole("button", { name: /Lunes 21 de diciembre, hoy, 2 citas/ })).toBeTruthy()
    expect(
      screen.getByRole("button", { name: /Viernes 25 de diciembre, feriado: Navidad/ }),
    ).toBeTruthy()
    // Sábado y domingo no se atienden: no están en la tira.
    expect(screen.queryByRole("button", { name: /Sábado 26/ })).toBeNull()
  })

  it("la Lista agrupa las citas por día con su botón", async () => {
    mocks.search = { day: "2026-12-21", view: "list" }
    renderAgenda()
    await waitFor(() => expect(screen.getByText("Diego Flores")).toBeTruthy())
    expect(screen.getByText("Carla Mendoza")).toBeTruthy()
    // Pasó la hora de la cita de Diego (10:00, ahora 10:30): le toca anotar su llegada.
    expect(screen.getByRole("button", { name: /^Llegó/ })).toBeTruthy()
  })
})
