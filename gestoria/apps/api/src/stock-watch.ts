import type { Db } from "@gestoria/db"
import { type SQL, sql } from "drizzle-orm"
import { SOFI_ACTOR } from "./agent.js"
import { SELLS_WITHOUT_STOCK } from "./catalog.js"
import { familyIn, lastConsentIn } from "./customer-profile.js"
import { conversationRecordsIn } from "./customers.js"
import { firstName } from "./order-steps.js"
import { lockOrder, notifyCustomer, storeRow } from "./orders.js"
import { availableOf, heldIn, missingIn } from "./stock-holds.js"
import { payingNowIn } from "./storefront-payment.js"
import { dayIn, startOfDay } from "./time.js"

/**
 * Atentos a lo que se acaba. Nada se separa sin pagar (ADR 0265), así que quien ya eligió algo se
 * entera a tiempo, con la cantidad de verdad y una sola vez por producto:
 *
 * - Pedido por pagar que ya no alcanza (`tellSoldOutIn`, en la vuelta de pedidos): que no lo pague, que
 *   mande su captura si ya pagó, y otra opción. Es un aviso de su pedido: sale también con Sofi apagada
 *   o con una persona en el chat. Si no le llegó, la tienda lo ve en «Te toca» (`untoldSoldOutIn`).
 * - Queda una de lo que tiene en su carrito o en su pedido por pagar, o se acabó lo de su carrito
 *   (`watchedIn`): se lo encarga Argos a Sofi, como los demás seguimientos, y se apaga con ellos.
 *
 * Solo si el stock bajó después de que ella lo eligió: lo que ya había, Sofi o la página se lo dijeron.
 * Quien solo preguntó no recibe nada: se lo dice Sofi en la conversación.
 */

const HOUR = 3_600_000
/** Meta deja escribir libre hasta 24 horas después de su último mensaje. */
const WINDOW_MS = 24 * HOUR
/** Si acaba de escribir, Sofi le está respondiendo y ya ve el stock: no se le escribe encima. */
const TALKING_MS = 10 * 60_000
/** Un carrito más viejo que el plazo más largo para pagar (72 horas) ya no es una compra en marcha. */
const CART_MS = 72 * HOUR
/** El aviso de su pedido no espera el horario de las campañas, pero de noche tampoco sale. */
const DAY_HOURS = { from: 8, until: 21 }

const sellsWithStock = (status: SQL) =>
  sql`(${status} is null or ${status} not in (${sql.join(
    SELLS_WITHOUT_STOCK.map((s) => sql`${s}`),
    sql`, `,
  )}))`

/** Escribió hace menos de una hora: está comprando, y se le avisa a cualquier hora. */
export const buyingNow = (lastCustomerAt: Date | null, now: Date) =>
  lastCustomerAt !== null && now.getTime() - lastCustomerAt.getTime() < HOUR

function isDay(timeZone: string, now: Date): boolean {
  const hour = (now.getTime() - startOfDay(timeZone, dayIn(timeZone, now)).getTime()) / HOUR
  return hour >= DAY_HOURS.from && hour < DAY_HOURS.until
}

/* ------------------------------------------------------- el pedido por pagar que ya no alcanza */

/** Si en el evento `e` ya se le dijo que no queda: este aviso, o el de su pago que no coincidió. */
const toldSoldOutSql = sql`(e.auto_key = 'sold_out' or (e.action = 'notice'
    and e.detail->>'kind' = 'payment_mismatch' and e.detail->>'soldOut' = 'true'))`

export async function tellSoldOutIn(
  ownerDb: Db,
  storeId: string,
  timeZone: string,
  now: Date,
): Promise<number> {
  const open = await ownerDb.execute<{ id: string; last: Date | string | null }>(sql`
    select o.id, c.last_customer_at as last from sale_order o
      left join conversation c on c.id = o.conversation_id
    where o.store_id = ${storeId} and o.state = 'to_pay' and o.test = false and o.kind = 'product'
      and (o.held_until is null or o.held_until > ${now.toISOString()}::timestamptz)
      and not exists (select 1 from order_event e where e.order_id = o.id and ${toldSoldOutSql})
    order by o.number`)
  const day = isDay(timeZone, now)
  let told = 0
  for (const row of open) {
    if (!day && !buyingNow(row.last ? new Date(row.last) : null, now)) continue
    try {
      const sent = await ownerDb.transaction(async (raw) => {
        const tx = raw as unknown as Db
        const gone = await missingIn(tx, row.id)
        if (gone.length === 0) return false
        const order = await lockOrder(tx, storeId, row.id)
        // Está pagando en este momento: si entra, se le dice con su pago; si no, en la vuelta que sigue.
        if (order.state !== "to_pay" || (await payingNowIn(tx, order, now))) return false
        const { currency } = await storeRow(tx, storeId)
        return (
          (await notifyCustomer(tx, order, SOFI_ACTOR, currency, "sold_out", {
            name: firstName(order.customerName),
            soldOut: gone,
            autoKey: "sold_out",
          })) !== null
        )
      })
      if (sent) told++
    } catch (error) {
      console.error(`gestoria-api: no se pudo avisar que se vendió el pedido ${row.id}`, error)
    }
  }
  return told
}

