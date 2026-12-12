/**
 * La caja «Vender» (lienzo «Caja: anotar una venta en pocos toques»), contra una base real y un
 * token firmado como el de la cuenta: cobrar es terminar (pagado, entregado y descontado del stock
 * en un paso), el vuelto, el mismo cobro dos veces es la misma venta, sin stock no se vende, Yape
 * lo confirma la persona, Despachos no la cuenta como entrega, el efectivo cae en Caja «En la
 * tienda» y «Deshacer la venta» solo el mismo día, con su motivo.
 */
import { randomUUID } from "node:crypto"
import { orderEvent, orderPayment, saleOrder, store, storeMember, taxDocument } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { dayIn } from "./time.js"

const testBuckets = memoryBuckets()
const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn("America/Lima")

async function tokenFor(who: Who) {
  const p = people[who]
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({ email: p.email, emailVerified: true, name: p.name, image: null })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(p.id)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
}

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function call(who: Who, method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${await tokenFor(who)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", efectivo: "", pos: "", link: "", pickup: "", t38: "", t39: "" }

const sale = (over: Json = {}) => ({
  clientKey: randomUUID(),
  lines: [{ variantId: ids.t38, quantity: 1 }],
  paymentMethodId: ids.efectivo,
  ...over,
})

const stockOf = async (variantId: string) =>
  ((await call("rosa", "GET", `${base}/orders/sellable`)).json.variants as Json[]).find(
    (v) => v.id === variantId,
  )?.stock as number

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    storage: testBuckets.store,
    attachments: testBuckets.attachments,
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({ name: "Efectivo", typeCode: "10", collection: "on_delivery" })
  ids.pos = await pay({ name: "Tarjeta con POS", typeCode: "48", collection: "on_delivery" })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 19400,
    options: [{ name: "Talla", values: ["38", "39"] }],
  })
  const variants = (await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)).json
    .product.variants as Json[]
  ids.t38 = variants.find((v) => v.optionValues[0] === "38")?.id
  ids.t39 = variants.find((v) => v.optionValues[0] === "39")?.id
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 10,
  })
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("la caja «Vender»", () => {
  it("sin «Recojo en la tienda» encendido no vende, y dice dónde encenderlo", async () => {
    const res = await call("lucia", "POST", `${base}/counter/sales`, sale())
    expect(res.status).toBe(409)
    expect(res.json.error.message).toContain("Recojo en la tienda")
    ids.pickup = (
      await call("rosa", "POST", `${base}/delivery-methods`, {
        name: "Recojo en la tienda",
        type: "OnSitePickup",
        cost: "free",
      })
    ).json.method.id
  })

  it("trae la cuadrícula, los medios de la tienda (sin el link) y si hay recojo", async () => {
    const res = await call("lucia", "GET", `${base}/counter`)
    expect(res.status).toBe(200)
    expect(res.json.pickupId).toBe(ids.pickup)
    expect((res.json.methods as Json[]).map((m) => m.name).sort()).toEqual([
      "Efectivo",
      "Tarjeta con POS",
      "Yape",
    ])
    expect(res.json.products[0]).toMatchObject({ name: "Zapatilla urbana", sold30: 0 })
    expect((await call("ajena", "GET", `${base}/counter`)).status).toBe(404)
  })

  it("en efectivo y sin nombre: «Venta en tienda», pagada, entregada y descontada, con su vuelto", async () => {
    const before = await stockOf(ids.t38)
    const res = await call("lucia", "POST", `${base}/counter/sales`, sale({ tenderedCents: 20000 }))
    expect(res.status).toBe(201)
    expect(res.json.order).toMatchObject({
      state: "delivered",
      channel: "counter",
      customerName: "Venta en tienda",
      customerId: null,
      totalCents: 19400,
    })
    expect(res.json.order.balance.dueCents).toBe(0)
    expect(JSON.stringify(res.json.order)).toContain("600")
    expect(await stockOf(ids.t38)).toBe(before - 1)
    // A nadie se le escribe: la clienta está delante.
    const events = res.json.order.events as Json[]
    expect(events.some((e) => e.action === "notice")).toBe(false)
  })

  it("el mismo cobro dos veces (doble toque) es la misma venta, nunca otra", async () => {
    const body = sale()
    const before = await stockOf(ids.t38)
    const [first, second] = await Promise.all([
      call("lucia", "POST", `${base}/counter/sales`, body),
      call("lucia", "POST", `${base}/counter/sales`, body),
    ])
    expect(first.status).toBe(201)
    expect(second.status).toBe(201)
    expect(second.json.order.id).toBe(first.json.order.id)
    expect(await stockOf(ids.t38)).toBe(before - 1)
    const rows = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(eq(saleOrder.clientKey, body.clientKey))
    expect(rows).toHaveLength(1)
  })

  it("un pedido de otro lado no se puede marcar «En la tienda»", async () => {
    const res = await call("lucia", "POST", `${base}/orders`, {
      customerName: "QA Jorge",
      channel: "counter",
      lines: [{ variantId: ids.t38, quantity: 1 }],
      deliveryMethodId: ids.pickup,
      paymentMethodId: ids.efectivo,
    })
    expect(res.status).toBe(400)
    expect(res.json.error.fields).toHaveProperty("channel")
  })

  it("por encargo y sin stock tampoco: la venta se deshace entera, sin pedido ni pago", async () => {
    const encargo = await call("rosa", "POST", `${base}/products`, {
      name: "Botín a medida",
      listPriceCents: 25000,
    })
    const productId = encargo.json.product.id
    await call("rosa", "PATCH", `${base}/products/${productId}`, {
      status: { kind: "made_to_order" },
    })
    const variantId = (await call("rosa", "GET", `${base}/products/${productId}`)).json.product
      .variants[0].id
    const before = await db.ownerDb.select({ id: orderPayment.id }).from(orderPayment)
    for (const paymentMethodId of [ids.efectivo, ids.yape]) {
      const res = await call(
        "lucia",
        "POST",
        `${base}/counter/sales`,
        sale({ lines: [{ variantId, quantity: 1 }], paymentMethodId }),
      )
      // Lo frena el precio (400) o el stock al entregar (409, y se deshace todo): nunca a medias.
      expect([400, 409], JSON.stringify(res.json)).toContain(res.status)
    }
    const orders = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(eq(saleOrder.channel, "counter"))
    expect(orders).toHaveLength(2)
    expect(await db.ownerDb.select({ id: orderPayment.id }).from(orderPayment)).toHaveLength(
      before.length,
    )
  })

  it("sin stock no se vende, y no queda nada a medias", async () => {
    const res = await call(
      "lucia",
      "POST",
      `${base}/counter/sales`,
      sale({ lines: [{ variantId: ids.t39, quantity: 1 }] }),
    )
    // Lo frena el precio, antes de cobrar: la misma regla que «Anotar un pedido».
    expect(res.status).toBe(400)
    expect(JSON.stringify(res.json.error)).toMatch(/stock|quedan|agotad/i)
    const orders = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(eq(saleOrder.channel, "counter"))
    expect(orders).toHaveLength(2)
  })

  it("con Yape, la persona lo confirma con su toque: queda pagado y entregado", async () => {
    const res = await call(
      "lucia",
      "POST",
      `${base}/counter/sales`,
      sale({
        paymentMethodId: ids.yape,
        operation: "12345678",
        customerName: "QA Carmen",
        customerPhone: "+44 7700 900801",
      }),
    )
    expect(res.status).toBe(201)
    expect(res.json.order).toMatchObject({ state: "delivered", customerName: "QA Carmen" })
    expect(res.json.order.customerId).toBeTruthy()
    expect((res.json.order.payments as Json[]).every((p) => p.status === "confirmed")).toBe(true)
    // Ni el aviso a la clienta ni «captura por confirmar»: ya la confirmó quien la vio llegar.
    const events = await db.ownerDb
      .select({ action: orderEvent.action })
      .from(orderEvent)
      .where(eq(orderEvent.orderId, res.json.order.id))
    expect(events.map((e) => e.action)).not.toContain("notice")
    expect(res.json.order.toDo).toBeNull()
  })

  it("con el POS de la tienda no pide revisar el voucher en Caja", async () => {
    const res = await call(
      "lucia",
      "POST",
      `${base}/counter/sales`,
      sale({ paymentMethodId: ids.pos }),
    )
    expect(res.status).toBe(201)
    const cash = (await call("rosa", "GET", `${base}/cash`)).json
    expect(cash.missingVouchers).toEqual([])
  })

  it("Despachos no la cuenta como entrega; el efectivo cae en Caja «En la tienda»", async () => {
    const board = (await call("rosa", "GET", `${base}/dispatch?day=${today}`)).json
    expect((board.deliveries as Json[]).some((d) => d.channel === "counter")).toBe(false)
    expect(board.deliveries).toHaveLength(0)
    const cash = (await call("rosa", "GET", `${base}/cash`)).json
    const inStore = (cash.toReceive as Json[]).find((g) => !g.courierId)
    expect(inStore?.cents).toBe(2 * 19400)
  })

  it("«Deshacer la venta»: con motivo, el stock vuelve y el dinero devuelto queda anotado", async () => {
    const sold = await call("lucia", "POST", `${base}/counter/sales`, sale())
    const id = sold.json.order.id
    const before = await stockOf(ids.t38)
    const noReason = await call("lucia", "POST", `${base}/orders/${id}/undo-sale`, {
      reason: "",
    })
    expect(noReason.status).toBe(400)
    expect(noReason.json.error.fields).toHaveProperty("reason")
    const undone = await call("lucia", "POST", `${base}/orders/${id}/undo-sale`, {
      reason: "Se equivocó de talla",
    })
    expect(undone.status).toBe(200)
    expect(undone.json.order).toMatchObject({ state: "cancelled" })
    expect(await stockOf(ids.t38)).toBe(before + 1)
    expect(JSON.stringify(undone.json.order)).toContain("Se equivocó de talla")
    // El efectivo devuelto salió del mismo cajón: ya no se espera recibirlo.
    const cash = (await call("rosa", "GET", `${base}/cash`)).json
    const inStore = (cash.toReceive as Json[]).find((g) => !g.courierId)
    expect(inStore?.cents).toBe(2 * 19400)
    const twice = await call("lucia", "POST", `${base}/orders/${id}/undo-sale`, {
      reason: "Otra vez",
    })
    expect(twice.status).toBe(409)
  })

  it("deshecha con boleta: su corrección le aparece a quien la emite, no a Ventas", async () => {
    const sold = await call("lucia", "POST", `${base}/counter/sales`, sale())
    const id = sold.json.order.id
    await db.ownerDb.insert(taxDocument).values({
      storeId,
      orderId: id,
      live: true,
      kind: "receipt",
      payload: {},
      totalCents: 19400,
      state: "accepted",
      number: "B001-0245",
    })
    await call("lucia", "POST", `${base}/orders/${id}/undo-sale`, { reason: "Talla equivocada" })
    const forRosa = (await call("rosa", "GET", `${base}/home/tax-attention`)).json.items as Json[]
    expect(forRosa.some((item) => item.order_id === id || item.orderId === id)).toBe(true)
    const forLucia = (await call("lucia", "GET", `${base}/home/tax-attention`)).json.items as Json[]
    expect(forLucia.some((item) => item.order_id === id || item.orderId === id)).toBe(false)
  })

  it("solo se deshace lo de la tienda y del mismo día; lo demás va por su camino", async () => {
    const sold = await call("lucia", "POST", `${base}/counter/sales`, sale())
    const id = sold.json.order.id
    await db.ownerDb
      .update(saleOrder)
      .set({ createdAt: new Date(Date.now() - 2 * 86_400_000) })
      .where(eq(saleOrder.id, id))
    const old = await call("lucia", "POST", `${base}/orders/${id}/undo-sale`, {
      reason: "Ya no la quiere",
    })
    expect(old.status).toBe(409)
    expect(old.json.error.message).toContain("Cambios y devoluciones")
    // Un pedido entregado de WhatsApp no se anula así ni con «Anular».
    const cancel = await call("lucia", "POST", `${base}/orders/${id}/cancel`, {
      reason: "Ya no la quiere",
    })
    expect(cancel.status).toBe(409)
  })

  it("la misma clave con otro carrito no devuelve la venta de antes: avisa que ya se cobró", async () => {
    const body = sale()
    const first = await call("lucia", "POST", `${base}/counter/sales`, body)
    expect(first.status).toBe(201)
    const changed = await call("lucia", "POST", `${base}/counter/sales`, {
      ...body,
      lines: [{ variantId: ids.t38, quantity: 2 }],
    })
    expect(changed.status).toBe(409)
    expect(changed.json.error.code).toBe("SALE_ALREADY_CHARGED")
    expect(changed.json.error.message).toContain(first.json.order.number)
  })
})
