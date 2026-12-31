/**
 * Una sola dirección entre WhatsApp y la tienda en línea (ADR 0266): vale lo último que dio, la
 * ubicación que mandó por el chat o el punto que marcó en la tienda. Si ya hay un pedido abierto,
 * `locationOnOrderIn` la pone en él; si no, se usa al anotarlo (`createOrderIn`), y la historia del
 * pedido guarda de qué mensaje salió (`created`, `locationMessageId`) para que la Bandeja lo diga
 * debajo del mensaje.
 */
import {
  conversationMessage,
  conversationTopic,
  type Db,
  orderEvent,
  type StorefrontCartDelivery,
  saleOrder,
  store,
  storeDeliveryMethod,
  storefrontCart,
} from "@gestoria/db"
import { and, desc, eq, gt, inArray, isNotNull, isNull, like, notInArray, sql } from "drizzle-orm"
import { GESTORIA_ACTOR } from "./agent.js"
import { districtAt } from "./geo/geo.js"
import { mapsLink, pointInText } from "./maps-link.js"
import { formatMoney } from "./money.js"
import { placeFactsOf, shopPlacesIn } from "./places.js"

/** Una dirección que ya trae un punto (un enlace de mapa o coordenadas). */
export const POINT_IN_ADDRESS = String.raw`google\.[a-z.]+/maps|maps\.app\.goo\.gl|-?[0-9]{1,3}\.[0-9]+,\s*-?[0-9]{1,3}\.[0-9]+`

const POINT = new RegExp(POINT_IN_ADDRESS)

/** Una ubicación de más de una semana ya no se usa sola: puede ser de otra compra. */
const LOCATION_DAYS = 7

/**
 * La última ubicación que mandó en este chat y que todavía no es de ningún pedido: posterior al
 * último pedido vivo del chat (así una ubicación nunca va a dos pedidos, y queda libre si ese
 * pedido se anula), de la última semana y que no quedó ya en un pedido al llegar.
 */
export async function earlierLocationIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  now: Date,
): Promise<{ messageId: string; link: string } | null> {
  const since = new Date(now.getTime() - LOCATION_DAYS * 86_400_000)
  const lastOrder = sql`coalesce((select max(o.created_at) from ${saleOrder} o
    where o.store_id = ${storeId} and o.conversation_id = ${conversationId}
      and o.state <> 'cancelled' and not o.test), '-infinity'::timestamptz)`
  const [row] = await tx
    .select({
      id: conversationMessage.id,
      location: sql<unknown>`${conversationMessage.detail} -> 'location'`,
    })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
        sql`${conversationMessage.detail} ? 'location'`,
        sql`not (${conversationMessage.detail} ? 'orders')`,
        gt(conversationMessage.createdAt, since),
        sql`${conversationMessage.createdAt} > ${lastOrder}`,
        // Y que ningún pedido vivo la tomó ya: si llegó mientras se anotaba otro, ese pedido
        // empezó antes que el mensaje y la fecha sola no lo ve.
        sql`not exists (select 1 from ${orderEvent} e join ${saleOrder} o2
          on o2.store_id = e.store_id and o2.id = e.order_id
          where e.store_id = ${storeId} and o2.conversation_id = ${conversationId}
            and e.action = 'created' and o2.state <> 'cancelled'
            and e.detail ->> 'locationMessageId' = "conversation_message"."id"::text)`,
      ),
    )
    .orderBy(desc(conversationMessage.createdAt))
    .limit(1)
  const point = row?.location as { latitude?: unknown; longitude?: unknown } | null | undefined
  if (!row || typeof point?.latitude !== "number" || typeof point.longitude !== "number")
    return null
  return { messageId: row.id, link: mapsLink(point.latitude, point.longitude) }
}

/** Lo más que guarda la base en la dirección de un pedido (`sale_order`). */
const ADDRESS_MAX = 300
const LINK = /https?:\/\/\S+/