/**
 * Los pedidos por pagar que ya no alcanzan y su aviso no le llegó a la clienta (pasaron las 24 horas,
 * compró en la web sin escribir, no hay canal): le toca a una persona escribirle antes de que pague.
 */
export async function untoldSoldOutIn(tx: Db, storeId: string, now = new Date()) {
  const rows = await tx.execute<{ id: string; code: string; customer_name: string }>(sql`
    select o.id, o.code, o.customer_name from sale_order o
      -- El último en que se le dijo: el del vigilante o el de «No coincide».
      join lateral (select e.id, e.created_at from order_event e
        where e.order_id = o.id and ${toldSoldOutSql} order by e.created_at desc limit 1) e on true
      left join whatsapp_send s on s.message_id = e.id
    where o.store_id = ${storeId} and o.state = 'to_pay' and o.test = false
      and coalesce(s.state, 'waiting') not in ('sending', 'sent', 'delivered', 'read')
      -- El envío corre aparte: recién escrito todavía puede salir.
      and e.created_at < ${new Date(now.getTime() - TALKING_MS).toISOString()}::timestamptz
    order by o.number`)
  const out: { orderId: string; number: string; customer: string; soldOut: string[] }[] = []
  for (const row of rows) {
    const soldOut = await missingIn(tx, row.id)
    if (soldOut.length > 0)
      out.push({ orderId: row.id, number: row.code, customer: row.customer_name, soldOut })
  }
  return out
}

/* --------------------------------------------------- lo que Argos le encarga avisar a Sofi */

export interface Watched {
  conversationId: string
  kind: "last_unit" | "sold_out"
  /** La variante: cada aviso sale una vez por producto en esa conversación. */
  ref: string
  /** Cuántas quedaban al escribirlo: si cambió antes de salir, no sale (`outboundContext`). */
  left: number
  text: string
  lastCustomerAt: Date
}

/**
 * A quién avisarle ahora que queda una, o que se acabó lo de su carrito: con lo que tiene elegido, solo
 * si bajó después de elegirlo, dentro de las 24 horas y uno por conversación en cada vuelta.
 */
