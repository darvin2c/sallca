import { describe, expect, it, vi } from "vitest"
import { geoapifyFinder, numberIn } from "./address-finder.js"
import { sampleFinder } from "./address-finder-sample.js"
import { deliveryPriceOf } from "./delivery.js"
import type { LngLat } from "./geo/geo.js"
import {
  placeAt,
  placeAtInput,
  placeFactsOf,
  placeSearchInput,
  type ShopPlaces,
  searchPlaces,
} from "./places.js"

const SURCO: LngLat = [-76.9925, -12.1308]
const MIRAFLORES: LngLat = [-77.0297, -12.1211]
const PLAZA_LIMA: LngLat = [-77.0301, -12.0464]

type Result = Record<string, unknown>
function answering(results: Result[], status = 200) {
  const calls: URL[] = []
  const fetcher = (async (input: string | URL | Request) => {
    calls.push(new URL(String(input)))
    return new Response(JSON.stringify({ results }), { status })
  }) as typeof fetch
  return { calls, fetcher }
}
const at = ([lon, lat]: LngLat, more: Result): Result => ({ lon, lat, ...more })
const near = { point: PLAZA_LIMA, country: "pe" }

describe("el número que escribió la persona", () => {
  it.each([
    ["Av. Caminos del Inca 1250", "Avenida Caminos del Inca", "1250"],
    ["av caminos del inca 1250, dpto 302, Surco", "Avenida Caminos del Inca", "1250, dpto 302"],
    ["Av. 28 de Julio 345", "Avenida 28 de Julio", "345"],
    ["Av. 28 de Julio", "Avenida 28 de Julio", ""],
    ["Jr. Gamarra #650-A", "Jirón Gamarra", "650-A"],
    ["Los Pinos Mz. B Lt. 12, Surco", "Calle Los Pinos", "Mz. B Lt. 12"],
    ["Los Pinos Manzana B Lote 12", "Calle Los Pinos", "Manzana B Lote 12"],
    ["Los Pinos MzB Lt12", "Calle Los Pinos", "MzB Lt12"],
    ["Los Pinos B-12", "Calle Los Pinos", "B-12"],
    ["Carretera Central km 12.5", "Carretera Central", "km 12.5"],
    ["Jr. Gamarra", "Jirón Gamarra", ""],
  ])("%s → «%s» + «%s»", (text, street, number) => {
    expect(numberIn(text, street)).toBe(number)
  })
})