/** La dirección con la ubicación al final; nula si ya trae un punto. Si no cabe, se corta el texto. */
export function addressWithLocation(address: string, link: string): string | null {
  if (POINT.test(address)) return null
  const text = address
    .trim()
    .slice(0, ADDRESS_MAX - link.length - 3)
    .trim()
  return text ? `${text} · ${link}` : link
}

/** La dirección como se lee, sin el enlace del mapa. */
export function addressText(address: string): string {
  return address
    .replace(LINK, "")
    .replace(/[\s·,;-]+$/u, "")
    .replace(/^[\s·,;-]+/u, "")
    .trim()
}

/** Si mandó otra ubicación por el chat después de escribir su entrega en la tienda en línea. */
export function sentLater(
  delivery: StorefrontCartDelivery,
  latest: { messageId: string } | null,
): boolean {
  // Lo guardado antes de existir `chatLocation` no lo dice: se respeta como estaba.
  return Boolean(
    latest &&
      delivery.chatLocation !== undefined &&
      delivery.chatLocation?.messageId !== latest.messageId,
  )
}

const letters = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .toLowerCase()
    .trim()

/** Cómo se escribe el tipo de vía no distingue una dirección de otra. */
const WAY = new Set(["av", "avenida", "jr", "jiron", "ca", "calle", "psje", "pje", "pasaje"])

/** Si una dirección, escrita de otra forma o con más datos, dice todo lo de la otra. */
function saysSame(address: string, web: string): boolean {
  const said = new Set(letters(address).split(" "))
  const words = letters(web)
    .split(" ")
    .filter((word) => word && !WAY.has(word))
  return words.length > 0 && words.every((word) => said.has(word))
}

/** El último carrito de la tienda en línea de esa conversación. */
async function cartDeliveryOf(tx: Db, storeId: string, conversationId: string) {
  const [cart] = await tx
    .select({ delivery: storefrontCart.delivery })
    .from(storefrontCart)
    .where(
      and(eq(storefrontCart.storeId, storeId), eq(storefrontCart.conversationId, conversationId)),
    )
    .orderBy(desc(storefrontCart.updatedAt))
    .limit(1)
  return cart?.delivery ?? null
}

/** De dónde sale el punto de un pedido: del mensaje del chat o, sin él, del que marcó en la tienda. */
export interface OrderLocation {
  messageId: string | null
  link: string
}

/**
 * El punto para un pedido que se anota desde el chat: lo último que dio. Si fue en la tienda en línea,
 * el suyo vale solo si el pedido va a esa misma dirección, y la ubicación del chat ya quedó atrás.
 */
export async function locationForOrderIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  address: string,
  now: Date,
): Promise<OrderLocation | null> {
  const sent = await earlierLocationIn(tx, storeId, conversationId, now)
  const web = await cartDeliveryOf(tx, storeId, conversationId)
  if (!web || !gaveOther(web, sent)) return sent
  return web.point && saysSame(address, web.address)
    ? { messageId: null, link: mapsLink(web.point[1], web.point[0]) }
    : null
}

/** Si lo último que dio fue otra dirección, en la tienda en línea, con su punto o sin él. */
const gaveOther = (web: StorefrontCartDelivery, sent: { messageId: string } | null) =>
  !sentLater(web, sent) && Boolean(web.point || (web.chatLocation && !web.chatLocation.used))

/**
 * Qué pasa con una ubicación del chat que no está en un pedido, para decirlo debajo de su mensaje:
 * va al próximo (con su distrito) o ya no, porque después mandó otra o quien atiende no la usó.
 */
export type LocationUse = "replaced" | "declined" | { district: string | null }

/** Las ubicaciones de otra zona que ya se decidieron: si no están en el pedido, no se usaron. */
export async function decidedLocationsIn(tx: Db, storeId: string, conversationIds: string[]) {
  if (conversationIds.length === 0) return new Set<string>()
  const rows = await tx
    .select({ messages: conversationTopic.askedMessageIds })
    .from(conversationTopic)
    .where(
      and(
        eq(conversationTopic.storeId, storeId),
        inArray(conversationTopic.conversationId, conversationIds),
        like(conversationTopic.reason, `${ADDRESS_CHANGE}%`),
        isNotNull(conversationTopic.closedAt),
      ),
    )
  return new Set(rows.flatMap((r) => r.messages))
}

