import { createHash } from "node:crypto"
import {
  accountCopy,
  appointment,
  type Db,
  product,
  productVariant,
  saleOrder,
  store,
  storeAgent,
  storeDeliveryMethod,
  storefrontCartOrder,
  storeMember,
} from "@gestoria/db"
import { and, desc, eq, gt, or, sql } from "drizzle-orm"
import { z } from "zod"
import { STOREFRONT_ACTOR } from "./agent.js"
import {
  bookIn,
  bookInput,
  freeSlotsIn,
  serviceStepsOf,
  staffOfServicesIn,
  stepKeyOf,
} from "./appointments.js"
import { advanceOf } from "./on-delivery.js"
import { todayIn, variantPrices } from "./orders.js"
import { autoUnitWithPromotion } from "./pricing.js"
import {
  inCart,
  OPEN_WEB_ORDERS,
  type StorefrontCartDeps,
  saveIn,
  storeOfLink,
} from "./storefront-cart.js"
import { StoreError } from "./stores.js"
import { weekdayOf } from "./time.js"

/**
 * Reservar desde la vitrina de una tienda de servicios (`store.sells = 'services'`).
 *
 * - Las horas libres son las de siempre (`freeSlotsIn`, con el margen de 30 minutos de la clienta):
 *   la vitrina no calcula ninguna. Se leen sin cuenta y sin caché.
 * - Agendar es `bookIn`, la operación de la Agenda y de Sofi, con el carrito de la vitrina (o la
 *   sesión de su chat de WhatsApp) como quien reserva: entra como `agente:vitrina`, con sus reglas de
 *   base, nunca fuera de horario, nunca sobre otra cita. Con la sesión del chat la clienta ya es
 *   conocida; sin ella se piden nombre y celular y nada se reconoce por el teléfono.
 * - Solo se reserva lo que la tienda muestra en la web y no ha dejado de vender.
 */

/** Los días de la semana (1 = lunes … 7 = domingo) que el local atiende; vacío si no dijo su horario. */
export async function openWeekdaysIn(db: Db, storeId: string): Promise<number[]> {
  const [agent] = await db
    .select({ teamHours: storeAgent.teamHours })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  return agent?.teamHours?.days ?? []
}

/** Citas futuras sin atender que una misma clienta (celular, chat o carrito) puede tener por la vitrina. */
export const MAX_OPEN_CLIENT_BOOKINGS = 2
/** Citas que la vitrina crea por tienda en la ventana corta; aparte del tope de los pedidos. */
export const MAX_STORE_BOOKINGS = 30
export const STORE_BOOKINGS_WINDOW_MS = 10 * 60_000

/**
 * El id que la vitrina ve de una persona del equipo: opaco y propio de cada tienda, nunca el de su
 * cuenta. Es un hash con la tienda como sal; la ruta de agendar lo traduce (`staffOfOpaque`).
 */
export const opaqueStaffId = (storeId: string, userId: string) =>
  createHash("sha256").update(`vitrina-equipo:${storeId}:${userId}`).digest("hex").slice(0, 24)

/** El id de cuenta de quien la vitrina eligió; nulo si no es del equipo («Cualquiera»). */
async function staffOfOpaque(tx: Db, storeId: string, opaque: string | null | undefined) {
  if (!opaque || opaque === "any") return null
  const members = await tx
    .select({ userId: storeMember.userId })
    .from(storeMember)
    .where(eq(storeMember.storeId, storeId))
  const found = members.find((m) => opaqueStaffId(storeId, m.userId) === opaque)
  if (!found)
    throw new StoreError(409, "STAFF", "Esa persona ya no atiende ese servicio. Elige otra.", {
      staffUserId: "Elige a quien atiende",
    })
  return found.userId
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? ""

/** Lo que la vitrina de una tienda de servicios necesita saber sin preguntar por días ni horas. */
export async function bookingIn(db: Db, storeId: string, photos: Map<string, unknown>) {
  const [config] = await db
    .select({
      sells: store.sells,
      payTiming: store.payTiming,
      advancePercent: store.advancePercent,
      timeZone: store.timeZone,
      currency: store.currency,
    })
    .from(store)
    .where(eq(store.id, storeId))
  if (config?.sells !== "services") return null
  const rows = await db
    .select({
      id: product.id,
      slug: product.webSlug,
      name: product.name,
      description: product.description,
      durationMinutes: product.durationMinutes,
      places: product.places,
    })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        eq(product.kind, "service"),
        eq(product.webVisible, true),
        sql`${product.status} is distinct from 'discontinued'`,
      ),
    )
    .orderBy(desc(product.createdAt), product.name)
  const today = await todayIn(db, storeId)
  const { staffChoice, byService } = await staffOfServicesIn(
    db,
    storeId,
    rows.map((r) => r.id),
  )
  const prices = await variantPrices(db, storeId, today)
  const services = rows.flatMap((row) => {
    const variant = prices.find((v) => v.productId === row.id)
    if (!variant || !row.durationMinutes) return []
    const selected = autoUnitWithPromotion(variant.pricing, variant.promotions, 1)
    const priceCents = selected.cents
    return [
      {
        id: row.id,
        slug: row.slug ?? row.id,
        name: row.name,
        description: row.description,
        durationMinutes: row.durationMinutes,
        places: row.places,
        priceCents,
        listCents: variant.pricing.listUnitCents,
        advanceCents:
          config.payTiming === "advance" && config.advancePercent
            ? advanceOf(
                "percent",
                { totalCents: priceCents, deliveryCents: 0 },
                config.currency,
                config.advancePercent,
              )
            : 0,
        photo: photos.get(row.id) ?? null,
        // Si la tienda asigna, la clienta no elige y no se le dice quiénes son.
        staff:
          staffChoice === "client"
            ? (byService.get(row.id) ?? []).map((m) => ({
                id: opaqueStaffId(storeId, m.userId),
                name: firstName(m.name),
              }))
            : [],
      },
    ]
  })
  return {
    staffChoice,
    payTiming: config.payTiming,
    advancePercent: config.advancePercent,
    timeZone: config.timeZone,
    openWeekdays: await openWeekdaysIn(db, storeId),
    services,
  }
}

