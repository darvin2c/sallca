import { type Db, stockMovement, store } from "@gestoria/db"
import { eq, type SQL, sql } from "drizzle-orm"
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
 * - el que se paga al recibir y ya pagó su adelanto.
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
 * Si lo que lleva un pedido (`o`, el alias de `sale_order`) ya está pagado y todavía no bajó del stock:
 * el que espera que confirmen su captura, y el que se paga al recibir si adelantó algo (el adelanto que
 * pide la tienda, o un pago que mandó antes de que salga), hasta que sale. Uno que ya vendió lo suyo (o un cambio) no cuenta: ya está fuera del stock.
 */
export function holdsSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(${a}.test = false and ${a}.kind = 'product' and ((${a}.held_until is not null and ${a}.state = 'to_confirm')
    or (${a}.state = 'to_ship' and ${a}.payment_collection = 'on_delivery'
      and (${a}.advance_cents > 0 or exists (select 1 from order_payment p
        where p.order_id = ${a}.id and p.status in ('to_confirm', 'confirmed')))
      and ${a}.exchange_of_id is null and not exists (
        select 1 from stock_movement m where m.store_id = ${a}.store_id and m.kind = 'sale'
          and (m.reference = 'Pedido ' || (case when ${a}.number < 10000 then lpad(${a}.number::text, 4, '0') else ${a}.number::text end)
            or m.reference like 'Pedido ' || (case when ${a}.number < 10000 then lpad(${a}.number::text, 4, '0') else ${a}.number::text end) || ' · %')))))`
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

/**
 * Lo que lleva un pedido por pagar y ya no alcanza, con su nombre y cuántas quedan: otra clienta lo pagó antes. Se dice
 * antes de cobrar, en la página del pedido, por Sofi y al abrir cualquier pago. Vacío si se puede pagar.
 */
export async function soldOutIn(
  tx: Db,
  order: { id: string; storeId: string; state: string },
): Promise<string[]> {
  if (order.state !== "to_pay") return []
  const rows = await tx.execute<{
    variant_id: string
    name: string
    wanted: number
    stock: number
  }>(sql`
    select l.variant_id, min(l.product_name || case when l.variant_name <> '' then ' ' || l.variant_name else '' end) as name,
      sum(l.quantity)::int as wanted, min(v.stock)::int as stock
    from sale_order o join sale_order_line l on l.order_id = o.id
      join product_variant v on v.id = l.variant_id join product p on p.id = v.product_id
    where o.id = ${order.id} and o.store_id = ${order.storeId} and o.kind = 'product'
      and o.test = false and o.exchange_of_id is null
      and (p.status is null or p.status not in (${sql.join(
        SELLS_WITHOUT_STOCK.map((status) => sql`${status}`),
        sql`, `,
      )}))
    group by l.variant_id`)
  const lines = [...rows]
  const held = await heldIn(tx, order.storeId, { variantIds: lines.map((l) => l.variant_id) })
  return lines.flatMap((l) => {
    const left = availableOf(Number(l.stock), held.get(l.variant_id) ?? 0)
    if (left >= Number(l.wanted)) return []
    // Pidió tres y quedan dos: se le dice, para que lleve las que hay.
    return [left > 0 ? `${l.name} (${left === 1 ? "queda 1" : `quedan ${left}`})` : l.name]
  })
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