/**
 * La ubicación que irá al próximo pedido de ese chat, como la ve el equipo.
 *
 * shortcut: si después escribió otra dirección en la tienda en línea, aquí no se sabe hasta que pide
 * (el equipo no lee ese carrito: RLS de 0130); si hace falta decirlo antes, lo guarda el mensaje.
 */
export async function nextLocationIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  now: Date,
): Promise<{ messageId: string; use: LocationUse } | null> {
  const sent = await earlierLocationIn(tx, storeId, conversationId, now)
  const point = sent && pointInText(sent.link)
  if (!point) return null
  // Solo el reparto propio va a un punto.
  const [fleet] = await tx
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.type, "DeliveryModeOwnFleet"),
        eq(storeDeliveryMethod.isActive, true),
      ),
    )
    .limit(1)
  return fleet
    ? { messageId: sent.messageId, use: { district: districtAt(point)?.properties.n ?? null } }
    : null
}

/* ------------------------------------------------------------- con el pedido ya anotado */

/** El tema que pide decidir: mandó una ubicación de otra zona (`conversation_topic.reason`). */
export const ADDRESS_CHANGE = "Cambio de dirección: "

/** Los estados en que el pedido ya no cambia de dirección. */
const GONE = ["on_the_way", "delivered", "cancelled"] as const

/** Un tema de dirección de un pedido que ya salió no le toca a nadie. */
export const topicStillMatters =
  () => sql`not (${conversationTopic.reason} like ${`${ADDRESS_CHANGE}%`}
  and exists (select 1 from ${saleOrder} o where o.id = ${conversationTopic.orderId}
    and o.state in ('on_the_way', 'delivered', 'cancelled')))`

const openChangeOf = (orderId: string) =>
  and(
    eq(conversationTopic.orderId, orderId),
    like(conversationTopic.reason, `${ADDRESS_CHANGE}%`),
    isNull(conversationTopic.closedAt),
  )

/** Se resolvió: cierra el aviso de ese pedido, si lo hay. */
export async function closeAddressChangeIn(
  tx: Db,
  orderId: string,
  actorUserId: string,
  resolution: string,
) {
  await tx
    .update(conversationTopic)
    .set({ closedBy: actorUserId, closedAt: sql`now()`, resolution })
    .where(openChangeOf(orderId))
}

/** Lo que espera una decisión en ese pedido: el aviso y la ubicación que mandó. */
export async function addressChangeIn(tx: Db, storeId: string, orderId: string) {
  const [row] = await tx
    .select({
      topicId: conversationTopic.id,
      reason: conversationTopic.reason,
      location: sql<unknown>`${conversationMessage.detail} -> 'location'`,
    })
    .from(conversationTopic)
    .innerJoin(
      conversationMessage,
      sql`${conversationMessage.id} = ${conversationTopic.askedMessageIds}[1]`,
    )
    .where(and(eq(conversationTopic.storeId, storeId), openChangeOf(orderId), topicStillMatters()))
    .limit(1)
  const point = row?.location as { latitude: number; longitude: number } | null | undefined
  return row && point
    ? {
        topicId: row.topicId,
        text: row.reason.slice(ADDRESS_CHANGE.length),
        link: mapsLink(point.latitude, point.longitude),
      }
    : null
}

/** Si ese punto lo dio la clienta (por el chat o en la tienda en línea), no alguien del equipo. */
async function isHersIn(tx: Db, storeId: string, conversationId: string, link: string) {
  const sent = await tx
    .select({ location: sql<unknown>`${conversationMessage.detail} -> 'location'` })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
        sql`${conversationMessage.detail} ? 'location'`,
      ),
    )
  const points = sent.map((m) => m.location as { latitude: number; longitude: number })
  const web = (await cartDeliveryOf(tx, storeId, conversationId))?.point
  return (
    points.some((p) => mapsLink(p.latitude, p.longitude) === link) ||
    Boolean(web && mapsLink(web[1], web[0]) === link)
  )
}

