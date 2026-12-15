/**
 * El pedido de Valeria Núñez de la demo (el que vuelve a la tienda) lleva la variante, el nombre y
 * el precio del catálogo de hoy: «Cambiar el pedido» precarga lo que el pedido lleva y no puede
 * mostrar otra variante ni otro dinero (la semilla ponía la primera zapatilla del catálogo con S/ 129
 * escritos a mano, y la caja la mostraba como «negra · 35, S/ 71.20»).
 */
import { saleOrder, saleOrderLine } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { sellable } from "./orders.js"
import { DEMO_STORE_ID, seedDemoStore } from "./seed.js"

let db: TestDb

beforeAll(async () => {
  db = await startTestDb()
  await seedDemoStore(db.ownerDb)
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("semilla: el pedido que vuelve de Valeria Núñez", () => {
  it("su línea es la del catálogo de hoy y el total cuadra con sus líneas y el envío", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(
        and(
          eq(saleOrder.storeId, DEMO_STORE_ID),
          eq(saleOrder.customerName, "Valeria Núñez"),
          // La de la ruta de Kevin: otra Valeria Núñez es de la ganancia de las promociones.
          eq(saleOrder.customerPhone, "+51 977 204 118"),
        ),
      )
    expect(order).toBeDefined()
    const lines = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order!.id))
    expect(lines).toHaveLength(1)
    const line = lines[0]!
    const person = { userId: "semilla-rosa", email: "rosa@calzadosrosa.demo", name: "Rosa Quispe" }
    const { variants } = await sellable(db.appDb, person, DEMO_STORE_ID)
    const today = variants.find((v) => v.id === line.variantId)
    expect(today).toBeDefined()
    // La misma variante, con el nombre y el precio que la caja le da hoy.
    expect(today!.promotion).toBeNull()
    expect(line.variantName).toBe(today!.variantName)
    expect(line.sku).toBe(today!.sku)
    expect(line.listUnitCents).toBe(today!.listUnitCents)
    expect(line.autoUnitCents).toBe(today!.autoUnitCents)
    expect(line.unitCents).toBe(today!.autoUnitCents)
    expect(order!.subtotalCents).toBe(line.unitCents * line.quantity)
    expect(order!.totalCents).toBe(order!.subtotalCents + order!.deliveryCents)
  })
})
