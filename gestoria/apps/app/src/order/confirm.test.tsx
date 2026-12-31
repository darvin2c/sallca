// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ApiError } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { ConfirmPayment } from "./confirm"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Lo que responde el servidor al confirmar: lo que cada prueba quiera. */
const confirm = vi.hoisted(() => ({ run: vi.fn() }))
/** La vista previa del servidor: lo que diría el aviso y si queda pagado. */
const preview = vi.hoisted(() => ({ data: undefined as unknown }))

vi.mock("../stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", permissions: ["payments.confirm"] },
    meId: "yo",
  }),
}))
vi.mock("../deliveries", () => ({
  useDeliveryAction: () => ({ mutateAsync: confirm.run, isPending: false }),
}))
vi.mock("./notice", () => ({
  useNoticePreview: () => ({ data: preview.data, isPlaceholderData: false }),
  NoticeField: ({
    field,
  }: {
    field: { state: { value: boolean }; handleChange: (on: boolean) => void }
  }) => (
    <input
      type="checkbox"
      aria-label="Que Sofi le avise"
      checked={field.state.value}
      onChange={(e) => field.handleChange(e.target.checked)}
    />
  ),
}))
// El cajón del pedido es de otra pantalla: aquí solo se necesita su forma de formulario.
vi.mock("./drawer", async () => {
  const React = await import("react")
  return {
    ORDER_KEY: "pedido",
    useInDrawer: () => ({ done: vi.fn(), setDirty: vi.fn(), back: null, buttons: null }),
    ActionForm: (props: {
      title: string
      children?: ReactNode
      onSubmit: (event: React.FormEvent) => void
      error?: string | null
      submitLabel: string
      secondaryAction?: { label: string; onClick: () => void }
    }) => (
      <form noValidate onSubmit={props.onSubmit} aria-label={props.title}>
        {props.children}
        {props.error ? <p role="alert">{props.error}</p> : null}
        {props.secondaryAction ? (
          <button type="button" onClick={props.secondaryAction.onClick}>
            {props.secondaryAction.label}
          </button>
        ) : null}
        <button type="submit">{props.submitLabel}</button>
      </form>
    ),
  }
})

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!window.ResizeObserver)
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.ResizeObserver
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  cleanup()
  confirm.run.mockReset()
  preview.data = undefined
})

const order = {
  id: "pedido-1",
  number: "CR-0147",
  customerName: "Lucía Quispe",
  currency: "PEN",
  totalCents: 10_000,
  state: "cancelled",
  flashExpired: true,
  flashOver: null,
  paymentCollection: "online",
  balance: { confirmedCents: 0, dueCents: 10_000, paid: false },
  payments: [
    {
      id: "pago-1",
      status: "to_confirm",
      kind: "proof",
      methodName: "Yape",
      amountCents: 10_000,
      overIfConfirmedCents: 0,
      holder: null,
      hasPhoto: false,
      createdByName: "Ana",
      repeated: [],
      check: null,
    },
  ],
} as unknown as OrderDetail

function show(shown: OrderDetail = order) {
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <ConfirmPayment order={shown} />
    </QueryClientProvider>,
  )
}

describe("Ver y confirmar un pago de algo que ya no queda", () => {
  it("dice qué ya no alcanza antes de confirmar, y nada si alcanza", () => {
    const paid = { ...order, state: "to_confirm", flashExpired: false } as OrderDetail
    show({ ...paid, soldOut: ["Mocasín negro 39"] })
    expect(screen.getByText(/Ya no alcanza el stock: Mocasín negro 39/)).toBeTruthy()
    cleanup()
    show({ ...paid, soldOut: [] })
    expect(screen.queryByText(/Ya no alcanza el stock/)).toBeNull()
  })

  it("solo dice que se le pregunta si el aviso sale, y no que el pedido sigue solo", async () => {
    const paid = {
      ...order,
      state: "to_confirm",
      flashExpired: false,
      soldOut: ["Mocasín negro 39"],
    } as OrderDetail
    // Mientras no se sabe si hay aviso, no se dice ni una cosa ni la otra.
    show(paid)
    expect(screen.queryByText(/se le pregunta|escríbele tú/)).toBeNull()
    cleanup()
    // El servidor no le avisa (un pago doble): se dice.
    preview.data = { text: null, rest: null, paid: true, pendingCents: 0 }
    show(paid)
    expect(screen.getByText(/A Lucía no le llega aviso: escríbele tú/)).toBeTruthy()
    cleanup()
    preview.data = { text: "Recibimos tu pago…", rest: null, paid: true, pendingCents: 0 }
    show(paid)
    expect(screen.getByText(/a Lucía se le pregunta/)).toBeTruthy()
    expect(screen.queryByText(/sigue solo/)).toBeNull()
    await userEvent.click(screen.getByRole("checkbox", { name: "Que Sofi le avise" }))
    expect(screen.queryByText(/se le pregunta/)).toBeNull()
    expect(screen.getByText(/A Lucía no le llega aviso: escríbele tú/)).toBeTruthy()
  })
})

describe("Ver y confirmar un pago de un pedido vencido", () => {
  it("«Devolver»: lo que el servidor rechaza se dice junto a los botones, no se pierde", async () => {
    confirm.run.mockRejectedValue(new ApiError(409, "STALE", "El pago ya lo revisó otra persona."))
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    show()
    await userEvent.click(screen.getByRole("button", { name: "Devolver" }))
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toBe("El pago ya lo revisó otra persona.")
    process.off("unhandledRejection", unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })

  it("«Devolver» no manda la aceptación del precio vencido", async () => {
    confirm.run.mockResolvedValue({
      order: { balance: { dueCents: 0, paid: false }, events: [] },
    })
    show()
    await userEvent.click(screen.getByRole("button", { name: "Devolver" }))
    await waitFor(() => expect(confirm.run).toHaveBeenCalledTimes(1))
    const body = confirm.run.mock.calls[0]?.[0].body
    expect(body.acceptExpired).toBeUndefined()
  })

  it("«Aceptarlo a ese precio» sí lo manda", async () => {
    confirm.run.mockResolvedValue({
      order: { balance: { dueCents: 0, paid: false }, events: [] },
    })
    show()
    await userEvent.click(screen.getByRole("button", { name: /Aceptarlo a ese precio/ }))
    await waitFor(() => expect(confirm.run).toHaveBeenCalledTimes(1))
    expect(confirm.run.mock.calls[0]?.[0].body.acceptExpired).toBe(true)
  })
})