export type PublicBooking = NonNullable<Awaited<ReturnType<typeof bookingIn>>>

/* ------------------------------------------------------------------ las horas libres */

export const bookingQuery = z.object({
  productId: z.uuid("Elige el servicio"),
  from: z.iso.date("Elige el día"),
  to: z.iso.date("Elige el día").optional(),
  /** Una persona, o nada (o «any») para «Cualquiera». */
  staff: z.string().max(80).optional(),
})

/** Que sea un servicio de la web de una tienda que vende servicios. */
async function webService(tx: Db, storeId: string, productId: string) {
  const [row] = await tx
    .select({ sells: store.sells, webVisible: product.webVisible, kind: product.kind })
    .from(store)
    .leftJoin(product, and(eq(product.storeId, store.id), eq(product.id, productId)))
    .where(eq(store.id, storeId))
  if (row?.sells !== "services" || row.kind !== "service" || !row.webVisible)
    throw new StoreError(404, "NOT_FOUND", "Ese servicio ya no está en la tienda.")
}

/** Las horas libres de un servicio para la clienta, día por día, con por qué un día no tiene. */
export async function publicAvailability(
  ownerDb: Db,
  link: string,
  query: z.infer<typeof bookingQuery>,
  now = new Date(),
) {
  const storeId = await storeOfLink(ownerDb, link)
  await webService(ownerDb, storeId, query.productId)
  const staff = await staffOfOpaque(ownerDb, storeId, query.staff)
  const free = await freeSlotsIn(
    ownerDb,
    storeId,
    { ...query, staff: staff ?? undefined },
    { audience: "client", now },
  )
  const open = await openWeekdaysIn(ownerDb, storeId)
  const shown = free.staffChoice === "client"
  return {
    timeZone: free.timeZone,
    stepMinutes: free.stepMinutes,
    staffChoice: free.staffChoice,
    missing: free.missing,
    service: free.service,
    days: free.days.map((day) => ({
      day: day.day,
      closed:
        day.closed ??
        (open.length > 0 && !open.includes(weekdayOf(day.day) + 1) ? "Cerrado" : null),
      slots: day.slots.map((slot) => ({
        startsAt: slot.startsAt,
        endsAt: slot.endsAt,
        staff: shown
          ? slot.staff.map((m) => ({
              id: opaqueStaffId(storeId, m.userId),
              name: firstName(m.name),
            }))
          : [],
      })),
    })),
  }
}

/* ---------------------------------------------------------------------- agendar */

const phone = z
  .string()
  .trim()
  .max(30, "Máximo 30 caracteres")
  .regex(/^[+\d\s()-]*$/, "Escribe solo el número")

export const cartBookingInput = z.object({
  productId: z.uuid("Elige el servicio"),
  startsAt: z.iso.datetime({ offset: true, error: "Elige la hora" }),
  /** Quién atiende; nulo: «Cualquiera» (o lo que asigna la tienda). */
  staffUserId: z.string().max(80).nullable().default(null),
  /** Con la sesión del chat ya se sabe quién es; sin ella se piden. */
  customerName: z.string().trim().max(120, "Máximo 120 caracteres").default(""),
  customerPhone: phone.default(""),
  /** Dónde, si el servicio se atiende en más de un lugar; a domicilio, con su dirección. */
  place: bookInput.shape.place,
  address: bookInput.shape.address,
  /** El doble toque con la misma clave devuelve la misma cita. */
  clientKey: z.uuid(),
})