describe("el buscador de direcciones", () => {
  it("distingue la puerta, la calle y solo el distrito, y no pierde el número escrito", async () => {
    const { fetcher, calls } = answering([
      at(SURCO, { street: "Avenida Caminos del Inca", result_type: "street" }),
      at(SURCO, { street: "Jirón Monterrey", housenumber: "170", result_type: "building" }),
      at(SURCO, {
        name: "Centro Comercial Caminos",
        street: "Monterrey",
        housenumber: "170",
        result_type: "amenity",
      }),
      at(SURCO, { city: "Santiago de Surco", result_type: "city" }),
      { street: "Sin punto" },
    ])
    const found = await geoapifyFinder("clave", { fetcher }).search(
      "Av. Caminos del Inca 1250",
      near,
    )
    expect(found!.map((f) => [f.kind, f.name, f.street, f.number])).toEqual([
      ["street", null, "Avenida Caminos del Inca", "1250"],
      ["door", null, "Jirón Monterrey", "170"],
      ["door", "Centro Comercial Caminos", "Monterrey", "170"],
      ["area", null, "Santiago de Surco", ""],
    ])
    expect(calls[0]!.searchParams.get("filter")).toBe("countrycode:pe")
    // Nunca el punto exacto de la tienda.
    expect(calls[0]!.searchParams.get("bias")).toBe("proximity:-77.03,-12.05")
  })

  it("lo repetido no gasta otra vez y pasado el tope del día deja de buscar hasta el siguiente", async () => {
    let now = 10 * 86_400_000
    const { fetcher, calls } = answering([])
    const finder = geoapifyFinder("clave", { fetcher, now: () => now, dailyCredits: 2 })
    expect(await finder.search("uno", near)).toEqual([])
    expect(await finder.search("uno", near)).toEqual([])
    expect(await finder.search("dos", near)).toEqual([])
    expect(calls).toHaveLength(2)
    expect(await finder.search("tres", near)).toBeNull()
    expect(await finder.search("uno", near)).toEqual([])
    now += 86_400_000
    expect(await finder.search("tres", near)).toEqual([])
  })

  it("si falla, no se cae ni deja la dirección o la clave en el registro", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const down = geoapifyFinder("clave-secreta", { fetcher: answering([], 500).fetcher })
    expect(await down.search("Jr. Gamarra 650", near)).toBeNull()
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/clave-secreta|Gamarra/)
    const cut = geoapifyFinder("clave", {
      fetcher: (async () => {
        throw new Error("sin red")
      }) as typeof fetch,
    })
    expect(await cut.streetAt(SURCO)).toBeNull()
    warn.mockRestore()
  })

  it("la calle de un punto sale sin número, y ninguna si la más cercana está lejos", async () => {
    const street = (distance: number) =>
      geoapifyFinder("clave", {
        fetcher: answering([
          at(SURCO, { street: "Avenida Caminos del Inca", housenumber: "1248", distance }),
        ]).fetcher,
      }).streetAt(SURCO)
    expect(await street(12)).toBe("Avenida Caminos del Inca")
    expect(await street(400)).toBeNull()
  })
})

type Zone = ShopPlaces["methods"][number]["zones"][number]
const zone = (z: Partial<Zone>) => z as Zone

const shop: ShopPlaces = {
  origin: PLAZA_LIMA,
  methods: [
    {
      id: "distritos",
      cost: "by_zone",
      zones: [zone({ name: "Media", priceCents: 1200, districts: ["150140"] })],
    },
    {
      id: "anillos",
      cost: "by_zone",
      zones: [
        zone({ name: "Hasta 5 km", priceCents: 800, maxKm: 5 }),
        zone({ name: "Hasta 12 km", priceCents: 1500, maxKm: 12 }),
      ],
    },
    { id: "nombres", cost: "by_zone", zones: [zone({ name: "Cerca", priceCents: 700 })] },
    { id: "fijo", cost: "fixed", zones: [] },
  ],
}

