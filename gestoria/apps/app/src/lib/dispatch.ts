import { weekDates } from "@shared/ui-patterns"
import type { CashBox } from "./cash"
import { whatsappLink } from "./customers"
import type { OrderToDo } from "./home"
import { longDay } from "./home"
import { followText } from "./my-turn"
import type { OrderStep } from "./order-steps"
import type { Balance, FacetOption, OrderState, PayChange, StepNext } from "./orders"
import { chargeLabel, dayName } from "./orders"
import type { DeliveryType, PaymentCollection } from "./store"

export { addDays } from "@shared/ui-patterns"

/**
 * Lo que la pantalla sabe de Despachos (lienzo de Despachos): las entregas de un día o de su
 * semana, como las dice el servidor (`apps/api/src/despachos.ts`), y cómo se agrupan y se nombran.
 * El paso, el cobro, lo que toca, lo que sigue solo, los lugares de cada franja, quién no viene y
 * qué se puede mover vienen hechos: la pantalla no los calcula.
 */

/** Una franja: de `start` a `end`, en minutos desde las 00:00 de la tienda, con su nombre. */
export interface Slot {
  start: number
  end: number
  label: string
}

/** Por hora de inicio, como número (no como texto: «9–13 h» va antes de «10–13 h»). */
export const bySlotStart = <T extends Pick<Slot, "start" | "end">>(slots: T[]): T[] =>
  slots.toSorted((a, b) => a.start - b.start || a.end - b.end)

/** A quién se le puede asignar: una persona del equipo o un nombre externo que la tienda usó. */
export interface Courier {
  id: string | null
  userId: string | null
  name: string
  team: boolean
}

/** Una entrega en el tablero: un pedido en el día en que sale. */
export interface Delivery {
  id: string
  /** El día del tablero (en la semana, una entrega que no se entregó sale en dos días). */
  day: string
  number: string
  state: OrderState
  /** El paso que se ve, del servidor: el mismo de Pedidos. */
  step: OrderStep
  customerName: string
  deliveryType: DeliveryType
  deliveryZone: string | null
  /** Su punto en el mapa ([lng, lat]) si la dirección trae uno; null: solo su zona. */
  point: [number, number] | null
  deliverOn: string | null
  /** Salía otro día que ya pasó y todavía no se entrega. */
  late: boolean
  slot: Slot | null
  courierId: string | null
  courierName: string | null
  agency: string | null
  tracking: string | null
  totalCents: number
  paymentCollection: PaymentCollection
  balance: Balance
  charge: "on_delivery" | "paid" | "due" | null
  /** Lo que cobra en la puerta quien la lleva (0 si no se paga al recibir). */
  doorCents: number
  /** «Lleva vuelto de S/ 71»: con cuánto paga en efectivo y el vuelto; null si no lo dijo. */
  change: PayChange | null
  /** Lo que no quiso o no pagó: el viaje que va a su saldo (0 si no se cobra). */
  tripCents: number
  /** Un recojo: qué se recoge y por qué; si es un cambio, lleva uno y recoge otro. */
  pickup: { kind: "cambio" | "return"; back: string; reason: string | null } | null
  item: { productName: string; variantName: string; quantity: number; more: number } | null
  photoId: string | null
  /** Todavía no salió: se puede pasar a otro día (y arrastrar). */
  movable: boolean
  missed: { reason: string; at: string | null; resolved: boolean } | null
  /** Lo que le toca a quien mira: su botón. */
  toDo: OrderToDo | null
  /** Lo primero de «Lo que falta»: quién lo mueve y cuándo. */
  next: StepNext | null
}

export interface DispatchDay {
  day: string
  count: number
  missed: number
  holiday: string | null
}

export interface BoardCourier {
  id: string
  name: string
  /** Cuántas entregas lleva por franja; null: sin cupo. */
  perSlot: number | null
  /** Los días que se miran en que no viene. */
  absent: string[]
  /** Lo que cobra en la puerta ese día. */
  doorCents: number
}

