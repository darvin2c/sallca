import type { OrderState } from "./orders"
import type { SaleState } from "./product"
import type { CustomerPolicy, CustomerWarranty, PolicyPageBlock } from "./return-policy"

export type { CustomerPolicy }

/** Un tramo de la descripción y sus marcas (`apps/api/src/description.ts`). */
export interface DescriptionSpan {
  text: string
  bold?: true
  italic?: true
}
export type DescriptionBlock =
  | { type: "paragraph"; spans: DescriptionSpan[] }
  | { type: "list"; items: DescriptionSpan[][]; ordered?: true; start?: number }

/** El tipo de un medio de pago de la tienda (`PAYMENT_KINDS` de la base). */
export type PaymentKind = "wallet" | "transfer" | "cash" | "pos" | "link" | "other"

/**
 * La página de un producto en la vitrina (`apps/api/src/storefront.ts`): solo lo vendible, como lo
 * da el servidor (la vista previa de la ficha y la página pública dan lo mismo). La pantalla
 * elige la foto del color, la talla y lo que diría Sofi junto a la foto: nada se calcula aquí
 * que no esté en la ficha.
 */

export interface ShowcaseVariant {
  id: string
  color: string | null
  size: string | null
  priceCents: number
  listCents: number
  available: boolean
  left: number | null
  /** La promoción de esta variante; `until` es su último día en palabras («8 de diciembre»). */
  promotion: {
    name: string
    percentOff: number | null
    endsOn: string
    until: string
    flash?: {
      endsAt: string
      endsText: string
      serverNow: string
      remaining: number | null
      unitLimit: number | null
    }
  } | null
  /** El precio por cantidad de esta variante (lo calcula el servidor con la regla del pedido). */
  tiers: { minQuantity: number; unitCents: number }[]
}

export interface ShowcasePhoto {
  id: string
  color: string | null
  /** Los colores que eligieron esta foto como la suya, aunque no esté marcada de ese color. */
  chosenFor?: string[]
  width: number | null
  height: number | null
  thumbnail: string
  storefront: string
}

export interface ShowcaseVideo {
  id: string
  color: string | null
  label: string
  durationMs: number
  video: string
  poster: string
}

export interface ShowcaseDelivery {
  id: string
  name: string
  type?: string
  details?: string
  openingHours?: { days: number[]; opens: number; closes: number }[]
  eta: string
  cost: "free" | "fixed" | "by_zone" | "negotiated"
  priceCents: number | null
  /** `districts`: sus nombres, si la tienda reparte por distrito. */
  zones: { name: string; priceCents: number; districts?: string[] }[]
  freeFromCents: number | null
}

export interface Showcase {
  store: {
    name: string
    color: string | null
    currency: string
    holdHours?: number
    issuesInvoices?: boolean
    categories?: string[]
    link: string | null
    /** El logo y la portada de «Tu marca», con enlaces que vencen; null si no puso. */
    logo?: string | null
    cover?: string | null
    /** Cómo escribirle o encontrarla; vacío si la tienda no puso nada. */
    contact: { id: string; label: string; href: string }[]
    deliveries: ShowcaseDelivery[]
    /** El primer día en que el reparto propio puede llegar («mañana domingo»), como al pedir. */
    soonest?: { day: string; place: string | null } | null
    payments: string[]
    hasOnDelivery?: boolean
    returnHeadline?: string | null
    returnLine?: string | null
    /** Las cuatro líneas que lee la clienta; nulo: la tienda todavía no eligió su política. */
    returns?: CustomerPolicy | null
    /**
     * El texto largo de las páginas «Cambios y devoluciones» y «Garantía» (tablero 07), si sigue siendo
     * cierto; nulo cada uno: la página muestra solo el resumen. Nulo todo: sin política.
     */
    policyPages?: { returns: PolicyPageBlock[] | null; warranty: PolicyPageBlock[] | null } | null
    /** Los productos a la venta con otra garantía que la de la tienda (la suya o ninguna). */
    warrantyExceptions?: CustomerWarranty[]
    /** Con qué se paga ya al tocar «Pagar ahora», en el orden de la tienda. */
    payNow: { id: string; name: string; kind: PaymentKind }[]
  }
  product: {
    id: string
    name: string
    category: string | null
    /** La frase de venta, bajo el nombre (lienzo «La ficha que vende», D1). */
    tagline?: string | null
    /** «Ideal para» (D9). */
    occasions?: string[]
    description: string
    /** La descripción con negrita, cursiva y lista, en bloques de texto (nunca HTML). */
    descriptionBlocks: DescriptionBlock[]
    slug: string | null
    visible: boolean
    state: SaleState
    stateText: string | null
    rowLabel: string
    columnLabel: string | null
    colors: { value: string; hex: string | null; hex2: string | null }[]
    sizes: string[]
    variants: ShowcaseVariant[]
    answers: { question: string; answer: string }[]
    /** «Garantía: 18 meses»; nulo si el producto se vende sin garantía. */
    warranty: string | null
    /** Su garantía en «Garantía · Si te llegó fallado»; nulo sin política o sin dato. */
    customerWarranty?: CustomerWarranty | null
    /** «Este producto: “solo cerrada y con su sello”», si tiene otra regla de cambios. */
    returnRule?: string | null
    facts: { label: string; value: string }[]
    /** Cada dato en un solo lugar (tablero 07): cómo calza, la guía de tallas, cuidados, detalles. */
    sections: {
      fit: string | null
      sizeGuide: {
        sizes: string[]
        rows: { label: string; unit: string | null; values: (number | null)[] }[]
      } | null
      care: string[]
      details: { label: string; value: string }[]
    }
    combina: {
      id: string
      name: string
      slug: string | null
      priceCents: number
      photo: string | null
    }[]
  }
  media: { photos: ShowcasePhoto[]; videos: ShowcaseVideo[]; expiresAt: string | null }
}

