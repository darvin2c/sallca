import { randomUUID } from "node:crypto"
import {
  type AppointmentCanceller,
  type AppointmentState,
  type Attendance,
  accountCopy,
  appointment,
  conversation,
  type Db,
  type OpeningHours,
  ORDER_CHANNELS,
  orderBalance,
  product,
  productVariant,
  SERVICE_PLACES,
  type ServicePlace,
  saleOrder,
  saleOrderLine,
  scheduleBlock,
  serviceStaff,
  store,
  storeAgent,
  storeEvent,
  storeHoliday,
  storeMember,
  storePaymentMethod,
  type TeamHours,
} from "@gestoria/db"
import { and, asc, eq, gt, gte, inArray, lt, lte, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { isAgent } from "./agent.js"
import { balanceIn } from "./balance.js"
import { closeDraftIn } from "./bulk-loads.js"
import { freeSlug, makeSku, money, takenSkus } from "./catalog.js"
import { customerForOrderIn } from "./customers.js"
import { upcomingHolidaysIn } from "./delivery.js"
import { advanceOf } from "./on-delivery.js"
import {
  cancelInput,
  cancelOrderIn,
  deliverInput,
  firstPhotosIn,
  lockOrder,
  lockOrderNumbers,
  logEvent,
  markDeliveredIn,
  nextNumber,
  orderInput,
  storeRow,
  variantPrices,
} from "./orders.js"
import { can } from "./permissions.js"
import { autoUnitWithPromotion } from "./pricing.js"
import { holdHoursIn } from "./stock-holds.js"
import { constraintError, inStore, StoreError } from "./stores.js"
import { addDays, dayIn, startOfDay, weekdayOf, zoneOr } from "./time.js"

/**
 * Servicios con agenda. Una venta de servicio es el pedido de siempre (`sale_order.kind` «service»)
 * sin entrega, sin stock y con una cita (`appointment`): lo central es que se agende. El cobro es el
 * de siempre (link, captura o en el local); «atendida» es «entregado» por dentro. Agendar, cambiar la
 * hora, cancelar, «Llegó», «Atendida», «No vino» y confirmar la asistencia son las mismas operaciones
 * para la Agenda, la Bandeja, la vitrina y Sofi: nada se repite en una ruta o en una herramienta.
 *
 * - Horas libres = el horario de atención del local (`store_agent.team_hours`, el de Datos de la
 *   tienda) ∩ el horario de cada persona (`store_member.work_hours`) − bloqueos − feriados − citas.
 *   El paso es la duración redondeada a 5 minutos, entre 15 y 60. La clienta y Sofi solo ven horas
 *   con al menos 30 minutos de margen.
 * - Una persona del equipo puede agendar fuera de horario a sabiendas (`outsideHours`), nunca sobre
 *   otra cita: eso lo rechaza la base (`appointment_no_overlap`) y aquí se dice en claro.
 * - El horario del local y de cada persona se cuenta en la hora de la tienda (`store.time_zone`).
 */

/** Lo que la clienta y Sofi necesitan de margen para agendar. */
export const CLIENT_MARGIN_MS = 30 * 60_000
/** Lo más que se mira de una vez. */
export const MAX_RANGE_DAYS = 31
const MINUTE = 60_000

/** El paso de las horas libres de un servicio: su duración a 5 minutos, entre 15 y 60. */
export function stepMinutesOf(durationMinutes: number): number {
  const rounded = Math.ceil(durationMinutes / 5) * 5
  return Math.min(60, Math.max(15, rounded))
}

/* ------------------------------------------------------------------------- las horas */

const hhmm = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5))

/** Las horas de un horario del equipo para Sofi, como las del recojo (rangos por días ISO 8601). */
function openingOf(hours: TeamHours | null): OpeningHours[] {
  if (!hours) return []
  // Un rango por cada horario distinto: lunes a viernes de siempre, y el sábado corto aparte.
  const out: OpeningHours[] = []
  for (const day of [...hours.days].sort((a, b) => a - b)) {
    const r = hours.byDay?.[String(day)] ?? hours
    const opens = hhmm(r.from)
    const closes = hhmm(r.to)
    const same = out.find((o) => o.opens === opens && o.closes === closes)
    if (same) same.days.push(day)
    else out.push({ days: [day], opens, closes })
  }
  return out
}

interface Range {
  from: number
  to: number
}

/** Los rangos del día de la semana (1 = lunes … 7 = domingo) en minutos desde las 00:00. */
function rangesOn(hours: OpeningHours[], weekday: number): Range[] {
  return hours.filter((h) => h.days.includes(weekday)).map((h) => ({ from: h.opens, to: h.closes }))
}

function intersect(a: Range[], b: Range[]): Range[] {
  const out: Range[] = []
  for (const x of a)
    for (const y of b) {
      const from = Math.max(x.from, y.from)
      const to = Math.min(x.to, y.to)
      if (from < to) out.push({ from, to })
    }
  return out.sort((p, q) => p.from - q.from)
}

const timeWords = (timeZone: string, at: Date) =>
  new Intl.DateTimeFormat("es-PE", {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })
    .format(at)
    .replace(/[ {2}]/g, " ")

/** El horario de una persona del equipo: lo que atiende y cuándo. */
export const workHoursInput = z
  .array(
    z
      .object({
        days: z
          .array(z.number().int().min(1).max(7))
          .min(1, "Elige al menos un día")
          .max(7)
          .transform((days) => [...new Set(days)].sort((a, b) => a - b)),
        opens: z.number().int().min(0).max(1435).multipleOf(5, "Las horas van de 5 en 5 minutos"),
        closes: z.number().int().min(5).max(1440).multipleOf(5, "Las horas van de 5 en 5 minutos"),
      })
      .refine((range) => range.opens < range.closes, {
        message: "La hora de cierre va después de la de apertura",
        path: ["closes"],
      }),
  )
  .max(14, "Hasta 14 rangos")

/* ---------------------------------------------------------------- lo que se sabe del día */

interface Member {
  userId: string
  name: string
  role: string
  attends: boolean
  workHours: OpeningHours[]
}

interface Facts {
  timeZone: string
  storeHours: OpeningHours[]
  members: Member[]
  holidays: Map<string, string>
  blocks: {
    id: string
    staffUserId: string | null
    startsAt: Date
    endsAt: Date
    reason: string | null
  }[]
  busy: { id: string; staffUserId: string; startsAt: Date; endsAt: Date }[]
  staffChoice: "client" | "store"
}

/** Todo lo que cuentan las horas libres entre dos instantes: una sola lectura. */
async function factsIn(tx: Db, storeId: string, from: Date, to: Date): Promise<Facts> {
  const [shop] = await tx
    .select({ timeZone: store.timeZone, staffChoice: store.staffChoice })
    .from(store)
    .where(eq(store.id, storeId))
  if (!shop) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
  const timeZone = zoneOr(shop.timeZone)
  const [agent] = await tx
    .select({ teamHours: storeAgent.teamHours })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  const members = await tx
    .select({
      userId: storeMember.userId,
      name: accountCopy.name,
      role: storeMember.role,
      attends: storeMember.attends,
      workHours: storeMember.workHours,
    })
    .from(storeMember)
    .innerJoin(accountCopy, eq(accountCopy.userId, storeMember.userId))
    .where(eq(storeMember.storeId, storeId))
    .orderBy(asc(accountCopy.name), asc(storeMember.userId))
  const days = dayIn(timeZone, from)
  const holidays = await tx
    .select({ day: storeHoliday.day, name: storeHoliday.name })
    .from(storeHoliday)
    .where(
      and(
        eq(storeHoliday.storeId, storeId),
        gte(storeHoliday.day, addDays(days, -1)),
        lte(storeHoliday.day, dayIn(timeZone, to)),
      ),
    )
  const blocks = await tx
    .select({
      id: scheduleBlock.id,
      staffUserId: scheduleBlock.staffUserId,
      startsAt: scheduleBlock.startsAt,
      endsAt: scheduleBlock.endsAt,
      reason: scheduleBlock.reason,
    })
    .from(scheduleBlock)
    .where(
      and(
        eq(scheduleBlock.storeId, storeId),
        lt(scheduleBlock.startsAt, to),
        gt(scheduleBlock.endsAt, from),
      ),
    )
  const busy = await tx
    .select({
      id: appointment.id,
      staffUserId: appointment.staffUserId,
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
    })
    .from(appointment)
    .where(
      and(
        eq(appointment.storeId, storeId),
        inArray(appointment.state, ["scheduled", "attended"]),
        lt(appointment.startsAt, to),
        gt(appointment.endsAt, from),
      ),
    )
  return {
    timeZone,
    storeHours: openingOf(agent?.teamHours ?? null),
    members: members.map((m) => ({ ...m, workHours: m.workHours ?? [] })),
    holidays: new Map(holidays.map((h) => [h.day, h.name])),
    blocks,
    busy,
    staffChoice: shop.staffChoice,
  }
}