export interface DispatchBoard {
  today: string
  /** Tres semanas de la tira de días (la de al lado se ve al deslizar). */
  days: DispatchDay[]
  slots: Slot[]
  /** Los lugares de cada franja de cada día que se mira («día/inicio-fin»). */
  places: Record<string, { free: number | null; full: boolean }>
  couriers: BoardCourier[]
  deliveries: Delivery[]
  steps: Partial<Record<OrderStep, number>>
  /** Cuántas hay en cada columna de «Etapas», contadas en el servidor con los filtros puestos. */
  stages: Record<Stage, number>
  /** Cuántas de las que se ven tienen punto en el mapa (el servidor las cuenta todas). */
  withPoint: number
  facets: {
    courier: FacetOption[]
    charge: FacetOption[]
    zone: FacetOption[]
    /** Cómo sale: «home», «pickup» o «agency». */
    how: FacetOption[]
  }
  route: {
    courierId: string
    name: string
    stops: number
    doorCents: number
    /** Con cuánto sencillo sale: la suma de los vueltos que lleva. */
    changeCents: number
  } | null
  /** El cierre de cada repartidor, el de Caja (null para quien no ve Caja o mirando la semana). */
  toReceive: CashBox["toReceive"] | null
}

export const DISPATCH_KEY = (storeId: string) => ["despachos", storeId]

/** Los filtros de Despachos en la dirección: los de Pedidos, la etapa y cómo sale. */
export const FILTER_KEYS = ["step", "courier", "charge", "zone", "how", "q"] as const

/** Cómo se mira el día: por etapa (predeterminado), por repartidor o en el mapa. */
export type DayShow = "stages" | "couriers" | "map"

/** «Cómo sale», en palabras: la forma de entrega de cada pedido. */
export const HOW_LABELS: Record<string, string> = {
  home: "A domicilio",
  pickup: "La recoge en la tienda",
  agency: "Por agencia",
}

const DISPATCH_KEYS = ["day", "view", "show", ...FILTER_KEYS] as const

/**
 * Lo que Despachos lee de la dirección (`validateSearch` de la ruta): el día, «Semana»
 * (`view=week`), cómo se mira el día (`show`) y los filtros. Las de antes llevan a lo de ahora:
 * `center=map` y «En la calle» (`view=street`) son el mapa, y «Por repartidor» (`sort=courier`),
 * «Repartidores».
 */
export function dispatchSearch(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of DISPATCH_KEYS) {
    const value = search[key]
    if ((typeof value === "string" && value) || typeof value === "number") out[key] = String(value)
  }
  if (out.day && !/^\d{4}-\d{2}-\d{2}$/.test(out.day)) delete out.day
  if (!out.show) {
    if (search.center === "map" || search.view === "street") out.show = "map"
    else if (search.sort === "courier") out.show = "couriers"
  }
  if (out.view !== "week") delete out.view
  if (out.show !== "couriers" && out.show !== "map") delete out.show
  if (out.how && !(out.how in HOW_LABELS)) delete out.how
  return out
}

/** Los siete días de la semana de un día, de lunes a domingo, y su lunes. */
export const weekOf = (day: string) => weekDates(day)
export const mondayOf = (day: string) => weekDates(day)[0] ?? day

/** La clave de una franja: «840-1080»; sin franja, null. La de la dirección y la de soltar. */
export const slotKeyOf = (slot: Pick<Slot, "start" | "end"> | null) =>
  slot ? `${slot.start}-${slot.end}` : null

/** Lo que pide una persona: tiene su botón. */
export const needsSomeone = (d: Pick<Delivery, "toDo">) => d.toDo !== null

/** «Zapatilla urbana · negra · 38», y «· +1» si lleva más (como la tarjeta del prototipo). */
export function itemLine(d: Pick<Delivery, "item">): string {
  const item = d.item
  if (!item) return ""
  const variant = item.variantName === "Única" ? "" : ` · ${item.variantName}`
  const many = item.quantity > 1 ? ` × ${item.quantity}` : ""
  return `${item.productName}${variant}${many}${item.more > 0 ? ` · +${item.more}` : ""}`
}

