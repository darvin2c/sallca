import { type Db, storePaymentMethod } from "@gestoria/db"
import { and, eq } from "drizzle-orm"

/**
 * Si la tienda tiene con qué cobrar en la puerta: un medio «al recibir» encendido (efectivo, POS u
 * otro), los mismos con que se anota lo cobrado al entregar. De esto sale si acepta pago al recibir:
 * no hay un interruptor aparte que pueda contradecirlo (ADR 0260). Va sola para que Entregas, Cobros
 * y los primeros pasos no tengan que importarse entre sí.
 */
export async function hasDoorMethodIn(tx: Db, storeId: string): Promise<boolean> {
  const [found] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(
      and(
        eq(storePaymentMethod.storeId, storeId),
        eq(storePaymentMethod.isActive, true),
        eq(storePaymentMethod.collection, "on_delivery"),
      ),
    )
    .limit(1)
  return Boolean(found)
}
