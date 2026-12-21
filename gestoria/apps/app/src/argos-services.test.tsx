// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { RulesTab } from "./argos"
import type { ArgosAction, ArgosView } from "./lib/argos"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

vi.mock("./stores", () => ({
  useStoreContext: () => ({ store: { id: "s1", timeZone: "America/Lima", permissions: [] } }),
}))
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children, ...rest }: { children?: ReactNode; to?: string }) => (
    <a href={rest.to}>{children}</a>
  ),
}))

afterEach(cleanup)

const TITLES: Partial<Record<ArgosAction, string>> = {
  cart: "Carrito sin pagar",
  win_back: "Recuperar en riesgo",
  wake_up: "Despertar a las dormidas",
  rebook: "Ofrecer otra hora a quien no vino",
}

function viewOf(actions: ArgosAction[], over: Partial<ArgosView> = {}): ArgosView {
  const modes = Object.fromEntries(
    ["cart", "win_back", "wake_up", "rebook"].map((a) => [
      a,
      a === "rebook" ? "permission" : "auto",
    ]),
  )
  return {
    currency: "PEN",
    today: "2026-12-21",
    weekOf: "2026-12-21",
    inHours: true,
    canDecide: true,
    did: [],
    waiting: [],
    plan: actions.map((action) => ({ action, count: 2 })),
    actions,
    campaigns: actions.map((action) => ({ action, title: TITLES[action] ?? action })),
    rules: {
      modes,
      weekCap: 2,
      monthCap: 6,
      hours: { fromHour: 10, untilHour: 19, days: [1, 2, 3, 4, 5, 6] },
      saved: true,
    },
    sofiTasks: {
      sofiOn: true,
      thanks: true,
      restock: true,
      reminders: true,
      canChange: true,
    },
    ...over,
  } as unknown as ArgosView
}

function renderRules(view: ArgosView) {
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <RulesTab view={view} />
    </QueryClientProvider>,
  )
}

describe("Argos en una tienda de servicios", () => {
  it("solo muestra las campañas que manda la API: «Ofrecer otra hora» pidiendo permiso", () => {
    renderRules(viewOf(["rebook"]))
    expect(screen.getAllByText("Ofrecer otra hora a quien no vino").length).toBeGreaterThan(0)
    expect(screen.getAllByText("Te pide permiso").length).toBeGreaterThan(0)
    expect(screen.queryByText("Carrito sin pagar")).toBeNull()
    expect(screen.queryByText("Despertar a las dormidas")).toBeNull()
  })

  it("lo que Sofi hace incluye los recordatorios de la cita, y no lo de productos", () => {
    renderRules(viewOf(["rebook"]))
    expect(screen.getByText("Recordar su cita a la clienta")).toBeTruthy()
    expect(screen.getByText("24 h y 3 h antes de la hora.")).toBeTruthy()
    expect(screen.queryByText("Recordar el pago a quien no pagó")).toBeNull()
    expect(screen.queryByText(/Agradecer y preguntar/)).toBeNull()
  })

  it("una tienda de productos no cambia: sus campañas y lo de después de la venta", () => {
    renderRules(viewOf(["cart", "win_back", "wake_up"]))
    expect(screen.getAllByText("Carrito sin pagar").length).toBeGreaterThan(0)
    expect(screen.getByText("Recordar el pago a quien no pagó")).toBeTruthy()
    expect(screen.getByText(/Agradecer y preguntar/)).toBeTruthy()
    expect(screen.queryByText("Recordar su cita a la clienta")).toBeNull()
    expect(screen.queryByText("Ofrecer otra hora a quien no vino")).toBeNull()
  })
})
