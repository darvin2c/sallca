// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { type ComponentProps, useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { ShipFields, type ShipState } from "./sell-parts"

const at = vi.hoisted(() => vi.fn())
vi.mock("./stores", () => ({ useStoreContext: () => ({ store: { id: "s1" } }) }))
vi.mock("./address/app-field", async (real) => ({
  ...(await real<typeof import("./address/app-field")>()),
  storePlaces: () => ({ at, search: vi.fn(async () => ({ places: [] })) }),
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

it("la ubicación que mandó por el chat ya sale puesta, con su zona al elegir el reparto", async () => {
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
  await userEvent.click(screen.getByText("Reparto"))
  expect(state()).toMatchObject({ zone: "Lejos", pin: { point: [-76.93, -12.21], from: "gps" } })
  // Se pone una vez: elegir otra dirección después no la trae de vuelta.
  expect(at).toHaveBeenCalledTimes(1)
})

it("si no responde, la dirección se escribe igual", async () => {
  at.mockRejectedValue(new Error("sin red"))
  const state = show()
  await userEvent.type(screen.getByRole("combobox", { name: "Dirección" }), "Jr. Junín 230")
  expect(state()).toMatchObject({ address: "Jr. Junín 230", located: false })
})