/** Lo que se elige en la página: el color y la talla (null: todavía no la eligió). */
export interface Choice {
  color: string | null
  size: string | null
}

/** Una línea del carrito de la vitrina, antes de que haya pedido. */
export interface CartLine {
  variantId: string
  quantity: number
}

/**
 * Lo que cuesta el carrito de la vitrina antes de pagar, como lo cotiza el servidor
 * (`POST /api/stores/:id/storefront/cart/quote`, la misma cuenta de «Pagar ahora»). Sin zona
 * elegida, el envío y el total son null: la pantalla no los adivina.
 */
export interface CartQuote {
  lines: { variantId: string; quantity: number; unitCents: number; listUnitCents: number }[]
  subtotalCents: number
  deliveryCents: number | null
  totalCents: number | null
  freeFromCents: number | null
}

/** El carrito de la prueba en el servidor: el pedido de la conversación (Sofi o la vitrina). */
export interface TestCart {
  id: string
  number: string
  state: OrderState
  bySofi: boolean
  paid: boolean
  lines: {
    productId: string
    variantId: string
    productName: string
    variantName: string
    quantity: number
    unitCents: number
    autoUnitCents: number
    gift: boolean
    photoId: string | null
  }[]
  subtotalCents: number
  discountCents: number
  deliveryName: string
  deliveryCents: number
  deliveryListCents: number
  totalCents: number
  deal: {
    expiresAt: string
    expired: boolean
    until: string
    freeDelivery: boolean
    discountCents: number
  } | null
  paymentName: string
}

/** Lo mismo escrito con otras mayúsculas o tildes. */
export const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").localeCompare(b ?? "", "es", { sensitivity: "base" }) === 0

/** El color que se muestra al abrir: el primero que tiene algo para vender. */
export function firstChoice(page: Showcase): Choice {
  const color =
    page.product.colors.find((c) =>
      page.product.variants.some((v) => same(v.color, c.value) && v.available),
    )?.value ??
    page.product.colors[0]?.value ??
    null
  return { color, size: null }
}

/** La variante elegida: el color y la talla (sin talla, si el producto no la tiene). */
export function variantOf(page: Showcase, choice: Choice): ShowcaseVariant | null {
  const asksSize = needsSize(page)
  if (asksSize && !choice.size) return null
  return (
    page.product.variants.find(
      (v) =>
        (choice.color === null || v.color === null || same(v.color, choice.color)) &&
        (!asksSize || same(v.size, choice.size)),
    ) ?? null
  )
}

