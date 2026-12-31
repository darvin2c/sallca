/**
 * El carrito público de la vitrina, contra una base real y por la API HTTP: se lee solo con su clave
 * y su tienda, pedir no separa stock ni se duplica, cambiar de talla no deja un carrito imposible,
 * «Ya no lo quiero» respeta un pago recién abierto, el tope de pedidos abiertos y las reglas de la
 * base (0130): Sofi solo ve los carritos atados a su conversación.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  orderEvent,
  orderPayment,
  paymentAttempt,
  productVariant,
  saleOrder,
  saleOrderLine,
  store,
  storeAgent,
  storefrontCart,
  storefrontCartOrder,
  storefrontOrderLink,
  storeHoliday,
  storeLink,
  storeMember,
  storeOnDeliveryPolicy,
  storePaymentLink,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, gte } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, STOREFRONT_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { createOrderIn, orderInput } from "./orders.js"
import { defaultLinkAdapters } from "./payment-link.js"
import { availableOf, heldIn, mustBeAvailable, soldOutIn } from "./stock-holds.js"
import { createConversationCartIn, OPEN_WEB_ORDERS } from "./storefront-cart.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const otherId = randomUUID()
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""
let paymentMethodId = ""
let deliveryMethodId = ""

async function call(method: string, path: string, body?: unknown, bearer = token) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      authorization: `Bearer ${bearer}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

async function newCart(link = "calzadosrosa") {
  const { status, json } = await call("POST", `/public/stores/${link}/carts`, {})
  expect(status).toBe(201)
  const path = `/public/stores/${link}/carts/${json.cart.id}`
  return { id: json.cart.id as string, key: json.key as string, path }
}
type Cart = Awaited<ReturnType<typeof newCart>>

const cartRow = async (id: string) =>
  (await db.ownerDb.select().from(storefrontCart).where(eq(storefrontCart.id, id)))[0]!

/** Un producto con una variante por talla y su stock; devuelve el id de cada variante por talla. */
async function product(name: string, sizes: Record<string, number>, color?: string) {
  const made = await call("POST", `${base}/products`, {
    name,
    listPriceCents: 12900,
    options: [
      { name: "Talla", values: Object.keys(sizes) },
      ...(color ? [{ name: "Color", values: [color] }] : []),
    ],
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const detail = await call("GET", `${base}/products/${made.json.product.id}`)
  const ids: Record<string, string> = {}
  for (const variant of detail.json.product.variants as Json[]) {
    const size = Object.keys(sizes).find((s) => (variant.optionValues as string[]).includes(s))!
    ids[size] = variant.id
    if (sizes[size]! > 0)
      await call("POST", `${base}/variants/${variant.id}/movements`, {
        kind: "entry",
        quantity: sizes[size],
      })
  }
  return ids
}

/** Lo que se puede vender de una variante ahora: su stock menos lo ya pagado. */
async function available(variantId: string) {
  const detail = (await db.ownerDb.query.productVariant.findFirst({
    where: (v, { eq: is }) => is(v.id, variantId),
  }))!
  const held = await heldIn(db.ownerDb, storeId, { variantIds: [variantId] })
  return availableOf(detail.stock, held.get(variantId) ?? 0)
}

const DELIVERY = {
  address: "Av. Los Olivos 123",
  customerName: "Ana",
  customerPhone: "987654321",
}

/** Líneas, entrega y pedido: deja el carrito «ordered» (versión 3 al pedir). */
async function order(cart: Cart, lines: { variantId: string; quantity: number }[]) {
  const a = await call("PUT", `${cart.path}/lines`, { version: 1, lines }, cart.key)
  expect(a.status, JSON.stringify(a.json)).toBe(200)
  const b = await call(
    "PUT",
    `${cart.path}/delivery`,
    { version: 2, deliveryMethodId, ...DELIVERY },
    cart.key,
  )
  expect(b.status, JSON.stringify(b.json)).toBe(200)
  const c = await call("POST", `${cart.path}/orders`, { version: 3, paymentMethodId }, cart.key)
  expect(c.status, JSON.stringify(c.json)).toBe(201)
  return { orderId: c.json.cart.order.id as string, json: c.json }
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const buckets = memoryBuckets()
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    link: { adapters: defaultLinkAdapters(), secretsKey: randomBytes(32), apiURL: SERVER },
    storage: buckets.store,
    attachments: buckets.attachments,
  })
  const iat = Math.floor(Date.now() / 1000)
  token = await new SignJWT({
    email: "rosa@calzados.test",
    emailVerified: true,
    name: "Rosa Quispe",
    image: null,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject("u-rosa")
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(pair.privateKey)
  await call("GET", "/api/me")
  for (const [id, name, link] of [
    [storeId, "Calzados Rosa", "calzadosrosa"],
    [otherId, "Otra tienda", "otratienda"],
  ] as const) {
    await db.ownerDb
      .insert(store)
      .values({ id, name, currency: "PEN", createdBy: "u-rosa", contactWhatsapp: "+51987654321" })
    await db.ownerDb.insert(storeMember).values({ storeId: id, userId: "u-rosa", role: "owner" })
    await db.ownerDb.insert(storeLink).values({ name: link, storeId: id, createdBy: "u-rosa" })
    await db.ownerDb.insert(storeAgent).values({ storeId: id, enabled: true, updatedBy: "u-rosa" })
  }
  paymentMethodId = (
    await call("POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321, a nombre de Rosa Quispe",
    })
  ).json.method.id
  deliveryMethodId = (
    await call("POST", `${base}/delivery-methods`, {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
    })
  ).json.method.id
})

