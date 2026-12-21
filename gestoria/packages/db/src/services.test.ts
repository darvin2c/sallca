/**
 * Las reglas de los servicios con agenda, con el rol de la aplicación y una base real preparada como
 * en producción (`btree_gist` la crea el dueño de la base, que no es superusuario): una cita nunca
 * se cruza con otra de la misma persona, también con dos transacciones a la vez; cada tienda ve solo
 * sus citas; un servicio no tiene stock; quien tiene citas por atender no sale del equipo.
 */
import { randomUUID } from "node:crypto"
import { and, eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import {
  accountCopy,
  appointment,
  type Db,
  enterStore,
  orderPayment,
  product,
  productVariant,
  saleOrder,
  scheduleBlock,
  serviceStaff,
  stockMovement,
  store,
  storeMember,
  withPerson,
} from "./index.js"
import { startTestDb, type TestDb } from "./testing.js"

let db: TestDb
const ana = { userId: "u-ana", email: "ana@salon.test" }
const bea = { userId: "u-bea", email: "bea@salon.test" }
const mario = { userId: "u-mario", email: "mario@otra.test" }
const salon = randomUUID()
const otra = randomUUID()
let serviceId = ""
let variantId = ""

const inAna = <T>(fn: (tx: Db) => Promise<T>) =>
  withPerson(db.appDb, { ...ana, storeId: salon }, fn)
const inMario = <T>(fn: (tx: Db) => Promise<T>) =>
  withPerson(db.appDb, { ...mario, storeId: otra }, fn)

let number = 0
const aServiceSale = (storeId: string, createdBy: string) => ({
  storeId,
  number: ++number,
  state: "to_ship" as const,
  channel: "whatsapp" as const,
  kind: "service" as const,
  customerName: "Carla",
  deliveryName: "Sin entrega",
  deliveryType: "OnSitePickup" as const,
  deliveryListCents: 0,
  deliveryCents: 0,
  paymentName: "En el local",
  paymentCollection: "on_delivery" as const,
  itemsAutoCents: 5000,
  subtotalCents: 5000,
  totalCents: 5000,
  createdBy,
})

/** Una venta de servicio y su cita, a las `hour` del día de prueba, de `minutes` minutos. */
async function book(
  tx: Db,
  storeId: string,
  staff: string,
  hour: number,
  minutes = 60,
  by = ana.userId,
) {
  const [order] = await tx
    .insert(saleOrder)
    .values(aServiceSale(storeId, by))
    .returning({ id: saleOrder.id })
  const starts = new Date(Date.UTC(2027, 0, 11, hour, 0))
  const [row] = await tx
    .insert(appointment)
    .values({
      storeId,
      orderId: order!.id,
      productId: serviceId,
      staffUserId: staff,
      startsAt: starts,
      endsAt: new Date(starts.getTime() + minutes * 60_000),
      createdBy: by,
    })
    .returning({ id: appointment.id, orderId: appointment.orderId })
  return row!
}

beforeAll(async () => {
  db = await startTestDb()
  await db.ownerDb.insert(accountCopy).values([
    { userId: ana.userId, name: "Ana", email: ana.email },
    { userId: bea.userId, name: "Bea", email: bea.email },
    { userId: mario.userId, name: "Mario", email: mario.email },
  ])
  await withPerson(db.appDb, ana, async (tx) => {
    await enterStore(tx, salon)
    await tx.insert(store).values({
      id: salon,
      name: "Salón Ana",
      currency: "PEN",
      sells: "services",
      createdBy: ana.userId,
    })
    await tx.insert(storeMember).values([
      { storeId: salon, userId: ana.userId, role: "owner", attends: true },
      { storeId: salon, userId: bea.userId, role: "sales", attends: true },
    ])
    const [p] = await tx
      .insert(product)
      .values({
        storeId: salon,
        name: "Corte de cabello",
        listPriceCents: 5000,
        kind: "service",
        durationMinutes: 60,
        places: ["local"],
      })
      .returning({ id: product.id })
    serviceId = p!.id
    const [v] = await tx
      .insert(productVariant)
      .values({ storeId: salon, productId: serviceId, sku: "CORTE" })
      .returning({ id: productVariant.id })
    variantId = v!.id
  })
  await withPerson(db.appDb, mario, async (tx) => {
    await enterStore(tx, otra)
    await tx
      .insert(store)
      .values({ id: otra, name: "Otra", currency: "PEN", createdBy: mario.userId })
    await tx.insert(storeMember).values({ storeId: otra, userId: mario.userId, role: "owner" })
  })
})

afterAll(async () => {
  await db?.stop()
})

describe("la base de los servicios", () => {
  it("btree_gist la creó el dueño de la base, que no es superusuario", async () => {
    const [owner] = await db.ownerDb.execute<{ rolsuper: boolean }>(
      sql`select rolsuper from pg_roles where rolname = current_user`,
    )
    expect(owner?.rolsuper).toBe(false)
    const [ext] = await db.ownerDb.execute<{ extname: string }>(
      sql`select extname from pg_extension where extname = 'btree_gist'`,
    )
    expect(ext?.extname).toBe("btree_gist")
  })

  it("una tienda nace vendiendo productos y un servicio exige su duración y sus lugares", async () => {
    const [row] = await db.ownerDb
      .select({ sells: store.sells })
      .from(store)
      .where(eq(store.id, otra))
    expect(row?.sells).toBe("products")
    await expect(
      inAna((tx) =>
        tx.insert(product).values({
          storeId: salon,
          name: "Sin duración",
          listPriceCents: 1000,
          kind: "service",
          places: ["local"],
        }),
      ),
    ).rejects.toThrow()
    await expect(
      inAna((tx) =>
        tx.insert(product).values({
          storeId: salon,
          name: "Zapato con duración",
          listPriceCents: 1000,
          durationMinutes: 30,
        }),
      ),
    ).rejects.toThrow()
  })

  it("un servicio tiene una sola variante y nunca mueve el stock", async () => {
    await expect(
      inAna((tx) =>
        tx.insert(productVariant).values({ storeId: salon, productId: serviceId, sku: "CORTE-2" }),
      ),
    ).rejects.toThrow()
    await expect(
      db.ownerDb.insert(stockMovement).values({
        storeId: salon,
        variantId,
        kind: "entry",
        quantity: 5,
        actorUserId: ana.userId,
      }),
    ).rejects.toThrow()
  })

  it("dos citas de la misma persona no se cruzan, pero sí las que se tocan o son de otra", async () => {
    await inAna((tx) => book(tx, salon, ana.userId, 9))
    // Mismo rato, y a medio camino.
    await expect(inAna((tx) => book(tx, salon, ana.userId, 9))).rejects.toThrow()
    await expect(inAna((tx) => book(tx, salon, ana.userId, 9, 30))).rejects.toThrow()
    // Una que empieza cuando la otra termina, y otra persona a la misma hora: bien.
    await inAna((tx) => book(tx, salon, ana.userId, 10))
    await inAna((tx) => book(tx, salon, bea.userId, 9))
  })

  it("el error de un cruce es el de la exclusión, para decirlo en claro", async () => {
    const error = await inAna((tx) => book(tx, salon, ana.userId, 9)).catch((e) => e)
    expect(JSON.stringify([error.code, error.cause?.code, error.cause?.constraint_name])).toContain(
      "23P01",
    )
  })

  it("una cita anulada libera su hora", async () => {
    const taken = await inAna((tx) => book(tx, salon, ana.userId, 12))
    await inAna((tx) =>
      tx
        .update(appointment)
        .set({ state: "cancelled", cancelReason: "No puede venir", cancelledBy: "customer" })
        .where(eq(appointment.id, taken.id)),
    )
    await inAna((tx) => book(tx, salon, ana.userId, 12))
  })

  it("con dos transacciones a la vez, solo una gana la hora", async () => {
    const results = await Promise.allSettled([
      inAna((tx) => book(tx, salon, bea.userId, 15)),
      inAna((tx) => book(tx, salon, bea.userId, 15)),
      inAna((tx) => book(tx, salon, bea.userId, 15, 30)),
    ])
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1)
    const count = await db.ownerDb
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(
        and(
          eq(appointment.staffUserId, bea.userId),
          eq(appointment.startsAt, new Date(Date.UTC(2027, 0, 11, 15))),
        ),
      )
    expect(count[0]?.n).toBe(1)
  })

  it("una cita es de una venta de servicio y de alguien del equipo", async () => {
    // Una venta de productos no lleva cita.
    const [plain] = await inAna((tx) =>
      tx
        .insert(saleOrder)
        .values({ ...aServiceSale(salon, ana.userId), kind: "product" })
        .returning({ id: saleOrder.id }),
    )
    await expect(
      inAna((tx) =>
        tx.insert(appointment).values({
          storeId: salon,
          orderId: plain!.id,
          productId: serviceId,
          staffUserId: ana.userId,
          startsAt: new Date(Date.UTC(2027, 0, 12, 9)),
          endsAt: new Date(Date.UTC(2027, 0, 12, 10)),
          createdBy: ana.userId,
        }),
      ),
    ).rejects.toThrow()
    // Una venta de servicio no se entrega: ni repartidor, ni día, ni costo de envío.
    await expect(
      inAna((tx) =>
        tx.insert(saleOrder).values({
          ...aServiceSale(salon, ana.userId),
          deliveryListCents: 1000,
          deliveryCents: 1000,
          totalCents: 6000,
        }),
      ),
    ).rejects.toThrow()
    await expect(
      inAna((tx) =>
        tx
          .insert(saleOrder)
          .values({ ...aServiceSale(salon, ana.userId), deliverOn: "2027-01-12" }),
      ),
    ).rejects.toThrow()
    // Quien no es del equipo de la tienda no atiende.
    await expect(inAna((tx) => book(tx, salon, mario.userId, 8))).rejects.toThrow()
  })

  it("cada tienda ve solo sus citas, sus bloqueos y su gente", async () => {
    await inAna((tx) =>
      tx.insert(scheduleBlock).values({
        storeId: salon,
        staffUserId: ana.userId,
        startsAt: new Date(Date.UTC(2027, 0, 13, 9)),
        endsAt: new Date(Date.UTC(2027, 0, 13, 10)),
        reason: "Médico",
        createdBy: ana.userId,
      }),
    )
    await inAna((tx) =>
      tx.insert(serviceStaff).values({ storeId: salon, productId: serviceId, userId: bea.userId }),
    )
    expect((await inAna((tx) => tx.select().from(appointment))).length).toBeGreaterThan(0)
    expect(await inMario((tx) => tx.select().from(appointment))).toEqual([])
    expect(await inMario((tx) => tx.select().from(scheduleBlock))).toEqual([])
    expect(await inMario((tx) => tx.select().from(serviceStaff))).toEqual([])
    // Ni agenda en otra tienda, ni toca la cita de otra.
    await expect(
      inMario((tx) => book(tx, salon, ana.userId, 7, 60, mario.userId)),
    ).rejects.toThrow()
    const [mine] = await inAna((tx) => tx.select({ id: appointment.id }).from(appointment).limit(1))
    const changed = await inMario((tx) =>
      tx
        .update(appointment)
        .set({ attendance: "confirmed" })
        .where(eq(appointment.id, mine!.id))
        .returning(),
    )
    expect(changed).toEqual([])
    // Y las citas no se borran.
    await expect(inAna((tx) => tx.delete(appointment))).rejects.toThrow()
  })

  it("Sofi y la vitrina agendan, pero nunca fuera de horario a sabiendas", async () => {
    const sofi = { userId: "agente:sofi", email: "sofi@agent.test" }
    const asSofi = <T>(fn: (tx: Db) => Promise<T>) =>
      withPerson(db.appDb, { ...sofi, storeId: salon }, fn)
    const [order] = await inAna((tx) =>
      tx.insert(saleOrder).values(aServiceSale(salon, ana.userId)).returning({ id: saleOrder.id }),
    )
    await expect(
      asSofi((tx) =>
        tx.insert(appointment).values({
          storeId: salon,
          orderId: order!.id,
          productId: serviceId,
          staffUserId: ana.userId,
          startsAt: new Date(Date.UTC(2027, 0, 14, 6)),
          endsAt: new Date(Date.UTC(2027, 0, 14, 7)),
          outsideHours: true,
          createdBy: sofi.userId,
        }),
      ),
    ).rejects.toThrow()
    // Un bloqueo no lo pone Sofi.
    await expect(
      asSofi((tx) =>
        tx.insert(scheduleBlock).values({
          storeId: salon,
          startsAt: new Date(Date.UTC(2027, 0, 14, 6)),
          endsAt: new Date(Date.UTC(2027, 0, 14, 7)),
          createdBy: sofi.userId,
        }),
      ),
    ).rejects.toThrow()
  })

  it("Sofi no devuelve a «por pagar» una venta de servicio por salir ni una con pago confirmado", async () => {
    const asSofi = <T>(fn: (tx: Db) => Promise<T>) =>
      withPerson(db.appDb, { userId: "agente:sofi", email: "sofi@agent.test", storeId: salon }, fn)
    const sale = async (extra: Record<string, unknown>) => {
      const [row] = await db.ownerDb
        .insert(saleOrder)
        .values({ ...aServiceSale(salon, "agente:sofi"), ...extra })
        .returning({ id: saleOrder.id })
      return row!.id
    }
    const toPay = (id: string) =>
      asSofi((tx) => tx.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, id)))
    // Se cobra en el local, sin adelanto: nace «por salir» y nada se debe.
    const atStore = await sale({})
    await expect(toPay(atStore)).rejects.toThrow()
    // Con adelanto ya pagado (por salir): tampoco vuelve a «por pagar».
    const paid = await sale({ advanceCents: 2000 })
    await db.ownerDb.insert(orderPayment).values({
      storeId: salon,
      orderId: paid,
      kind: "proof",
      status: "confirmed",
      amountCents: 2000,
      methodName: "Yape",
      methodType: "68",
      createdBy: ana.userId,
      reviewedBy: ana.userId,
      reviewedAt: new Date(),
    })
    await expect(toPay(paid)).rejects.toThrow()
    // Anularla sí puede.
    const cancelled = await asSofi((tx) =>
      tx
        .update(saleOrder)
        .set({ state: "cancelled", cancelReason: "La clienta avisó" })
        .where(eq(saleOrder.id, paid))
        .returning({ id: saleOrder.id }),
    )
    expect(cancelled).toHaveLength(1)
    // Un adelanto sin pagar sigue por pagar.
    const waiting = await sale({ state: "to_pay", advanceCents: 2000 })
    const held = await asSofi((tx) =>
      tx
        .update(saleOrder)
        .set({ state: "to_pay", updatedAt: new Date() })
        .where(eq(saleOrder.id, waiting))
        .returning({ id: saleOrder.id }),
    )
    expect(held).toHaveLength(1)
  })

  it("al adelantar una cita por pagar, Sofi acorta su reserva pero nunca la alarga", async () => {
    const asSofi = <T>(fn: (tx: Db) => Promise<T>) =>
      withPerson(db.appDb, { userId: "agente:sofi", email: "sofi@agent.test", storeId: salon }, fn)
    const until = new Date(Date.now() + 6 * 3_600_000)
    const [row] = await db.ownerDb
      .insert(saleOrder)
      .values({
        ...aServiceSale(salon, "agente:sofi"),
        state: "to_pay",
        advanceCents: 2000,
        heldUntil: until,
      })
      .returning({ id: saleOrder.id })
    const hold = (at: Date) =>
      asSofi((tx) =>
        tx
          .update(saleOrder)
          .set({ heldUntil: at })
          .where(eq(saleOrder.id, row!.id))
          .returning({ id: saleOrder.id }),
      )
    expect(await hold(new Date(until.getTime() - 3_600_000))).toHaveLength(1)
    await expect(hold(new Date(until.getTime() + 3_600_000))).rejects.toThrow()
  })

  it("quien tiene citas por atender no sale del equipo, hasta pasarlas a otra persona", async () => {
    // Bea tiene citas por atender (de 2027).
    await expect(
      inAna((tx) => tx.delete(storeMember).where(eq(storeMember.userId, bea.userId))),
    ).rejects.toThrow()
    await inAna((tx) =>
      tx
        .update(appointment)
        .set({ state: "cancelled", cancelReason: "Cierre", cancelledBy: "business" })
        .where(eq(appointment.staffUserId, bea.userId)),
    )
    await inAna((tx) => tx.delete(storeMember).where(eq(storeMember.userId, bea.userId)))
    // Su historia queda aunque ya no esté.
    const left = await inAna((tx) =>
      tx
        .select({ n: sql<number>`count(*)::int` })
        .from(appointment)
        .where(eq(appointment.staffUserId, bea.userId)),
    )
    expect(left[0]?.n).toBeGreaterThan(0)
  })

  it("lo que hace el sistema por su cuenta (cerrar una cuenta, la administración) saca a quien tiene citas", async () => {
    const [row] = await inAna((tx) =>
      tx
        .select({ staff: appointment.staffUserId })
        .from(appointment)
        .where(eq(appointment.state, "scheduled"))
        .limit(1),
    )
    expect(row?.staff).toBe(ana.userId)
    // La aplicación no puede; el dueño de la base (el sistema) sí, y las citas quedan.
    await expect(
      inAna((tx) => tx.delete(storeMember).where(eq(storeMember.userId, ana.userId))),
    ).rejects.toThrow()
    await db.ownerDb.delete(storeMember).where(eq(storeMember.userId, ana.userId))
    const kept = await db.ownerDb
      .select({ n: sql<number>`count(*)::int` })
      .from(appointment)
      .where(and(eq(appointment.staffUserId, ana.userId), eq(appointment.state, "scheduled")))
    expect(kept[0]?.n).toBeGreaterThan(0)
  })
})