/**
 * Agenda la cita de quien tiene el carrito (o la sesión del chat). La misma venta que en WhatsApp:
 * `bookIn`, con la conversación si la hay. Devuelve la dirección de la página de la venta.
 */
export async function bookFromCart(
  deps: StorefrontCartDeps,
  link: string,
  cartId: string,
  key: string,
  input: z.infer<typeof cartBookingInput>,
) {
  return inCart(deps, link, cartId, key, async (tx, storeId, cart, access) => {
    const now = deps.now?.() ?? new Date()
    await webService(tx, storeId, input.productId)
    const known = Boolean(cart.conversationId)
    const name = input.customerName || access.person?.name || ""
    const phoneNumber = input.customerPhone || access.person?.phone || ""
    if (!known) {
      if (name.length < 2)
        throw new StoreError(400, "VALIDATION_ERROR", "Escribe tu nombre", {
          customerName: "Escribe tu nombre",
        })
      if (phoneNumber.replace(/\D/g, "").length < 6)
        throw new StoreError(400, "VALIDATION_ERROR", "Escribe tu celular", {
          customerPhone: "Escribe tu celular",
        })
    }
    // Repetir el envío (doble toque) devuelve la misma cita; esa clave nunca abre la de otra clienta.
    const [found] = await tx
      .select({
        orderId: saleOrder.id,
        own: storefrontCartOrder.orderId,
        state: saleOrder.state,
      })
      .from(saleOrder)
      .leftJoin(
        storefrontCartOrder,
        and(eq(storefrontCartOrder.orderId, saleOrder.id), eq(storefrontCartOrder.cartId, cart.id)),
      )
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.clientKey, input.clientKey)))
    if (found && !found.own)
      throw new StoreError(409, "CART_CHANGED", "Vuelve a elegir la hora para agendar.")
    // Una cita anulada cuenta como inexistente: se agenda otra (`bookIn` le da su propia clave).
    const again = found?.state === "cancelled" ? undefined : found
    if (!again) {
      const digits = phoneNumber.replace(/\D/g, "")
      // Las citas futuras sin atender de esta clienta (su carrito, su chat o su celular).
      const [mine] = await tx
        .select({ n: sql<number>`count(distinct ${saleOrder.id})::int` })
        .from(saleOrder)
        .innerJoin(appointment, eq(appointment.orderId, saleOrder.id))
        .leftJoin(storefrontCartOrder, eq(storefrontCartOrder.orderId, saleOrder.id))
        .where(
          and(
            eq(saleOrder.storeId, storeId),
            eq(saleOrder.createdBy, STOREFRONT_ACTOR),
            eq(saleOrder.kind, "service"),
            eq(appointment.state, "scheduled"),
            gt(appointment.startsAt, now),
            or(
              eq(storefrontCartOrder.cartId, cart.id),
              cart.conversationId ? eq(saleOrder.conversationId, cart.conversationId) : undefined,
              digits.length >= 6
                ? sql`regexp_replace(${saleOrder.customerPhone}, '[^0-9]', '', 'g') = ${digits}`
                : undefined,
            ),
          ),
        )
      if (mine!.n >= MAX_OPEN_CLIENT_BOOKINGS)
        throw new StoreError(
          429,
          "TOO_MANY_BOOKINGS",
          `Ya tienes ${MAX_OPEN_CLIENT_BOOKINGS} citas por atender en esta tienda. Escríbele para cambiar una, o agenda otra cuando pase alguna.`,
        )
      // La tienda entera: lo que la vitrina agendó hace poco, aparte del tope de los pedidos.
      const [recent] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(saleOrder)
        .where(
          and(
            eq(saleOrder.storeId, storeId),
            eq(saleOrder.createdBy, STOREFRONT_ACTOR),
            eq(saleOrder.kind, "service"),
            gt(saleOrder.createdAt, new Date(now.getTime() - STORE_BOOKINGS_WINDOW_MS)),
          ),
        )
      if (recent!.n >= MAX_STORE_BOOKINGS)
        throw new StoreError(
          429,
          "TOO_MANY",
          "La tienda recibió muchas citas en pocos minutos. Prueba en un rato o escríbele para reservar.",
        )
      // Cada cita por pagar separa una hora: con demasiadas a la vez, se frena.
      const [open] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(saleOrder)
        .where(
          and(
            eq(saleOrder.storeId, storeId),
            eq(saleOrder.createdBy, STOREFRONT_ACTOR),
            eq(saleOrder.state, "to_pay"),
            gt(saleOrder.heldUntil, now),
          ),
        )
      if (open!.n >= OPEN_WEB_ORDERS)
        throw new StoreError(
          429,
          "TOO_MANY",
          "La tienda tiene muchas citas por pagar ahora. Escríbele para reservar.",
        )
    }
    const [previous] = await tx
      .select({ customerId: saleOrder.customerId })
      .from(storefrontCartOrder)
      .innerJoin(saleOrder, eq(saleOrder.id, storefrontCartOrder.orderId))
      .where(eq(storefrontCartOrder.cartId, cart.id))
      .orderBy(desc(storefrontCartOrder.cartVersion))
      .limit(1)
    let appointmentId: string
    try {
      appointmentId = await bookIn(
        tx,
        STOREFRONT_ACTOR,
        storeId,
        bookInput.parse({
          productId: input.productId,
          startsAt: input.startsAt,
          staffUserId: await staffOfOpaque(tx, storeId, input.staffUserId),
          place: input.place,
          address: input.address,
          customerName: name,
          customerPhone: phoneNumber || null,
          channel: "other",
          conversationId: cart.conversationId,
          clientKey: input.clientKey,
        }),
        { now, cartCustomerId: previous?.customerId },
      )
    } catch (error) {
      // Lo que el equipo lee en Ajustes, aquí va en simple.
      if (error instanceof StoreError && error.code === "NO_PAYMENT_METHOD")
        throw new StoreError(
          409,
          "NO_PAYMENT_METHOD",
          "La tienda todavía no recibe citas por la web: escríbele para reservar.",
        )
      throw error
    }
    const [made] = await tx.execute<{ order_id: string }>(
      sql`select order_id from appointment where id = ${appointmentId}`,
    )
    const orderId = made!.order_id
    const [order] = await tx.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    const created = !again
    if (created) {
      await tx
        .insert(storefrontCartOrder)
        .values({ storeId, cartId: cart.id, orderId, cartVersion: cart.version })
      await saveIn(tx, cart, {})
    }
    return {
      created,
      appointmentId,
      order: {
        id: orderId,
        code: order!.code,
        state: order!.state,
        totalCents: order!.totalCents,
        advanceCents: order!.advanceCents,
        url: (await deps.orderUrl?.(tx, storeId, orderId)) ?? null,
      },
    }
  })
}

