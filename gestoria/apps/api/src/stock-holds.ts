import { type Db, productVariant, stockMovement, store } from "@gestoria/db"
import { and, eq, type SQL, sql } from "drizzle-orm"
import { SELLS_WITHOUT_STOCK } from "./catalog.js"
import { DEFAULT_HOLD_HOURS } from "./store-rules.js"
import { StoreError } from "./stores.js"

/**
 * Nada se separa sin pagar (ADR 0265): un pedido por pagar no guarda lo que lleva, es de quien lo paga
 * primero. Su `held_until` es solo el plazo para pagarlo; al vencer, gestorIA lo anula
 * (`automations.ts`). El stock baja con el kardex al confirmar el pago (o al salir, si se paga al
 * recibir), y lo que se puede vender es el stock menos lo que alguien ya pagó y todavía no bajó:
 *
 * - el que espera que una persona confirme su captura: la clienta ya mandó su dinero;
 * - el que se paga al recibir y ya pagó su adelanto;
 * - el pagado que no alcanzó: lo que entre después es suyo, no de quien todavía no paga.
 *
 * Entre los que pagaron, gana el que pagó primero (`paidAtSql`): ni un pago en línea que entra después
 * ni un pedido que se paga al recibir se llevan lo que otra ya pagó.
 *
 * Esa cuenta vive solo aquí. La usan cotizar, armar el pedido (el equipo y Sofi), «Para vender» y lo
 * que Sofi ve del catálogo. Los pedidos de «Probar a Sofi», los cambios y los de antes no cuentan.
 * Como otra puede comprarlo antes, lo que ya no alcanza se dice antes de cobrar (`soldOutIn`).
 */

/** El día más para mandar otra captura tras «No coincide»: no sigue lo que elige la tienda. */
export const HOLD_MS = DEFAULT_HOLD_HOURS * 3_600_000

/** Las horas que da la tienda para pagar un pedido (Datos de la tienda). */
export async function holdHoursIn(tx: Db, storeId: string): Promise<number> {
  const [row] = await tx.select({ hours: store.holdHours }).from(store).where(eq(store.id, storeId))
  return row?.hours ?? DEFAULT_HOLD_HOURS
}

/**
 * Hasta cuándo se puede pagar un pedido que se anota ahora: las horas de su tienda (`holdHoursIn`), o lo
 * que vale su precio negociado si vence antes (la clienta oyó esa hora). La usan el pedido del
 * equipo, el de Sofi y el plazo de lo que ella ofrece.
 */
export function holdUntil(now: Date, hours: number, priceExpiresAt: Date | null): Date {
  const limit = new Date(now.getTime() + hours * 3_600_000)
  return priceExpiresAt && priceExpiresAt < limit ? priceExpiresAt : limit
}

/**
 * Si el movimiento `m` es del pedido (`o`), en cualquiera de sus referencias (`stockReference`, y la misma
 * con « · 2» si se vendió otra vez). Escrito como el índice `stock_movement_order_idx`.
 */
export const movementOfSql = (a: SQL) => sql`(m.store_id = ${a}.store_id and m.reference is not null
    and split_part(m.reference, ' · ', 1) = (case when ${a}.test then 'Prueba ' else 'Pedido ' end)
      || lpad(${a}.number::text, greatest(4, length(${a}.number::text)), '0'))`

/**
 * Si lo que lleva un pedido (`o`) está fuera del stock: lo que vendió menos lo que volvió. Uno que se
 * confirmó y se deshizo tiene su venta en el kardex, pero ya no tiene nada fuera.
 */
const outSql = (a: SQL) => sql`0 > (select coalesce(sum(m.quantity), 0) from stock_movement m
    where m.kind in ('sale', 'cancellation') and ${movementOfSql(a)})`

/**
 * Si lo que lleva un pedido (`o`, el alias de `sale_order`) ya está pagado y todavía no bajó del stock:
 * el que espera que confirmen su captura, el que se paga al recibir si adelantó algo (el adelanto que
 * pide la tienda, o un pago que mandó antes de que salga) y el pagado que no alcanzó, hasta que sale.
 * Uno que ya vendió lo suyo (o un cambio) no cuenta: ya está fuera del stock.
 */