export async function watchedIn(
  tx: Db,
  storeId: string,
  now: Date,
  /** El horario de la tienda para escribir primero (Argos › Reglas). */
  mayWrite: (lastCustomerAt: Date) => boolean,
): Promise<Watched[]> {
  const at = now.toISOString()
  const rows = [
    ...(await tx.execute<{
      conversation_id: string
      customer_name: string | null
      last: Date | string
      order_id: string | null
      code: string | null
      variant_id: string
      wanted: number
      name: string
      stock: number
      /** Ya se le avisó que quedaba una de esta. */
      told: boolean
    }>(sql`
    with carts as (
      select distinct on (c.conversation_id) c.* from storefront_cart c
      where c.store_id = ${storeId} and c.conversation_id is not null
        and c.updated_at > ${new Date(now.getTime() - CART_MS).toISOString()}::timestamptz
      order by c.conversation_id, c.updated_at desc
    ), chosen as (
      select o.conversation_id, o.id as order_id, o.code, l.variant_id,
        sum(l.quantity)::int as wanted, o.created_at as since
      from sale_order o join sale_order_line l on l.order_id = o.id
      where o.store_id = ${storeId} and o.state = 'to_pay' and o.test = false and o.kind = 'product'
        and o.conversation_id is not null
        and (o.held_until is null or o.held_until > ${at}::timestamptz)
      group by o.id, l.variant_id
      union all
      -- Un carrito cuyo pedido ya se anotó no cuenta, aunque se haya anulado: ya se le habló de eso.
      select c.conversation_id, null, null, (x->>'variantId')::uuid, (x->>'quantity')::int, c.updated_at
      from carts c cross join lateral jsonb_array_elements(c.lines) x
      where not exists (
        select 1 from sale_order o
          left join storefront_cart_order k on k.order_id = o.id and k.cart_id = c.id
        where o.store_id = c.store_id and o.test = false
          and (k.cart_version = c.version - 1 or (o.conversation_id = c.conversation_id
            and (o.state = 'to_pay' or o.created_at > c.updated_at))))
    )
    select h.conversation_id, v.customer_name, v.last_customer_at as last, h.order_id, h.code,
      h.variant_id, h.wanted, t.stock,
      exists (select 1 from conversation_message m where m.conversation_id = h.conversation_id
        and m.follow_up = 'last_unit' and m.follow_up_ref = h.variant_id::text) as told,
      p.name || case when cardinality(t.option_values) > 0
        then ' ' || array_to_string(t.option_values, ' ') else '' end as name
    from chosen h join conversation v on v.id = h.conversation_id
      join product_variant t on t.id = h.variant_id join product p on p.id = t.product_id
    where v.handler = 'sofi' and v.closed_at is null and v.channel not in ('test', 'web')
      and v.last_customer_at > ${new Date(now.getTime() - WINDOW_MS).toISOString()}::timestamptz
      and v.last_customer_at < ${new Date(now.getTime() - TALKING_MS).toISOString()}::timestamptz
      and t.removed_at is null and p.kind = 'product' and ${sellsWithStock(sql`p.status`)}
      and (exists (select 1 from stock_movement m
          where m.variant_id = h.variant_id and m.quantity < 0 and m.created_at > h.since)
        or exists (select 1 from order_payment y join sale_order_line z on z.order_id = y.order_id
          where z.variant_id = h.variant_id and y.status in ('to_confirm', 'confirmed')
            and y.created_at > h.since and y.order_id is distinct from h.order_id))
      and not exists (select 1 from conversation_message m
        where m.conversation_id = h.conversation_id and m.follow_up = 'sold_out'
          and m.follow_up_ref = h.variant_id::text)
    order by h.conversation_id, h.since desc`)),
  ]
  if (rows.length === 0) return []
  const held = await heldIn(tx, storeId, {
    variantIds: [...new Set(rows.map((r) => r.variant_id))],
  })
  const out: Watched[] = []
  for (const [conversationId, mine] of Map.groupBy(rows, (r) => r.conversation_id)) {
    const last = new Date(mine[0]!.last)
    if (!mayWrite(last)) continue
    const left = (r: (typeof mine)[number]) =>
      availableOf(Number(r.stock), held.get(r.variant_id) ?? 0)
    // Lo que ya no alcanza de un pedido lo dice `tellSoldOutIn`; aquí, lo del carrito.
    const gone = mine.find((r) => !r.order_id && left(r) < Number(r.wanted))
    const one = gone ? null : mine.find((r) => !r.told && left(r) === 1 && Number(r.wanted) === 1)
    const pick = gone ?? one
    if (!pick) continue
    if (one) {
      const [today] = await tx.execute(sql`select 1 from conversation_message m
        where m.conversation_id = ${conversationId} and m.follow_up = 'last_unit'
          and m.created_at > ${new Date(now.getTime() - WINDOW_MS).toISOString()}::timestamptz`)
      if (today) continue
      if (one.order_id && (await payingNowIn(tx, { id: one.order_id, storeId }, now))) continue
    }
    // Pidió que no le escriban: solo se le avisa de su pedido, y eso no pasa por aquí.
    const records = await conversationRecordsIn(tx, storeId, conversationId)
    const family = records && !records.mixed ? await familyIn(tx, storeId, records.root) : []
    const consent = await lastConsentIn(tx, storeId, family, { conversationId, skipTest: true })
    if (records?.mixed || consent?.state === "unsubscribed") continue
    const hello = `Hola${pick.customer_name ? `, ${firstName(pick.customer_name)}` : ""}.`
    const n = left(pick)
    out.push({
      conversationId,
      kind: gone ? "sold_out" : "last_unit",
      ref: pick.variant_id,
      left: n,
      text: gone
        ? `${hello} ${n > 0 ? `De ${pick.name}, que tenías en tu carrito, ${n === 1 ? "queda 1" : `quedan ${n}`} y elegiste ${pick.wanted}. ¿Lo cambio, o te muestro algo parecido?` : `Ya no queda ${pick.name}, que tenías en tu carrito. ¿Te muestro algo parecido?`}`
        : `${hello} Queda 1 ${pick.name} de ${pick.code ? `tu pedido ${pick.code}` : "tu carrito"}. No lo separamos: es de quien lo paga primero.`,
      lastCustomerAt: last,
    })
  }
  return out
}
