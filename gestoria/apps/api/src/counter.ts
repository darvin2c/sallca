import type { Db } from "@gestoria/db"
import {
  orderPayment,
  product,
  productColor,
  productVariant,
  saleOrder,
  saleOrderLine,
  store,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { and, asc, desc, eq, gte, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import {
  addReceiptIn,
  cancelOrderIn,
  createOrderIn,
  firstPhotosIn,
  lockOrder,
  lockOrderNumbers,
  markDeliveredIn,
  orderDetailIn,
  orderInput,
  reviewPaymentIn,
  uuidOr404,
} from "./orders.js"
import { can } from "./permissions.js"
import { inStore, StoreError } from "./stores.js"
import { dayIn } from "./time.js"

/**
 * La caja «Vender» (lienzo «Caja: anotar una venta en pocos toques»): la venta en la tienda, con la
 * clienta delante. Cobrar es terminar: el pedido nace, se cobra y se entrega en una sola
 * transacción, con las mismas operaciones de siempre (`createOrderIn`, `addReceiptIn` y su
 * revisión, `markDeliveredIn`), sin copiar ninguna regla de precio, stock ni vuelto.
 */

const cents = z.number().int("Escribe un monto válido").min(0).max(100_000_000)

export const counterInput = z.object({
  /** Una por venta, de la pantalla: el mismo cobro enviado dos veces devuelve la misma venta. */
  clientKey: z.uuid(),
  customerId: orderInput.shape.customerId,
  customerName: orderInput.shape.customerName,
  customerPhone: orderInput.shape.customerPhone,
  lines: orderInput.shape.lines,
  paymentMethodId: z.uuid("Elige cómo paga"),
  /** En efectivo, con cuánto pagó: lo que sobra es su vuelto. */
  tenderedCents: cents.min(1, "Escribe con cuánto paga").nullish(),
  /** Yape, Plin o transferencia: el número de operación, si lo anota. */
  operation: z
    .string()
    .trim()
    .max(60, "Máximo 60 caracteres")
    .default("")
    .transform((value) => value || null),
})
export type CounterInput = z.infer<typeof counterInput>

/** «Recojo en la tienda» encendido: la forma de entrega de lo que se vende en la tienda. */
async function pickupIn(tx: Db, storeId: string) {
  const [row] = await tx
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.type, "OnSitePickup"),
        eq(storeDeliveryMethod.isActive, true),
      ),
    )
    .orderBy(asc(storeDeliveryMethod.createdAt))
    .limit(1)
  if (!row)
    throw new StoreError(
      409,
      "NO_PICKUP",
      "Para vender en la tienda, enciende «Recojo en la tienda» en Configuración › Entregas.",
    )
  return row.id
}

/**
 * Cobrar en la tienda: quien vende tiene que poder cobrar, confirmar el pago y entregar (Ventas,
 * Administrador y Dueño). Sofi nunca vende aquí: una persona confirma el pago que llegó.
 */
