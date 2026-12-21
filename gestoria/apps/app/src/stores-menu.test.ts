import { describe, expect, it } from "vitest"
import type { MyStore } from "./lib/api"
import { storeSections } from "./stores"

const owner = [
  "sales.handle",
  "deliveries",
  "payments.confirm",
  "settings",
  "cash",
  "reports.view",
  "argos.decide",
]

const store = (sells: MyStore["sells"]): MyStore =>
  ({
    id: "s-1",
    name: "Tienda",
    sells,
    role: "owner",
    permissions: owner,
  }) as MyStore

const labels = (entries: ReturnType<typeof storeSections>) =>
  entries.flatMap((entry) => ("label" in entry ? [entry.label] : []))

const to = (entries: ReturnType<typeof storeSections>, label: string) =>
  entries.find((entry) => "to" in entry && entry.label === label)

describe("el menú según lo que vende la tienda", () => {
  it("una tienda de productos queda como siempre", () => {
    const menu = storeSections(store("products"), 2, 0)
    expect(labels(menu).slice(0, 5)).toEqual(["Bandeja", "Vender", "Pedidos", "Entregas", "Clientes"])
    expect(to(menu, "Entregas")).toMatchObject({ badge: 2, to: "/s/s-1/dispatch" })
    expect(labels(menu)).not.toContain("Agenda")
    expect(labels(menu)).not.toContain("Ventas")
  })

  it("una de servicios tiene Ventas y Agenda, sin Vender ni Entregas", () => {
    const menu = storeSections(store("services"), 3, 0)
    expect(labels(menu).slice(0, 4)).toEqual(["Bandeja", "Ventas", "Agenda", "Clientes"])
    expect(labels(menu)).not.toContain("Vender")
    expect(labels(menu)).not.toContain("Entregas")
    expect(labels(menu)).not.toContain("Pedidos")
    // «Ventas» es la lista de siempre; «Agenda» tiene su dirección.
    expect(to(menu, "Ventas")).toMatchObject({ to: "/s/s-1/orders" })
    expect(to(menu, "Agenda")).toMatchObject({ to: "/s/s-1/agenda" })
  })

  it("quien solo mira (soporte) no ve ni Ventas ni Agenda", () => {
    const menu = storeSections({ ...store("services"), permissions: ["catalog"] }, 0, 0)
    expect(labels(menu)).not.toContain("Ventas")
    expect(labels(menu)).not.toContain("Agenda")
  })

  it("la barra de abajo del celular toma las cuatro primeras: en servicios, con la Agenda", () => {
    const four = (menu: ReturnType<typeof storeSections>) =>
      menu.filter((entry) => "to" in entry).slice(0, 4).map((entry) => entry.label)
    expect(four(storeSections(store("services"), 0, 0))).toEqual([
      "Bandeja",
      "Ventas",
      "Agenda",
      "Clientes",
    ])
    expect(four(storeSections(store("products"), 0, 0))).toEqual([
      "Bandeja",
      "Vender",
      "Pedidos",
      "Entregas",
    ])
  })
})
