import type { LngLat } from "../lib/zones"

/**
 * El punto de una entrega mientras se escribe su dirección (ADR 0266), igual en «Vender» y en la
 * tienda en línea. El distrito y la zona los dice siempre el servidor (`apps/api/src/places.ts`);
 * aquí está qué pasa con lo escrito y con el pin, y qué se le dice a la persona.
 */

export interface PlaceFacts {
  point: LngLat
  district: { code: string; name: string } | null
  /** Por forma de entrega, su zona ahí; null si no llega. Sin la clave: el lugar no la decide. */
  zones: Record<string, string | null>
}

export interface PlaceOption extends PlaceFacts {
  title: string
  detail: string
  /** Lo que queda escrito; vacío si solo encontró el distrito. */
  text: string
  street: string
  kind: "door" | "street" | "area"
}

export interface PlaceAt extends PlaceFacts {
  street: string | null
}

export type PinFrom =
  | PlaceOption["kind"]
  /** «Lo marco yo»: empieza en la plaza. */
  | "own"
  | "gps"
  /** La ubicación del equipo, con mucho error. */
  | "rough"
  | "link"
  | "moved"

export interface Pin extends PlaceFacts {
  from: PinFrom
  /** Lo escrito cuando se puso: mientras la dirección empiece así, el pin es de ella. */
  base: string
  /** `base` es la calle que puso gestorIA: falta el número. */
  filled: boolean
  /** Metros de error de una ubicación aproximada. */
  accuracy?: number
}

export interface Written {
  text: string
  pin: Pin | null
}

/** Con más error que esto, la ubicación del equipo no sirve para llegar a una puerta. */
export const ROUGH_METERS = 100

const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()

/**
 * El punto que se puede mandar al repartidor. El de una calle sin su número, el de un distrito o uno
 * que nadie movió se ve, pero no se guarda: lo llevaría a otra puerta.
 */
export function safePoint(pin: Pin | null): LngLat | null {
  return pin && ["door", "gps", "link", "moved"].includes(pin.from) ? pin.point : null
}

/** Si el lugar del pin ya dice el distrito y la zona: una plaza de partida o un error de 2 km, no. */
export const tellsPlace = (pin: Pin | null): pin is Pin =>
  pin !== null && pin.from !== "own" && pin.from !== "rough"

/** Solo está la calle que puso gestorIA: falta que la persona escriba su número. */
export const noNumber = (pin: Pin | null, text: string): boolean =>
  Boolean(pin?.filled && pin.base && text.trim() === pin.base)

const isSearched = (pin: Pin) => ["door", "street", "area"].includes(pin.from)
/** Lo escrito sigue siendo la dirección de ese pin: «Larco 125» ya no es «Larco 12». */
export const isOf = (pin: Pin | null, text: string): boolean =>
  Boolean(
    pin?.base &&
      text.startsWith(pin.base) &&
      !(/[\p{L}\p{N}]$/u.test(pin.base) && /^[\p{L}\p{N}]/u.test(text.slice(pin.base.length))),
  )

const factsOf = ({ point, district, zones }: PlaceFacts): PlaceFacts => ({ point, district, zones })

/** Eligió una de las direcciones. */
export function chosen(option: PlaceOption, typed: string): Written {
  const text = option.text || typed.trim()
  const filled = option.kind === "street" && text === option.street
  return {
    text: filled ? `${text} ` : text,
    pin: { ...factsOf(option), from: option.kind, base: text, filled },
  }
}

/**
 * Puso el punto con su ubicación, con un link o moviendo el pin. La calle se llena sola si no hay
 * nada escrito por la persona; el número nunca: el del mapa puede ser el de la casa de al lado.
 */
export function landed(
  at: PlaceAt,
  from: "own" | "gps" | "rough" | "link" | "moved",
  { text, pin }: Written,
  accuracy?: number,
): Written {
  const written = text.trim()
  const facts = factsOf(at)
  if (from === "own" || from === "rough")
    return { text, pin: { ...facts, from, base: written, filled: false, accuracy } }
  const ours =
    !written ||
    noNumber(pin, text) ||
    // Eligió una dirección y después puso otro lugar: esa ya no es, salvo que sea la misma calle.
    (from !== "moved" && pin !== null && isSearched(pin) && isOf(pin, text))
  const street = at.street ?? ""
  if (ours && street && !plain(written).startsWith(plain(street)))
    return { text: `${street} `, pin: { ...facts, from, base: street, filled: true } }
  return { text, pin: { ...facts, from, base: written, filled: noNumber(pin, text) } }
}

/** Lo que distingue una puerta de otra: su calle, su número y su manzana, sin el piso. */
const marks = (text: string) =>
  plain(text)
    .split(/\b(?:dpto|depto|dep|departamento|piso|int|interior|torre|block)\b/)[0]!
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 3 || word.length === 1 || /\d/.test(word))
    .filter((word) => !["avenida", "calle", "jiron", "pasaje", "manzana", "lote"].includes(word))

/**
 * Cambia lo escrito. Si ya es otra dirección, su pin era de la anterior y se quita: el repartidor iría
 * al lugar viejo. El de su propia ubicación se queda, porque ahí sigue estando.
 */
export function typed(text: string, pin: Pin | null): Written {
  if (!pin || isOf(pin, text)) return { text, pin }
  if (isSearched(pin)) return { text, pin: null }
  if ((pin.from !== "link" && pin.from !== "moved") || !pin.base) return { text, pin }
  const now = marks(text)
  // Tras la coma suele venir el distrito, que no dice si es la misma puerta.
  const before = marks(pin.base.split(",")[0]!)
  return { text, pin: before.every((word) => now.includes(word)) ? pin : null }
}

