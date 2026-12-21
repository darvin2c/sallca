// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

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
      sells: "services",
      permissions: ["sales.handle", "settings", "team.view", "catalog.view"],
    },
  }),
  StoreHeader: ({ title }: { title: string }) => (
    <header>
      <h1>{title}</h1>
    </header>
  ),
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a href="/x">{children}</a>,
}))

import { SchedulePage } from "./schedule-settings"
import { ServicesCatalogPage } from "./services"

/** Las respuestas, con la forma que de verdad manda `apps/api/src/app.ts`, no la que se esperaría. */
const real = {
  schedule: {
    sells: "services",
    timeZone: "America/Lima",
    staffChoice: "client",
    payTiming: "at_store",
    advancePercent: null,
    openingHours: { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "19:00" },
    holidays: [{ day: "2026-12-25", name: "Navidad" }],
    members: [
      {
        userId: "u1",
        name: "Camila Ríos",
        role: "owner",
        attends: true,
        workHours: [{ days: [1, 2, 3], opens: 540, closes: 1080 }],
      },
    ],
  },
  blocks: {
    blocks: [
      {
        id: "b1",
        staffUserId: null,
        startsAt: "2026-12-22T18:00:00.000Z",
        endsAt: "2026-12-22T19:00:00.000Z",
        reason: "Almuerzo",
      },
    ],
  },
  services: {
    services: [
      {
        id: "p1",
        name: "Corte de cabello",
        description: "",
        category: null,
        status: null,
        listPriceCents: 4000,
        durationMinutes: 45,
        places: ["local"],
        updatedAt: "2026-12-20T00:00:00.000Z",
        staff: ["u1"],
      },
    ],
  },
  catalog: {
    products: [
      {
        id: "p1",
        kind: "service",
        name: "Corte de cabello",
        category: null,
        state: "in_stock",
        listPriceCents: 4000,
        durationMinutes: 45,
      },
    ],
  },
}

function renderPage(page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(<QueryClientProvider client={client}>{page}</QueryClientProvider>)
}

beforeEach(() => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path.includes("/schedule/blocks")) return real.blocks
    if (path.endsWith("/schedule")) return real.schedule
    if (path.endsWith("/services")) return real.services
    if (path.endsWith("/catalog")) return real.catalog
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
afterEach(cleanup)

describe("pantallas de servicios con la forma real de la API", () => {
  it("Horario de atención abre con los bloqueos que manda el servidor ({ blocks })", async () => {
    renderPage(<SchedulePage />)
    expect(await screen.findByText(/Almuerzo/)).toBeTruthy()
    expect(screen.queryByText(/No se pudo abrir/)).toBeNull()
  })

  it("el catálogo dice quién atiende, dónde y «Disponible»", async () => {
    renderPage(<ServicesCatalogPage />)
    await waitFor(() => expect(screen.getAllByText("Camila Ríos").length).toBeGreaterThan(0))
    expect(screen.getAllByText("En el local").length).toBeGreaterThan(0)
    expect(screen.getAllByText(/Disponible/).length).toBeGreaterThan(0)
    expect(screen.queryByText("Se agenda")).toBeNull()
  })
})