/**
 * El cobro de una tarjeta de Despachos, aparte de la etapa (decisiones 3, 4 y 17): el de Pedidos
 * (`chargeLabel`), salvo lo que vuelve a la tienda («Viaje S/ 10 a su saldo») y un recojo sin nada
 * que cobrar («Sin cobro»).
 */
export function boardCharge(
  d: Pick<Delivery, "step" | "balance" | "paymentCollection" | "tripCents" | "pickup">,
  money: (cents: number) => string,
): { text: string; tone: "ok" | "due" | "danger" } | null {
  if (d.step === "returning" || d.step === "at_store")
    return d.tripCents > 0
      ? { text: `Viaje ${money(d.tripCents)} a su saldo`, tone: "danger" }
      : null
  if (d.pickup && d.balance.dueCents === 0 && d.balance.pendingCents === 0)
    return { text: "Sin cobro", tone: "ok" }
  return chargeLabel(d, money)
}

/**
 * «Devolución · Zapatilla de lona negra 39» o «Lleva una y recoge otra: …»; ya hecho el viaje, «Cambio
 * · recogió …».
 */
export function pickupLine(d: Pick<Delivery, "pickup" | "step">): string {
  if (!d.pickup) return ""
  if (d.pickup.kind === "return") return `Devolución · ${d.pickup.back}`
  return d.step === "delivered" || d.step === "picked_up"
    ? `Cambio · recogió ${d.pickup.back}`
    : `Lleva una y recoge otra: ${d.pickup.back}`
}

/** «14–18 h · Kevin · Lima Sur», «Olva Courier · N.º 8841207», «Lo recoge en la tienda». */
export function whereText(
  d: Pick<
    Delivery,
    "deliveryType" | "agency" | "tracking" | "slot" | "courierName" | "deliveryZone"
  >,
): string {
  if (d.deliveryType === "ParcelService")
    return [d.agency ?? "Por agencia", d.tracking ? `N.º ${d.tracking}` : null]
      .filter(Boolean)
      .join(" · ")
  if (d.deliveryType === "OnSitePickup")
    return [d.slot?.label, "Lo recoge en la tienda"].filter(Boolean).join(" · ")
  return [d.slot?.label, d.courierName ?? "sin repartidor", d.deliveryZone]
    .filter(Boolean)
    .join(" · ")
}

/** Lo que sigue solo, en una línea, como lo dice el pedido (`followText`). */
export function followLine(
  d: Pick<Delivery, "step" | "next" | "courierName" | "agency" | "slot">,
): string {
  const follow = followText({
    step: d.step,
    missing: d.next ? [d.next] : [],
    cancelReason: null,
    courierName: d.courierName,
    agency: d.agency,
    slot: d.slot,
  })
  return d.step === "delivered" ? follow.text : `${follow.label}: ${follow.text}`
}

/**
 * Las columnas de «Etapas» y las secciones de un día en la semana, en orden: lo que te toca y después
 * el camino de la entrega. Cada pedido va en una sola.
 */
export type Stage = "todo" | "pack" | "ready" | "out" | "done"

/** `one` y `many`: tras una cifra («1 lista para salir», «3 entregadas»). */
export const STAGES: { key: Stage; title: string; one: string; many: string }[] = [
  { key: "todo", title: "Te toca en entregas", one: "te toca", many: "te tocan" },
  { key: "pack", title: "Por empacar", one: "por empacar", many: "por empacar" },
  { key: "ready", title: "Listas para salir", one: "lista para salir", many: "listas para salir" },
  { key: "out", title: "En camino", one: "en camino", many: "en camino" },
  { key: "done", title: "Entregadas", one: "entregada", many: "entregadas" },
]