afterAll(async () => {
  await db?.stop()
})

describe("aislamiento del carrito", () => {
  it("se lee solo con su clave y su tienda; otra clave, otra tienda o un id inventado dan 404 sin datos", async () => {
    const cart = await newCart()
    const ok = await call("GET", cart.path, undefined, cart.key)
    expect(ok.status).toBe(200)
    expect(ok.json.cart.id).toBe(cart.id)

    const wrongKey = await call("GET", cart.path, undefined, "x".repeat(43))
    expect(wrongKey.status).toBe(404)
    expect(wrongKey.json.cart).toBeUndefined()

    const otherStore = await call(
      "GET",
      cart.path.replace("calzadosrosa", "otratienda"),
      undefined,
      cart.key,
    )
    expect(otherStore.status).toBe(404)
    expect(otherStore.json.cart).toBeUndefined()

    const invented = await call(
      "GET",
      `/public/stores/calzadosrosa/carts/${randomUUID()}`,
      undefined,
      cart.key,
    )
    expect(invented.status).toBe(404)
    expect(invented.json.cart).toBeUndefined()
  })
})

describe("pedir", () => {
  it("crea un pedido por pagar que no separa stock, y repetir la misma versión no crea otro", async () => {
    const sizes = await product("Zapatilla pedir", { "38": 5 })
    const variantId = sizes["38"]!
    const cart = await newCart()
    expect(await available(variantId)).toBe(5)

    const { orderId, json } = await order(cart, [{ variantId, quantity: 2 }])
    expect(json.created).toBe(true)
    expect(json.cart.state).toBe("ordered")
    expect(json.cart.order).toMatchObject({ state: "to_pay", totalCents: 12900 * 2 + 1000 })
    // Nada se separa sin pagar: se pueden vender los 5.
    expect(await available(variantId)).toBe(5)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    expect(row).toMatchObject({ state: "to_pay", createdBy: STOREFRONT_ACTOR })
    expect(row!.heldUntil!.getTime()).toBeGreaterThan(Date.now())

    const again = await call(
      "POST",
      `${cart.path}/orders`,
      { version: 3, paymentMethodId },
      cart.key,
    )
    expect(again.status, JSON.stringify(again.json)).toBe(200)
    expect(again.json.created).toBe(false)
    expect(again.json.cart.order.id).toBe(orderId)
    expect(json.cart.order.url).toMatch(
      /^https:\/\/calzadosrosa\.gestoria24\.com\/order\/[\w-]{22}$/,
    )
    expect(again.json.cart.order.url).toBe(json.cart.order.url)
    const page = await call(
      "GET",
      `/public/stores/calzadosrosa/orders/${new URL(json.cart.order.url).pathname.split("/").pop()}`,
    )
    expect(page.json.heldUntilText).toContain("a las")
    expect(page.json.heldUntilText).toBe(json.cart.order.heldUntilText)
    const links = await db.ownerDb
      .select()
      .from(storefrontCartOrder)
      .where(eq(storefrontCartOrder.cartId, cart.id))
    expect(links).toHaveLength(1)
    expect(await available(variantId)).toBe(5)
  })
})