const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) =>
  aStart < bEnd && bStart < aEnd

/**
 * Por qué una persona no puede atender de `start` a `end`, dicho en claro; null si cabe en el horario
 * del local y el suyo, sin feriado, bloqueo ni otra cita. `ignore` es la cita que se está moviendo.
 * Con `inHours` falso (el equipo agenda a sabiendas) solo cuenta la otra cita.
 */
function problemFor(
  facts: Facts,
  member: Member,
  start: Date,
  end: Date,
  options: { inHours: boolean; now: Date; margin: boolean; ignore?: string },
): string | null {
  const name = member.name
  if (options.inHours) {
    if (options.margin && start.getTime() < options.now.getTime() + CLIENT_MARGIN_MS)
      return start.getTime() < options.now.getTime()
        ? "Esa hora ya pasó"
        : "Se agenda con al menos 30 minutos de anticipación"
    const day = dayIn(facts.timeZone, start)
    const midnight = startOfDay(facts.timeZone, day)
    const next = startOfDay(facts.timeZone, addDays(day, 1))
    const holiday = facts.holidays.get(day)
    if (holiday) return `Ese día es feriado (${holiday}): el local no atiende`
    if (end.getTime() > next.getTime()) return "Una cita no puede pasar de un día a otro"
    const weekday = weekdayOf(day) + 1
    const a = Math.round((start.getTime() - midnight.getTime()) / MINUTE)
    const b = Math.round((end.getTime() - midnight.getTime()) / MINUTE)
    const open = rangesOn(facts.storeHours, weekday)
    if (!open.some((r) => r.from <= a && b <= r.to)) return "El local no atiende a esa hora"
    const works = rangesOn(member.workHours, weekday)
    if (!member.attends || !works.some((r) => r.from <= a && b <= r.to))
      return `${name} no atiende a esa hora`
    const block = facts.blocks.find(
      (x) =>
        (x.staffUserId === null || x.staffUserId === member.userId) &&
        overlaps(start.getTime(), end.getTime(), x.startsAt.getTime(), x.endsAt.getTime()),
    )
    if (block) return `Esa hora está bloqueada${block.reason ? ` (${block.reason})` : ""}`
  }
  const clash = facts.busy.find(
    (x) =>
      x.staffUserId === member.userId &&
      x.id !== options.ignore &&
      overlaps(start.getTime(), end.getTime(), x.startsAt.getTime(), x.endsAt.getTime()),
  )
  if (clash) return `${name} ya tiene una cita a esa hora`
  return null
}

/* ------------------------------------------------------------------ el servicio */

async function serviceIn(tx: Db, storeId: string, productId: string) {
  const [row] = await tx
    .select({
      id: product.id,
      name: product.name,
      kind: product.kind,
      status: product.status,
      durationMinutes: product.durationMinutes,
      places: product.places,
      listPriceCents: product.listPriceCents,
    })
    .from(product)
    .where(and(eq(product.id, productId), eq(product.storeId, storeId)))
  if (!row || row.kind !== "service")
    throw new StoreError(404, "NOT_FOUND", "Ese servicio ya no está en el catálogo")
  if (row.status === "discontinued")
    throw new StoreError(409, "DISCONTINUED", "Ese servicio ya no se vende")
  return { ...row, durationMinutes: row.durationMinutes!, places: row.places as ServicePlace[] }
}

/** Quiénes atienden ese servicio: los que dice su ficha o, sin lista, todo el equipo que atiende. */
async function staffOf(tx: Db, storeId: string, productId: string, members: Member[]) {
  const chosen = await tx
    .select({ userId: serviceStaff.userId })
    .from(serviceStaff)
    .where(and(eq(serviceStaff.storeId, storeId), eq(serviceStaff.productId, productId)))
  const ids = new Set(chosen.map((c) => c.userId))
  return members.filter((m) => m.attends && (ids.size === 0 || ids.has(m.userId)))
}

/**
 * Quiénes atienden cada servicio, para que la vitrina pregunte «¿Con quién?». Es la misma lista que
 * usan las horas libres y al agendar (`staffOf`).
 */
export async function staffOfServicesIn(tx: Db, storeId: string, productIds: string[]) {
  const now = new Date()
  const facts = await factsIn(tx, storeId, now, now)
  const out = new Map<string, { userId: string; name: string }[]>()
  for (const id of productIds)
    out.set(
      id,
      (await staffOf(tx, storeId, id, facts.members)).map((m) => ({
        userId: m.userId,
        name: m.name,
      })),
    )
  return { staffChoice: facts.staffChoice, byService: out }
}

/* --------------------------------------------------------------- las horas libres */

export interface Slot {
  startsAt: string
  endsAt: string
  /** Quiénes pueden a esa hora (con «Cualquiera», alguno de ellos). */
  staff: { userId: string; name: string }[]
}

export interface FreeDay {
  day: string
  /** Por qué no hay horas ese día (feriado), si se sabe. */
  closed: string | null
  slots: Slot[]
}

export const availabilityQuery = z.object({
  productId: z.uuid("Elige el servicio"),
  from: z.iso.date("Elige el día"),
  to: z.iso.date("Elige el día").optional(),
  /** Una persona, o nada (o «any») para «Cualquiera». */
  staff: z.string().max(80).optional(),
})
export type AvailabilityQuery = z.infer<typeof availabilityQuery>

/**
 * Las horas libres de un servicio entre dos días de la tienda, para la clienta y Sofi (con el margen
 * de 30 minutos) o para el equipo (`audience` «team»: sin margen, todavía dentro de horario). Sirve
 * a las rutas, a la vitrina y a las herramientas de Sofi: es la única cuenta.
 */
export async function freeSlotsIn(
  tx: Db,
  storeId: string,
  query: AvailabilityQuery,
  options: { audience: "client" | "team"; now?: Date },
) {
  const now = options.now ?? new Date()
  const service = await serviceIn(tx, storeId, query.productId)
  const clock = zoneOr(
    (await tx.select({ z: store.timeZone }).from(store).where(eq(store.id, storeId)))[0]?.z,
  )
  const first = query.from
  const last = query.to ?? query.from
  if (last < first) throw new StoreError(400, "VALIDATION_ERROR", "El rango va al revés")
  const days: string[] = []
  for (let day = first; day <= last && days.length <= MAX_RANGE_DAYS; day = addDays(day, 1))
    days.push(day)
  if (days.length > MAX_RANGE_DAYS)
    throw new StoreError(400, "VALIDATION_ERROR", `Mira hasta ${MAX_RANGE_DAYS} días a la vez`)
  const from = startOfDay(clock, first)
  const to = startOfDay(clock, addDays(last, 1))
  const facts = await factsIn(tx, storeId, from, to)
  let team = await staffOf(tx, storeId, service.id, facts.members)
  // Si la tienda asigna, la clienta no elige: se ofrece «Cualquiera».
  const wanted = query.staff && query.staff !== "any" ? query.staff : null
  if (wanted) {
    if (options.audience === "client" && facts.staffChoice === "store")
      throw new StoreError(409, "STAFF_ASSIGNED", "Aquí la tienda asigna quién atiende")
    team = team.filter((m) => m.userId === wanted)
  }
  const step = stepMinutesOf(service.durationMinutes)
  const result: FreeDay[] = []
  for (const day of days) {
    const midnight = startOfDay(facts.timeZone, day)
    const weekday = weekdayOf(day) + 1
    const holiday = facts.holidays.get(day) ?? null
    const slots = new Map<number, Slot>()
    if (!holiday)
      for (const member of team) {
        const ranges = intersect(
          rangesOn(facts.storeHours, weekday),
          rangesOn(member.workHours, weekday),
        )
        for (const range of ranges)
          for (let at = range.from; at + service.durationMinutes <= range.to; at += step) {
            const start = new Date(midnight.getTime() + at * MINUTE)
            const end = new Date(start.getTime() + service.durationMinutes * MINUTE)
            const why = problemFor(facts, member, start, end, {
              inHours: true,
              now,
              margin: options.audience === "client",
            })
            if (why) continue
            const slot = slots.get(start.getTime()) ?? {
              startsAt: start.toISOString(),
              endsAt: end.toISOString(),
              staff: [],
            }
            slot.staff.push({ userId: member.userId, name: member.name })
            slots.set(start.getTime(), slot)
          }
      }
    result.push({
      day,
      closed: holiday ? `Feriado: ${holiday}` : null,
      slots: [...slots.entries()].sort((a, b) => a[0] - b[0]).map(([, slot]) => slot),
    })
  }
  return {
    timeZone: facts.timeZone,
    service: { id: service.id, name: service.name, durationMinutes: service.durationMinutes },
    stepMinutes: step,
    staffChoice: facts.staffChoice,
    /** Sin horario de atención del local no hay horas que ofrecer: «Lo que falta». */
    missing: facts.storeHours.length === 0 ? ("opening_hours" as const) : null,
    days: result,
  }
}