/** El precio que se muestra: el de la variante elegida o, sin talla, el de su color. */
export function shownPrice(page: Showcase, choice: Choice, quantity = 1) {
  const exact = variantOf(page, choice)
  if (exact) {
    // Los tramos vienen ordenados y calculados por el servidor. El carrito confirma el total.
    const tier = exact.tiers.findLast((t) => t.minQuantity <= quantity)
    return tier ? { ...exact, priceCents: tier.unitCents } : exact
  }
  const ofColor = page.product.variants.filter(
    (v) => choice.color === null || v.color === null || same(v.color, choice.color),
  )
  // Sin talla elegida: el precio de siempre, no el de una promoción de una sola talla.
  return ofColor.find((v) => !v.promotion) ?? ofColor[0] ?? page.product.variants[0] ?? null
}

type ColorMedia = { color: string | null; chosenFor?: string[] }

function mediaRank(item: ColorMedia, color: string | null) {
  if (color === null || item.chosenFor?.some((c) => same(c, color))) return 0
  if (same(item.color, color)) return 1
  return item.color === null && !item.chosenFor?.length ? 2 : 3
}

/** En la miniatura de compra cabe una foto del color elegido o una general, nunca la de otro color. */
export function coverPhoto(media: Showcase["media"], color: string | null) {
  let best: ShowcasePhoto | undefined
  let rank = 3
  for (const photo of media.photos) {
    const priority = mediaRank(photo, color)
    if (priority < rank) {
      best = photo
      rank = priority
    }
    if (!rank) break
  }
  return best
}

/** La galería sí deja ver todas las fotos y videos, empezando por los del color elegido. */
export function mediaFor(page: Showcase, color: string | null) {
  const mine = <T extends ColorMedia>(items: T[]) =>
    [...items].sort((a, b) => mediaRank(a, color) - mediaRank(b, color))
  return { photos: mine(page.media.photos), videos: mine(page.media.videos) }
}

/** Si el producto pide talla: solo con más de una; con una sola (o ninguna) nunca se la pide. */
export const needsSize = (page: Showcase) => page.product.sizes.length > 1

/** Un color sin nada que vender: tiene variantes y ninguna disponible. */
export function colorSoldOut(page: Showcase, color: string | null): boolean {
  const ofColor = page.product.variants.filter(
    (v) => color === null || v.color === null || same(v.color, color),
  )
  return ofColor.length > 0 && ofColor.every((v) => !v.available)
}

/**
 * Lo elegido está agotado: la variante elegida, o el color entero si todavía no hay talla. Da lo que
 * dice la página y el mensaje que abre el chat con Sofi, que anota el aviso («Avísame cuando vuelva»).
 */
export function soldOutOf(
  page: Showcase,
  choice: Choice,
): { label: string; prompt: string } | null {
  const picked = variantOf(page, choice)
  const out = picked ? !picked.available : colorSoldOut(page, choice.color)
  if (!out) return null
  const color = choice.color ?? picked?.color ?? null
  const size = picked?.size ?? choice.size
  const column = (page.product.columnLabel ?? "talla").toLowerCase()
  const where = color ? ` en ${color}` : ""
  const sized = size && needsSize(page) ? `, ${column} ${size}` : ""
  return {
    label: `Agotado${where}${sized} por ahora`,
    prompt: `Avísame cuando vuelva el ${page.product.name}${where}${sized}`,
  }
}

/**
 * El aviso sobre la foto cuando no es del color elegido: «Foto del color marrón · Aún no hay foto del
 * color negro». Una foto sin color (general) o con varios colores no avisa nada.
 */
export function photoColorNotice(
  page: Showcase,
  photo: ShowcasePhoto | undefined,
  color: string | null,
): string | null {
  if (!photo || color === null || page.product.colors.length < 2) return null
  if (photo.color === null || same(photo.color, color)) return null
  if ((photo.chosenFor ?? []).some((c) => same(c, color))) return null
  return `Foto del color ${photo.color.toLowerCase()} · Aún no hay foto del color ${color.toLowerCase()}`
}

/**
 * La descripción partida para vender (lienzo «La ficha que vende», tablero 04): los puntos de la
 * primera lista, hasta 4, van arriba como beneficios con su ✓; lo demás va en «Cómo es». Una
 * descripción sin lista va entera en «Cómo es». Cada palabra se ve una sola vez.
 */
export function benefitsOf(blocks: DescriptionBlock[]): {
  benefits: DescriptionSpan[][]
  rest: DescriptionBlock[]
} {
  const at = blocks.findIndex((b) => b.type === "list" && !b.ordered)
  const list = blocks[at]
  if (!list || list.type !== "list") return { benefits: [], rest: blocks }
  const benefits = list.items.slice(0, 4)
  const left = list.items.slice(4)
  const rest = blocks.flatMap((b, i) =>
    i !== at ? [b] : left.length ? [{ ...list, items: left }] : [],
  )
  return { benefits, rest }
}