/* -------------------------------------------------------- la cita en la página de la venta */

/**
 * La cita de una venta de servicio para su página pública (`/order/<clave>`): el servicio, con quién,
 * cuándo y dónde, y cómo se cobra. Solo se lee: quien tiene el enlace no cambia ni anula la cita.
 */
export async function publicAppointmentIn(
  tx: Db,
  order: { id: string; storeId: string; state: string; address: string },
  balance: { paid: boolean; pendingCents: number },
  timeZone: string,
) {
  const [row] = await tx
    .select({
      startsAt: appointment.startsAt,
      endsAt: appointment.endsAt,
      place: appointment.place,
      state: appointment.state,
      service: product.name,
      staff: accountCopy.name,
    })
    .from(appointment)
    .innerJoin(product, eq(product.id, appointment.productId))
    .leftJoin(accountCopy, eq(accountCopy.userId, appointment.staffUserId))
    .where(and(eq(appointment.storeId, order.storeId), eq(appointment.orderId, order.id)))
  if (!row) return null
  const [config] = await tx
    .select({ payTiming: store.payTiming, advancePercent: store.advancePercent })
    .from(store)
    .where(eq(store.id, order.storeId))
  // Dónde queda el local: lo que la tienda escribió en su punto de recojo.
  const [pickup] = await tx
    .select({ details: storeDeliveryMethod.details })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, order.storeId),
        eq(storeDeliveryMethod.type, "OnSitePickup"),
        eq(storeDeliveryMethod.isActive, true),
      ),
    )
  const steps = serviceStepsOf(row.state === "cancelled" ? "cancelled" : stepKeyOf(order, balance))
  return {
    service: row.service,
    staff: row.staff ? firstName(row.staff) : null,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt.toISOString(),
    timeZone,
    place: row.place,
    /** Del local: lo que dice su punto de recojo; a domicilio, la dirección que se dio. */
    where:
      row.place === "home" ? order.address : row.place === "local" ? (pickup?.details ?? "") : "",
    cancelled: row.state === "cancelled",
    step: steps.label,
    payTiming: config?.payTiming ?? "at_store",
    advancePercent: config?.advancePercent ?? null,
  }
}