export async function availability(
  appDb: Db,
  person: Person,
  storeId: string,
  query: AvailabilityQuery,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", (tx) =>
    freeSlotsIn(tx, storeId, query, { audience: "team", now }),
  )
}

/* -------------------------------------------------------------------- agendar */

export const bookInput = z.object({
  productId: z.uuid("Elige el servicio"),
  startsAt: z.iso.datetime({ offset: true, error: "Elige la hora" }),
  /** Quién atiende; nulo o ausente: «Cualquiera» (o lo que asigna la tienda). */
  staffUserId: z.string().max(80).nullable().default(null),
  place: z.enum(SERVICE_PLACES).optional(),
  /** El equipo agenda fuera de horario a sabiendas; Sofi y la vitrina, nunca. */
  outsideHours: z.boolean().default(false),
  customerId: orderInput.shape.customerId,
  customerName: orderInput.shape.customerName,
  customerPhone: orderInput.shape.customerPhone,
  channel: orderInput.shape.channel,
  /** Con «a domicilio»: dónde. Sofi y la vitrina la piden siempre; el equipo puede escribirla después. */
  address: orderInput.shape.address,
  notes: orderInput.shape.notes,
  /** Cómo paga: un medio de la tienda; sin él, el que corresponde a «Cuándo te pagan». */
  paymentMethodId: z.uuid("Elige cómo paga").nullable().default(null),
  conversationId: z.uuid("Ese chat ya no está").nullable().default(null),
  /** Con la misma clave, repetir el envío (doble toque) devuelve la misma cita. */
  clientKey: z.uuid().nullable().default(null),
})
export type BookInput = z.infer<typeof bookInput>

/** Un cruce con otra cita, dicho a quien agenda (la base lo decide; también si dos llegan a la vez). */
const overlapError = () =>
  new StoreError(
    409,
    "APPOINTMENT_OVERLAP",
    "Esa persona ya tiene una cita a esa hora. Elige otra hora u otra persona.",
  )

