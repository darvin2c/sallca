import type { FreeNote } from "@gestoria/app/storefront/product"

/**
 * El carrito de la vitrina como lo da la API (`apps/api/src/storefront-cart.ts`) y las cuentas de
 * pantalla que no son de dinero: lo que cuesta al pedir lo dice siempre el servidor.
 */

import type { FlashView } from "@gestoria/app/storefront/flash"

export const MAX_QUANTITY = 20

export interface CartLineView {
  variantId: string
  quantity: number
  /** Null en una línea cuyo producto ya no está en la web. */
  productId: string | null
  productName: string | null
  variantName: string | null
  unitCents: number | null
  listUnitCents: number | null
  /** La promoción con que sale hoy; en una relámpago, su hora de fin y cuántas quedan. */
  promotion?: { name: string; flash?: FlashView } | null
  problem: { code: string; message: string } | null
}

export interface CartSlot {
  start: number
  end: number
}

export interface CartDelivery {
  deliveryMethodId: string
  zone: string | null
  district: string | null
  address: string
  agency: string
  destination: string
  pickupName: string
  pickupDocument: string
  customerName: string
  customerPhone: string
  notes: string
  deliverOn?: string | null
  slot?: CartSlot | null
  /** El punto de su puerta (longitud, latitud). */
  point?: [number, number] | null
  /** Va a la ubicación que mandó por WhatsApp: el `id` de `Cart.chatPlace`. */
  chatPlace?: string | null
}

/** Dónde queda un lugar: su distrito y, por forma de entrega, su zona (null: no llega). */
export interface PlaceSaid {
  district: { code: string; name: string } | null
  zones: Record<string, string | null>
}

export type OrderState =
  | "to_pay"
  | "to_confirm"
  | "to_ship"
  | "on_the_way"
  | "delivered"
  | "cancelled"

/** El pedido por pagar: mientras existe, el carrito no cambia. */
export interface PendingOrder {
  id: string
  code: string
  state: OrderState
  customerName?: string
  subtotalCents?: number
  discountCents?: number
  totalCents: number
  deliveryCents: number
  advanceCents: number
  deliveryName?: string
  deliveryZone?: string | null
  deliverOn?: string | null
  slot?: { start: number; end: number; label: string } | null
  paymentName?: string
  paymentCollection?: "link" | "proof" | "on_delivery"
  /** Si se paga con «Pagar ahora» (pidió con el link o adelanta con él). */
  paysOnline: boolean
  heldUntil: string | null
  /** Lo que lleva y ya no alcanza: este pedido no se puede pagar. */
  soldOut?: string[]
  heldUntilText: string | null
  lines: {
    productId?: string | null
    variantId?: string | null
    productName: string
    variantName: string
    quantity: number
    unitCents: number
  }[]
  canAbandon: boolean
  /** La dirección del pedido para pagarlo; null si lo anotó la tienda o no hay. */
  url: string | null
}

/** Nada se separa sin pagar (ADR 0265): se dice donde se paga, en la página del pedido y en el carrito. */
export const UNPAID_WORDS =
  "Lo aseguras al pagar: mientras no pagues, otra persona puede llevárselo."

/** «6 p. m.» no se parte entre dos líneas. */
export const together = (text: string) => text.replace(/([ap])\. m\./g, "$1.\u00a0m.")

/** «Cerca» o «Media» son anillos para la tienda: a quien compra solo se le dice un lugar. */
export function publicZone(zone: string | null | undefined): string | null {
  const name = zone?.trim() ?? ""
  return name && !/^(cerca|media|lejos|muy lejos)$/i.test(name) ? name : null
}

/** Cotización de envío y total calculada por el servidor (`quoteOrderIn`) antes de pedir. */
export interface CartPreviewQuote {
  deliveryMethodId: string
  zone: string | null
  district: string | null
  placeLabel: string | null
  subtotalCents: number
  deliveryCents: number | null
  totalCents: number | null
  freeFromCents: number | null
}