describe("lo que gestorIA dice de un lugar", () => {
  it("dos locales de la misma cuadra dan la misma zona en todas partes, y el precio la sigue", () => {
    const rings = shop.methods.filter((m) => m.id === "anillos")
    const [lng, lat] = [-77.03, -12.045]
    const zonesFrom = (origin: [number, number]) =>
      // Pasos de unos 20 m a cada lado del borde de los 5 km.
      Array.from({ length: 60 }, (_, i) => {
        const point: [number, number] = [lng + 0.0405 + i * 0.0002, lat]
        const zone = placeFactsOf({ origin, methods: rings }, point).zones.anillos
        const price = deliveryPriceOf(rings[0] as never, { zone: null, point, origin })
        expect(price.ok && price.zone?.name).toBe(zone)
        return zone
      })
    const here = zonesFrom([lng, lat])
    expect(new Set(here)).toEqual(new Set(["Hasta 5 km", "Hasta 12 km"]))
    expect(zonesFrom([lng + 0.002, lat - 0.002])).toEqual(here)
  })

  it("el distrito sale de nuestras formas y la zona, de la regla del precio", async () => {
    // El buscador dice otro distrito: no se usa.
    const { fetcher } = answering([
      at(SURCO, { street: "Avenida Caminos del Inca", city: "Miraflores", result_type: "street" }),
      at(SURCO, { city: "Santiago de Surco", result_type: "city" }),
    ])
    const { places } = await searchPlaces(
      geoapifyFinder("clave", { fetcher }),
      shop,
      "Caminos del Inca 1250",
    )
    expect(places[0]).toMatchObject({
      title: "Avenida Caminos del Inca",
      detail: "Santiago de Surco · solo la calle",
      text: "Avenida Caminos del Inca 1250",
      kind: "street",
      district: { code: "150140", name: "Santiago de Surco" },
      // Las zonas que solo tienen nombre y el precio único no las decide el lugar.
      zones: { distritos: "Media", anillos: "Hasta 12 km" },
    })
    expect(places[1]).toMatchObject({ title: "Santiago de Surco", detail: "Distrito", text: "" })
  })

  it("una avenida larga sale una vez por distrito, no una por tramo", async () => {
    const { places } = await searchPlaces(sampleFinder(), shop, "Av. Caminos del Inca 1250")
    expect(places.map((p) => [p.title, p.detail])).toEqual([
      ["Avenida Caminos del Inca", "Santiago de Surco · solo la calle"],
      ["Centro Comercial Caminos del Inca", "Monterrey 170, Santiago de Surco"],
    ])
    expect(places[0]?.text).toBe("Avenida Caminos del Inca 1250")
  })

  it("donde la tienda no llega, la zona es null", async () => {
    const { place } = await placeAt(null, shop, { point: MIRAFLORES })
    expect(place).toMatchObject({
      district: { name: "Miraflores" },
      street: null,
      zones: { distritos: null, anillos: "Hasta 12 km" },
    })
    const far = await placeAt(null, shop, { link: "https://www.google.com/maps?q=-16.4,-71.53" })
    expect(far.place!.zones).toEqual({ distritos: null, anillos: null })
  })

  it("«Lo marco yo» empieza en una plaza, nunca en el punto de la tienda", async () => {
    const home: ShopPlaces = { ...shop, origin: [-77.011, -12.099] }
    const start = await placeAt(null, home, { start: null })
    expect(start.place!.point).not.toEqual(home.origin)
    const chosen = await placeAt(null, home, { start: "150140" })
    expect(chosen.place!.district?.code).toBe("150140")
  })

  it("los distritos son nuestros: salen sin buscador, primero los de la provincia de la tienda", async () => {
    const titles = async (text: string) =>
      (await searchPlaces(null, shop, text)).places.map((p) => [p.title, p.detail])
    expect(await titles("surco")).toContainEqual(["Santiago de Surco", "Distrito"])
    expect((await titles("Miraflores"))[0]).toEqual(["Miraflores", "Distrito"])
    for (const text of ["Miraflores Arequipa", "Miraflores, Arequipa"])
      expect(await titles(text)).toContainEqual(["Miraflores", "Distrito · Arequipa"])
    expect((await titles("Mz. B Lt. 12, Villa El Salvador"))[0]![0]).toBe("Villa El Salvador")
    expect(await titles("Jr. Gamarra 650")).toEqual([])
  })

  it("un distrito de otra provincia que no nombró va después de las calles de aquí", async () => {
    const titles = async (text: string) =>
      (
        await searchPlaces(sampleFinder(), { ...shop, origin: [-77.0121, -12.0651] }, text)
      ).places.map((p) => p.title)
    const found = await titles("primavera")
    expect(found[0]).toBe("Avenida Primavera")
    expect(found.at(-1)).toBe("La Primavera")
    expect((await titles("Miraflores Arequipa"))[0]).toBe("Miraflores")
  })

  it("un link que no es de Google se dice", async () => {
    const other = await placeAt(null, shop, { link: "https://ejemplo.pe/mapa" })
    expect(other).toMatchObject({ place: null, message: expect.stringContaining("Google Maps") })
  })

  it("rechaza un punto imposible y un texto muy corto", () => {
    expect(placeAtInput.safeParse({ point: [500, 0] }).success).toBe(false)
    expect(placeAtInput.safeParse({ start: "x" }).success).toBe(false)
    expect(placeSearchInput.safeParse({ text: "  a " }).success).toBe(false)
  })
})