/** Lo que la base rechaza al agendar, en claro: el cruce (también un empate de dos a la vez). */
export function translated(error: unknown): never {
  const known = constraintError(error)
  if (known) throw known
  const code =
    (error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code
  // 23P01: la exclusión de cruces. 40P01: dos cambios se esperaron entre sí y la base cortó uno.
  if (code === "23P01") throw overlapError()
  if (code === "40P01")
    throw new StoreError(
      409,
      "APPOINTMENT_BUSY",
      "Otra persona cambió esta cita al mismo tiempo; vuelve a intentarlo.",
    )
  throw error
}

/** Dónde se atiende: el que se eligió o, sin él, el local si el servicio lo tiene; si no, el primero. */
export function placeOf(places: readonly ServicePlace[], wanted?: ServicePlace): ServicePlace {
  const place = wanted ?? (places.includes("local") ? "local" : places[0]!)
  if (!places.includes(place))
    throw new StoreError(409, "PLACE", "Ese servicio no se atiende en ese lugar", {
      place: "Elige uno de los lugares del servicio",
    })
  return place
}

/** Un candado por persona: dos citas de la misma persona se escriben de a una, sin esperas cruzadas. */
async function lockStaff(tx: Db, storeId: string, userIds: string[]) {
  for (const id of [...new Set(userIds)].sort())
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtextextended(${`cita:${storeId}:${id}`}, 0))`,
    )
}

/**
 * Quién se queda con una hora cuando se dice «Cualquiera»: de los que pueden, el que menos citas
 * lleva ese día; si empatan, el primero por nombre.
 */
function pickFree(facts: Facts, candidates: Member[], day: string, free: Set<string>) {
  const load = (m: Member) =>
    facts.busy.filter(
      (b) => b.staffUserId === m.userId && dayIn(facts.timeZone, b.startsAt) === day,
    ).length
  return candidates
    .filter((m) => free.has(m.userId))
    .sort((a, b) => load(a) - load(b) || a.name.localeCompare(b.name, "es"))[0]
}

/**
 * Agenda: crea la venta (sin entrega, con la línea del servicio) y su cita, en una sola transacción.
 * El precio es el del catálogo con su promoción; se cobra como dice «Cuándo te pagan»: en el local
 * (la venta nace «por cobrar» y se cobra al atender), un adelanto (por pagar hasta que llegue; la hora
 * queda reservada las horas de la tienda) o todo antes.
 */
export async function bookIn(
  tx: Db,
  actorUserId: string,
  storeId: string,
  input: BookInput,
  options: {
    now?: Date
    /** La ficha que ya abrió este mismo carrito de la vitrina: la misma clienta, sin otra ficha. */
    cartCustomerId?: string | null
  } = {},
) {
  const now = options.now ?? new Date()
  const byAgent = isAgent(actorUserId)
  if (byAgent && input.outsideHours)
    throw new StoreError(
      409,
      "OUTSIDE_HOURS",
      "Solo una persona del equipo agenda fuera de horario",
    )
  if (input.clientKey) {
    const [again] = await tx
      .select({ id: appointment.id, orderId: saleOrder.id, state: saleOrder.state })
      .from(appointment)
      .innerJoin(saleOrder, eq(saleOrder.id, appointment.orderId))
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.clientKey, input.clientKey)))
    // Una cita anulada cuenta como inexistente: se agenda de nuevo, con otra clave (la suya queda
    // en la anulada).
    if (again && again.state !== "cancelled") return again.id
    if (again) input = { ...input, clientKey: randomUUID() }
  }
  const shop = await storeRow(tx, storeId)
  const [config] = await tx
    .select({
      sells: store.sells,
      staffChoice: store.staffChoice,
      payTiming: store.payTiming,
      advancePercent: store.advancePercent,
    })
    .from(store)
    .where(eq(store.id, storeId))
  if (config?.sells !== "services")
    throw new StoreError(409, "NOT_SERVICES", "Esta tienda vende productos: no agenda citas")
  const service = await serviceIn(tx, storeId, input.productId)
  const place = placeOf(service.places, input.place)
  if (byAgent && place === "home" && !input.address)
    throw new StoreError(400, "ADDRESS", "Escribe la dirección donde te atendemos", {
      address: "Escribe la dirección donde te atendemos",
    })
  const start = new Date(input.startsAt)
  const end = new Date(start.getTime() + service.durationMinutes * MINUTE)
  const facts = await factsIn(
    tx,
    storeId,
    new Date(start.getTime() - DAY_MS),
    new Date(end.getTime() + DAY_MS),
  )
  const team = await staffOf(tx, storeId, service.id, facts.members)
  const day = dayIn(facts.timeZone, start)
  // Quién atiende: la que se eligió, o alguien libre con «Cualquiera» (o si la tienda asigna).
  let chosen: Member | undefined
  if (input.staffUserId && !(byAgent && config.staffChoice === "store")) {
    chosen = facts.members.find((m) => m.userId === input.staffUserId)
    if (!chosen || (!input.outsideHours && !team.some((m) => m.userId === chosen!.userId)))
      throw new StoreError(409, "STAFF", "Esa persona no atiende ese servicio", {
        staffUserId: "Elige a quien atiende",
      })
  } else {
    const free = new Set(
      team
        .filter(
          (m) =>
            !problemFor(facts, m, start, end, {
              inHours: !input.outsideHours,
              now,
              margin: byAgent,
            }),
        )
        .map((m) => m.userId),
    )
    chosen = pickFree(
      facts,
      input.outsideHours ? facts.members.filter((m) => m.attends) : team,
      day,
      free,
    )
    if (!chosen) {
      const reason = team[0]
        ? problemFor(facts, team[0], start, end, {
            inHours: !input.outsideHours,
            now,
            margin: byAgent,
          })
        : "Nadie atiende ese servicio todavía"
      throw new StoreError(
        409,
        "NOT_FREE",
        team.length > 0 && team.length > 1
          ? "Esa hora ya no está libre. Elige otra."
          : (reason ?? "Esa hora ya no está libre. Elige otra."),
      )
    }
  }
  const why = problemFor(facts, chosen, start, end, {
    inHours: !input.outsideHours,
    now,
    margin: byAgent,
  })
  if (why) throw new StoreError(409, "NOT_FREE", why, { startsAt: why })

  // Agendada desde un chat, la venta viene por el canal de ese chat (Reportes la cuenta ahí).
  const [chat] = input.conversationId
    ? await tx
        .select({ channel: conversation.channel })
        .from(conversation)
        .where(and(eq(conversation.storeId, storeId), eq(conversation.id, input.conversationId)))
    : []
  const channel =
    input.channel === "other"
      ? (ORDER_CHANNELS.find((one) => one === chat?.channel) ?? input.channel)
      : input.channel

  // La clienta (nunca por el teléfono) y el precio de hoy, con su promoción.
  const client = await customerForOrderIn(tx, storeId, actorUserId, input, {
    conversationId: input.conversationId,
    cartCustomerId: options.cartCustomerId,
  })
  if (!client && !input.customerName)
    throw new StoreError(400, "VALIDATION_ERROR", "Escribe el nombre de la clienta", {
      customerName: "Escribe el nombre de la clienta",
    })
  const today = dayIn(facts.timeZone, now)
  const [variant] = await tx
    .select({ id: productVariant.id })
    .from(productVariant)
    .where(and(eq(productVariant.productId, service.id), sql`${productVariant.removedAt} is null`))
  if (!variant) throw new StoreError(409, "NO_VARIANT", "Ese servicio no tiene precio")
  const [row] = await variantPrices(tx, storeId, today, [variant.id], undefined, { now })
  if (!row) throw new StoreError(409, "NO_VARIANT", "Ese servicio no tiene precio")
  const selected = autoUnitWithPromotion(row.pricing, row.promotions, 1)
  const priceCents = selected.cents
  const promotion = selected.promotion

  // Cuándo te pagan: en el local, adelanto o todo antes.
  const methods = await tx
    .select()
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
    .orderBy(asc(storePaymentMethod.createdAt))
  const wantsStoreMethod = config.payTiming !== "upfront"
  const method = input.paymentMethodId
    ? methods.find((m) => m.id === input.paymentMethodId)
    : methods.find((m) => (m.collection === "on_delivery") === wantsStoreMethod)
  if (!method)
    throw new StoreError(
      409,
      "NO_PAYMENT_METHOD",
      wantsStoreMethod
        ? "Falta un medio para cobrar en el local: enciéndelo en Ajustes › Cobros"
        : "Falta un medio para cobrar antes: enciéndelo en Ajustes › Cobros",
      { paymentMethodId: "Elige cómo paga" },
    )
  const advanceCents =
    method.collection === "on_delivery" && config.payTiming === "advance" && config.advancePercent
      ? advanceOf(
          "percent",
          { totalCents: priceCents, deliveryCents: 0 },
          shop.currency,
          config.advancePercent,
        )
      : 0
  const owes = method.collection !== "on_delivery" || advanceCents > 0
  const state = owes ? ("to_pay" as const) : ("to_ship" as const)
  // La hora queda reservada las horas de la tienda mientras no pague; si la cita es antes, hasta ella.
  let heldUntil: Date | null = null
  if (state === "to_pay") {
    heldUntil = new Date(now.getTime() + (await holdHoursIn(tx, storeId)) * 3_600_000)
    if (start > now && start < heldUntil) heldUntil = start
  }

  await lockStaff(tx, storeId, [chosen.userId])
  await lockOrderNumbers(tx, storeId)
  const number = await nextNumber(tx, storeId, false, { lock: false })
  try {
    const [order] = await tx
      .insert(saleOrder)
      .values({
        storeId,
        number,
        state,
        heldUntil,
        channel,
        conversationId: input.conversationId,
        customerId: client?.id ?? null,
        customerName: client?.name ?? input.customerName,
        customerPhone: client ? client.phone : input.customerPhone,
        address: place === "home" ? input.address : "",
        notes: input.notes,
        deliveryName: "Sin entrega",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentMethodId: method.id,
        paymentName: method.name,
        paymentCollection: method.collection,
        paymentDetails: method.details,
        itemsAutoCents: priceCents,
        subtotalCents: priceCents,
        totalCents: priceCents,
        advanceCents,
        clientKey: input.clientKey,
        kind: "service",
        createdBy: actorUserId,
      })
      .returning()
    await tx.insert(saleOrderLine).values({
      storeId,
      orderId: order!.id,
      position: 0,
      productId: service.id,
      variantId: variant.id,
      productName: service.name,
      variantName: "Única",
      sku: row.sku,
      quantity: 1,
      listUnitCents: row.pricing.listUnitCents,
      autoUnitCents: priceCents,
      floorUnitCents: priceCents,
      unitCents: priceCents,
      promotionId: promotion?.id ?? null,
      promotionName: promotion?.name ?? null,
      costCaptured: true,
    })
    const [made] = await tx
      .insert(appointment)
      .values({
        storeId,
        orderId: order!.id,
        productId: service.id,
        staffUserId: chosen.userId,
        startsAt: start,
        endsAt: end,
        place,
        outsideHours: input.outsideHours,
        createdBy: actorUserId,
      })
      .returning({ id: appointment.id })
    await logEvent(tx, storeId, order!.id, actorUserId, "created", {
      channel,
      service: service.name,
      ...(advanceCents > 0 ? { advance: advanceCents } : {}),
    })
    await logEvent(tx, storeId, order!.id, actorUserId, "appointment", {
      step: "booked",
      startsAt: start.toISOString(),
      staff: chosen.name,
      ...(input.outsideHours ? { outsideHours: true } : {}),
    })
    return made!.id
  } catch (error) {
    translated(error)
  }
}

const DAY_MS = 86_400_000

export async function bookAppointment(
  appDb: Db,
  person: Person,
  storeId: string,
  input: BookInput,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const id = await bookIn(tx, person.userId, storeId, input)
    return appointmentDetailIn(tx, storeId, id)
  })
}

/* ------------------------------------------------------------------ la agenda */

export const agendaQuery = z.object({
  /** Un día, o la semana que lo contiene si `view` es «week». */
  day: z.iso.date("Elige el día"),
  view: z.enum(["day", "week"]).default("day"),
  /** Solo las de una persona. */
  staff: z.string().max(80).optional(),
})
export type AgendaQuery = z.infer<typeof agendaQuery>

/** Los pasos que ve la persona de una venta de servicio, con su etiqueta; los dice el servidor. */
export const SERVICE_STEPS = [
  { key: "to_pay", label: "Por cobrar" },
  { key: "to_confirm", label: "Pago por confirmar" },
  { key: "paid", label: "Pagada" },
  { key: "delivered", label: "Atendida" },
  { key: "cancelled", label: "Anulada" },
] as const
export type ServiceStep = (typeof SERVICE_STEPS)[number]["key"]

export const ATTENDANCE_WORDS: Record<Attendance, string> = {
  pending: "Asistencia por confirmar",
  confirmed: "Asistencia confirmada",
}

/** El paso de una venta de servicio y su camino: lo hecho, lo que sigue y lo que no pasó. */
export function serviceStepsOf(step: ServiceStep) {
  const path: ServiceStep[] = ["to_pay", "to_confirm", "paid", "delivered"]
  const at = path.indexOf(step)
  return {
    step,
    label: SERVICE_STEPS.find((s) => s.key === step)!.label,
    path: SERVICE_STEPS.filter((s) => s.key !== "cancelled" || step === "cancelled").map((s) => ({
      key: s.key,
      label: s.label,
      status:
        step === "cancelled"
          ? s.key === "cancelled"
            ? ("current" as const)
            : ("skipped" as const)
          : s.key === step
            ? ("current" as const)
            : path.indexOf(s.key) < at
              ? ("done" as const)
              : ("todo" as const),
    })),
  }
}

export function stepKeyOf(
  order: { state: string },
  balance: { paid: boolean; pendingCents: number },
) {
  if (order.state === "cancelled" || order.state === "delivered") return order.state as ServiceStep
  if (balance.paid) return "paid" as const
  return balance.pendingCents > 0 ? ("to_confirm" as const) : ("to_pay" as const)
}

const rowSelect = {
  id: appointment.id,
  orderId: appointment.orderId,
  number: saleOrder.code,
  state: appointment.state,
  attendance: appointment.attendance,
  place: appointment.place,
  startsAt: appointment.startsAt,
  endsAt: appointment.endsAt,
  arrivedAt: appointment.arrivedAt,
  cancelReason: appointment.cancelReason,
  cancelledBy: appointment.cancelledBy,
  outsideHours: appointment.outsideHours,
  version: appointment.version,
  staffUserId: appointment.staffUserId,
  staffName: accountCopy.name,
  productId: appointment.productId,
  serviceName: product.name,
  durationMinutes: product.durationMinutes,
  orderState: saleOrder.state,
  customerId: saleOrder.customerId,
  customerName: saleOrder.customerName,
  customerPhone: saleOrder.customerPhone,
  address: saleOrder.address,
  notes: saleOrder.notes,
  conversationId: saleOrder.conversationId,
  totalCents: saleOrder.totalCents,
  advanceCents: saleOrder.advanceCents,
  paymentName: saleOrder.paymentName,
  paymentCollection: saleOrder.paymentCollection,
  currency: saleOrder.currency,
}

/** Cada cita con lo que la pantalla necesita: el paso de su venta, su saldo y quién atiende. */
async function dressed<
  R extends { orderId: string; orderState: string; totalCents: number; attendance: Attendance },
>(tx: Db, rows: R[]) {
  const balances = new Map(
    (
      await tx
        .select()
        .from(orderBalance)
        .where(
          inArray(
            orderBalance.orderId,
            rows.map((r) => r.orderId),
          ),
        )
    ).map((b) => [b.orderId, b]),
  )
  return rows.map((row) => {
    const b = balances.get(row.orderId)
    const balance = {
      paid: Boolean(b?.paid),
      pendingCents: Number(b?.pendingCents ?? 0),
      dueCents: Number(b?.dueCents ?? row.totalCents),
      confirmedCents: Number(b?.confirmedCents ?? 0),
    }
    const step = stepKeyOf({ state: row.orderState }, balance)
    return {
      ...row,
      balance,
      ...serviceStepsOf(step),
      attendanceLabel: ATTENDANCE_WORDS[row.attendance],
    }
  })
}

const baseQuery = (tx: Db) =>
  tx
    .select(rowSelect)
    .from(appointment)
    .innerJoin(saleOrder, eq(saleOrder.id, appointment.orderId))
    .innerJoin(product, eq(product.id, appointment.productId))
    .innerJoin(accountCopy, eq(accountCopy.userId, appointment.staffUserId))

/** La cita con su venta, sus pasos y quién atiende. */
export async function appointmentDetailIn(tx: Db, storeId: string, appointmentId: string) {
  if (!z.uuid().safeParse(appointmentId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  const [row] = await baseQuery(tx).where(
    and(eq(appointment.id, appointmentId), eq(appointment.storeId, storeId)),
  )
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  const [one] = await dressed(tx, [row])
  const { timeZone } = await factsClockIn(tx, storeId)
  // La foto del servicio, para la tarjeta de la cita en la Bandeja.
  const photoId = (await firstPhotosIn(tx, storeId, [row.productId])).get(row.productId) ?? null
  return {
    ...one!,
    photoId,
    timeZone,
    when: timeWords(timeZone, row.startsAt),
  }
}

async function factsClockIn(tx: Db, storeId: string) {
  const [shop] = await tx
    .select({ timeZone: store.timeZone })
    .from(store)
    .where(eq(store.id, storeId))
  return { timeZone: zoneOr(shop?.timeZone) }
}

/** Una semana empieza el lunes. */
export const weekStart = (day: string) => addDays(day, -weekdayOf(day))

/**
 * La agenda de un día o de una semana: las citas de cada persona (con la venta y su paso), los
 * bloqueos, los feriados y quién atiende, para la pantalla. Cada persona es una columna.
 */
export async function agendaIn(tx: Db, storeId: string, query: AgendaQuery) {
  const { timeZone } = await factsClockIn(tx, storeId)
  const first = query.view === "week" ? weekStart(query.day) : query.day
  const last = query.view === "week" ? addDays(first, 6) : query.day
  const from = startOfDay(timeZone, first)
  const to = startOfDay(timeZone, addDays(last, 1))
  const facts = await factsIn(tx, storeId, from, to)
  const rows = await baseQuery(tx)
    .where(
      and(
        eq(appointment.storeId, storeId),
        gte(appointment.startsAt, from),
        lt(appointment.startsAt, to),
        query.staff ? eq(appointment.staffUserId, query.staff) : undefined,
      ),
    )
    .orderBy(asc(appointment.startsAt))
  return {
    timeZone,
    today: dayIn(timeZone),
    from: first,
    to: last,
    view: query.view,
    openingHours: facts.storeHours,
    staff: facts.members
      .filter((m) => m.attends)
      .map((m) => ({ userId: m.userId, name: m.name, workHours: m.workHours })),
    appointments: await dressed(tx, rows),
    blocks: facts.blocks.filter(
      (b) => !query.staff || b.staffUserId === query.staff || b.staffUserId === null,
    ),
    holidays: [...facts.holidays.entries()]
      .filter(([day]) => day >= first && day <= last)
      .map(([day, name]) => ({ day, name })),
  }
}

export async function agenda(appDb: Db, person: Person, storeId: string, query: AgendaQuery) {
  return inStore(appDb, person, storeId, "sales.handle", (tx) => agendaIn(tx, storeId, query))
}

export async function appointmentDetail(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
) {
  return inStore(appDb, person, storeId, "sales.handle", (tx) =>
    appointmentDetailIn(tx, storeId, appointmentId),
  )
}

/* ------------------------------------------------------------ cambiar la hora y el resto */

async function lockAppointment(tx: Db, storeId: string, appointmentId: string) {
  if (!z.uuid().safeParse(appointmentId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  const [row] = await tx
    .select()
    .from(appointment)
    .where(and(eq(appointment.id, appointmentId), eq(appointment.storeId, storeId)))
    .for("update")
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  return row
}

/** Lee la cita sin bloquearla: para tomar primero la venta (el orden de bloqueo es venta, luego cita). */
async function peekAppointment(tx: Db, storeId: string, appointmentId: string) {
  if (!z.uuid().safeParse(appointmentId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  const [row] = await tx
    .select()
    .from(appointment)
    .where(and(eq(appointment.id, appointmentId), eq(appointment.storeId, storeId)))
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa cita ya no está")
  return row
}

const stateWords: Record<AppointmentState, string> = {
  scheduled: "está por atender",
  attended: "ya fue atendida",
  no_show: "figura como «No vino»",
  cancelled: "está anulada",
}

function mustBe(row: { state: AppointmentState }, allowed: AppointmentState[]) {
  if (!allowed.includes(row.state))
    throw new StoreError(
      409,
      "APPOINTMENT_STATE",
      `La cita ${stateWords[row.state]}. Recarga para verla.`,
    )
}

function stale(row: { version: number }, version: number | undefined) {
  if (version !== undefined && row.version !== version)
    throw new StoreError(
      409,
      "STALE",
      "Alguien cambió esta cita mientras la mirabas. Recarga para verla.",
    )
}

export const moveInput = z.object({
  startsAt: z.iso.datetime({ offset: true, error: "Elige la hora" }),
  /** Pasarla a otra persona; ausente: la misma. */
  staffUserId: z.string().max(80).optional(),
  outsideHours: z.boolean().default(false),
  /** La versión de la cita que vio la pantalla. */
  version: z.number().int().min(1).optional(),
})
export type MoveInput = z.infer<typeof moveInput>

/**
 * Cambiar la hora: la misma cita y la misma venta, movidas. La asistencia vuelve a «pendiente»; el
 * dinero se queda con la venta. También una que figura como «No vino» vuelve a estar por atender.
 */
export async function moveIn(
  tx: Db,
  actorUserId: string,
  storeId: string,
  appointmentId: string,
  input: MoveInput,
  options: { now?: Date } = {},
) {
  const now = options.now ?? new Date()
  const byAgent = isAgent(actorUserId)
  if (byAgent && input.outsideHours)
    throw new StoreError(
      409,
      "OUTSIDE_HOURS",
      "Solo una persona del equipo agenda fuera de horario",
    )
  // Siempre primero la venta, luego la cita (como anular): el mismo orden en todos los caminos.
  const peek = await peekAppointment(tx, storeId, appointmentId)
  const order = await lockOrder(tx, storeId, peek.orderId)
  const staffId = input.staffUserId ?? peek.staffUserId
  if (byAgent && staffId !== peek.staffUserId)
    throw new StoreError(409, "STAFF", "Pasarla a otra persona lo decide el equipo")
  await lockStaff(tx, storeId, [peek.staffUserId, staffId])
  const row = await lockAppointment(tx, storeId, appointmentId)
  stale(row, input.version)
  mustBe(row, ["scheduled", "no_show"])
  if (order.state === "cancelled" || order.state === "delivered")
    throw new StoreError(409, "ORDER_STATE", `La venta ${order.code} ya está cerrada.`)
  const service = await serviceIn(tx, storeId, row.productId)
  const start = new Date(input.startsAt)
  const end = new Date(start.getTime() + service.durationMinutes * MINUTE)
  const facts = await factsIn(
    tx,
    storeId,
    new Date(start.getTime() - DAY_MS),
    new Date(end.getTime() + DAY_MS),
  )
  const member = facts.members.find((m) => m.userId === staffId)
  if (!member) throw new StoreError(409, "STAFF", "Esa persona ya no está en el equipo")
  const why = problemFor(facts, member, start, end, {
    inHours: !input.outsideHours,
    now,
    margin: byAgent,
    ignore: row.id,
  })
  if (why) throw new StoreError(409, "NOT_FREE", why, { startsAt: why })
  try {
    await tx
      .update(appointment)
      .set({
        startsAt: start,
        endsAt: end,
        staffUserId: staffId,
        state: "scheduled",
        attendance: "pending",
        arrivedAt: null,
        outsideHours: input.outsideHours,
        version: sql`${appointment.version} + 1`,
        updatedAt: now,
      })
      .where(eq(appointment.id, row.id))
  } catch (error) {
    translated(error)
  }
  // Mientras no pague, la hora queda reservada hasta lo que dura la reserva (o hasta la cita).
  if (order.state === "to_pay" && order.heldUntil && start > now && start < order.heldUntil)
    await tx
      .update(saleOrder)
      .set({ heldUntil: start, updatedAt: now })
      .where(eq(saleOrder.id, order.id))
  await logEvent(tx, storeId, order.id, actorUserId, "appointment", {
    step: "moved",
    from: row.startsAt.toISOString(),
    startsAt: start.toISOString(),
    staff: member.name,
    ...(staffId !== row.staffUserId ? { reassigned: true } : {}),
    ...(input.outsideHours ? { outsideHours: true } : {}),
  })
}

export async function moveAppointment(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  input: MoveInput,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    await moveIn(tx, person.userId, storeId, appointmentId, input)
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

export const cancelAppointmentInput = cancelInput.extend({
  /** Quién anula: la clienta (avisó), el negocio u otro motivo. */
  by: z.enum(["customer", "business", "other"]).default("business"),
})

/**
 * Cancelar la cita es anular su venta (`cancelOrderIn`): con dinero hace lo de «Anular el pedido»
 * (devolución o saldo a favor, la regla de siempre), sin una regla nueva. La hora queda libre.
 */
export async function cancelAppointmentIn(
  tx: Db,
  actorUserId: string,
  storeId: string,
  appointmentId: string,
  input: z.infer<typeof cancelAppointmentInput>,
  role: Parameters<typeof can>[0],
) {
  const peek = await peekAppointment(tx, storeId, appointmentId)
  await lockOrder(tx, storeId, peek.orderId)
  const row = await lockAppointment(tx, storeId, appointmentId)
  if (row.state === "cancelled")
    throw new StoreError(409, "APPOINTMENT_STATE", "La cita ya está anulada. Recarga para verla.")
  if (row.state === "attended")
    throw new StoreError(409, "APPOINTMENT_STATE", "La cita ya fue atendida: no se anula.")
  await cancelOrderIn(tx, storeId, actorUserId, row.orderId, input.reason, {
    mayCancelPaid: can(role, "payments.confirm"),
    refundAll: input.refundAll,
    refund: input.refund,
    notify: input.notify,
    appointmentCancelledBy: input.by satisfies AppointmentCanceller,
  })
}

export async function cancelAppointment(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  input: z.infer<typeof cancelAppointmentInput>,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, role) => {
    await cancelAppointmentIn(tx, person.userId, storeId, appointmentId, input, role)
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

/** «Llegó»: un hecho con hora, no un estado. */
export async function markArrived(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const { orderId } = await peekAppointment(tx, storeId, appointmentId)
    await lockOrder(tx, storeId, orderId)
    const row = await lockAppointment(tx, storeId, appointmentId)
    mustBe(row, ["scheduled"])
    if (!row.arrivedAt) {
      // Ya está en el local: una venta por pagar deja de vencer, o se anularía mientras la atienden.
      await tx.update(saleOrder).set({ heldUntil: null }).where(eq(saleOrder.id, orderId))
      await tx
        .update(appointment)
        .set({ arrivedAt: now, version: sql`${appointment.version} + 1`, updatedAt: now })
        .where(eq(appointment.id, row.id))
      await logEvent(tx, storeId, row.orderId, person.userId, "appointment", { step: "arrived" })
    }
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

/**
 * Confirmar la asistencia: solo informa; no cambia el estado de la cita. La misma operación sirve a
 * la persona del equipo y a Sofi, cuando la clienta responde «sí» al recordatorio.
 */
export async function confirmAttendanceIn(
  tx: Db,
  actorUserId: string,
  storeId: string,
  appointmentId: string,
) {
  const row = await lockAppointment(tx, storeId, appointmentId)
  mustBe(row, ["scheduled"])
  if (row.attendance !== "confirmed") {
    await tx
      .update(appointment)
      .set({
        attendance: "confirmed",
        version: sql`${appointment.version} + 1`,
        updatedAt: new Date(),
      })
      .where(eq(appointment.id, row.id))
    await logEvent(tx, storeId, row.orderId, actorUserId, "appointment", {
      step: "attendance_confirmed",
    })
  }
}

export async function confirmAttendance(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    await confirmAttendanceIn(tx, person.userId, storeId, appointmentId)
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

export const appointmentAddressInput = z.object({
  address: orderInput.shape.address.pipe(z.string().min(1, "Escribe la dirección")),
})

/** Escribir o corregir la dirección de una cita a domicilio que sigue abierta. */
export async function setAppointmentAddress(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  input: z.infer<typeof appointmentAddressInput>,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const peek = await peekAppointment(tx, storeId, appointmentId)
    await lockOrder(tx, storeId, peek.orderId)
    const row = await lockAppointment(tx, storeId, appointmentId)
    mustBe(row, ["scheduled", "no_show"])
    if (row.place !== "home")
      throw new StoreError(409, "PLACE", "Esta cita no es a domicilio: no lleva dirección")
    await tx
      .update(saleOrder)
      .set({ address: input.address, updatedAt: new Date() })
      .where(eq(saleOrder.id, row.orderId))
    await logEvent(tx, storeId, row.orderId, person.userId, "appointment", { step: "address" })
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

/**
 * «No vino»: solo después de la hora de la cita. La venta sigue abierta: la persona decide si se
 * anula (con su dinero) o se le da otra hora (cambiar la hora la deja por atender).
 */
export async function markNoShow(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const row = await lockAppointment(tx, storeId, appointmentId)
    mustBe(row, ["scheduled"])
    if (now < row.startsAt)
      throw new StoreError(
        409,
        "TOO_EARLY",
        "Todavía no es la hora de la cita: «No vino» se marca después. Si avisó, anula la cita.",
      )
    if (row.arrivedAt)
      throw new StoreError(409, "ARRIVED", "La clienta ya llegó: márcala como atendida.")
    await tx
      .update(appointment)
      .set({ state: "no_show", version: sql`${appointment.version} + 1`, updatedAt: now })
      .where(eq(appointment.id, row.id))
    await logEvent(tx, storeId, row.orderId, person.userId, "appointment", { step: "no_show" })
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

export const attendInput = deliverInput

/**
 * «Atendida»: cierra la venta como entregada (la de siempre: nada se entrega sin el total pagado; si
 * se cobra en el local, aquí se cobra, con su medio y su vuelto) y la cita como atendida.
 */
export async function markAttended(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
  input: z.input<typeof attendInput>,
  now = new Date(),
) {
  const parsed = attendInput.parse(input)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const peek = await peekAppointment(tx, storeId, appointmentId)
    await lockOrder(tx, storeId, peek.orderId)
    const row = await lockAppointment(tx, storeId, appointmentId)
    mustBe(row, ["scheduled"])
    // Una cita que todavía no empieza no se atiende; si la persona llegó antes, sí.
    if (now < row.startsAt && !row.arrivedAt)
      throw new StoreError(
        409,
        "TOO_EARLY",
        "Todavía no es la hora de la cita: «Atendida» se marca desde que empieza, o cuando la persona llega.",
      )
    await markDeliveredIn(tx, person, storeId, row.orderId, parsed, null, null, {
      notify: false,
      attending: true,
    })
    await tx
      .update(appointment)
      .set({
        state: "attended",
        arrivedAt: row.arrivedAt ?? now,
        version: sql`${appointment.version} + 1`,
        updatedAt: now,
      })
      .where(eq(appointment.id, row.id))
    await logEvent(tx, storeId, row.orderId, person.userId, "appointment", { step: "attended" })
    return appointmentDetailIn(tx, storeId, appointmentId)
  })
}

/** La cita de una venta, para las rutas de dinero (anular con su vista previa). */
export async function orderOfAppointment(
  appDb: Db,
  person: Person,
  storeId: string,
  appointmentId: string,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const row = await lockAppointment(tx, storeId, appointmentId)
    return row.orderId
  })
}

/* ---------------------------------------------------------- horarios y bloqueos */

export const scheduleInput = z.object({
  staffChoice: z.enum(["client", "store"]).optional(),
  payTiming: z.enum(["at_store", "advance", "upfront"]).optional(),
  /** Con `advance`, el porcentaje que se adelanta (1 a 99). */
  advancePercent: z
    .number({ error: "Escribe el porcentaje" })
    .int("Escribe un número entero")
    .min(1, "Entre 1 y 99")
    .max(99, "Entre 1 y 99")
    .nullable()
    .optional(),
})

/** La agenda de la tienda: el horario del local, quién atiende y cómo se cobra una cita. */
export async function scheduleSettingsIn(tx: Db, storeId: string) {
  const [config] = await tx
    .select({
      sells: store.sells,
      timeZone: store.timeZone,
      staffChoice: store.staffChoice,
      payTiming: store.payTiming,
      advancePercent: store.advancePercent,
    })
    .from(store)
    .where(eq(store.id, storeId))
  if (!config) throw new StoreError(404, "NOT_FOUND", "No encontramos esa tienda en tu cuenta")
  const [agent] = await tx
    .select({ teamHours: storeAgent.teamHours })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  const members = await tx
    .select({
      userId: storeMember.userId,
      name: accountCopy.name,
      role: storeMember.role,
      attends: storeMember.attends,
      workHours: storeMember.workHours,
    })
    .from(storeMember)
    .innerJoin(accountCopy, eq(accountCopy.userId, storeMember.userId))
    .where(eq(storeMember.storeId, storeId))
    .orderBy(asc(accountCopy.name))
  return {
    ...config,
    /** El horario de atención del local: el de «Datos de la tienda» (no hay otro). */
    openingHours: agent?.teamHours ?? null,
    /** Los feriados que vienen (el local no atiende): los mismos de «Feriados» de siempre. */
    holidays: await upcomingHolidaysIn(tx, storeId),
    members,
  }
}

export async function scheduleSettings(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "team.view", (tx) => scheduleSettingsIn(tx, storeId))
}

/** «Cuándo te pagan» y quién atiende (la clienta elige o la tienda asigna): lo cambia quien configura. */
export async function setScheduleSettings(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof scheduleInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [before] = await tx
      .select({
        sells: store.sells,
        payTiming: store.payTiming,
        advancePercent: store.advancePercent,
        staffChoice: store.staffChoice,
      })
      .from(store)
      .where(eq(store.id, storeId))
      .for("update")
    if (before!.sells !== "services" && (input.payTiming || input.advancePercent !== undefined))
      throw new StoreError(
        409,
        "NOT_SERVICES",
        "«Cuándo te pagan» es de las tiendas de servicios: esta tienda vende productos.",
      )
    const payTiming = input.payTiming ?? before!.payTiming
    const advancePercent =
      payTiming === "advance"
        ? input.advancePercent === undefined
          ? before!.advancePercent
          : input.advancePercent
        : null
    if (payTiming === "advance" && !advancePercent)
      throw new StoreError(400, "VALIDATION_ERROR", "Escribe cuánto se adelanta", {
        advancePercent: "Escribe el porcentaje (de 1 a 99)",
      })
    await tx
      .update(store)
      .set({ staffChoice: input.staffChoice ?? before!.staffChoice, payTiming, advancePercent })
      .where(eq(store.id, storeId))
    return scheduleSettingsIn(tx, storeId)
  })
}

export const memberScheduleInput = z.object({
  attends: z.boolean().optional(),
  workHours: workHoursInput.optional(),
})

/** Si una persona del equipo atiende y cuándo. Quita a «Atiende» sin tocar sus citas (siguen suyas). */
export async function setMemberSchedule(
  appDb: Db,
  person: Person,
  storeId: string,
  userId: string,
  input: z.infer<typeof memberScheduleInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [member] = await tx
      .select({ attends: storeMember.attends, workHours: storeMember.workHours })
      .from(storeMember)
      .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
      .for("update")
    if (!member) throw new StoreError(404, "NOT_FOUND", "Esa persona ya no está en el equipo")
    const attends = input.attends ?? member.attends
    const workHours = input.workHours ?? member.workHours
    if (attends && workHours.length === 0 && input.attends)
      // Sin horario no ofrece horas: se dice, no se frena (se puede llenar enseguida).
      workHours.length = 0
    await tx
      .update(storeMember)
      .set({ attends, workHours })
      .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
    const open = attends
      ? 0
      : Number(
          (
            await tx
              .select({ n: sql<number>`count(*)::int` })
              .from(appointment)
              .where(
                and(
                  eq(appointment.storeId, storeId),
                  eq(appointment.staffUserId, userId),
                  eq(appointment.state, "scheduled"),
                  gt(appointment.endsAt, new Date()),
                ),
              )
          )[0]?.n ?? 0,
        )
    return { userId, attends, workHours, openAppointments: open }
  })
}

export const rangeQuery = z.object({
  from: z.iso.date("Elige el día"),
  to: z.iso.date("Elige el día"),
})

export const blockInput = z
  .object({
    /** Una persona, o nulo: todo el local. */
    staffUserId: z.string().max(80).nullable().default(null),
    startsAt: z.iso.datetime({ offset: true, error: "Elige desde cuándo" }),
    endsAt: z.iso.datetime({ offset: true, error: "Elige hasta cuándo" }),
    reason: z.string().trim().max(120, "Máximo 120 caracteres").nullish(),
  })
  .refine((b) => new Date(b.endsAt) > new Date(b.startsAt), {
    message: "El bloqueo termina después de empezar",
    path: ["endsAt"],
  })

export async function blocks(
  appDb: Db,
  person: Person,
  storeId: string,
  range: { from: string; to: string },
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const { timeZone } = await factsClockIn(tx, storeId)
    return tx
      .select({
        id: scheduleBlock.id,
        staffUserId: scheduleBlock.staffUserId,
        startsAt: scheduleBlock.startsAt,
        endsAt: scheduleBlock.endsAt,
        reason: scheduleBlock.reason,
      })
      .from(scheduleBlock)
      .where(
        and(
          eq(scheduleBlock.storeId, storeId),
          lt(scheduleBlock.startsAt, startOfDay(timeZone, addDays(range.to, 1))),
          gt(scheduleBlock.endsAt, startOfDay(timeZone, range.from)),
        ),
      )
      .orderBy(asc(scheduleBlock.startsAt))
  })
}

/** Bloquear un rato: no anula citas; las horas libres lo descuentan. Dice cuántas citas ya cruza. */
export async function addBlock(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof blockInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    if (input.staffUserId) {
      const [member] = await tx
        .select({ userId: storeMember.userId })
        .from(storeMember)
        .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, input.staffUserId)))
      if (!member) throw new StoreError(404, "NOT_FOUND", "Esa persona ya no está en el equipo")
    }
    const start = new Date(input.startsAt)
    const end = new Date(input.endsAt)
    const [made] = await tx
      .insert(scheduleBlock)
      .values({
        storeId,
        staffUserId: input.staffUserId,
        startsAt: start,
        endsAt: end,
        reason: input.reason || null,
        createdBy: person.userId,
      })
      .returning({ id: scheduleBlock.id })
    const crossed = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(
        and(
          eq(appointment.storeId, storeId),
          eq(appointment.state, "scheduled"),
          lt(appointment.startsAt, end),
          gt(appointment.endsAt, start),
          input.staffUserId ? eq(appointment.staffUserId, input.staffUserId) : undefined,
        ),
      )
    return { id: made!.id, crossedAppointments: Number(crossed[0]?.n ?? 0) }
  })
}

export async function removeBlock(appDb: Db, person: Person, storeId: string, blockId: string) {
  if (!z.uuid().safeParse(blockId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese bloqueo ya no está")
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const gone = await tx
      .delete(scheduleBlock)
      .where(and(eq(scheduleBlock.id, blockId), eq(scheduleBlock.storeId, storeId)))
      .returning({ id: scheduleBlock.id })
    if (gone.length === 0) throw new StoreError(404, "NOT_FOUND", "Ese bloqueo ya no está")
  })
}

/** Cuántas citas por atender tiene alguien del equipo (para decirlo al sacarlo). */
export async function openAppointmentsOf(tx: Db, storeId: string, userId: string) {
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(appointment)
    .where(
      and(
        eq(appointment.storeId, storeId),
        eq(appointment.staffUserId, userId),
        eq(appointment.state, "scheduled"),
        gt(appointment.endsAt, new Date()),
        ne(appointment.state, "cancelled"),
      ),
    )
  return Number(row?.n ?? 0)
}

/* ------------------------------------------------------------------ los servicios */

const serviceFields = {
  name: z
    .string()
    .trim()
    .min(1, "Escribe el nombre del servicio")
    .max(120, "Máximo 120 caracteres"),
  description: z.string().trim().max(2000, "Máximo 2000 caracteres"),
  category: z
    .string()
    .trim()
    .max(60, "Máximo 60 caracteres")
    .nullable()
    .transform((c) => c || null),
  listPriceCents: money,
  durationMinutes: z
    .number({ error: "Escribe cuánto dura" })
    .int("Escribe los minutos enteros")
    .min(5, "Desde 5 minutos")
    .max(480, "Hasta 8 horas")
    .multipleOf(5, "La duración va de 5 en 5 minutos"),
  places: z
    .array(z.enum(SERVICE_PLACES))
    .min(1, "Elige dónde se atiende")
    .max(3)
    .transform((list) => [...new Set(list)]),
  /** Quiénes lo atienden (ids del equipo); vacío: todo el que atiende. */
  staff: z.array(z.string().max(80)).max(50),
}

export const serviceInput = z.object({
  ...serviceFields,
  description: serviceFields.description.default(""),
  category: serviceFields.category.default(null),
  places: serviceFields.places.default(["local"]),
  staff: serviceFields.staff.default([]),
  /** El borrador de «Nuevo servicio» del que sale: se cierra al crearlo. */
  draftId: z.uuid().optional(),
})
export const servicePatch = z
  .object(serviceFields)
  .partial()
  /** Falso: «Ya no se vende» (no sale en la vitrina ni se agenda); verdadero lo vuelve a ofrecer. */
  .extend({ onSale: z.boolean().optional() })

/** Lo que cambia quién atiende un servicio: solo miembros del equipo; vacío, todo el que atiende. */
async function setServiceStaff(tx: Db, storeId: string, productId: string, userIds: string[]) {
  const wanted = [...new Set(userIds)]
  if (wanted.length > 0) {
    const found = await tx
      .select({ userId: storeMember.userId })
      .from(storeMember)
      .where(and(eq(storeMember.storeId, storeId), inArray(storeMember.userId, wanted)))
    if (found.length !== wanted.length)
      throw new StoreError(400, "VALIDATION_ERROR", "Alguien de la lista ya no está en el equipo", {
        staff: "Alguien de la lista ya no está en el equipo",
      })
  }
  await tx
    .delete(serviceStaff)
    .where(and(eq(serviceStaff.storeId, storeId), eq(serviceStaff.productId, productId)))
  if (wanted.length > 0)
    await tx.insert(serviceStaff).values(wanted.map((userId) => ({ storeId, productId, userId })))
}

/** Los servicios del catálogo, con quién los atiende. */
export async function listServices(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "catalog.view", async (tx) => {
    const rows = await tx
      .select({
        id: product.id,
        name: product.name,
        description: product.description,
        category: product.category,
        status: product.status,
        listPriceCents: product.listPriceCents,
        durationMinutes: product.durationMinutes,
        places: product.places,
        updatedAt: product.updatedAt,
      })
      .from(product)
      .where(and(eq(product.storeId, storeId), eq(product.kind, "service")))
      .orderBy(asc(product.name))
    const chosen = await tx
      .select({ productId: serviceStaff.productId, userId: serviceStaff.userId })
      .from(serviceStaff)
      .where(eq(serviceStaff.storeId, storeId))
    const by = Map.groupBy(chosen, (c) => c.productId)
    return rows.map((row) => ({
      ...row,
      staff: (by.get(row.id) ?? []).map((c) => c.userId),
    }))
  })
}

/** Un servicio es un producto con una sola variante, sin stock: nace con su link y su variante «Única». */
export async function createService(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof serviceInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    if (input.draftId) await closeDraftIn(tx, person, storeId, input.draftId)
    const [row] = await tx
      .insert(product)
      .values({
        storeId,
        kind: "service",
        name: input.name,
        category: input.category,
        description: input.description,
        listPriceCents: input.listPriceCents,
        durationMinutes: input.durationMinutes,
        places: input.places,
        webSlug: await freeSlug(tx, storeId, input.name),
      })
      .returning({ id: product.id })
    await tx.insert(productVariant).values({
      storeId,
      productId: row!.id,
      optionValues: [],
      sku: makeSku(input.name, [], await takenSkus(tx, storeId)),
    })
    await setServiceStaff(tx, storeId, row!.id, input.staff)
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "catalog.product",
      subject: input.name,
      detail: { created: row!.id, service: true, listPriceCents: input.listPriceCents },
    })
    return { id: row!.id }
  })
}

/** Cambia un servicio: el precio nuevo es para las citas que se agenden desde ahora. */
export async function changeService(
  appDb: Db,
  person: Person,
  storeId: string,
  productId: string,
  patch: z.infer<typeof servicePatch>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    if (!z.uuid().safeParse(productId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese servicio ya no está en el catálogo")
    const [current] = await tx
      .select({ kind: product.kind, name: product.name })
      .from(product)
      .where(and(eq(product.id, productId), eq(product.storeId, storeId)))
      .for("update")
    if (!current || current.kind !== "service")
      throw new StoreError(404, "NOT_FOUND", "Ese servicio ya no está en el catálogo")
    const { staff, onSale, ...fields } = patch
    const set = Object.fromEntries(Object.entries(fields).filter(([, v]) => v !== undefined))
    if (onSale !== undefined) set.status = onSale ? null : "discontinued"
    if (Object.keys(set).length > 0)
      await tx
        .update(product)
        .set({ ...set, updatedAt: new Date() })
        .where(eq(product.id, productId))
    if (staff) await setServiceStaff(tx, storeId, productId, staff)
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "catalog.product",
      subject: current.name,
      detail: { changed: Object.keys(patch), service: true },
    })
    return { id: productId }
  })
}
