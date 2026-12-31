import { type Db, store, storeDeliveryMethod } from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import type { AddressFinder, FoundAddress } from "./address-finder.js"
import { shipPointOf, zoneAt } from "./delivery.js"
import { limaCity } from "./delivery-facts.js"
import {
  cityArea,
  districtAt,
  districtFeature,
  isDistrictCode,
  isPoint,
  type LngLat,
  peruDistricts,
  provinceAt,
} from "./geo/geo.js"
import { type LinkPoint, pointFromLink } from "./maps-link.js"
import { inStore } from "./stores.js"

/**
 * Buscar una dirección y saber qué es un punto (ADR 0266), igual para la tienda, «Vender» y la
 * tienda en línea. El buscador de afuera solo propone calles; el distrito (`districtAt`) y la zona
 * (`zoneAt`) los pone gestorIA con la misma cuenta del precio.
 */

/** Lo que dice gestorIA de un punto. */
export interface PlaceFacts {
  point: LngLat
  district: { code: string; name: string } | null
  /**
   * Por forma de entrega, el nombre de su zona ahí; null si no llega. Sin la clave: el lugar no lo
   * decide y la zona se elige como siempre.
   */
  zones: Record<string, string | null>
}

export interface PlaceOption extends PlaceFacts {
  title: string
  detail: string
  /** Lo que queda escrito en el campo; vacío si solo encontró el distrito. */
  text: string
  /** La calle, sin el número. */
  street: string
  kind: FoundAddress["kind"]
}

export interface PlaceAt extends PlaceFacts {
  /** La calle más cercana, sin número; null si no se sabe. */
  street: string | null
}

export const placeSearchInput = z.object({ text: z.string().trim().min(3).max(200) }).strict()

export const placeAtInput = z.union([
  z
    .object({ point: z.tuple([z.number(), z.number()]).refine(isPoint, "Ese punto no existe") })
    .strict(),
  /** Un link de Google Maps o unas coordenadas. */
  z.object({ link: z.string().trim().min(3).max(2000) }).strict(),
  /** «Lo marco yo»: dónde empieza el mapa, la plaza del distrito elegido o la de la ciudad. */
  z
    .object({
      start: z
        .string()
        .regex(/^\d{6}$/)
        .nullable(),
    })
    .strict(),
])

export const LINK_PROBLEMS: Record<Exclude<LinkPoint, { ok: true }>["reason"], string> = {
  no_point: "No encuentro un lugar en ese link. Copia el link de Google Maps entero.",
  unreachable: "No pude abrir ese link corto. Prueba con el link entero o con las coordenadas.",
  not_google: "Ese link no es de Google Maps. Copia el que da «Compartir» en Google Maps.",
}

/** Lo de la tienda que hace falta para ubicar: desde dónde despacha y sus formas de entrega. */
export interface ShopPlaces {
  origin: LngLat | null
  methods: Pick<typeof storeDeliveryMethod.$inferSelect, "id" | "cost" | "zones">[]
}

export async function shopPlacesIn(tx: Db, storeId: string): Promise<ShopPlaces> {
  const [shop] = await tx
    .select({
      shipFrom: store.shipFrom,
      shipFromLat: store.shipFromLat,
      shipFromLng: store.shipFromLng,
    })
    .from(store)
    .where(eq(store.id, storeId))
  const methods = await tx
    .select({
      id: storeDeliveryMethod.id,
      cost: storeDeliveryMethod.cost,
      zones: storeDeliveryMethod.zones,
    })
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
  return { origin: shop ? (shipPointOf(shop)?.point ?? null) : null, methods }
}

export function placeFactsOf(shop: ShopPlaces, point: LngLat): PlaceFacts {
  const at = districtAt(point)?.properties
  const zones: PlaceFacts["zones"] = {}
  for (const method of shop.methods) {
    const zone = zoneAt(method, { district: at?.u ?? null, point, origin: shop.origin })
    if (zone !== undefined) zones[method.id] = zone?.name ?? null
  }
  return { point, district: at ? { code: at.u, name: at.n } : null, zones }
}

function optionOf(shop: ShopPlaces, found: FoundAddress): PlaceOption {
  const facts = placeFactsOf(shop, found.point)
  const district = facts.district?.name ?? ""
  const door = [found.street, found.number].filter(Boolean).join(" ")
  const words = (...parts: string[]) => parts.filter(Boolean).join(", ")
  const said =
    found.kind === "area"
      ? { title: found.street, detail: found.street === district ? "Distrito" : district }
      : found.kind === "street"
        ? { title: found.street, detail: [district, "solo la calle"].filter(Boolean).join(" · ") }
        : found.name
          ? { title: found.name, detail: words(door, district) }
          : { title: door, detail: district }
  return {
    ...facts,
    ...said,
    text: found.kind === "area" ? "" : (found.name ?? door).slice(0, 200),
    street: found.name ?? found.street,
    kind: found.kind,
  }
}

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()

/**
 * Los distritos que nombra lo escrito («surco», «Mz. B Lt. 12, Villa El Salvador»), primero los de la
 * provincia de la tienda. Son nuestros: salen aunque el buscador de calles no responda. `away`: de
 * otra provincia que no nombró.
 */