export async function sellAtCounter(
  appDb: Db,
  person: Person,
  storeId: string,
  input: CounterInput,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, role) => {
    if (!can(role, "deliveries") || !can(role, "payments.confirm"))
      throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite cobrar en la tienda")
    // El mismo cobro dos veces (doble toque, se cortó el internet): la venta ya hecha, nunca otra.
    await lockOrderNumbers(tx, storeId)
    const [done] = await tx
      .select({
        id: saleOrder.id,
        code: saleOrder.code,
        paymentMethodId: saleOrder.paymentMethodId,
      })
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.clientKey, input.clientKey)))
    if (done) {
      // Es la misma venta solo si lleva lo mismo y se pagó igual: con otro carrito (se cortó el
      // internet, ya se había cobrado y después se cambió algo) no se devuelve la de antes como si
      // fuera esta.
      const sold = await tx
        .select({ variantId: saleOrderLine.variantId, quantity: saleOrderLine.quantity })
        .from(saleOrderLine)
        .where(eq(saleOrderLine.orderId, done.id))
      if (
        done.paymentMethodId !== input.paymentMethodId ||
        linesKey(sold) !== linesKey(input.lines)
      )
        throw new StoreError(
          409,
          "SALE_ALREADY_CHARGED",
          `Esa venta ya se cobró: es la ${done.code}. Revísala antes de cobrar otra vez.`,
        )
      return orderDetailIn(tx, storeId, done.id)
    }

    const [method] = await tx
      .select({ collection: storePaymentMethod.collection })
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.storeId, storeId),
          eq(storePaymentMethod.id, input.paymentMethodId),
          eq(storePaymentMethod.isActive, true),
        ),
      )
    if (!method || method.collection === "link")
      throw new StoreError(400, "VALIDATION_ERROR", "Elige cómo paga", {
        paymentMethodId: "Elige cómo paga",
      })
    const created = await createOrderIn(
      tx,
      storeId,
      person.userId,
      {
        customerId: input.customerId,
        customerName: input.customerName,
        customerPhone: input.customerPhone,
        channel: "counter",
        address: "",
        notes: "",
        lines: input.lines,
        deliveryMethodId: await pickupIn(tx, storeId),
        zone: null,
        district: null,
        deliveryListCents: null,
        deliveryCents: null,
        paymentMethodId: input.paymentMethodId,
        deliverOn: null,
        slot: null,
        paysWithCents: null,
      },
      { now, counter: { clientKey: input.clientKey } },
    )
    // El saldo a favor lo cubrió todo: no hay nada que cobrar, solo entregar.
    if (created.totalCents === 0)
      return markDeliveredIn(tx, person, storeId, created.id, emptyDoor(), null, null, {
        notify: false,
      })
    if (method.collection === "proof") {
      // Yape, Plin o transferencia: quien lo ve llegar lo confirma con su toque («Ya me llegó»).
      await addReceiptIn(tx, storeId, person.userId, created.id, {
        amountCents: created.totalCents,
        operation: input.operation,
      })
      const [payment] = await tx
        .select({ id: orderPayment.id })
        .from(orderPayment)
        .where(and(eq(orderPayment.orderId, created.id), eq(orderPayment.status, "to_confirm")))
        .orderBy(desc(orderPayment.createdAt))
        .limit(1)
      await reviewPaymentIn(tx, person, storeId, created.id, payment!.id, {
        decision: "confirm",
        notify: false,
      })
      return markDeliveredIn(tx, person, storeId, created.id, emptyDoor(), null, null, {
        notify: false,
      })
    }
    // Efectivo o tarjeta con el POS de la tienda: se cobra y se entrega en el mismo paso.
    return markDeliveredIn(
      tx,
      person,
      storeId,
      created.id,
      {
        ...emptyDoor(),
        payments: [{ methodId: input.paymentMethodId, amountCents: created.totalCents }],
        tenderedCents: input.tenderedCents ?? null,
      },
      null,
      null,
      { notify: false },
    )
  })
}

/** Lo que lleva una venta, para comparar dos: cada variante con su cantidad, en orden. */
function linesKey(lines: { variantId: string; quantity: number }[]) {
  const by = new Map<string, number>()
  for (const line of lines) by.set(line.variantId, (by.get(line.variantId) ?? 0) + line.quantity)
  return [...by]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, n]) => `${id}:${n}`)
    .join(",")
}

function emptyDoor() {
  return { collectedCents: null, tenderedCents: null, methodId: null, payments: [] }
}

export const undoCounterInput = z.object({
  reason: z.string().trim().min(3, "Escribe el motivo").max(300, "Máximo 300 caracteres"),
  /** Con qué se le devolvió el dinero (un medio de la tienda); vacío: el de la venta. */
  methodId: z
    .union([z.uuid("Elige con qué se lo devolviste"), z.literal("")])
    .nullish()
    .transform((value) => value || null),
})

/**
 * «Deshacer la venta»: solo una venta en la tienda, el mismo día. Se anula entera con la operación
 * de siempre (`cancelOrderIn`): lo vendido vuelve al stock con su movimiento, el dinero devuelto
 * queda anotado con su medio y a nombre de quien lo hizo. Lo de otro día va por Cambios y
 * devoluciones. Si tenía boleta o factura, «Te toca» pide corregirla a quien puede.
 */