export interface Cart {
  id: string
  version: number
  state: "ordered" | "editing"
  /** Llegó desde su chat de WhatsApp con la tienda. */
  fromWhatsapp?: boolean
  /** De quién es, si llegó con el enlace de su WhatsApp. */
  person?: { name: string | null; phone: string | null } | null
  currency: string
  lines: CartLineView[]
  subtotalCents?: number | null
  delivery: CartDelivery | null
  /** La última ubicación que mandó por WhatsApp: su distrito y su zona, nunca su punto. */
  chatPlace?: (PlaceSaid & { id: string; used: boolean; another: boolean }) | null
  quote: {
    subtotalCents: number
    deliveryCents: number
    totalCents: number
    freeFromCents: number | null
    /** Null si no se puede pagar al recibir. Cero significa que no hay adelanto. */
    onDeliveryAdvanceCents?: number | null
  } | null
  defaultQuote?: CartPreviewQuote | null
  problem: string | null
  order: PendingOrder | null
  /** Del más nuevo al más viejo. */
  orders: {
    id: string
    code: string
    state: OrderState
    totalCents: number
    createdAt: string
    url?: string | null
  }[]
}

export interface DeliveryOption {
  id: string
  name: string
  type: string
  details: string
  eta: string
  /** Días 1 (lunes) a 7; `opens` y `closes`, en minutos desde la medianoche. */
  openingHours: { days: number[]; opens: number; closes: number }[]
  /** Los días para recoger: los que la tienda abre. Null: los de todos (`CartOptions.days`). */
  days?: { date: string; label: string }[] | null
  cost: "free" | "fixed" | "by_zone" | "negotiated"
  priceCents: number | null
  freeFromCents: number | null
  orderable: boolean
  zoneBy: "district" | "zone" | null
  zones: {
    name: string
    priceCents: number
    freeFromCents?: number | null
    /** Lo que pagaría de envío ahí con este carrito (la cuenta del servidor); 0: gratis. */
    cents?: number | null
    /** La tienda da envío gratis, pero esta zona no cuenta. */
    freeNotHere?: boolean
    districts: { code: string; name: string }[]
  }[]
  agencies: string[]
}

export interface PaymentOption {
  id: string
  name: string
  kind: string
  collection: "link" | "proof" | "on_delivery"
  phone?: string | null
  alias?: string | null
  holder?: string | null
  cci?: string | null
  accountNumber?: string | null
  details?: string
}

/** Solo la entrega guardada tiene una cotización definitiva para elegir el pago. */
export function paymentOptions(methods: PaymentOption[], quote: Cart["quote"]) {
  if (!quote) return []
  return methods.filter(
    (m) => m.collection !== "on_delivery" || quote.onDeliveryAdvanceCents != null,
  )
}

export interface CartOptions {
  holdHours?: number
  issuesInvoices?: boolean
  days?: { date: string; label: string }[]
  slots?: { start: number; end: number; label: string }[]
  deliveries: DeliveryOption[]
  payments: PaymentOption[]
}

/** Los días que se pueden elegir con esa forma de entrega. */
export const daysOf = (
  method: DeliveryOption | undefined,
  options: Pick<CartOptions, "days"> | null | undefined,
) => method?.days ?? options?.days ?? []

/** El día ya elegido, si esa forma de entrega lo tiene; si no, el primero que ofrece. */
export function dayFor(
  method: DeliveryOption | undefined,
  options: Pick<CartOptions, "days"> | null | undefined,
  chosen: string | null | undefined,
): string | null {
  const days = daysOf(method, options)
  return (days.find((d) => d.date === chosen) ?? days[0])?.date ?? null
}

export interface CartView {
  cart: Cart
  options: CartOptions
}

/** Una actualización en segundo plano no confirma por la clienta una entrega o un cobro distinto. */
export function samePayment(seen: CartView, current: CartView | null): boolean {
  const before = seen.cart.quote
  const after = current?.cart.quote
  if (!current || !before || !after || current.cart.order) return false
  if (
    seen.cart.id !== current.cart.id ||
    seen.cart.version !== current.cart.version ||
    before.totalCents !== after.totalCents ||
    before.deliveryCents !== after.deliveryCents ||
    before.onDeliveryAdvanceCents !== after.onDeliveryAdvanceCents
  )
    return false
  const offered = (view: CartView) =>
    paymentOptions(view.options.payments, view.cart.quote).map(({ id, name, kind, collection }) => [
      id,
      name,
      kind,
      collection,
    ])
  return JSON.stringify(offered(seen)) === JSON.stringify(offered(current))
}