/** Un link pegado (o unas coordenadas) y lo que venía escrito con él. */
export function linkIn(text: string): { link: string; rest: string } | null {
  const link = /https?:\/\/\S{6,}|^\s*-?\d{1,2}\.\d{3,},\s*-?\d{1,3}\.\d{3,}\s*$/.exec(text)?.[0]
  if (!link) return null
  const rest = text.replace(link, "").replace(/^[\s·,;-]+|[\s·,;-]+$/gu, "")
  return { link: link.trim(), rest }
}

/** El enlace de un punto, como lo guarda el pedido (`mapsLink` de `apps/api/src/maps-link.ts`). */
const linkOf = ([lng, lat]: LngLat) =>
  `https://www.google.com/maps?q=${lat.toFixed(6)},${lng.toFixed(6)}`

/** Lo más que guarda la base en la dirección de un pedido. */
const ADDRESS_MAX = 300

/**
 * La dirección como la guarda el pedido: lo escrito y, al final, su punto. Si el punto no es seguro,
 * va el distrito que se encontró: sin él, quien reparte buscaría esa calle en toda la ciudad.
 */
export function withPoint(text: string, pin: Pin | null): string {
  const point = safePoint(pin)
  const written = text.trim()
  if (!point) {
    const district = tellsPlace(pin) ? pin.district?.name : null
    const named = district && written && !plain(written).includes(plain(district))
    return (named ? `${written}, ${district}` : written).slice(0, ADDRESS_MAX)
  }
  if (linkIn(written)) return written.slice(0, ADDRESS_MAX)
  const link = linkOf(point)
  // Sin nada escrito, al menos su distrito: un pedido con solo un enlace no dice a dónde va.
  const cut = (written || (pin?.district?.name ?? ""))
    .slice(0, ADDRESS_MAX - link.length - 3)
    .trim()
  return cut ? `${cut} · ${link}` : link
}

/** Un punto que ya estaba guardado con su dirección: todavía no se sabe qué hay ahí. */
export const pinAt = (point: LngLat, text: string): Pin => ({
  point,
  district: null,
  zones: {},
  from: "moved",
  base: text,
  filled: false,
})

/** La dirección de un pedido, separada otra vez. Un enlace que no trae su punto se queda escrito. */
export function splitPoint(address: string): Written {
  const match = /[\s·,;-]*https:\/\/www\.google\.com\/maps\?q=(-?[\d.]+),(-?[\d.]+)\s*$/u.exec(
    address,
  )
  if (!match) return { text: address, pin: null }
  const text = address.slice(0, match.index).trim()
  return { text, pin: pinAt([Number(match[2]), Number(match[1])], text) }
}

/** Quién escribe: quien compra (su puerta), quien vende (la de su clienta) o la tienda (su local). */
export type Where = "web" | "sale" | "store"

export interface Word {
  text: string
  strong?: boolean
  /** Todavía falta algo. */
  warn?: boolean
}

const errorText = (meters: number) =>
  meters >= 950
    ? `${Math.round(meters / 1000)} km`
    : `${Math.max(1, Math.round(meters / 100)) * 100} m`

/** Lo que se dice debajo del mapa. `asked`: el aviso de que falta el número ya está en el campo. */
export function pinWords(
  pin: Pin,
  text: string,
  { where, map, asked = false }: { where: Where; map: boolean; asked?: boolean },
): Word[] {
  const web = where === "web"
  const door = { web: "tu puerta", sale: "su puerta", store: "tu local" }[where]
  const move: Word[] = map
    ? [{ text: `Mueve el pin hasta ${door}.`, strong: true, warn: true }]
    : []
  const missing: Word = {
    text: web ? "Falta tu número." : "Falta el número.",
    strong: true,
    warn: true,
  }
  const lacks = noNumber(pin, text)
  // No se supo ni la calle: el punto vale, pero falta escribirla.
  if (where !== "store" && !text.trim() && safePoint(pin))
    return [
      { text: "✓ El repartidor va a este punto." },
      ...(asked
        ? []
        : [{ ...missing, text: web ? "Falta tu calle y número." : "Falta la calle y el número." }]),
    ]
  switch (pin.from) {
    case "street":
      return [{ text: "Encontramos la calle, no el número.", warn: true }, ...move]
    case "area":
      return [{ text: "Solo encontramos el distrito.", warn: true }, ...move]
    case "own":
      return move
    case "rough":
      return [
        {
          text: `Tu ubicación es aproximada: puede fallar por ${errorText(pin.accuracy ?? 1000)}.`,
          warn: true,
        },
        {
          text: map
            ? `Escribe tu dirección o mueve el pin hasta ${door}.`
            : "Escribe tu dirección.",
          strong: true,
          warn: true,
        },
      ]
    case "moved":
      return lacks && !asked
        ? [{ text: "✓ El repartidor va a este punto." }, missing]
        : [{ text: "✓ Listo: el repartidor va a este punto." }]
    case "link":
      if (lacks && !asked)
        return [{ text: `${web ? "Tu" : "Su"} link puso el punto y la calle.` }, missing]
      break
    case "gps":
      // Quien vende no usa su propia ubicación: es la que mandó la clienta por el chat.
      if (!web && lacks) return [{ text: "Su ubicación puso el punto y la calle." }, missing]
      if (lacks)
        return [
          { text: "Esta es tu calle." },
          ...(asked ? [] : [missing]),
          ...(map ? [{ text: `Mueve el pin si no es ${door}.` }] : []),
        ]
  }
  return map
    ? [{ text: `¿Es aquí? Si no, mueve el pin hasta ${door}.` }]
    : [{ text: "✓ El repartidor va al punto de esta dirección." }]
}