/** «1 entrega», «3 entregas»: la cifra con su palabra en singular o plural. */
export const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/**
 * Dónde va cada paso del servidor (el de Pedidos, `order-steps.ts`) cuando nada te toca: lo que
 * todavía no sale de la tienda, lo que ya puede salir (también lo que volvió y espera otro día), lo
 * que está en la calle y lo hecho. La pantalla no decide el paso: solo lo ubica.
 */
const STAGE_OF_STEP: Record<OrderStep, Exclude<Stage, "todo">> = {
  to_pay: "pack",
  to_confirm: "pack",
  paid: "pack",
  preparing: "pack",
  to_ship: "ready",
  to_pick_up: "ready",
  not_delivered: "ready",
  at_store: "ready",
  on_the_way: "out",
  returning: "out",
  delivered: "done",
  picked_up: "done",
  cancelled: "done",
}

/** La etapa de su paso, sin mirar lo que toca. */
export const stepStage = (step: OrderStep) => STAGE_OF_STEP[step]

/**
 * Dónde va una entrega: si algo te toca (del servidor, `toDo`), en «Te toca en entregas»; empacar
 * es justo lo de «Por empacar», así que va ahí con su botón.
 */
export function stageOf(d: Pick<Delivery, "toDo" | "step">): Stage {
  if (d.toDo?.kind === "pack") return "pack"
  if (d.toDo) return "todo"
  return stepStage(d.step)
}

export interface StageColumn {
  key: Stage
  title: string
  one: string
  many: string
  deliveries: Delivery[]
  /** Las de esta etapa que están en «Te toca en entregas»: se nombran, no se repiten. */
  elsewhere: Delivery[]
}

/** Las cinco columnas de «Etapas», cada pedido una sola vez. */
export function stageColumns(deliveries: Delivery[]): StageColumn[] {
  const by = Map.groupBy(deliveries, stageOf)
  const todo = by.get("todo") ?? []
  return STAGES.map((stage) => ({
    ...stage,
    deliveries: by.get(stage.key) ?? [],
    elsewhere: stage.key === "todo" ? [] : todo.filter((d) => stepStage(d.step) === stage.key),
  }))
}

/**
 * Cada pedido una vez: en la semana, uno que no se entregó y se pasó a otro día sale en los dos; se
 * queda en el último, donde todavía se mueve.
 */
export function onceEach(deliveries: Delivery[]): Delivery[] {
  const last = new Map(deliveries.map((d) => [d.id, d]))
  return deliveries.filter((d) => last.get(d.id) === d)
}

/** Lo que va arriba: cuántas hay, cuántas se entregaron, y lo que dice la leyenda. */
export function progressOf(steps: DispatchBoard["steps"]) {
  const total = Object.values(steps).reduce((sum, n) => sum + (n ?? 0), 0)
  return {
    total,
    delivered: (steps.delivered ?? 0) + (steps.picked_up ?? 0),
    onTheWay: steps.on_the_way ?? 0,
    returning: steps.returning ?? 0,
  }
}

/** Un repartidor en «Repartidores»: lo suyo en el orden de su ruta (el del servidor). */
export interface CourierColumn {
  courier: BoardCourier
  deliveries: Delivery[]
  /** Cuántas ya entregó. */
  done: number
  /** Ese día no viene (lo suyo se reparte con «No viene hoy»). */
  absent: boolean
}

/**
 * «Repartidores»: primero «Sin repartidor» (a domicilio sin asignar, lo que recogen en la tienda y la
 * agencia), después una columna por quien lleva algo, y aparte quien está libre ese día y quien no
 * viene.
 */
export function courierBoard(deliveries: Delivery[], couriers: BoardCourier[], day: string) {
  const loose = deliveries.filter((d) => !d.courierId)
  const columns: CourierColumn[] = []
  const free: BoardCourier[] = []
  const away: BoardCourier[] = []
  for (const courier of couriers) {
    const own = deliveries.filter((d) => d.courierId === courier.id)
    const absent = courier.absent.includes(day)
    if (own.length)
      columns.push({
        courier,
        deliveries: own,
        done: own.filter((d) => stepStage(d.step) === "done").length,
        absent,
      })
    else if (absent) away.push(courier)
    else free.push(courier)
  }
  return {
    none: {
      home: loose.filter((d) => d.deliveryType === "DeliveryModeOwnFleet"),
      pickup: loose.filter((d) => d.deliveryType === "OnSitePickup"),
      agency: loose.filter((d) => d.deliveryType === "ParcelService"),
      count: loose.length,
    },
    columns,
    free,
    away,
  }
}

