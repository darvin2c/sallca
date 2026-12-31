// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { type ComponentProps, useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { ShipFields, type ShipState } from "./sell-parts"

const { at, search } = vi.hoisted(() => ({ at: vi.fn(), search: vi.fn() }))
vi.mock("./stores", () => ({ useStoreContext: () => ({ store: { id: "s1" } }) }))
vi.mock("./address/app-field", async (real) => ({
  ...(await real<typeof import("./address/app-field")>()),
  storePlaces: () => ({ at, search }),
}))
afterEach(cleanup)

type Props = ComponentProps<typeof ShipFields>
const zones = ["Media", "Lejos"].map((name) => ({ name, priceCents: 1200 }))
const deliveries = [
  { id: "d1", name: "Reparto", type: "DeliveryModeOwnFleet", cost: "by_zone", zones },
  { id: "d2", name: "Recojo", type: "OnSitePickup", cost: "free", zones: [] },
] as unknown as Props["deliveries"]
const empty = { deliveryId: "", zone: "", address: "", pin: null, located: false } as ShipState

/** La entrega de «Vender», con lo que va quedando elegido. */
function show(start: Partial<ShipState> = {}) {
  let state = { ...empty, ...start }
  function Sale() {
    const [ship, setShip] = useState(state)
    state = ship
    return (
      <ShipFields
        deliveries={deliveries}
        delivery={deliveries.find((d) => d.id === ship.deliveryId)}
        state={ship}
        set={(change) => setShip((s) => ({ ...s, ...change }))}
        currency="PEN"
        fixedChannel
        location="https://www.google.com/maps?q=-12.21,-76.93"
        editing={false}
        quotedDeliveryCents={null}
        cashAtDoor={false}
      />
    )
  }
  render(<Sale />)
  return () => state
}

it("la ubicación que mandó por el chat ya sale puesta, con el reparto y su zona elegidos", async () => {
  at.mockResolvedValue({
    place: {
      point: [-76.93, -12.21],
      district: { code: "150142", name: "Villa El Salvador" },
      zones: { d1: "Lejos" },
      street: "Avenida Revolución",
    },
    message: null,
  })
  // Lo de su compra anterior no se queda: vale lo último que dio.
  const state = show({ address: "Jr. Junín 230, Lince" })
  await waitFor(() => expect(state().located).toBe(true))
  expect(state().address).toBe("Avenida Revolución ")
  expect(state()).toMatchObject({
    deliveryId: "d1",
    zone: "Lejos",
    pin: { point: [-76.93, -12.21], from: "gps" },
  })
  // Se pone una vez: elegir otra dirección después no la trae de vuelta.
  expect(at).toHaveBeenCalledTimes(1)
})

it("si no responde, la dirección se escribe igual", async () => {
  at.mockRejectedValue(new Error("sin red"))
  search.mockResolvedValue({ places: [] })
  const state = show()
  await userEvent.type(screen.getByRole("combobox", { name: "Dirección" }), "Jr. Junín 230")
  expect(state()).toMatchObject({ address: "Jr. Junín 230", located: false, deliveryId: "" })
})

it("cerrada con Escape, la flecha vuelve a abrir la lista", async () => {
  at.mockRejectedValue(new Error("sin red"))
  const street = "Jirón Junín"
  const place = { point: [-77.03, -12.05], district: null, zones: {}, kind: "street", street }
  search.mockResolvedValue({ places: [{ ...place, title: street, detail: "Lima", text: street }] })
  show()
  await userEvent.type(screen.getByRole("combobox", { name: "Dirección" }), "Junín")
  await screen.findByRole("option", { name: /Jirón Junín/ })
  await userEvent.keyboard("{Escape}")
  expect(screen.queryByRole("option")).toBeNull()
  await userEvent.keyboard("{ArrowDown}")
  expect(screen.getByRole("option", { name: /Jirón Junín/ })).toBeTruthy()
})

const surco = { point: [-76.99, -12.13], district: null, street: "Monterrey" }

it("si eligió otra forma de entrega antes de que respondiera, se respeta", async () => {
  let answer = (_: unknown) => {}
  at.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const state = show()
  await userEvent.click(screen.getByText("Recojo"))
  await act(async () => answer({ place: { ...surco, zones: { d1: "Media" } }, message: null }))
  expect(state()).toMatchObject({ deliveryId: "d2", address: "", pin: null, located: false })
})

it("donde el reparto no llega, no queda elegido", async () => {
  at.mockResolvedValue({ place: { ...surco, zones: { d1: null } }, message: null })
  const state = show()
  await waitFor(() => expect(state().located).toBe(true))
  expect(state()).toMatchObject({ deliveryId: "", zone: "" })
  await userEvent.click(screen.getByText("Reparto"))
  expect(screen.getByText(/no está en las zonas de «Reparto»/)).toBeTruthy()
})