/**
 * La ubicación que mandó queda en su pedido con reparto que todavía no sale, al final de la
 * dirección: Despachos y el repartidor la leen de ahí (`pointInText`). Va en el último que no tiene
 * punto o, si todos tienen, reemplaza el del último cuando lo había dado ella; uno que puso el
 * equipo no se toca. Si cae en otra zona no se cambia nada, porque el envío prometido no cambia
 * solo: queda en «Te toca» y decide quien atiende. Lo hace el sistema (con el dueño de la base,
 * dentro de la transacción del mensaje). Devuelve el pedido donde quedó, o nulo.
 */
export async function locationOnOrderIn(
  ownerTx: Db,
  storeId: string,
  conversationId: string,
  link: string,
  messageId: string | null = null,
): Promise<string | null> {
  const orders = await ownerTx
    .select()
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.conversationId, conversationId),
        eq(saleOrder.test, false),
        eq(saleOrder.deliveryType, "DeliveryModeOwnFleet"),
        notInArray(saleOrder.state, [...GONE]),
      ),
    )
    .orderBy(desc(saleOrder.createdAt))
    .for("update")
  const order = orders.find((o) => !POINT.test(o.address)) ?? orders[0]
  const point = pointInText(link)
  if (!order || !point) return null
  const had = LINK.exec(order.address)?.[0] ?? null
  if (had === link) return order.id
  if (
    POINT.test(order.address) &&
    !(had && (await isHersIn(ownerTx, storeId, conversationId, had)))
  )
    return null

  const shop = await shopPlacesIn(ownerTx, storeId)
  const there = placeFactsOf(shop, point)
  const zone = there.zones[order.deliveryMethodId ?? ""]
  if (zone === undefined || (zone !== null && zone === order.deliveryZone)) {
    await ownerTx
      .update(saleOrder)
      .set({
        address: addressWithLocation(addressText(order.address), link)!,
        updatedAt: sql`now()`,
      })
      .where(eq(saleOrder.id, order.id))
    await closeAddressChangeIn(
      ownerTx,
      order.id,
      GESTORIA_ACTOR,
      "Mandó otra de la zona del pedido.",
    )
    return order.id
  }

  const price = shop.methods
    .find((m) => m.id === order.deliveryMethodId)
    ?.zones.find((z) => z.name === zone)?.priceCents
  const before = had ? pointInText(had) : null
  const from =
    (before && placeFactsOf(shop, before).district?.name) ??
    (order.deliveryZone ? `la zona ${order.deliveryZone}` : "otra dirección")
  const [shopRow] = await ownerTx
    .select({ currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  const money = (cents: number) => formatMoney(cents, shopRow!.currency)
  // Con envío gratis o rebajado no se adelanta un monto: lo calcula «Cambiar el pedido».
  const known = !order.deliveryFreeByPolicy && order.deliveryCents === order.deliveryListCents
  const cost =
    price === undefined
      ? `: ahí no llega «${order.deliveryName}».`
      : known && price !== order.deliveryCents
        ? `: el envío pasa de ${money(order.deliveryCents)} a ${money(price)}.`
        : "."
  const where = `${order.code} va a ${from} y esta ubicación es de ${there.district?.name ?? "otra zona"}`
  const reason = `${ADDRESS_CHANGE}${where}${cost}`.slice(0, 200)
  const asked = { reason, askedMessageIds: messageId ? [messageId] : [] }
  const [open] = await ownerTx
    .update(conversationTopic)
    .set(asked)
    .where(openChangeOf(order.id))
    .returning({ id: conversationTopic.id })
  if (!open)
    await ownerTx
      .insert(conversationTopic)
      .values({ storeId, conversationId, orderId: order.id, createdBy: GESTORIA_ACTOR, ...asked })
  return null
}