export function holdsSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(${a}.test = false and ${a}.kind = 'product' and ((${a}.held_until is not null and ${a}.state = 'to_confirm')
    or (${a}.state = 'to_ship'
      and ((${a}.payment_collection = 'on_delivery' and ${a}.advance_cents > 0)
        or exists (select 1 from order_payment p
          where p.order_id = ${a}.id and p.status in ('to_confirm', 'confirmed')))
      and ${a}.exchange_of_id is null and not ${outSql(a)})))`
}

/**
 * Cuándo pagó un pedido (`o`): su primer pago, también el que espera a una persona. Un cambio y lo que
 * cubrió su saldo a favor ya están pagados al anotarse; el que no pagó nada va detrás de todos.
 */
const paidAtSql = (o: string): SQL => {
  const a = sql.raw(o)
  return sql`coalesce(
    (select min(p.created_at) from order_payment p
      where p.order_id = ${a}.id and p.status in ('to_confirm', 'confirmed')),
    case when ${a}.exchange_of_id is not null or ${a}.total_cents = 0 or ${a}.state = 'to_confirm'
      or (${a}.state = 'to_ship' and ${a}.advance_cents > 0) then ${a}.created_at
      else 'infinity'::timestamptz end)`
}

/** Lo que otros pagaron antes que el pedido `o` de la variante `variant`, y todavía no bajó del stock. */
export function paidBeforeSql(o: string, variant: SQL): SQL {
  const a = sql.raw(o)
  return sql`(select coalesce(sum(hl.quantity), 0)::int
    from sale_order_line hl join sale_order h on h.id = hl.order_id
    where h.store_id = ${a}.store_id and hl.variant_id = ${variant} and h.id <> ${a}.id
      and ${holdsSql("h")} and ${paidAtSql("h")} < ${paidAtSql(o)})`
}

/** Lo ya pagado que falta bajar del stock, por cada variante de la tienda (o solo esas). */
export async function heldIn(
  tx: Db,
  storeId: string,
  options: { variantIds?: string[] } = {},
): Promise<Map<string, number>> {
  if (options.variantIds && options.variantIds.length === 0) return new Map()
  const rows = await tx.execute<{ variant_id: string; held: number }>(sql`
    select l.variant_id, sum(l.quantity)::int as held
    from sale_order_line l join sale_order o on o.id = l.order_id
    where o.store_id = ${storeId} and ${holdsSql("o")}
      ${
        options.variantIds
          ? sql`and l.variant_id in (${sql.join(
              options.variantIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`
          : sql``
      }
    group by l.variant_id`)
  return new Map([...rows].map((row) => [row.variant_id, Number(row.held)]))
}

/** Lo que se puede vender de una variante: su stock menos lo ya pagado, nunca menos de 0. */
export const availableOf = (stock: number, held: number) => Math.max(0, stock - held)

/** Lo que se puede vender ahora de una variante. */
export async function leftIn(tx: Db, storeId: string, variantId: string): Promise<number> {
  const [row] = await tx
    .select({ stock: productVariant.stock })
    .from(productVariant)
    .where(and(eq(productVariant.storeId, storeId), eq(productVariant.id, variantId)))
  const held = await heldIn(tx, storeId, { variantIds: [variantId] })
  return availableOf(row?.stock ?? 0, held.get(variantId) ?? 0)
}

/** Lo que otros pagaron antes que este pedido, por cada variante que lleva: eso no lo puede tomar. */
export async function paidBeforeIn(tx: Db, orderId: string): Promise<Map<string, number>> {
  const rows = await tx.execute<{ variant_id: string; paid: number }>(sql`
    select l.variant_id, ${paidBeforeSql("o", sql`l.variant_id`)} as paid
    from sale_order o join sale_order_line l on l.order_id = o.id
    where o.id = ${orderId} group by o.id, l.variant_id`)
  return new Map([...rows].map((row) => [row.variant_id, Number(row.paid)]))
}

/**
 * Lo que lleva un pedido que todavía no bajó del stock y ya no alcanza, con su nombre y cuántas quedan:
 * se vendió, o lo pagó otra antes. Lo que se vende sin stock (por encargo, en preventa) no falta: se
 * espera. Vacío si alcanza.
 */
export async function missingIn(tx: Db, orderId: string): Promise<string[]> {
  const rows = await tx.execute<{ name: string; wanted: number; stock: number; paid: number }>(sql`
    select min(l.product_name || case when l.variant_name not in ('', 'Única') then ' ' || l.variant_name else '' end) as name,
      sum(l.quantity)::int as wanted, min(v.stock)::int as stock,
      ${paidBeforeSql("o", sql`l.variant_id`)} as paid
    from sale_order o join sale_order_line l on l.order_id = o.id
      join product_variant v on v.id = l.variant_id join product p on p.id = v.product_id
    where o.id = ${orderId} and o.kind = 'product' and o.test = false and o.exchange_of_id is null
      and not ${outSql(sql.raw("o"))}
      and (p.status is null or p.status not in (${sql.join(
        SELLS_WITHOUT_STOCK.map((status) => sql`${status}`),
        sql`, `,
      )}))
    group by o.id, l.variant_id order by min(l.position)`)
  return [...rows].flatMap((l) => {
    const left = availableOf(Number(l.stock), Number(l.paid))
    if (left >= Number(l.wanted)) return []
    // Pidió tres y quedan dos: se le dice, para que lleve las que hay.
    return [left > 0 ? `${l.name} (${left === 1 ? "queda 1" : `quedan ${left}`})` : l.name]
  })
}

/** Lo que ya no alcanza (`missingIn`), dicho a la clienta sin decir por qué: no siempre se vendió. */
export const goneWords = (gone: string[]) =>
  gone.some((name) => name.endsWith(")"))
    ? `ya no alcanza el stock de ${gone.join(" y ")}`
    : `ya no queda ${gone.join(" ni ") || "lo que lleva"}`

/**
 * Lo de un pedido por pagar que ya no alcanza (`missingIn`). Se dice antes de cobrar, en la página del
 * pedido, por Sofi y al abrir cualquier pago. Vacío si se puede pagar.
 */
export async function soldOutIn(tx: Db, order: { id: string; state: string }): Promise<string[]> {
  return order.state === "to_pay" ? missingIn(tx, order.id) : []
}

/**
 * Lo que no alcanzó de un pedido cuyo pago llegó tarde: a la clienta se le dijo que se lo cambian o se le
 * devuelve. Vacío si después la tienda lo cambió por algo que está por entrar: eso ya lo resolvió.
 */
export async function paidLateIn(tx: Db, orderId: string): Promise<string[]> {
  const [late] = await tx.execute(sql`
    select 1 from sale_order o join order_event e on e.order_id = o.id
    where o.id = ${orderId} and o.state = 'to_ship' and e.action in ('payment_confirmed', 'payment_link')
      and e.detail->>'stockPending' = 'true'
      and not exists (select 1 from order_event c where c.order_id = o.id and c.action = 'changed'
        and c.created_at > e.created_at)
    limit 1`)
  return late ? missingIn(tx, orderId) : []
}

/** Frena un cobro de algo que ya se vendió: nadie paga lo que no hay. */
export async function mustBeAvailable(tx: Db, order: Parameters<typeof soldOutIn>[1]) {
  const gone = await soldOutIn(tx, order)
  if (gone.length > 0)
    throw new StoreError(
      409,
      "SOLD_OUT",
      `Ya se vendió ${gone.join(" y ")}: este pedido no se puede pagar. Hay que cambiarlo por otro o anularlo.`,
    )
}

/**
 * Para el banco de Sofi (`sofi/eval-sofi.ts`), donde todos los casos van en la misma tienda: repone
 * con una entrada lo que ya pagaron los casos anteriores, para que cada caso vea el stock que se
 * sembró. `restocked` guarda lo ya repuesto de cada variante: solo se repone lo nuevo. Devuelve
 * cuántas unidades repuso. No es para una tienda de verdad.
 */
export async function restockHeldIn(
  owner: Db,
  storeId: string,
  restocked: Map<string, number>,
): Promise<number> {
  let added = 0
  for (const [variantId, held] of await heldIn(owner, storeId)) {
    const missing = held - (restocked.get(variantId) ?? 0)
    if (missing <= 0) continue
    await owner
      .insert(stockMovement)
      .values({ storeId, variantId, kind: "entry", quantity: missing, actorUserId: "banco" })
    restocked.set(variantId, held)
    added += missing
  }
  return added
}