describe("nada se separa sin pagar (ADR 0265)", () => {
  it("si otra paga la última, quien la tenía en el carrito se entera antes de pagar y no puede pedirla", async () => {
    const sizes = await product("Zapatilla última", { "39": 1, "40": 2 })
    const variantId = sizes["39"]!
    const mine = await newCart()
    const put = await call(
      "PUT",
      `${mine.path}/lines`,
      { version: 1, lines: [{ variantId, quantity: 1 }] },
      mine.key,
    )
    expect(put.status, JSON.stringify(put.json)).toBe(200)
    // Tenerla en el carrito no la separa: se sigue pudiendo vender.
    expect(await available(variantId)).toBe(1)
    const set = await call(
      "PUT",
      `${mine.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY },
      mine.key,
    )
    expect(set.status, JSON.stringify(set.json)).toBe(200)

    // Otra clienta la pide: sin pagar no la separa. Con su captura enviada, ya es suya.
    const other = await order(await newCart(), [{ variantId, quantity: 1 }])
    expect(await available(variantId)).toBe(1)
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "to_confirm" })
      .where(eq(saleOrder.id, other.orderId))
    expect(await available(variantId)).toBe(0)

    const seen = await call("GET", mine.path, undefined, mine.key)
    expect(seen.status).toBe(200)
    expect(seen.json.cart.lines[0].problem).toMatchObject({ code: "sold_out" })
    expect(seen.json.cart.lines[0].problem.message).toMatch(/se acaba de agotar/i)
    expect(seen.json.cart.problem).toMatch(/^Zapatilla última · .*39.* se acaba de agotar/)

    const placed = await call(
      "POST",
      `${mine.path}/orders`,
      { version: 3, paymentMethodId },
      mine.key,
    )
    expect(placed.status).toBe(409)
    expect(placed.json.error.message).toMatch(/se acaba de agotar/)
  })

  it("dos piden la última: la que no pagó a tiempo se entera antes de pagar", async () => {
    const variantId = (await product("Zapatilla de dos", { "39": 1 }))["39"]!
    const first = await order(await newCart(), [{ variantId, quantity: 1 }])
    const late = await order(await newCart(), [{ variantId, quantity: 1 }])
    const token = new URL(late.json.cart.order.url).pathname.split("/").pop()
    const page = async () => (await call("GET", `/public/stores/calzadosrosa/orders/${token}`)).json
    expect((await page()).soldOut).toEqual([])
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "to_confirm" })
      .where(eq(saleOrder.id, first.orderId))
    expect(await page()).toMatchObject({
      soldOut: [expect.stringContaining("Zapatilla de dos")],
      canPayOnline: false,
    })
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, late.orderId))
    await expect(mustBeAvailable(db.ownerDb, row!)).rejects.toMatchObject({ code: "SOLD_OUT" })
    // Si todavía hay, pero menos de lo que pidió, se le dice cuántas.
    await db.ownerDb
      .update(productVariant)
      .set({ stock: 3 })
      .where(eq(productVariant.id, variantId))
    await db.ownerDb
      .update(saleOrderLine)
      .set({ quantity: 3 })
      .where(eq(saleOrderLine.orderId, late.orderId))
    expect((await page()).soldOut).toEqual([expect.stringContaining("(quedan 2)")])
    // La que ya pagó no se frena: lo suyo es suyo.
    const [paid] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, first.orderId))
    expect(await soldOutIn(db.ownerDb, paid!)).toEqual([])
    // La que pagó tarde y ya no alcanzó lo ve en su página: no se le dice que va en camino.
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "to_ship" })
      .where(eq(saleOrder.id, late.orderId))
    expect((await page()).soldOut).toEqual([])
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: late.orderId,
      kind: "proof",
      methodName: "Yape",
      methodType: "68",
      amountCents: row!.totalCents,
      status: "confirmed",
      createdBy: "u-rosa",
      reviewedBy: "u-rosa",
      reviewedAt: new Date(),
    })
    // Pagado, pero no se sabe que su pago llegó tarde: no se le promete un cambio ni una devolución.
    expect(await page()).toMatchObject({ paid: true, soldOut: [] })
    const event = (action: "payment_confirmed" | "changed", at: number) =>
      db.ownerDb.insert(orderEvent).values({
        storeId,
        orderId: late.orderId,
        actorUserId: "u-rosa",
        action,
        detail: { stockPending: true },
        createdAt: new Date(Date.now() + at),
      })
    await event("payment_confirmed", 0)
    expect(await page()).toMatchObject({
      paid: true,
      soldOut: [expect.stringContaining("Zapatilla de dos")],
    })
    // La tienda ya lo cambió por otra que está por entrar: lo resolvió ella.
    await event("changed", 1000)
    expect((await page()).soldOut).toEqual([])
  })
})

describe("cambiar de talla sin stock", () => {
  it("una talla agotada o más de lo que hay se rechaza (400) y el carrito queda como estaba", async () => {
    const sizes = await product("Zapatilla tallas", { "38": 3, "39": 0, "40": 2 })
    const cart = await newCart()
    const first = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId: sizes["38"]!, quantity: 1 }] },
      cart.key,
    )
    expect(first.status).toBe(200)

    const soldOut = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 2, lines: [{ variantId: sizes["39"]!, quantity: 1 }] },
      cart.key,
    )
    expect(soldOut.status).toBe(400)
    const tooMany = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 2, lines: [{ variantId: sizes["40"]!, quantity: 5 }] },
      cart.key,
    )
    expect(tooMany.status).toBe(400)
    expect(tooMany.json.error.message).toBe("Quedan 2 unidades")
    const row = await cartRow(cart.id)
    expect(row.lines).toEqual([{ variantId: sizes["38"], quantity: 1 }])
    expect(row.version).toBe(2)
  })

  it("una variante que ya estaba y queda corta no impide guardar otros cambios, pero subirla sí", async () => {
    const sizes = await product("Zapatilla corta", { "38": 3, "40": 2 })
    const cart = await newCart()
    await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId: sizes["38"]!, quantity: 3 }] },
      cart.key,
    )
    // Alguien se lleva dos: quedan 1 y la clienta tiene 3.
    const adjusted = await call("POST", `${base}/variants/${sizes["38"]}/movements`, {
      kind: "adjustment",
      counted: 1,
      reason: "Se vendieron en la tienda",
    })
    expect(adjusted.status, JSON.stringify(adjusted.json)).toBe(201)

    const keep = await call(
      "PUT",
      `${cart.path}/lines`,
      {
        version: 2,
        lines: [
          { variantId: sizes["38"]!, quantity: 3 },
          { variantId: sizes["40"]!, quantity: 1 },
        ],
      },
      cart.key,
    )
    expect(keep.status, JSON.stringify(keep.json)).toBe(200)
    expect((await cartRow(cart.id)).lines).toHaveLength(2)

    const raise = await call(
      "PUT",
      `${cart.path}/lines`,
      {
        version: 3,
        lines: [
          { variantId: sizes["38"]!, quantity: 4 },
          { variantId: sizes["40"]!, quantity: 1 },
        ],
      },
      cart.key,
    )
    expect(raise.status).toBe(400)
    expect(raise.json.error.message).toBe("Queda 1 unidad")
    expect((await cartRow(cart.id)).version).toBe(3)
  })
})

describe("«Ya no lo quiero»", () => {
  it("con un pago recién abierto no se deja (409); con uno viejo se anula y las líneas quedan", async () => {
    const sizes = await product("Zapatilla dejar", { "38": 4 })
    const variantId = sizes["38"]!
    const cart = await newCart()
    const { orderId } = await order(cart, [{ variantId, quantity: 2 }])
    expect(await available(variantId)).toBe(4)

    const [attempt] = await db.ownerDb
      .insert(paymentAttempt)
      .values({
        storeId,
        orderId,
        provider: "mercadopago",
        providerRef: `pref-${randomUUID()}`,
        amountCents: 26800,
        currency: "PEN",
        status: "open",
        updatedAt: new Date(),
      })
      .returning()
    const abandon = () => call("POST", `${cart.path}/abandon`, { orderId }, cart.key)

    const blocked = await abandon()
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("PAYMENT_PENDING")

    await db.ownerDb
      .update(paymentAttempt)
      .set({ updatedAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(paymentAttempt.id, attempt!.id))
    const freed = await abandon()
    expect(freed.status, JSON.stringify(freed.json)).toBe(200)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    expect(row!.state).toBe("cancelled")
    expect(await available(variantId)).toBe(4)
    expect(freed.json.cart.order).toBeNull()
    expect(freed.json.cart.lines).toMatchObject([{ variantId, quantity: 2 }])
    expect((await cartRow(cart.id)).lines).toEqual([{ variantId, quantity: 2 }])
  })
})

describe("dejar uno que anotó Sofi", () => {
  it("si ya no alcanza se deja desde la web; si todavía hay, se cambia en el chat", async () => {
    const sizes = await product("Botín de Sofi", { "38": 1 })
    const variantId = sizes["38"]!
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51900000078",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const linked = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createConversationCartIn(tx, storeId, chat!.id),
    )
    const made = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createOrderIn(
        tx,
        storeId,
        SOFI_ACTOR,
        orderInput.parse({
          channel: "whatsapp",
          customerName: "Ana",
          customerPhone: "987654321",
          address: "Av. Larco 1",
          deliveryMethodId,
          paymentMethodId,
          lines: [{ variantId, quantity: 1 }],
        }),
        { conversationId: chat!.id },
      ),
    )
    const abandon = () =>
      call(
        "POST",
        `/public/stores/calzadosrosa/carts/${linked.id}/abandon`,
        { orderId: made.id },
        linked.key,
      )
    expect((await abandon()).json.error.code).toBe("ORDER_FROM_STORE")
    await db.ownerDb
      .update(productVariant)
      .set({ stock: 0 })
      .where(eq(productVariant.id, variantId))
    const left = await abandon()
    expect(left.status, JSON.stringify(left.json)).toBe(200)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, made.id))
    expect(row!.state).toBe("cancelled")
  })
})

describe("tope de pedidos abiertos", () => {
  it("con el tope de pedidos por pagar de la web, pedir da 429 y no crea nada", async () => {
    const sizes = await product("Zapatilla tope", { "38": 5 })
    const variantId = sizes["38"]!
    const template = await newCart()
    const { orderId } = await order(template, [{ variantId, quantity: 1 }])
    const [model] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    const { id: _id, code: _code, number: _number, ...copy } = model!
    const clones = Array.from({ length: OPEN_WEB_ORDERS }, (_, i) => ({
      ...copy,
      number: 100_000 + i,
    }))
    const inserted = await db.ownerDb
      .insert(saleOrder)
      .values(clones)
      .returning({ id: saleOrder.id })
    try {
      const cart = await newCart()
      await call(
        "PUT",
        `${cart.path}/lines`,
        { version: 1, lines: [{ variantId, quantity: 1 }] },
        cart.key,
      )
      await call(
        "PUT",
        `${cart.path}/delivery`,
        { version: 2, deliveryMethodId, ...DELIVERY },
        cart.key,
      )
      const blocked = await call(
        "POST",
        `${cart.path}/orders`,
        { version: 3, paymentMethodId },
        cart.key,
      )
      expect(blocked.status).toBe(429)
      expect(blocked.json.error.code).toBe("TOO_MANY")
      expect(blocked.json.error.message).toContain("muchos pedidos por pagar")
      expect(
        await db.ownerDb
          .select()
          .from(storefrontCartOrder)
          .where(eq(storefrontCartOrder.cartId, cart.id)),
      ).toHaveLength(0)
    } finally {
      for (const { id } of inserted) await db.ownerDb.delete(saleOrder).where(eq(saleOrder.id, id))
    }
    expect(
      await db.ownerDb
        .select()
        .from(saleOrder)
        .where(and(eq(saleOrder.storeId, storeId), gte(saleOrder.number, 100_000))),
    ).toHaveLength(0)
  })
})

describe("reglas de la base (0130)", () => {
  it("Sofi no ve un carrito suelto de la web; el atado a una conversación, sí", async () => {
    const loose = await newCart()
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51900000077",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const linked = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createConversationCartIn(tx, storeId, chat!.id),
    )
    const idsAs = (actor: typeof SOFI_ACTOR | typeof STOREFRONT_ACTOR) =>
      withAgent(db.appDb, actor, storeId, async (tx) =>
        (await tx.select({ id: storefrontCart.id }).from(storefrontCart)).map((c) => c.id),
      )
    const sofi = await idsAs(SOFI_ACTOR)
    expect(sofi).not.toContain(loose.id)
    expect(sofi).toContain(linked.id)
    // La vitrina sigue viendo los suyos.
    const vitrina = await idsAs(STOREFRONT_ACTOR)
    expect(vitrina).toContain(loose.id)
    expect(vitrina).toContain(linked.id)
  })
})

describe("día de entrega y cotización en servidor", () => {
  it("rechaza fechas pasadas y feriados de la tienda en entrega, y cotiza con deliveryPriceOf/freeFromOf", async () => {
    const sizes = await product("Zapatilla cotizar", { "38": 5 })
    const variantId = sizes["38"]!
    const zonedId = (
      await call("POST", `${base}/delivery-methods`, {
        name: "Reparto por zona",
        type: "DeliveryModeOwnFleet",
        cost: "by_zone",
        freeFromCents: 20000,
        zones: [
          { name: "Cerca", priceCents: 1000, freeShipping: true },
          { name: "Lejana", priceCents: 2200, freeShipping: false },
        ],
      })
    ).json.method.id as string
    const holidayDate = "2099-12-25"
    await db.ownerDb
      .insert(storeHoliday)
      .values({ storeId, day: holidayDate, name: "Navidad", createdBy: "u-rosa" })

    const cart = await newCart()
    const putLines = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId, quantity: 2 }] },
      cart.key,
    )
    expect(putLines.status).toBe(200)
    expect(putLines.json.cart.subtotalCents).toBe(25800)
    // Cada zona dice lo que pagaría con este carrito: gratis donde cuenta, su precio donde no.
    const zoned = (putLines.json.options.deliveries as Json[]).find((d) => d.id === zonedId)!
    expect(zoned.zones).toMatchObject([
      { name: "Cerca", cents: 0, freeNotHere: false },
      { name: "Lejana", cents: 2200, freeNotHere: true },
    ])
    expect(putLines.json.cart.fromWhatsapp).toBe(false)

    // Zona con envío gratis encendido: desde 200 soles sale gratis (0).
    const nearQuote = await call(
      "POST",
      `${cart.path}/quote`,
      { deliveryMethodId: zonedId, zone: "Cerca", district: null },
      cart.key,
    )
    expect(nearQuote.status).toBe(200)
    expect(nearQuote.json.quote).toMatchObject({
      subtotalCents: 25800,
      deliveryCents: 0,
      totalCents: 25800,
      freeFromCents: 20000,
    })

    // Zona sin envío gratis (`freeShipping: false`): cobra sus S/ 22 y `freeFromCents` es null.
    const farQuote = await call(
      "POST",
      `${cart.path}/quote`,
      { deliveryMethodId: zonedId, zone: "Lejana", district: null },
      cart.key,
    )
    expect(farQuote.status).toBe(200)
    expect(farQuote.json.quote).toMatchObject({
      subtotalCents: 25800,
      deliveryCents: 2200,
      totalCents: 28000,
      freeFromCents: null,
    })

    // Fecha pasada: se rechaza en PUT /delivery.
    const past = await call(
      "PUT",
      `${cart.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY, deliverOn: "2020-01-01" },
      cart.key,
    )
    expect(past.status).toBe(400)

    // Feriado de la tienda: también se rechaza.
    const holiday = await call(
      "PUT",
      `${cart.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY, deliverOn: holidayDate },
      cart.key,
    )
    expect(holiday.status).toBe(400)
  })
})

describe("recojo y agencia", () => {
  const made = async (body: Record<string, unknown>) => {
    const { status, json } = await call("POST", `${base}/delivery-methods`, body)
    expect(status, JSON.stringify(json)).toBe(201)
    return json.method.id as string
  }
  const withLine = async (name: string) => {
    const variantId = (await product(name, { "38": 5 }))["38"]!
    const cart = await newCart()
    const lines = [{ variantId, quantity: 1 }]
    await call("PUT", `${cart.path}/lines`, { version: 1, lines }, cart.key)
    return cart
  }
  const save = (cart: Cart, body: Record<string, unknown>) =>
    call("PUT", `${cart.path}/delivery`, { version: 2, ...DELIVERY, ...body }, cart.key)

  it("para recoger solo ofrece los días que la tienda abre", async () => {
    // Abre un solo día de la semana: el de pasado mañana.
    const dayAfter = new Date(Date.now() + 2 * 86_400_000)
    const pickupId = await made({
      name: "Recojo en la tienda",
      type: "OnSitePickup",
      cost: "free",
      openingHours: [{ days: [dayAfter.getUTCDay() || 7], opens: 600, closes: 1140 }],
    })
    const cart = await withLine("Zapatilla para recoger")
    const { options } = (await call("GET", cart.path, undefined, cart.key)).json
    const pickup = options.deliveries.find((d: { id: string }) => d.id === pickupId)
    const weekdays = pickup.days.map((d: { date: string }) => new Date(d.date).getUTCDay())
    expect(weekdays).toEqual([dayAfter.getUTCDay(), dayAfter.getUTCDay(), dayAfter.getUTCDay()])
    expect(
      options.deliveries.find((d: { id: string }) => d.id === deliveryMethodId).days,
    ).toBeNull()

    const closed = new Date(new Date(pickup.days[0].date).getTime() + 86_400_000)
    const no = await save(cart, {
      deliveryMethodId: pickupId,
      deliverOn: closed.toISOString().slice(0, 10),
    })
    expect(no.status).toBe(400)
    expect(no.json.error.message).toBe("Ese día la tienda no abre: elige otro")
    const yes = await save(cart, { deliveryMethodId: pickupId, deliverOn: pickup.days[0].date })
    expect(yes.status, JSON.stringify(yes.json)).toBe(200)
  })

  it("la página de un pedido por agencia dice cuál y a qué ciudad, sin quién recoge ni su DNI", async () => {
    const agencyId = await made({
      name: "Envío a provincia",
      type: "ParcelService",
      cost: "fixed",
      priceCents: 800,
      agencies: ["Shalom", "Olva"],
    })
    const cart = await withLine("Zapatilla a provincia")
    const saved = await save(cart, {
      deliveryMethodId: agencyId,
      agency: "Shalom",
      destination: "Arequipa",
      pickupName: "Luis Rojas",
      pickupDocument: "45678912",
    })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    const placed = await call(
      "POST",
      `${cart.path}/orders`,
      { version: 3, paymentMethodId },
      cart.key,
    )
    const token = new URL(placed.json.cart.order.url).pathname.split("/").pop()
    const page = (await call("GET", `/public/stores/calzadosrosa/orders/${token}`)).json
    expect(page.delivery).toMatchObject({ type: "ParcelService", place: "Shalom · Arequipa" })
    expect(JSON.stringify(page)).not.toContain("45678912")
    expect(JSON.stringify(page)).not.toContain("Luis Rojas")
  })
})

it("la vitrina solo ofrece una pasarela que cobra pedidos y comprueba de nuevo al confirmar", async () => {
  const link = await call("POST", `${base}/payment-methods`, {
    name: "Pago en línea",
    typeCode: "48",
    collection: "link",
  })
  expect(link.status).toBe(201)
  const variantId = (await product("Zapatilla para pago en línea", { "36": 2 }))["36"]!
  const cart = await newCart()
  await call(
    "PUT",
    `${cart.path}/lines`,
    { version: 1, lines: [{ variantId, quantity: 1 }] },
    cart.key,
  )
  await call(
    "PUT",
    `${cart.path}/delivery`,
    { version: 2, deliveryMethodId, ...DELIVERY },
    cart.key,
  )
  const methods = async () =>
    ((await call("GET", cart.path, undefined, cart.key)).json.options.payments as Json[]).map(
      (p) => p.collection,
    )
  const catalog = async () =>
    ((await call("GET", "/storefront/calzadosrosa")).json.store.payNow as Json[]).map((p) => p.id)
  expect(await methods()).toEqual(["proof"])
  expect(await catalog()).not.toContain(link.json.method.id)
  await db.ownerDb.insert(storePaymentLink).values({
    storeId,
    provider: "mercadopago",
    connectedBy: "u-rosa",
    mode: "test",
    accessTokenEnc: "prueba",
    hint: "1234",
  })
  await db.ownerDb
    .update(store)
    .set({ paymentProvider: "mercadopago" })
    .where(eq(store.id, storeId))
  expect(await methods()).toEqual(["proof"])
  await db.ownerDb
    .update(storePaymentLink)
    .set({ mode: "live" })
    .where(eq(storePaymentLink.storeId, storeId))
  expect(await methods()).toEqual(["link", "proof"])
  expect(await catalog()).toContain(link.json.method.id)
  await db.ownerDb
    .update(storePaymentLink)
    .set({ revokedAt: new Date() })
    .where(eq(storePaymentLink.storeId, storeId))
  const confirm = (id: string) =>
    call("POST", `${cart.path}/orders`, { version: 3, paymentMethodId: id }, cart.key)
  expect((await confirm(link.json.method.id)).status).toBe(409)
  expect(await available(variantId)).toBe(2)
  const placed = await confirm(paymentMethodId)
  expect(placed.status).toBe(201)
  const order = placed.json.cart.order
  const path = `/public/stores/calzadosrosa/orders/${new URL(order.url).pathname.split("/").pop()}`
  const summary = (await call("GET", path)).json
  expect(summary).toMatchObject({ canPayOnline: false, manualMethods: [{ id: paymentMethodId }] })
  await db.ownerDb
    .update(storePaymentLink)
    .set({ revokedAt: null })
    .where(eq(storePaymentLink.storeId, storeId))
  expect((await call("GET", path)).json.canPayOnline).toBe(true)
  await db.ownerDb.update(store).set({ paymentProvider: null }).where(eq(store.id, storeId))
  await db.ownerDb.delete(storePaymentLink).where(eq(storePaymentLink.storeId, storeId))
})

it("al recibir sin adelanto, el pedido queda por enviar y tiene un solo enlace de su tienda", async () => {
  const cash = await call("POST", `${base}/payment-methods`, {
    name: "Efectivo en casa",
    typeCode: "10",
    collection: "on_delivery",
  })
  const delivery = await call("POST", `${base}/delivery-methods`, {
    name: "A tu puerta",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1500,
    acceptsPayOnDelivery: true,
  })
  const variantId = (await product("Zapatilla a tu puerta", { "41": 3 }, "negra"))["41"]!
  const cart = await newCart()
  await call(
    "PUT",
    `${cart.path}/lines`,
    { version: 1, lines: [{ variantId, quantity: 1 }] },
    cart.key,
  )
  const saved = await call(
    "PUT",
    `${cart.path}/delivery`,
    {
      version: 2,
      deliveryMethodId: delivery.json.method.id,
      ...DELIVERY,
    },
    cart.key,
  )
  expect(saved.json.cart.quote.onDeliveryAdvanceCents).toBe(0)
  const confirm = () =>
    call(
      "POST",
      `${cart.path}/orders`,
      {
        version: 3,
        paymentMethodId: cash.json.method.id,
        seenTotalCents: 14400,
        seenAdvanceCents: 0,
      },
      cart.key,
    )
  const placed = await confirm()
  expect(placed.status, JSON.stringify(placed.json)).toBe(201)
  const [order] = placed.json.cart.orders
  expect(order.state).toBe("to_ship")
  const token = new URL(order.url).pathname.split("/").pop()
  const page = await call("GET", `/public/stores/calzadosrosa/orders/${token}`)
  expect(page.status).toBe(200)
  expect(page.json).toMatchObject({ code: order.code, state: "to_ship", totalCents: 14400 })
  expect(page.json.lines[0]).toMatchObject({ color: "negra" })
  expect(JSON.stringify(page.json)).not.toContain(DELIVERY.address)
  expect((await call("GET", `/public/stores/otratienda/orders/${token}`)).status).toBe(404)
  const links = (actor: typeof STOREFRONT_ACTOR | typeof SOFI_ACTOR, id: string) =>
    withAgent(db.appDb, actor, id, async (tx) =>
      tx
        .select({ id: storefrontOrderLink.orderId })
        .from(storefrontOrderLink)
        .where(eq(storefrontOrderLink.orderId, order.id)),
    )
  expect(await links(STOREFRONT_ACTOR, otherId)).toEqual([])
  expect(await links(SOFI_ACTOR, storeId)).toEqual([])
  // Aun con el id de la venta, no se puede emitir otro enlace desde otra tienda o como Sofi.
  const issue = (actor: typeof STOREFRONT_ACTOR | typeof SOFI_ACTOR, id: string) =>
    withAgent(db.appDb, actor, id, async (tx) =>
      tx.insert(storefrontOrderLink).values({
        storeId,
        orderId: order.id,
        tokenHash: randomBytes(32).toString("hex"),
        tokenEnc: "prueba",
      }),
    )
  await expect(issue(STOREFRONT_ACTOR, otherId)).rejects.toMatchObject({ cause: { code: "42501" } })
  await expect(issue(SOFI_ACTOR, storeId)).rejects.toMatchObject({ cause: { code: "42501" } })
  const again = await confirm()
  expect(again.status).toBe(200)
  expect(again.json.created).toBe(false)
  expect(again.json.cart.orders).toEqual([order])
  // Al recibir y sin adelanto no pagó nada: tampoco separa.
  expect(await available(variantId)).toBe(3)
})

it("la cotización dice si se puede pagar al recibir y el pedido respeta el adelanto visto", async () => {
  const cash = await call("POST", `${base}/payment-methods`, {
    name: "Efectivo",
    typeCode: "10",
    collection: "on_delivery",
  })
  const delivery = await call("POST", `${base}/delivery-methods`, {
    name: "Reparto al recibir",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1500,
    acceptsPayOnDelivery: true,
  })
  const variantId = (await product("Zapatilla al recibir", { "40": 2 }))["40"]!
  const cart = await newCart()
  await call(
    "PUT",
    `${cart.path}/lines`,
    { version: 1, lines: [{ variantId, quantity: 1 }] },
    cart.key,
  )
  const set = (version: number, id: string) =>
    call(
      "PUT",
      `${cart.path}/delivery`,
      {
        version,
        deliveryMethodId: id,
        ...DELIVERY,
      },
      cart.key,
    )
  const unavailable = await set(2, deliveryMethodId)
  expect(unavailable.json.cart.quote.onDeliveryAdvanceCents).toBeNull()
  const allowed = await set(3, delivery.json.method.id)
  expect(allowed.json.cart.quote.onDeliveryAdvanceCents).toBe(0)
  await db.ownerDb
    .insert(storeOnDeliveryPolicy)
    .values({
      storeId,
      advance: "shipping",
      updatedBy: "u-rosa",
    })
    .onConflictDoUpdate({ target: storeOnDeliveryPolicy.storeId, set: { advance: "shipping" } })
  const confirm = (seenAdvanceCents: number) =>
    call(
      "POST",
      `${cart.path}/orders`,
      {
        version: 4,
        paymentMethodId: cash.json.method.id,
        seenTotalCents: 14400,
        seenAdvanceCents,
      },
      cart.key,
    )
  expect((await confirm(0)).status).toBe(409)
  const changed = (await call("GET", cart.path, undefined, cart.key)).json.cart
  expect(changed.order).toBeNull()
  expect(changed.quote.onDeliveryAdvanceCents).toBe(1500)
  expect(await available(variantId)).toBe(2)
  const ordered = await confirm(1500)
  expect(ordered.json.cart.order).toMatchObject({ advanceCents: 1500, totalCents: 14400 })
  expect(await available(variantId)).toBe(2)
})