/** «Hoy, lun 14 dic», «Mañana, mar 15 dic» o «Jue 17 dic»: el día en la flecha de arriba. */
export function dayButton(day: string, today: string): string {
  const near = dayName(day, today)
  const short = new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replaceAll(".", "")
    .replace(",", "")
  const cap = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`
  return near === "hoy" || near === "mañana" || near === "ayer"
    ? `${cap(near)}, ${short}`
    : cap(short)
}

/** «Jueves 27 de noviembre · hoy». */
export function dayTitle(day: string, today: string): string {
  const near = dayName(day, today)
  return `${longDay(day)}${near === "hoy" || near === "mañana" || near === "ayer" ? ` · ${near}` : ""}`
}

/** «24 – 30 nov» o «29 nov – 5 dic». */
export function weekRange(monday: string): string {
  const end = weekDates(monday)[6] ?? monday
  const month = (day: string) =>
    new Intl.DateTimeFormat("es-PE", { month: "short", timeZone: "UTC" })
      .format(new Date(`${day}T12:00:00Z`))
      .replace(".", "")
      // «dic», no «Dic»: ICU lo da con mayúscula en es-PE; en medio de la línea va en minúscula.
      .toLowerCase()
  const n = (day: string) => Number(day.slice(8))
  return month(monday) === month(end)
    ? `${n(monday)} – ${n(end)} ${month(end)}`
    : `${n(monday)} ${month(monday)} – ${n(end)} ${month(end)}`
}

/** «9 y 13 h» de «9–13 h»: como se escribe en un mensaje. */
function slotWords(label: string): string {
  return label.replace("–", " y ")
}

/**
 * El aviso de «Avisar» (decisión 4), escrito para la clienta: cuándo sale, quién lo lleva y cuánto
 * paga al recibir. Se ve y se puede cambiar antes de abrir el WhatsApp.
 */
export function noticeText(
  d: {
    customerName: string
    number: string
    deliverOn: string | null
    slot: Slot | null
    courierName: string | null
    deliveryType: DeliveryType
    agency: string | null
    tracking: string | null
    balance: Balance
    state: OrderState
  },
  today: string,
  money: (cents: number) => string,
): string {
  const first = d.customerName.trim().split(/\s+/)[0] ?? d.customerName
  const day = d.deliverOn ? dayName(d.deliverOn, today) : null
  const due = d.balance.dueCents > 0 ? ` Al recibir pagas ${money(d.balance.dueCents)}.` : ""
  if (d.deliveryType === "ParcelService" && d.state === "on_the_way")
    return `Hola ${first}, tu pedido ${d.number} va en camino${d.agency ? ` por ${d.agency}` : ""}.${d.tracking ? ` Número de envío: ${d.tracking}.` : ""}${due}`
  if (d.deliveryType === "OnSitePickup")
    return `Hola ${first}, tu pedido ${d.number} está listo para recoger${day ? ` ${day}` : ""}${d.slot ? ` entre ${slotWords(d.slot.label)}` : ""}.${due}`
  const when = `${day ? ` ${day}` : ""}${d.slot ? ` entre ${slotWords(d.slot.label)}` : ""}`
  return `Hola ${first}, tu pedido ${d.number} sale${when}.${d.courierName ? ` Te lo lleva ${d.courierName}.` : ""}${due}`
}

/** El WhatsApp del celular con el aviso escrito; null si el teléfono no se puede leer. */
export function noticeLink(phone: string | null, text: string, country: string | null) {
  const base = phone ? whatsappLink([phone], country) : null
  return base ? `${base}?text=${encodeURIComponent(text)}` : null
}