/** El fondo de una muestra de color: uno, o dos en diagonal si es bicolor. */
export function swatch(hex: string | null, hex2: string | null): string {
  const one = hex ?? "#d4d4d4"
  return hex2 ? `linear-gradient(135deg, ${one} 50%, ${hex2} 50%)` : one
}

/** Las iniciales de la tienda para su logo («CR»). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase()
}

/** Las variantes del color elegido (todas, si no hay color). */
const ofColor = (page: Showcase, color: string | null) =>
  page.product.variants.filter((v) => color === null || v.color === null || same(v.color, color))

/**
 * La promoción que vale para lo elegido: la de la variante, si ya eligió la talla; sin talla, solo
 * si todo el color la tiene. `sizes` dice en qué tallas vale cuando no es de todo el color (para
 * decirlo sin prometerla en las demás); la insignia sobre la foto va solo si vale para todo.
 */
export function promotionFor(
  page: Showcase,
  choice: Choice,
): { promotion: NonNullable<ShowcaseVariant["promotion"]>; sizes: string[] | null } | null {
  const exact = variantOf(page, choice)
  if (exact) return exact.promotion ? { promotion: exact.promotion, sizes: null } : null
  const mine = ofColor(page, choice.color)
  const promoted = mine.filter((v) => v.promotion)
  const first = promoted[0]?.promotion
  if (!first) return null
  const all =
    promoted.length === mine.length && promoted.every((v) => v.promotion?.name === first.name)
  if (all) return { promotion: first, sizes: null }
  const sizes = promoted
    .filter((v) => v.promotion?.name === first.name && v.size)
    .map((v) => v.size as string)
  return { promotion: first, sizes: [...new Set(sizes)] }
}

/** «2 o más: S/ 110 cada uno»: el siguiente escalón de la variante elegida (o del precio que se ve). */
export function tierFor(page: Showcase, choice: Choice, quantity = 1) {
  return shownPrice(page, choice)?.tiers.find((t) => t.minQuantity > quantity) ?? null
}

/** Lo que cuesta llegar con una forma de entrega, antes de saber la zona: el menor. */
export function deliveryFrom(d: ShowcaseDelivery): number | null {
  if (d.cost === "free") return 0
  if (d.cost === "fixed") return d.priceCents ?? 0
  if (d.cost === "by_zone" && d.zones.length) return Math.min(...d.zones.map((z) => z.priceCents))
  return null
}

/** Lo que falta para que venza lo acordado, como un reloj («23:59:55»). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":")
}

/** Desde cuánto es gratis el envío en la tienda; null si ninguna entrega lo ofrece. */
export function storeFreeFrom(store: Showcase["store"]): number | null {
  for (const d of store.deliveries) {
    if (d.freeFromCents && d.freeFromCents > 0) return d.freeFromCents
  }
  return null
}

export function primaryDeliveryTitle(d: ShowcaseDelivery | undefined): string | null {
  if (!d) return null
  const inPlace = /\ben\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ ]+/i.exec(d.name)?.[0] ?? ""
  if (/mañana|24\s*h/i.test(d.eta)) return `Llega mañana${inPlace ? ` ${inPlace}` : ""}`
  if (/hoy|mismo día/i.test(d.eta)) return `Llega hoy${inPlace ? ` ${inPlace}` : ""}`
  if (d.eta) return `${d.name} · ${d.eta}`
  return d.name
}

const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
export function openingSummary(
  hours: NonNullable<ShowcaseDelivery["openingHours"]>[number],
): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const span =
    days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1)
      ? `${WEEKDAYS[days[0]! - 1]} a ${WEEKDAYS[days.at(-1)! - 1]}`
      : days.map((d) => WEEKDAYS[d - 1]).join(", ")
  const fmt = (mins: number) => {
    const h = Math.floor(mins / 60) % 24
    const m = mins % 60
    const p = h < 12 ? "a. m." : "p. m."
    const h12 = h % 12 || 12
    return `${m ? `${h12}:${String(m).padStart(2, "0")}` : h12} ${p}`
  }
  return `${span}, ${fmt(hours.opens)} a ${fmt(hours.closes)}`
}