function districtsNamed(
  shop: ShopPlaces,
  near: LngLat,
  text: string,
): { place: PlaceOption; away: boolean }[] {
  const here = provinceAt(near)
  if (!here) return []
  const words = plain(text)
  const last = words.split(",").at(-1)!.trim()
  const whole = words.replace(/[\s,]+/g, " ")
  const full = (d: { name: string; province: string }) => `${plain(d.name)} ${plain(d.province)}`
  const isHere = (code: string) => code.slice(0, 4) === here.code
  return (
    peruDistricts()
      .districts.filter((d) => {
        const name = plain(d.name)
        return (
          (last.length >= 3 && ` ${name}`.includes(` ${last}`)) ||
          words.endsWith(` ${name}`) ||
          // «Miraflores Arequipa», «Miraflores, Arequipa».
          full(d).startsWith(whole)
        )
      })
      .sort(
        (a, b) =>
          // Con su provincia escrita no hay duda: ese primero.
          Number(full(b) === whole) - Number(full(a) === whole) ||
          Number(isHere(b.code)) - Number(isHere(a.code)) ||
          a.name.length - b.name.length,
      )
      // Sin su punto todavía, la tienda puede ser de cualquier provincia.
      .slice(0, shop.origin ? 3 : 6)
      .flatMap(({ capital, code, name, province }) =>
        capital
          ? [
              {
                place: {
                  ...placeFactsOf(shop, capital),
                  title: name,
                  detail: isHere(code) ? "Distrito" : `Distrito · ${province}`,
                  text: "",
                  street: "",
                  kind: "area" as const,
                },
                away: !isHere(code) && !words.endsWith(` ${plain(province)}`),
              },
            ]
          : [],
      )
  )
}

/** Las direcciones que calzan con lo escrito. Sin buscador de calles, solo los distritos. */
export async function searchPlaces(
  finder: AddressFinder | null,
  shop: ShopPlaces,
  text: string,
): Promise<{ places: PlaceOption[] }> {
  const near = shop.origin ?? limaCity().home?.capital
  if (!near) return { places: [] }
  const districts = districtsNamed(shop, near, text)
  const found = await finder?.search(text, { point: near, country: provinceAt(near) ? "pe" : null })
  const streets = (found ?? [])
    .map((place) => optionOf(shop, place))
    .filter(
      (p) => p.kind !== "area" || !districts.some((d) => plain(d.place.title) === plain(p.title)),
    )
    // Una avenida larga llega varias veces, una por tramo: se lee igual, va una.
    .filter((p, i, all) => all.findIndex((o) => o.title === p.title && o.detail === p.detail) === i)
  // Si solo escribió el distrito, va primero. Al final de una dirección o de otra provincia, después de
  // las calles; sin su punto, la tienda puede ser de cualquiera.
  const first = districts.filter((d) => !/[\d,]/.test(text) && !(shop.origin && d.away))
  const then = districts.filter((d) => !first.includes(d))
  return { places: [...first.map((d) => d.place), ...streets, ...then.map((d) => d.place)] }
}

/** Lo que hay en un punto, en un link de Google Maps o donde empieza el mapa. */
export async function placeAt(
  finder: AddressFinder | null,
  shop: ShopPlaces,
  input: z.infer<typeof placeAtInput>,
  fetcher: typeof fetch = fetch,
): Promise<{ place: PlaceAt | null; message: string | null }> {
  let point: LngLat | null = null
  if ("point" in input) point = input.point
  else if ("link" in input) {
    const read = await pointFromLink(input.link, fetcher)
    if (!read.ok) return { place: null, message: LINK_PROBLEMS[read.reason] }
    point = read.point
  } else {
    // Nunca el punto de la tienda: puede ser la casa de alguien. Solo una plaza.
    const chosen =
      input.start && isDistrictCode(input.start) ? districtFeature(input.start)?.properties.k : null
    point = chosen ?? (shop.origin ? cityArea(shop.origin) : limaCity()).home?.capital ?? null
    if (!point) return { place: null, message: null }
    return { place: { ...placeFactsOf(shop, point), street: null }, message: null }
  }
  return {
    place: { ...placeFactsOf(shop, point), street: (await finder?.streetAt(point)) ?? null },
    message: null,
  }
}

const shopOf = (appDb: Db, person: Person, storeId: string) =>
  inStore(appDb, person, storeId, "store.view", (tx) => shopPlacesIn(tx, storeId))

export async function searchStorePlaces(
  appDb: Db,
  finder: AddressFinder | null,
  person: Person,
  storeId: string,
  input: z.infer<typeof placeSearchInput>,
) {
  return searchPlaces(finder, await shopOf(appDb, person, storeId), input.text)
}

export async function storePlaceAt(
  appDb: Db,
  finder: AddressFinder | null,
  person: Person,
  storeId: string,
  input: z.infer<typeof placeAtInput>,
) {
  return placeAt(finder, await shopOf(appDb, person, storeId), input)
}