export async function undoCounterSale(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: z.infer<typeof undoCounterInput>,
  now = new Date(),
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "payments.confirm", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    if (order.channel !== "counter" || order.state !== "delivered" || order.exchangeOfId)
      throw new StoreError(
        409,
        "NOT_COUNTER_SALE",
        "Solo se deshace una venta de la tienda ya cobrada. Lo demás se anula o va por Cambios y devoluciones.",
      )
    const [{ timeZone } = { timeZone: "America/Lima" }] = await tx
      .select({ timeZone: store.timeZone })
      .from(store)
      .where(eq(store.id, storeId))
    if (dayIn(timeZone, order.createdAt) !== dayIn(timeZone, now))
      throw new StoreError(409, "NOT_TODAY", "Una venta de otro día va por Cambios y devoluciones.")
    await cancelOrderIn(tx, storeId, person.userId, orderId, input.reason, {
      mayCancelPaid: true,
      counterUndo: true,
      refund: { methodId: input.methodId },
      notify: false,
    })
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** Lo que la caja necesita además del catálogo: los medios con que se cobra en la tienda. */
export async function counterMethods(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const rows = await tx
      .select({
        id: storePaymentMethod.id,
        name: storePaymentMethod.name,
        typeCode: storePaymentMethod.typeCode,
        collection: storePaymentMethod.collection,
        kind: storePaymentMethod.kind,
        details: storePaymentMethod.details,
      })
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.storeId, storeId),
          eq(storePaymentMethod.isActive, true),
          sql`${storePaymentMethod.collection} <> 'link'`,
        ),
      )
      .orderBy(asc(storePaymentMethod.createdAt))
    const [pickup] = await tx
      .select({ id: storeDeliveryMethod.id })
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.storeId, storeId),
          eq(storeDeliveryMethod.type, "OnSitePickup"),
          eq(storeDeliveryMethod.isActive, true),
        ),
      )
      .limit(1)
    return { methods: rows, pickupId: pickup?.id ?? null }
  })
}

/**
 * La cuadrícula de la caja: un producto por foto, con sus opciones (el color y la talla son botones)
 * y, por variante, el código de barras para el lector. El precio, el stock y lo que se puede vender
 * salen de `sellable` (la misma lista de «Anotar un pedido»); esto solo agrega cómo se ve. «Lo más
 * vendido» cuenta las unidades de los últimos 30 días.
 */
export async function counterCatalog(appDb: Db, person: Person, storeId: string, now = new Date()) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const products = await tx
      .select({
        id: product.id,
        name: product.name,
        category: product.category,
        options: product.options,
        colorOption: product.colorOption,
      })
      .from(product)
      .where(
        and(eq(product.storeId, storeId), sql`${product.status} is distinct from 'discontinued'`),
      )
    const ids = products.map((p) => p.id)
    if (ids.length === 0) return { products: [], barcodes: [] }
    const firstPhotos = await firstPhotosIn(tx, storeId, ids)
    const colors = await tx
      .select({
        productId: productColor.productId,
        value: productColor.value,
        photoId: productColor.photoId,
      })
      .from(productColor)
      .where(and(eq(productColor.storeId, storeId), inArray(productColor.productId, ids)))
    const barcodes = await tx
      .select({ variantId: productVariant.id, barcode: productVariant.barcode })
      .from(productVariant)
      .where(
        and(
          eq(productVariant.storeId, storeId),
          isNull(productVariant.removedAt),
          sql`${productVariant.barcode} is not null`,
        ),
      )
    const since = new Date(now.getTime() - 30 * 86_400_000)
    const sold = await tx
      .select({
        productId: saleOrderLine.productId,
        units: sql<number>`coalesce(sum(${saleOrderLine.quantity}), 0)::int`,
      })
      .from(saleOrderLine)
      .innerJoin(saleOrder, eq(saleOrder.id, saleOrderLine.orderId))
      .where(
        and(
          eq(saleOrderLine.storeId, storeId),
          eq(saleOrder.test, false),
          sql`${saleOrder.state} <> 'cancelled'`,
          gte(saleOrder.createdAt, since),
        ),
      )
      .groupBy(saleOrderLine.productId)
    const soldBy = new Map(sold.map((row) => [row.productId, Number(row.units)]))
    const colorsBy = Map.groupBy(colors, (row) => row.productId)
    return {
      products: products.map((p) => ({
        id: p.id,
        name: p.name,
        category: p.category,
        options: p.options,
        colorOption: p.colorOption,
        photoId: firstPhotos.get(p.id) ?? null,
        /** La foto de cada color, si tiene una propia: al elegir el color se ve esa. */
        colorPhotos: Object.fromEntries(
          (colorsBy.get(p.id) ?? []).flatMap((c) => (c.photoId ? [[c.value, c.photoId]] : [])),
        ),
        sold30: soldBy.get(p.id) ?? 0,
      })),
      barcodes: barcodes.map((row) => ({ variantId: row.variantId, barcode: row.barcode! })),
    }
  })
}
