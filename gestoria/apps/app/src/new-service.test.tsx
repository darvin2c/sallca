// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { StrictMode } from "react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({ api: vi.fn(), search: {} as { draft?: string } }))
vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: mocks.api,
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: {
      id: "s1",
      name: "Aura",
      currency: "PEN",
      timeZone: "America/Lima",
      link: null,
      brandColor: null,
      permissions: ["settings"],
    },
  }),
  StoreHeader: ({ subtitle, primary }: Record<string, any>) => (
    <header>
      {subtitle}
      <button type="button" onClick={primary?.onClick}>
        {primary?.label}
      </button>
    </header>
  ),
}))
vi.mock("./services", async (original) => ({
  ...(await original<typeof import("./services")>()),
  // El cajón, reducido a lo que entrega: todo junto, al cerrarlo.
  ServiceDrawer: ({ onSave }: { onSave: (v: object) => void }) => (
    <button
      type="button"
      onClick={() => onSave({ name: "Corte", price: "40", duration: "45", description: "" })}
    >
      Listo
    </button>
  ),
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  useNavigate: () => vi.fn(),
  useSearch: () => mocks.search,
  Link: ({ children }: { children: React.ReactNode }) => <a href="/x">{children}</a>,
}))

import { NewServicePage } from "./new-service"

const show = () =>
  render(
    <StrictMode>
      <QueryClientProvider client={new QueryClient()}>
        <NewServicePage />
      </QueryClientProvider>
    </StrictMode>,
  )
const calls = (method: string, part: string) =>
  mocks.api.mock.calls.filter(([path, o]) => path.includes(part) && o?.method === method)

beforeEach(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  mocks.api.mockReset()
  mocks.search = {}
})
afterEach(cleanup)

it("guarda al cerrar el cajón, reintenta en el mismo borrador y lo cierra al crear", async () => {
  let fails = 1
  mocks.api.mockImplementation(async (path: string, o?: { method?: string }) => {
    if (path.endsWith("/product-drafts")) return { loadId: "l1", itemId: "i1" }
    if (o?.method === "PATCH" && fails-- > 0) throw new Error("sin conexión")
    return { id: "p1" }
  })
  show()
  screen.getAllByRole("button", { name: /Completar/ })[0]!.click()
  ;(await screen.findByRole("button", { name: "Listo" })).click()
  ;(await screen.findByRole("button", { name: "Reintentar" })).click()
  await screen.findByText("Borrador guardado")
  // Un corte no abre otro borrador.
  expect(calls("POST", "/product-drafts")).toHaveLength(1)
  screen.getByRole("button", { name: "Crear servicio" }).click()
  await waitFor(() => expect(calls("POST", "/services")).toHaveLength(1))
  expect(calls("POST", "/services")[0]![1].body).toMatchObject({ name: "Corte", draftId: "l1" })
})

it("sigue un borrador guardado, y si ya no está lo dice con salida", async () => {
  mocks.search = { draft: "l1" }
  const service = { durationMinutes: 75, staff: [], places: ["home"] }
  const item = { id: "i1", name: "Pedicure", description: "", listPriceCents: 5500 }
  mocks.api.mockResolvedValue({
    load: { state: "open" },
    items: [{ ...item, draft: { service } }],
  })
  show()
  expect((await screen.findAllByText("Pedicure")).length).toBeGreaterThan(0)
  expect(screen.getByText("A domicilio")).toBeTruthy()
  expect(calls("PATCH", "")).toHaveLength(0)
  cleanup()
  mocks.api.mockResolvedValue({ load: { state: "created" }, items: [] })
  show()
  expect(await screen.findByText("Empezar uno nuevo")).toBeTruthy()
})
