// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { CancelDrawer } from "./agenda-actions"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ api: vi.fn() }))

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
      permissions: ["payments.confirm"],
    },
  }),
}))
vi.mock("./deliveries", async (original) => ({
  ...(await original<typeof import("./deliveries")>()),
  useDeliveryOptions: () => ({ couriers: [], payments: [], slots: [], isPending: false }),
}))

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)
beforeEach(() => mocks.api.mockReset())

const appointment = {
  id: "a1",
  customerName: "Valeria Soto",
  serviceName: "Corte y brushing",
  startsAt: "2026-12-22T15:00:00Z",
  currency: "PEN",
}

function renderCancel(preview: Record<string, unknown>) {
  mocks.api.mockImplementation(async (url: string) =>
    String(url).endsWith("/cancel/preview") ? preview : { appointment },
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <CancelDrawer id="a1" onClose={() => {}} onDone={() => {}} />
    </QueryClientProvider>,
  )
}

describe("«Cancelar cita» muestra qué pasa con el dinero antes de confirmar", () => {
  it("pide la vista previa y dice lo pagado, lo que se queda la tienda y lo que falta devolver", async () => {
    renderCancel({
      paidCents: 4000,
      keptCents: 1000,
      ruleKeptCents: 1000,
      refundCents: 3000,
      refundingCents: 0,
      rule: null,
      notice: "Tu cita fue cancelada.",
    })
    expect(await screen.findByText("Pagó")).toBeTruthy()
    expect(screen.getByText("Por tu regla del adelanto te quedas")).toBeTruthy()
    expect(screen.getByText("Falta devolver")).toBeTruthy()
    expect(screen.getByText(/S\/\s?30/)).toBeTruthy()
    // La casilla sigue ahí aunque se marque (usa lo que dice la regla, no lo que queda).
    expect(screen.getByText("Devolverle todo esta vez")).toBeTruthy()
    expect(mocks.api).toHaveBeenCalledWith(
      "/api/stores/s1/appointments/a1/cancel/preview",
      expect.objectContaining({ method: "POST" }),
    )
  })

  it("sin dinero pagado no muestra cuentas", async () => {
    renderCancel({
      paidCents: 0,
      keptCents: 0,
      ruleKeptCents: 0,
      refundCents: 0,
      refundingCents: 0,
      rule: null,
      notice: "",
    })
    await waitFor(() => expect(screen.getByText("Motivo")).toBeTruthy())
    expect(screen.queryByText("Pagó")).toBeNull()
  })
})
