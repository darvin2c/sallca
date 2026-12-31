// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, expect, it, vi } from "vitest"
import { AddressInput } from "./app-field"
import { type AddressApi, useAddress } from "./field"
import type { Written } from "./pin"

vi.mock("./locate", () => ({ locate: async () => ({ point: [-76.99, -12.11], accuracy: 12 }) }))
afterEach(cleanup)

const surco = { code: "150140", name: "Santiago de Surco" }
const place = { point: [-76.99, -12.11] as [number, number], district: surco, zones: {} }
const api: AddressApi = {
  search: async () => ({ places: [] }),
  at: async () => ({ place: { ...place, street: null }, message: null }),
}

function Field() {
  const [written, onChange] = useState<Written>({ text: "", pin: null })
  const address = useAddress({ api, written, onChange, where: "web", canMap: true })
  return (
    <>
      <AddressInput address={address} value={written.text} aria-label="Dirección" />
      <button type="button" onClick={() => void address.fromHere()}>
        Usar mi ubicación
      </button>
      <output>{written.pin?.district?.name}</output>
    </>
  )
}

it("«Usar mi ubicación» vuelve al campo sin abrir la lista encima del mapa", async () => {
  render(<Field />)
  const input = screen.getByRole("combobox", { name: "Dirección" })
  await userEvent.type(input, "Av. Caminos del Inca 1250")
  expect(screen.getByRole("option", { name: /Lo marco yo/ })).toBeTruthy()
  await userEvent.click(screen.getByRole("button", { name: "Usar mi ubicación" }))
  await waitFor(() => expect(screen.getByRole("status").textContent).toBe(surco.name))
  await waitFor(() => expect(document.activeElement).toBe(input))
  expect(screen.queryByRole("option")).toBeNull()
})