export interface CartLineInput {
  variantId: string
  quantity: number
}

/** Al editar se reemplaza la línea original. Las demás se suman si coinciden en la variante. */
export function limitFor(lines?: readonly CartLineInput[], replacing?: string) {
  return (variant: { id: string; left: number | null }) => {
    const other =
      variant.id === replacing ? 0 : (lines?.find((l) => l.variantId === variant.id)?.quantity ?? 0)
    return Math.max(0, (variant.left ?? MAX_QUANTITY) - other)
  }
}

const clamp = (quantity: number) => Math.min(MAX_QUANTITY, Math.max(1, quantity))

/** Las líneas como se mandan: se reemplazan enteras. */
export const linesOf = (cart: Cart | null): CartLineInput[] =>
  cart?.lines.map(({ variantId, quantity }) => ({ variantId, quantity })) ?? []

/** Suma a lo que ya había; la misma variante no se repite. */
export function addLine(lines: CartLineInput[], add: CartLineInput): CartLineInput[] {
  const found = lines.some((l) => l.variantId === add.variantId)
  if (!found) return [...lines, { variantId: add.variantId, quantity: clamp(add.quantity) }]
  return lines.map((l) =>
    l.variantId === add.variantId ? { ...l, quantity: clamp(l.quantity + add.quantity) } : l,
  )
}

/** Con cantidad 0, la línea se quita. */
export function setQuantity(
  lines: CartLineInput[],
  variantId: string,
  quantity: number,
): CartLineInput[] {
  return lines.flatMap((l) =>
    l.variantId !== variantId ? [l] : quantity < 1 ? [] : [{ ...l, quantity: clamp(quantity) }],
  )
}

/** Cambiar de talla o color; si esa ya estaba, se juntan en su línea. */
export function changeVariant(
  current: CartLineInput[],
  from: string,
  to: string,
  quantity?: number,
): CartLineInput[] {
  const lines = quantity == null ? current : setQuantity(current, from, quantity)
  const moved = lines.find((l) => l.variantId === from)
  if (!moved || from === to) return lines
  if (!lines.some((l) => l.variantId === to))
    return lines.map((l) => (l.variantId === from ? { ...l, variantId: to } : l))
  return addLine(
    lines.filter((l) => l.variantId !== from),
    { variantId: to, quantity: moved.quantity },
  )
}

/** Los tramos del servidor cuentan las unidades del producto entre todas sus tallas y colores. */
export function productQuantity(
  lines: readonly { productId: string | null; quantity: number }[] | undefined,
  productId: string | null,
): number {
  if (!productId || !lines) return 0
  return lines.reduce((n, line) => n + (line.productId === productId ? line.quantity : 0), 0)
}

export const countOf = (cart: Cart | null): number =>
  (cart?.order?.lines ?? cart?.lines ?? []).reduce((sum, l) => sum + l.quantity, 0)

/**
 * El carrito, la ficha y Sofi comparten el mismo desglose del servidor. Al cambiar el lugar se
 * pasa su nueva cotización o null mientras falta elegirlo. El pedido ya confirmado tiene prioridad.
 */
export function cartAmounts(
  cart: Cart | null | undefined,
  storeFromCents: number | null,
  quote: Cart["quote"] | CartPreviewQuote = cart?.quote ?? cart?.defaultQuote ?? null,
) {
  const order = cart?.order
  const placed =
    quote && quote.deliveryCents !== null && quote.totalCents !== null
      ? { ...quote, deliveryCents: quote.deliveryCents, totalCents: quote.totalCents }
      : null
  const subtotalCents = order
    ? (order.subtotalCents ?? null)
    : (quote?.subtotalCents ?? cart?.subtotalCents ?? null)
  return {
    subtotalCents,
    discountCents: order?.discountCents ?? 0,
    deliveryCents: order?.deliveryCents ?? placed?.deliveryCents ?? null,
    totalCents: order?.totalCents ?? placed?.totalCents ?? subtotalCents,
    deliveryPending: Boolean(!order && cart?.lines?.length && !placed),
    free: order ? null : freeNoteOf(placed, placed !== null, storeFromCents),
  }
}

export const totalOf = (cart: Cart | null): number | null => cartAmounts(cart, null).totalCents

/**
 * Lo que se dice del envío gratis, siempre con lo que dio el servidor: «gratis» o «te faltan» solo
 * con un lugar elegido que cuenta; sin lugar, «gratis desde» sin prometerlo; donde no cuenta, nada.
 */
export function freeNoteOf(
  quote: Cart["quote"],
  placeChosen: boolean,
  storeFromCents: number | null,
): FreeNote | null {
  if (placeChosen) {
    const free = freeDelivery(quote)
    return free ? { kind: "missing", ...free } : null
  }
  return storeFromCents ? { kind: "from", fromCents: storeFromCents } : null
}

/**
 * El distrito o la zona que dice un lugar para esa forma de entrega. Vacío: el lugar no la decide y
 * se elige en la lista. Donde no llega, ninguna.
 */
export function choiceAt(
  place: PlaceSaid,
  method: Pick<DeliveryOption, "id" | "zoneBy">,
): { district?: string | null; zone?: string | null } {
  const zone = place.zones[method.id]
  if (zone === undefined || !method.zoneBy) return {}
  if (zone === null) return { district: null, zone: null }
  return method.zoneBy === "zone" ? { zone } : { district: place.district?.code ?? null }
}

/** La zona de la tienda donde cae un lugar; null si no llega y nada si el lugar no la decide. */
export function zoneAt(place: PlaceSaid, method: Pick<DeliveryOption, "id" | "zones">) {
  const name = place.zones[method.id]
  return name ? method.zones.find((z) => z.name === name) : name === null ? null : undefined
}

/** «Gratis», «S/ 10» o «S/ 10 · aquí no hay envío gratis»: lo que pagaría en esa zona. */
export function placePriceText(
  zone: DeliveryOption["zones"][number],
  money: (cents: number) => string,
): string {
  const cents = zone.cents ?? zone.priceCents
  if (cents === 0) return "Gratis"
  return zone.freeNotHere ? `${money(cents)} · aquí no hay envío gratis` : money(cents)
}

/** La barra del envío gratis; null si en su zona no hay o no hay cotización. */
export function freeDelivery(quote: Cart["quote"]): { missingCents: number; ratio: number } | null {
  if (!quote?.freeFromCents) return null
  if (quote.deliveryCents === 0) return { missingCents: 0, ratio: 1 }
  const missingCents = quote.freeFromCents - quote.subtotalCents
  if (missingCents <= 0) return null
  return { missingCents, ratio: quote.subtotalCents / quote.freeFromCents }
}

const DAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]
const time = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`

/** «lun, mar · 9:00 a 18:00». */
export function hoursText(hours: DeliveryOption["openingHours"][number]): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1)
  const text = run
    ? `${DAYS[days[0]! - 1]} a ${DAYS[days.at(-1)! - 1]}`
    : days.map((d) => DAYS[d - 1]).join(", ")
  return `${text} · ${time(hours.opens)} a ${time(hours.closes)}`
}

/** «300» o «300,50» en la unidad menor de la moneda (ISO 4217); null si no es un monto. */
export function centsOf(text: string, currency: string): number | null {
  const value = text.trim().replace(",", ".")
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null
  const digits =
    new Intl.NumberFormat("es-PE", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  const cents = Math.round(Number(value) * 10 ** digits)
  return cents > 0 ? cents : null
}

/** La dirección del pedido en este mismo dominio (en local, el de la tienda en su puerto). */
export function orderPath(url: string | null): string | null {
  if (!url) return null
  try {
    const { pathname } = new URL(url)
    return /^\/order\/[A-Za-z0-9_-]{22}$/.test(pathname) ? pathname : null
  } catch {
    return null
  }
}
