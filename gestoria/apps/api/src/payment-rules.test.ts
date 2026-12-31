/**
 * Las reglas de dinero de los pagos (lienzo de pasarelas, tableros 14 a 16), contra una base real y
 * un token firmado como el de la cuenta: el pedido pagado y anulado pregunta cómo se devuelve y
 * cuadra; lo que sobra va a «Te toca» y nunca queda como saldo a favor; el adelanto en porcentaje y
 * qué pasa con él si no lo recibe; el pedido al recibir separa lo suyo; por agencia no sale sin el
 * total; «Cambiar» no alarga lo separado ni cambia a una talla que no está libre; la captura que nadie
 * revisó se recuerda; la captura de la página (foto o PDF) y la repetida; y la factura.
 *
 * Sin pasarela ni almacenamiento reales: los archivos van a un bucket en memoria.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  argosSettings,
  conversation,
  conversationCustomerLink,
  conversationMessage,
  customer,
  customerConsent,
  type Db,
  orderEvent,
  orderInvoice,
  orderPayment,
  productVariant,
  saleOrder,
  stockMovement,
  stockRequest,
  store,
  storeAgent,
  storefrontCart,
  storeLink,
  storeMember,
  taxConnection,
  taxDocument,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ARGOS_ACTOR, SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { remindProofsIn } from "./automations.js"
import { outboundContext } from "./channel-outbox.js"
import type { Storage } from "./files.js"
import { PROOF_WAIT_MS } from "./home.js"
import { maskedInvoiceOf } from "./invoices.js"
import { orderPush } from "./notices.js"
import { advanceOf, keptOnCancelOf } from "./on-delivery.js"
import { recordGatewayPaymentIn, withoutStockIn } from "./orders.js"
import { addPageProof, pageProofsIn, receiptTypeOf } from "./page-payments.js"
import { sealSecret } from "./secrets.js"
import { runArgos } from "./sofi/argos.js"
import { heldIn } from "./stock-holds.js"
import { tellSoldOutIn } from "./stock-watch.js"
import { storefrontOrderUrl } from "./storefront-payment.js"
import { queueCorrection, queuePaidSales, queueSale, runTaxDocuments } from "./tax/service.js"
import { runTaxResets, type TaxDeps } from "./tax/settings.js"
import { dayIn, startOfDay } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"
const MIRAFLORES = "150122"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ana: { id: "u-ana", email: "ana@hoja.test", name: "Ana Hoja" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn(ZONE)

/** El bucket de las clientas, en memoria. */
const bucket = new Map<string, Uint8Array>()
const files: Storage = {
  put: async (key, bytes) => {
    bucket.set(key, bytes)
  },
  get: async (key) => bucket.get(key) ?? null,
  signedUrl: async (key) => `https://bucket.test/${key}`,
  remove: async (key) => {
    for (const k of [...bucket.keys()]) if (k === key || k.startsWith(`${key}/`)) bucket.delete(k)
  },
} as Storage

/** El enlace de la página del pedido: lo resuelve la vitrina; aquí, un mapa. */
const pageLinks = new Map<string, { storeId: string; orderId: string }>()

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PDF = new Uint8Array([...Buffer.from("%PDF-1.7\n"), ...randomBytes(32)])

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

async function form(who: Who, path: string, data: Record<string, string | Blob>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(data)) body.set(key, value)
  const response = await app.request(`${SERVER}${path}`, {
    method: "POST",
    headers: { origin: WEB, authorization: `Bearer ${await tokenFor(who)}` },
    body,
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", efectivo: "", reparto: "", agencia: "", t38: "", t39: "", t40: "" }

/** Lorena en Miraflores, zapatilla de S/ 129 + S/ 10 de envío, con Yape. */
const order = (over: Json = {}) => ({
  customerName: "Lorena Paz",
  customerPhone: "+51 912 345 155",
  channel: "whatsapp",
  address: "Av. Larco 1200, Miraflores",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  district: MIRAFLORES,
  paymentMethodId: ids.yape,
  deliverOn: today,
  ...over,
})
const create = async (over: Json = {}) => {
  const made = await call("lucia", "POST", `${base}/orders`, order(over))
  expect(made.status, made.json.error?.message).toBe(201)
  return made.json.order as Json
}
const detail = async (id: string, who: Who = "lucia") =>
  (await call(who, "GET", `${base}/orders/${id}`)).json.order as Json
const receipt = (id: string, amountCents: number, operation = "") =>
  form("lucia", `${base}/orders/${id}/receipt`, {
    amountCents: String(amountCents),
    operation,
    // Cada captura con su propia imagen: la misma huella sería una captura repetida.
    captura: new Blob([PNG, randomBytes(16)], { type: "image/png" }),
  })
const confirmAll = async (id: string, extra: Json = {}) => {
  for (const p of (await detail(id)).payments as Json[])
    if (p.status === "to_confirm")
      await call("lucia", "POST", `${base}/orders/${id}/payments/${p.id}/review`, {
        decision: "confirm",
        ...extra,
      })
}
const toDo = async (who: Who = "lucia") =>
  (await call(who, "GET", `${base}/home`)).json.toDo as Json[]
const policy = (over: Json = {}) =>
  call("rosa", "PUT", `${base}/on-delivery-policy`, {
    maxCents: null,
    advance: "none",
    onlyReturning: false,
    ...over,
  })

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    attachments: files,
    publicOrders: async (_link, token) => pageLinks.get(token) ?? null,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/yo")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", country: "PE", createdBy: "u-rosa" },
    { id: otherStore, name: "Hoja", currency: "PEN", country: "PE", createdBy: "u-ana" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: otherStore, userId: "u-ana", role: "owner" },
  ])
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({
    name: "Efectivo al recibir",
    typeCode: "10",
    collection: "on_delivery",
  })
  const deliver = async (body: Json) => {
    const made = await call("rosa", "POST", `${base}/delivery-methods`, body)
    expect(made.status).toBe(201)
    return made.json.method.id as string
  }
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "by_zone",
    zones: [
      { name: "Lima Moderna", priceCents: 1000, districts: [MIRAFLORES], payOnDelivery: true },
    ],
    acceptsPayOnDelivery: true,
  })
  ids.agencia = await deliver({
    name: "Envío a provincia",
    type: "ParcelService",
    cost: "free",
    acceptsPayOnDelivery: false,
  })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38", "39", "40"] }],
  })
  const variants = (await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)).json
    .product.variants as Json[]
  ids.t38 = variants[0]!.id
  ids.t39 = variants[1]!.id
  ids.t40 = variants[2]!.id
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 60,
  })
  // De la 39 hay una sola; de la 40, ninguna.
  await call("rosa", "POST", `${base}/variants/${ids.t39}/movements`, {
    kind: "entry",
    quantity: 1,
  })
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

/* ------------------------------------------------------------------- las cuentas, sin base */

describe("las cuentas del adelanto", () => {
  it("el porcentaje se redondea hacia arriba a la unidad, como la mitad", () => {
    expect(advanceOf("percent", { totalCents: 18900, deliveryCents: 1000 }, "PEN", 20)).toBe(3800)
    expect(advanceOf("half", { totalCents: 18900, deliveryCents: 1000 }, "PEN")).toBe(9500)
    expect(advanceOf("percent", { totalCents: 18900, deliveryCents: 1000 }, "PEN", null)).toBe(0)
  })

  it("lo que se queda la tienda al anular sigue su regla, solo si no lo recibió o no pagó", () => {
    const failed = { failed: true, paidCents: 3800, advanceCents: 3800, tripCents: 1000 }
    expect(keptOnCancelOf({ rule: "cover_trip", ...failed })).toBe(1000)
    expect(keptOnCancelOf({ rule: "keep", ...failed })).toBe(3800)
    expect(keptOnCancelOf({ rule: "refund_all", ...failed })).toBe(0)
    expect(keptOnCancelOf({ rule: "keep", ...failed, refundAll: true })).toBe(0)
    // Sin cargo del viaje (lo pone la tienda), cubrir el viaje es devolver todo.
    expect(keptOnCancelOf({ rule: "cover_trip", ...failed, tripCents: 0 })).toBe(0)
    // Anulado por otra cosa: se devuelve todo.
    expect(keptOnCancelOf({ rule: "keep", ...failed, failed: false })).toBe(0)
  })

  it("la captura es una foto o un PDF, por sus primeros bytes", () => {
    expect(receiptTypeOf(PNG)).toBe("image/png")
    expect(receiptTypeOf(PDF)).toBe("application/pdf")
    expect(receiptTypeOf(new Uint8Array([1, 2, 3, 4, 5, 6]))).toBeNull()
  })

  it("la página ve los datos de la factura tapados, nunca enteros", () => {
    expect(
      maskedInvoiceOf({
        taxId: "20123456786",
        legalName: "Comercial Ejemplo SAC",
        taxAddress: "Av. Ejemplo 123, Surco",
        email: "julia@ejemplo.pe",
      }),
    ).toEqual({
      taxId: "20•••••••86",
      legalName: "Come•••••••••••••••••",
      taxAddress: "Av. Ej••••••••••••••••",
      email: "j••••@ejemplo.pe",
    })
  })
})

/* ------------------------------------------------------------- pagado y anulado (dinero) */

describe("pedido pagado y anulado", () => {
  it("pregunta cómo se devuelve, lo anota, cuadra y le deja el aviso a la clienta", async () => {
    const made = await create({ customerName: "Julia Ramos" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    const preview = await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {
      methodName: "Yape",
    })
    expect(preview.json).toMatchObject({
      paidCents: 13900,
      keptCents: 0,
      refundCents: 13900,
      refundingCents: 0,
    })
    expect(preview.json.notice).toMatch(/Te devolvimos S\/\s139 por Yape/)
    const cancelled = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "Ya no lo quiere",
      refund: { methodId: ids.yape },
    })
    expect(cancelled.status).toBe(200)
    const o = cancelled.json.order
    expect(o.state).toBe("cancelled")
    expect(o.balance).toMatchObject({ overCents: 0, refundedCents: 13900, dueCents: 0 })
    const notice = (o.events as Json[]).findLast(
      (e) => e.action === "notice" && e.detail.kind === "cancelled",
    )!
    expect(notice.detail.text).toMatch(/fue anulado\. .*Te devolvimos S\/\s139 por Yape\./)
    expect(notice.detail.sent).toBe(false)
    expect((await toDo("rosa")).some((t) => t.orderId === made.id)).toBe(false)
  })

  it("si lo devuelve después, queda «Falta devolver» en «Te toca» y se anota en el anulado", async () => {
    const made = await create({ customerName: "Rocío Díaz" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, { reason: "Se equivocó" })
    const o = await detail(made.id, "rosa")
    expect(o.balance.overCents).toBe(13900)
    const line = (await toDo("rosa")).find((t) => t.orderId === made.id)
    expect(line).toMatchObject({ kind: "refund_due", cents: 13900, cancelled: true })
    // Ventas también confirma pagos: lo ve. Lo anota con su medio.
    const refunded = await call("lucia", "POST", `${base}/orders/${made.id}/return`, {
      amountCents: 13900,
      methodId: ids.yape,
      notify: true,
    })
    expect(refunded.status).toBe(200)
    expect(refunded.json.order.balance.overCents).toBe(0)
    expect((await toDo("rosa")).some((t) => t.orderId === made.id)).toBe(false)
    // Reportes: lo cobrado y lo devuelto se anulan entre sí.
    const report = (await call("rosa", "GET", `${base}/reports`)).json
    expect(report.sold.refundedCents).toBeGreaterThanOrEqual(13900)
  })

  it("no se devuelve más de lo que se pagó", async () => {
    const made = await create({ customerName: "Inés Paz" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    // Ventas confirma pagos: anula lo pagado. Lo que no puede es devolver más de lo que sobra.
    const over = await call("lucia", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "Pidió anular",
    })
    expect(over.status).toBe(200)
    const tooMuch = await call("lucia", "POST", `${base}/orders/${made.id}/return`, {
      amountCents: 20000,
      methodId: ids.yape,
    })
    expect(tooMuch.status).toBe(400)
  })
})

/* -------------------------------------------------------------- lo que sobra (dinero) */

describe("pago doble o de más", () => {
  it("va a «Te toca» para devolver y nunca queda como saldo a favor", async () => {
    const made = await create({ customerName: "Paola Lino" })
    await receipt(made.id, 5000, "op-1")
    await confirmAll(made.id)
    await receipt(made.id, 8900, "op-2")
    // Un segundo Yape por todo (ya no se puede: falta solo lo que queda). Se anota a mano el doble.
    await confirmAll(made.id)
    await db.ownerDb.execute(sql`
      insert into order_payment (store_id, order_id, kind, status, amount_cents, method_name,
        method_type, created_by, reviewed_by, reviewed_at)
      values (${storeId}, ${made.id}, 'proof', 'confirmed', 13900, 'Yape', '68', 'u-lucia',
        'u-lucia', now())`)
    const o = await detail(made.id, "rosa")
    expect(o.balance.overCents).toBe(13900)
    expect((await toDo("rosa")).find((t) => t.orderId === made.id)).toMatchObject({
      kind: "refund_due",
      cents: 13900,
      cancelled: false,
    })
    const credits = await db.ownerDb.execute(
      sql`select count(*)::int as n from customer_credit where order_id = ${made.id}`,
    )
    expect(Number((credits[0] as Json).n)).toBe(0)
  })
})

/* ------------------------------------------------------------------- el adelanto */

describe("el adelanto", () => {
  it("un porcentaje se pide al anotar, y la regla de qué pasa con él se guarda", async () => {
    const saved = await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    expect(saved.status).toBe(200)
    expect(saved.json.policy).toMatchObject({ advance: "percent", advancePercent: 20 })
    const missing = await policy({ advance: "percent", advancePercent: null })
    expect(missing.status).toBe(400)
    await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    const made = await create({ customerName: "Mia Soto", paymentMethodId: ids.efectivo })
    expect(made).toMatchObject({ state: "to_pay", advanceCents: 2800 })
  })

  it("si no lo quiso y se anula: con «quedárselo» la tienda se queda el adelanto y devuelve el resto", async () => {
    await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    const made = await create({ customerName: "Vera Gil", paymentMethodId: ids.efectivo })
    await receipt(made.id, made.advanceCents)
    await confirmAll(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    expect((await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})).status).toBe(200)
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    const preview = (await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {}))
      .json
    expect(preview).toMatchObject({
      paidCents: 2800,
      keptCents: 2800,
      ruleKeptCents: 2800,
      refundCents: 0,
      rule: "keep",
    })
    // «Devolverle todo esta vez».
    const all = (
      await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, { refundAll: true })
    ).json
    expect(all).toMatchObject({ keptCents: 0, refundCents: 2800 })
    const done = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "No lo quiso recibir",
    })
    expect(done.json.order).toMatchObject({ state: "cancelled", keptCents: 2800 })
    expect(done.json.order.balance.overCents).toBe(0)
  })

  it("con «cubrir el viaje» se queda el cargo del viaje y falta devolver el resto", async () => {
    // Quién paga el viaje es de Entregas: la clienta.
    await db.ownerDb.update(store).set({ failedTrip: "customer" }).where(eq(store.id, storeId))
    await call("rosa", "PUT", `${base}/on-delivery-policy`, {
      enabled: true,
      maxCents: null,
      advance: "percent",
      advancePercent: 20,
      advanceOnFailure: "cover_trip",
      onlyReturning: false,
    })
    const made = await create({ customerName: "Noa Paz", paymentMethodId: ids.efectivo })
    await receipt(made.id, made.advanceCents)
    await confirmAll(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    const preview = (await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {}))
      .json
    expect(preview).toMatchObject({ paidCents: 2800, keptCents: 1000, refundCents: 1800 })
    const done = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "No lo quiso recibir",
    })
    expect(done.json.order.balance.overCents).toBe(1800)
    await policy()
  })
})

/* ------------------------------------------------------------ el stock separado */

describe("nada se separa sin pagar (ADR 0265)", () => {
  it("el pedido al recibir no separa; con su adelanto pagado, hasta que sale", async () => {
    await policy()
    const made = await create({ customerName: "Liz Aro", paymentMethodId: ids.efectivo })
    expect(made.state).toBe("to_ship")
    const held = async () =>
      (await heldIn(db.ownerDb, storeId, { variantIds: [ids.t38] })).get(ids.t38) ?? 0
    const none = await held()
    // Mandó su pago antes de que salga: desde su captura ya no se le vende a nadie más.
    const early = await create({ customerName: "Noa Paz", paymentMethodId: ids.efectivo })
    expect(await held()).toBe(none)
    await receipt(early.id, 1000)
    expect(await held()).toBe(none + 1)
    await db.ownerDb.delete(orderPayment).where(eq(orderPayment.orderId, early.id))
    await db.ownerDb.update(saleOrder).set({ advanceCents: 1000 }).where(eq(saleOrder.id, made.id))
    expect(await held()).toBe(none + 1)
    // Si otra se llevó lo suyo antes de que salga, se dice en «Te toca».
    const short = async () =>
      (await withoutStockIn(db.ownerDb, storeId)).some((o) => o.orderId === made.id)
    const [size] = await db.ownerDb
      .select({ stock: productVariant.stock })
      .from(productVariant)
      .where(eq(productVariant.id, ids.t38))
    const stock = (n: number) =>
      db.ownerDb.update(productVariant).set({ stock: n }).where(eq(productVariant.id, ids.t38))
    expect(await short()).toBe(false)
    await stock(0)
    expect(await short()).toBe(true)
    await stock(size!.stock)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})
    expect(await held()).toBe(none)
  })

  it("«Cambiar» no alarga el plazo para pagar ni cambia a una talla que ya no hay", async () => {
    const made = await create({ customerName: "Ada Ruiz" })
    const held = (await detail(made.id)).heldUntil
    const change = (lines: Json[]) =>
      call("lucia", "POST", `${base}/orders/${made.id}/change`, {
        lines,
        deliveryMethodId: ids.reparto,
        district: MIRAFLORES,
        address: "Av. Larco 1200, Miraflores",
        deliverOn: today,
      })
    const none = await change([{ variantId: ids.t40, quantity: 1 }])
    expect(none.status).toBe(409)
    expect(none.json.error.message).toMatch(/el pedido sigue como estaba/)
    const ok = await change([{ variantId: ids.t39, quantity: 1 }])
    expect(ok.status).toBe(200)
    expect((await detail(made.id)).heldUntil).toBe(held)
    // Ada pagó la única 39 (su captura espera): otra clienta ya no la consigue.
    await receipt(made.id, ok.json.order?.totalCents ?? (await detail(made.id)).totalCents)
    const other = await create({ customerName: "Eva Lin" })
    const taken = await call("lucia", "POST", `${base}/orders/${other.id}/change`, {
      lines: [{ variantId: ids.t39, quantity: 1 }],
      deliveryMethodId: ids.reparto,
      district: MIRAFLORES,
      address: "Av. Larco 1200, Miraflores",
      deliverOn: today,
    })
    expect(taken.status).toBe(409)
  })

  it("por agencia no se marca «Enviado» si falta plata", async () => {
    const made = await create({
      customerName: "Sofía Trujillo",
      deliveryMethodId: ids.agencia,
      district: undefined,
      address: "Trujillo",
    })
    await db.ownerDb.update(saleOrder).set({ state: "to_ship" }).where(eq(saleOrder.id, made.id))
    const blocked = await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {
      agency: "Shalom",
    })
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("NOT_PAID")
    expect(blocked.json.error.message).toMatch(/falta S\/\s/)
  })
})

describe("la última es de quien la paga primero (ADR 0265)", () => {
  /** Un producto nuevo con las unidades que se digan: cada caso, el suyo. */
  const stocked = async (name: string, quantity: number) => {
    const made = await call("rosa", "POST", `${base}/products`, { name, listPriceCents: 12900 })
    const id = (await call("rosa", "GET", `${base}/products/${made.json.product.id}`)).json.product
      .variants[0].id as string
    await call("rosa", "POST", `${base}/variants/${id}/movements`, { kind: "entry", quantity })
    return id
  }
  const stockOf = async (id: string) =>
    (
      await db.ownerDb
        .select({ stock: productVariant.stock })
        .from(productVariant)
        .where(eq(productVariant.id, id))
    )[0]!.stock
  /** El dinero que entra por la pasarela, ya comprobado: una página de pago abierta desde antes. */
  const online = (made: Json) =>
    db.ownerDb.transaction((tx) =>
      recordGatewayPaymentIn(
        tx as unknown as Db,
        storeId,
        "mercadopago",
        { ref: randomUUID(), amountCents: made.totalCents, currency: "PEN" },
        { attemptId: null, orderId: made.id },
      ),
    )
  const notices = async (id: string) =>
    ((await detail(id)).events as Json[])
      .filter((e) => e.action === "notice")
      .map((e) => e.detail.text as string)

  it("un pago en línea que entra después no se lleva lo de quien ya mandó su captura", async () => {
    const shoe = await stocked("Botín de cuero", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const rosa = await create({ customerName: "Rosa Mar", lines })
    const ana = await create({ customerName: "Ana Sol", lines })
    await receipt(rosa.id, rosa.totalCents)
    await online(ana)
    // El dinero de Ana entró y queda anotado, pero la unidad sigue siendo de Rosa.
    expect(await stockOf(shoe)).toBe(1)
    expect(await detail(ana.id)).toMatchObject({ state: "to_ship", paid: true, stockPending: true })
    // Con repartidor y todo, le toca conseguirlo o cambiarlo, y no empacar algo que no hay: ni en la
    // lista ni en su página.
    await call("lucia", "POST", `${base}/orders/${ana.id}/courier`, { courier: { name: "Jhon" } })
    expect((await toDo()).filter((i) => i.orderId === ana.id).map((i) => i.kind)).toEqual(["stock"])
    expect((await detail(ana.id)).toDo).toMatchObject({ kind: "stock" })
    // A Ana se le dice la verdad y qué puede hacer, nunca «te avisamos cuando salga».
    const [told] = (await notices(ana.id)).slice(-1)
    expect(told).toMatch(/Botín de cuero/)
    expect(told).toMatch(/cambi/)
    expect(told).toMatch(/devol/)
    expect(told).not.toMatch(/cuando salga/)
    await confirmAll(rosa.id)
    expect(await stockOf(shoe)).toBe(0)
    expect(await detail(rosa.id)).toMatchObject({ state: "to_ship", stockPending: false })
    expect((await notices(rosa.id)).slice(-1)[0]).toMatch(/cuando salga/)
  })

  it("dos capturas por la última: gana la que llegó primero, aunque se confirme después", async () => {
    const shoe = await stocked("Mocasín", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const first = await create({ customerName: "Bea Uno", lines })
    const second = await create({ customerName: "Cata Dos", lines })
    await receipt(first.id, first.totalCents)
    await receipt(second.id, second.totalCents)
    // Quien confirma lo ve antes de decidir, solo en la que ya no alcanza.
    expect((await detail(second.id)).soldOut).toEqual(["Mocasín"])
    expect((await detail(first.id)).soldOut).toEqual([])
    await confirmAll(second.id)
    expect((await detail(second.id)).stockPending).toBe(true)
    await confirmAll(first.id)
    expect((await detail(first.id)).stockPending).toBe(false)
    expect(await stockOf(shoe)).toBe(0)
  })

  it("«No coincide» en algo que ya no queda no le pide pagar otra vez, y no se le escribe dos veces", async () => {
    const shoe = await stocked("Alpargata", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const quick = await create({ customerName: "Ela Rápida", lines })
    const late = await create({ customerName: "Fina Tarde", lines })
    await online(quick)
    await receipt(late.id, late.totalCents)
    const [payment] = (await detail(late.id)).payments as Json[]
    const seen = await call("lucia", "POST", `${base}/orders/${late.id}/notice-preview`, {
      type: "mismatch",
      paymentId: payment.id,
    })
    expect(seen.json.text).toMatch(/ya no queda Alpargata.*no hagas otro pago/)
    const before = (await notices(late.id)).length
    await call("lucia", "POST", `${base}/orders/${late.id}/payments/${payment.id}/review`, {
      decision: "mismatch",
      reason: "No llegó a mi cuenta",
    })
    expect((await notices(late.id)).slice(before)).toEqual([seen.json.text])
    await tellSoldOutIn(db.ownerDb, storeId, "America/Lima", new Date("2026-12-30T17:00:00Z"))
    expect(await notices(late.id)).toHaveLength(before + 1)
  })

  it("si la primera captura no era buena, la unidad es de la que pagó después", async () => {
    const shoe = await stocked("Sandalia de playa", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const first = await create({ customerName: "Dora Mal", lines })
    const second = await create({ customerName: "Eli Bien", lines })
    await receipt(first.id, first.totalCents)
    await online(second)
    const [payment] = (await detail(first.id)).payments as Json[]
    await call("lucia", "POST", `${base}/orders/${first.id}/payments/${payment.id}/review`, {
      decision: "mismatch",
      reason: "No llegó a mi cuenta",
    })
    expect((await detail(second.id)).stockPending).toBe(false)
    // Y ya nadie más la puede comprar: Eli la pagó.
    expect((await heldIn(db.ownerDb, storeId, { variantIds: [shoe] })).get(shoe)).toBe(1)
    await call("lucia", "POST", `${base}/orders/${second.id}/courier`, {
      courier: { name: "Jhon" },
    })
    expect((await call("lucia", "POST", `${base}/orders/${second.id}/shipped`, {})).status).toBe(
      200,
    )
    expect(await stockOf(shoe)).toBe(0)
  })

  it("un pedido que se paga al recibir no sale con lo que otra ya pagó", async () => {
    await policy()
    const shoe = await stocked("Zapato de vestir", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const door = await create({ customerName: "Fe Puerta", lines, paymentMethodId: ids.efectivo })
    const paid = await create({ customerName: "Gia Yape", lines })
    await receipt(paid.id, paid.totalCents)
    expect((await toDo()).some((i) => i.kind === "stock" && i.orderId === door.id)).toBe(true)
    await call("lucia", "POST", `${base}/orders/${door.id}/courier`, { courier: { name: "Jhon" } })
    const out = await call("lucia", "POST", `${base}/orders/${door.id}/shipped`, {})
    expect(out.status).toBe(409)
    expect(out.json.error.code).toBe("NOT_ENOUGH_STOCK")
    expect(await stockOf(shoe)).toBe(1)
  })

  it("un pago confirmado, deshecho y rechazado deja el pedido por pagar: si se vende, se sabe", async () => {
    const shoe = await stocked("Botín vuelto", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const back = await create({ customerName: "Jana Vuelta", lines })
    await receipt(back.id, back.totalCents)
    await confirmAll(back.id)
    expect(await stockOf(shoe)).toBe(0)
    const [payment] = (await detail(back.id)).payments as Json[]
    const path = `${base}/orders/${back.id}/payments/${payment.id}`
    const undone = await call("rosa", "POST", `${path}/undo`, { reason: "Me equivoqué de pedido" })
    expect(undone.status, JSON.stringify(undone.json)).toBe(200)
    await call("lucia", "POST", `${path}/review`, { decision: "mismatch", reason: "No llegó" })
    expect(await detail(back.id)).toMatchObject({ state: "to_pay", soldOut: [] })
    const quick = await create({ customerName: "Kira Rápida", lines })
    await online(quick)
    expect(await stockOf(shoe)).toBe(0)
    expect((await detail(back.id)).soldOut).toEqual(["Botín vuelto"])
  })

  it("un pedido con número de cinco cifras encuentra lo suyo en el kardex", async () => {
    const shoe = await stocked("Botín doce mil", 1)
    const made = await create({
      customerName: "Luz Doce",
      lines: [{ variantId: shoe, quantity: 1 }],
    })
    const [was] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, made.id))
    await db.ownerDb.update(saleOrder).set({ number: 12345 }).where(eq(saleOrder.id, made.id))
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    expect(await stockOf(shoe)).toBe(0)
    expect((await detail(made.id)).stockPending).toBe(false)
    // Los que siguen no parten de ese número.
    await db.ownerDb.update(saleOrder).set({ number: was!.number }).where(eq(saleOrder.id, made.id))
  })

  it("quien ya había pagado puede subir su captura aunque se haya vendido, y la tienda lo ve", async () => {
    const shoe = await stocked("Bota de lluvia", 1)
    const lines = [{ variantId: shoe, quantity: 1 }]
    const late = await create({ customerName: "Hilda Tarde", lines })
    const quick = await create({ customerName: "Ines Rápida", lines })
    await online(quick)
    await addPageProof(db.ownerDb, files, storeId, late.id, {}, PNG)
    const seen = await detail(late.id)
    expect(seen.state).toBe("to_confirm")
    expect(seen.soldOut).toEqual(["Bota de lluvia"])
  })
})

describe("Argos y la vuelta de pedidos avisan lo que se acaba", () => {
  const HOUR = 3_600_000
  /** Mediodía de hoy en la tienda: ni de madrugada ni de noche, corra cuando corra la prueba. */
  const noon = new Date(startOfDay(ZONE, today).getTime() + 12 * HOUR)
  const at = (hour: number) => new Date(startOfDay(ZONE, today).getTime() + hour * HOUR)
  const ago = (hours: number, from = noon) => new Date(from.getTime() - hours * HOUR)

  const single = async (name: string, quantity = 1) => {
    const made = await call("rosa", "POST", `${base}/products`, { name, listPriceCents: 12900 })
    const id = (await call("rosa", "GET", `${base}/products/${made.json.product.id}`)).json.product
      .variants[0].id as string
    await call("rosa", "POST", `${base}/variants/${id}/movements`, { kind: "entry", quantity })
    return id
  }
  const chat = async (name: string, last: Date | null = ago(2), over: Json = {}) => {
    const id = randomUUID()
    await db.ownerDb.insert(conversation).values({
      id,
      storeId,
      channel: "whatsapp",
      customerName: name,
      createdBy: "canal",
      lastCustomerAt: last,
      ...over,
    })
    return id
  }
  const cart = async (conversationId: string, variantId: string, quantity = 1, chosen = ago(3)) => {
    await db.ownerDb.insert(storefrontCart).values({
      storeId,
      keyHash: randomBytes(32).toString("hex"),
      conversationId,
      lines: [{ variantId, quantity }],
      createdAt: chosen,
      updatedAt: chosen,
    })
  }
  /** Otra clienta se lleva unidades: el kardex, a la hora que se diga. */
  const taken = (variantId: string, quantity: number, when = ago(1)) =>
    db.ownerDb.insert(stockMovement).values({
      storeId,
      variantId,
      kind: "sale",
      quantity: -quantity,
      reference: `Otra venta ${randomUUID().slice(0, 8)}`,
      actorUserId: "u-lucia",
      createdAt: when,
    })
  const told = async (conversationId: string) =>
    db.ownerDb
      .select({
        kind: conversationMessage.followUp,
        text: conversationMessage.text,
        detail: conversationMessage.detail,
        id: conversationMessage.id,
      })
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, conversationId))
  const waiting = async (conversationId: string, orderId: string, when = ago(3)) =>
    db.ownerDb
      .update(saleOrder)
      .set({ conversationId, createdAt: when, heldUntil: new Date(noon.getTime() + 20 * HOUR) })
      .where(eq(saleOrder.id, orderId))

  beforeAll(async () => {
    await db.ownerDb
      .insert(storeAgent)
      .values({ storeId, enabled: true, updatedBy: "u-rosa" })
      .onConflictDoUpdate({ target: storeAgent.storeId, set: { enabled: true } })
    // Todos los días: la prueba corre también en domingo.
    await db.ownerDb
      .insert(argosSettings)
      .values({ storeId, days: [1, 2, 3, 4, 5, 6, 7], updatedBy: "u-rosa" })
      .onConflictDoUpdate({ target: argosSettings.storeId, set: { days: [1, 2, 3, 4, 5, 6, 7] } })
  })

  it("en el carrito: avisa que queda una y después que se acabó, cada cosa una vez", async () => {
    const shoe = await single("Alpargata azul", 2)
    const vera = await chat("Vera Luz")
    await cart(vera, shoe)
    // Quedan dos: nada que avisar.
    await runArgos(db.ownerDb, db.appDb, noon)
    expect(await told(vera)).toEqual([])
    await taken(shoe, 1)
    await runArgos(db.ownerDb, db.appDb, noon)
    await runArgos(db.ownerDb, db.appDb, noon)
    const [one, ...rest] = await told(vera)
    expect(rest).toEqual([])
    expect(one).toMatchObject({ kind: "last_unit", detail: { storeLink: { cart: true } } })
    expect(one!.text).toMatch(/Queda 1 Alpargata azul de tu carrito/)
    expect(one!.text).toMatch(/quien lo paga primero/)
    await taken(shoe, 1)
    await runArgos(db.ownerDb, db.appDb, noon)
    await runArgos(db.ownerDb, db.appDb, noon)
    const all = await told(vera)
    expect(all.map((m) => m.kind).sort()).toEqual(["last_unit", "sold_out"])
    expect(all.find((m) => m.kind === "sold_out")!.text).toMatch(
      /Ya no queda Alpargata azul.*algo parecido/,
    )
  })

  it("no avisa si ya quedaba una cuando la eligió, si pasó el día, si una persona atiende ni si pidió la baja", async () => {
    const shoe = await single("Botita gris", 1)
    const known = await chat("Ya Sabía")
    await cart(known, shoe)
    const pair = await single("Botita negra", 2)
    const late = await chat("Hace Días", ago(30))
    const person = await chat("Con Persona", ago(2), { handler: "person" })
    const off = await chat("Con Baja")
    const talking = await chat("Hablando", new Date(noon.getTime() - 60_000))
    for (const id of [late, person, off, talking]) await cart(id, pair)
    const [bye] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: off,
        author: "customer",
        text: "ya no me escriban",
        actorUserId: "canal",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(customerConsent).values({
      storeId,
      conversationId: off,
      messageId: bye!.id,
      state: "unsubscribed",
      channel: "whatsapp",
      quote: "ya no me escriban",
      actorUserId: SOFI_ACTOR,
    })
    await taken(pair, 1)
    await runArgos(db.ownerDb, db.appDb, noon)
    for (const id of [known, late, person, off, talking])
      expect((await told(id)).filter((m) => m.kind)).toEqual([])
  })

  it("un carrito de hace días, o uno que ya se pidió y se anuló, no recibe avisos", async () => {
    const shoe = await single("Botín viejo", 2)
    const old = await chat("Hace Mucho")
    await cart(old, shoe, 1, ago(24 * 5))
    const gave = await chat("Ya Lo Pidió")
    await cart(gave, shoe, 1, ago(3))
    const made = await create({
      customerName: "Ya Lo Pidió",
      lines: [{ variantId: shoe, quantity: 1 }],
    })
    await db.ownerDb
      .update(saleOrder)
      .set({ conversationId: gave, createdAt: ago(2), state: "cancelled", cancelReason: "Venció" })
      .where(eq(saleOrder.id, made.id))
    await taken(shoe, 2)
    await runArgos(db.ownerDb, db.appDb, noon)
    for (const id of [old, gave]) expect(await told(id)).toEqual([])
  })

  it("con dos productos en el carrito, el segundo también se avisa, al día siguiente", async () => {
    const [a, b] = [await single("Media corta", 2), await single("Media larga", 2)]
    const two = await chat("Dos Cosas")
    await db.ownerDb.insert(storefrontCart).values({
      storeId,
      keyHash: randomBytes(32).toString("hex"),
      conversationId: two,
      lines: [a, b].map((variantId) => ({ variantId, quantity: 1 })),
      createdAt: ago(3),
      updatedAt: ago(3),
    })
    for (const id of [a, b]) await taken(id, 1)
    await runArgos(db.ownerDb, db.appDb, noon)
    await runArgos(db.ownerDb, db.appDb, noon)
    expect(await told(two)).toHaveLength(1)
    const later = new Date(noon.getTime() + 25 * HOUR)
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: ago(2, later) })
      .where(eq(conversation.id, two))
    // Lo que se escribió «ahora» para la base queda antes de esas 24 horas.
    await db.ownerDb
      .update(conversationMessage)
      .set({ createdAt: noon })
      .where(eq(conversationMessage.conversationId, two))
    await runArgos(db.ownerDb, db.appDb, later)
    const names = (await told(two)).map((m) => (/corta/.test(m.text) ? "corta" : "larga")).sort()
    expect(names).toEqual(["corta", "larga"])
  })

  it("la baja que pidió en otro chat también vale; y lo que cambió antes de salir no sale", async () => {
    const shoe = await single("Zueco", 2)
    const [her] = await db.ownerDb
      .insert(customer)
      .values({ storeId, name: "Una Sola", createdBy: "u-rosa" })
      .returning({ id: customer.id })
    const [here, there] = [await chat("Una Sola"), await chat("Una Sola", ago(50))]
    await db.ownerDb
      .insert(conversationCustomerLink)
      .values({ storeId, conversationId: here, customerId: her!.id, verifiedBy: "u-rosa" })
    const [bye] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: there,
        author: "customer",
        text: "no me manden más mensajes",
        actorUserId: "canal",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(customerConsent).values({
      storeId,
      customerId: her!.id,
      conversationId: there,
      messageId: bye!.id,
      state: "unsubscribed",
      channel: "whatsapp",
      quote: "no me manden más mensajes",
      actorUserId: SOFI_ACTOR,
    })
    await cart(here, shoe)
    const other = await chat("Otra Más")
    await cart(other, shoe)
    await taken(shoe, 1)
    await runArgos(db.ownerDb, db.appDb, noon)
    expect(await told(here)).toEqual([])
    const [message] = await told(other)
    expect(message).toMatchObject({ kind: "last_unit" })
    expect((await outboundContext(db.ownerDb, storeId, message!.id))?.blocked).toBeNull()
    await taken(shoe, 1)
    expect((await outboundContext(db.ownerDb, storeId, message!.id))?.blocked).toMatch(/stock/)
  })

  it("espera al horario de la tienda para escribir primero, salvo a quien escribió hace menos de una hora", async () => {
    const shoe = await single("Pantufla", 2)
    const asleep = await chat("Duerme", ago(4, at(3)))
    const buying = await chat("Compra", ago(0.5, at(3)))
    for (const id of [asleep, buying]) await cart(id, shoe, 1, ago(5, at(3)))
    await taken(shoe, 1, ago(2, at(3)))
    await runArgos(db.ownerDb, db.appDb, at(3))
    expect(await told(asleep)).toEqual([])
    expect((await told(buying)).map((m) => m.kind)).toEqual(["last_unit"])
    await runArgos(db.ownerDb, db.appDb, at(9))
    expect(await told(asleep)).toEqual([])
    await runArgos(db.ownerDb, db.appDb, at(11))
    expect((await told(asleep)).map((m) => m.kind)).toEqual(["last_unit"])
  })

  it("Argos lee solo los carritos de una conversación, y no cambia ninguno", async () => {
    const shoe = await single("Chala", 2)
    const mine = await chat("Con Chat")
    await cart(mine, shoe)
    const [loose] = await db.ownerDb
      .insert(storefrontCart)
      .values({
        storeId,
        keyHash: randomBytes(32).toString("hex"),
        lines: [{ variantId: shoe, quantity: 1 }],
      })
      .returning({ id: storefrontCart.id })
    const seen = await withAgent(db.appDb, ARGOS_ACTOR, storeId, (tx) =>
      tx
        .select({ id: storefrontCart.id, chat: storefrontCart.conversationId })
        .from(storefrontCart),
    )
    expect(seen.some((c) => c.chat === mine)).toBe(true)
    expect(seen.some((c) => c.id === loose!.id)).toBe(false)
    const changed = await withAgent(db.appDb, ARGOS_ACTOR, storeId, (tx) =>
      tx.update(storefrontCart).set({ lines: [] }).returning({ id: storefrontCart.id }),
    ).catch(() => [])
    expect(changed).toEqual([])
  })

  it("con el pedido por pagar: se acabó y se le dice que no lo pague, una vez, aunque la atienda una persona", async () => {
    const shoe = await single("Taco alto", 1)
    const made = await create({
      customerName: "Uma Paz",
      lines: [{ variantId: shoe, quantity: 1 }],
    })
    const uma = await chat("Uma Paz", ago(2), { handler: "person" })
    await waiting(uma, made.id)
    const notices = async () =>
      ((await detail(made.id)).events as Json[]).filter(
        (e) => e.action === "notice" && e.detail.kind === "sold_out",
      )
    await tellSoldOutIn(db.ownerDb, storeId, ZONE, noon)
    expect(await notices()).toEqual([])
    await taken(shoe, 1)
    // De noche no se le escribe.
    await tellSoldOutIn(db.ownerDb, storeId, ZONE, at(23))
    expect(await notices()).toEqual([])
    await tellSoldOutIn(db.ownerDb, storeId, ZONE, noon)
    await tellSoldOutIn(db.ownerDb, storeId, ZONE, noon)
    const sent = await notices()
    expect(sent).toHaveLength(1)
    expect(sent[0].detail.text).toMatch(/ya no queda Taco alto: por favor, no hagas el pago/)
    expect(sent[0].detail.text).toMatch(/Si ya pagaste, envíanos tu captura/)
    // Si el aviso no le llegó, le toca a una persona; si volvió el stock, ya no.
    const mine = async () => (await toDo()).filter((i) => i.orderId === made.id)
    await db.ownerDb
      .update(orderEvent)
      .set({ createdAt: ago(1, new Date()) })
      .where(eq(orderEvent.autoKey, "sold_out"))
    expect(await mine()).toMatchObject([
      { kind: "stock", when: "now", unpaid: true, soldOut: ["Taco alto"] },
    ])
    await call("rosa", "POST", `${base}/variants/${shoe}/movements`, { kind: "entry", quantity: 1 })
    expect(await mine()).toEqual([])
  })

  it("«te aviso cuando vuelva»: a tantas como haya, a quien lo pidió antes, y sin permiso de promociones sale", async () => {
    const shoe = await single("Mocasín café", 1)
    await taken(shoe, 1, ago(5))
    const first = await chat("Primera")
    const second = await chat("Segunda")
    const old = await chat("Antigua", ago(40))
    for (const [conversationId, hours] of [
      [old, 6],
      [first, 4],
      [second, 3],
    ] as const)
      await db.ownerDb
        .insert(stockRequest)
        .values({ storeId, variantId: shoe, conversationId, createdAt: ago(hours) })
    await call("rosa", "POST", `${base}/variants/${shoe}/movements`, { kind: "entry", quantity: 1 })
    await runArgos(db.ownerDb, db.appDb, noon)
    expect((await told(first)).map((m) => m.kind)).toEqual(["back_in_stock"])
    expect(await told(second)).toEqual([])
    // Nadie se la llevó: en la vuelta que sigue, a la que la pidió después.
    await runArgos(db.ownerDb, db.appDb, noon)
    expect((await told(second)).map((m) => m.kind)).toEqual(["back_in_stock"])
    // Pasadas las 24 horas no se le puede escribir: sigue pendiente, no figura como avisada.
    expect(await told(old)).toEqual([])
    const [still] = await db.ownerDb
      .select()
      .from(stockRequest)
      .where(eq(stockRequest.conversationId, old))
    expect(still!.notifiedAt).toBeNull()
    const [message] = await told(first)
    expect((await outboundContext(db.ownerDb, storeId, message!.id))?.blocked).toBeNull()
  })
})

/* ---------------------------------------------- la captura: recordatorio, página, repetida */

describe("la captura", () => {
  it("sin revisar a los 30 minutos se recuerda una vez a quien confirma, y nunca se anula sola", async () => {
    const made = await create({ customerName: "Gina Rey" })
    await receipt(made.id, made.totalCents)
    const later = new Date(Date.now() + PROOF_WAIT_MS + 60_000)
    expect(await remindProofsIn(db.ownerDb, storeId, new Date())).toBe(0)
    expect(await remindProofsIn(db.ownerDb, storeId, later)).toBeGreaterThanOrEqual(1)
    expect(await remindProofsIn(db.ownerDb, storeId, later)).toBe(0)
    const o = await detail(made.id)
    const waiting = (o.events as Json[]).filter((e) => e.action === "proof_waiting")
    expect(waiting).toHaveLength(1)
    expect(o.state).toBe("to_confirm")
    const push = orderPush(
      {
        seq: 1,
        action: "proof_waiting",
        actorUserId: "sistema:gestoria",
        detail: waiting[0].detail,
        orderId: made.id,
        code: made.number,
        customerName: "Gina Rey",
        totalCents: made.totalCents,
        state: "to_confirm",
      },
      "PEN",
    )
    expect(push).toMatchObject({
      kind: "payments",
      title: "La captura de Gina Rey espera hace 30 minutos",
    })
  })

  it("la clienta la sube desde la página, como foto o PDF, y queda por confirmar", async () => {
    const made = await create({ customerName: "Kira Paz" })
    pageLinks.set("enlace-kira", { storeId, orderId: made.id })
    const missing = await app.request(`${SERVER}/public/stores/calzados/orders/no-existe/proofs`, {
      method: "POST",
      body: new FormData(),
    })
    expect(missing.status).toBe(404)
    const body = new FormData()
    body.set("captura", new Blob([PDF], { type: "application/pdf" }))
    const sent = await app.request(`${SERVER}/public/stores/calzados/orders/enlace-kira/proofs`, {
      method: "POST",
      body,
    })
    expect(sent.status).toBe(200)
    const json = (await sent.json()) as Json
    expect(json.amountCents).toBe(made.totalCents)
    expect(json.proofs).toEqual([
      expect.objectContaining({ status: "in_review", looksLess: false }),
    ])
    expect(JSON.stringify(json)).not.toMatch(/operation|readCents|repeated/)
    const o = await detail(made.id)
    expect(o.state).toBe("to_confirm")
    expect(o.payments[0]).toMatchObject({ status: "to_confirm", hasPhoto: true })
    // Ya espera a una persona: otra captura no se anota encima.
    await expect(addPageProof(db.ownerDb, files, storeId, made.id, {}, PNG)).rejects.toMatchObject({
      code: "NOTHING_DUE",
    })
    const seen = await db.ownerDb.transaction((tx) => pageProofsIn(tx as never, storeId, made.id))
    expect(seen).toHaveLength(1)
  })

  it("una captura repetida pide un segundo sí, diciendo en qué pedido se usó", async () => {
    const first = await create({ customerName: "Rut Lara" })
    await receipt(first.id, first.totalCents, "OP-777")
    await confirmAll(first.id)
    const second = await create({ customerName: "Rut Lara" })
    await receipt(second.id, second.totalCents, "OP-777")
    const [payment] = (await detail(second.id)).payments as Json[]
    const once = await call(
      "lucia",
      "POST",
      `${base}/orders/${second.id}/payments/${payment.id}/review`,
      {
        decision: "confirm",
      },
    )
    expect(once.status).toBe(409)
    expect(once.json.error.code).toBe("REPEATED_RECEIPT")
    expect(once.json.error.message).toContain((await detail(first.id)).number)
    const twice = await call(
      "lucia",
      "POST",
      `${base}/orders/${second.id}/payments/${payment.id}/review`,
      {
        decision: "confirm",
        confirmRepeated: true,
      },
    )
    expect(twice.status).toBe(200)
  })
})

/* ------------------------------------------------------------------------- la factura */

describe("la factura", () => {
  it("«Doy factura» no se enciende sin RUC ni en Nuevo RUS, y se apaga al pasar a Nuevo RUS", async () => {
    const off = await call("rosa", "PATCH", `${base}/details`, { issuesInvoices: true })
    expect(off.status).toBe(400)
    expect(off.json.error.message).toBe("Para dar factura necesitas RUC.")
    const rus = await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rus",
      taxId: "10123456781",
      issuesInvoices: true,
    })
    expect(rus.status).toBe(400)
    const on = await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rer",
      taxId: "20100047218",
      issuesInvoices: true,
    })
    expect(on.status).toBe(200)
    expect((await call("rosa", "GET", `${base}/details`)).json.details.tax).toMatchObject({
      issuesInvoices: true,
      invoiceBlock: null,
    })
    await call("rosa", "PATCH", `${base}/details`, { taxRegime: "no_ruc" })
    expect((await call("rosa", "GET", `${base}/details`)).json.details.tax.issuesInvoices).toBe(
      false,
    )
    await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rer",
      taxId: "20100047218",
      issuesInvoices: true,
    })
  })

  it("pide sus datos con el RUC revisado; pagado sale «Falta facturar»; se emite con el PDF", async () => {
    const made = await create({ customerName: "Julia Factura" })
    const bad = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      taxId: "20123456789",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.taxId).toMatch(/última cifra/)
    const ok = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    expect(ok.status).toBe(200)
    expect(ok.json.order.invoice).toMatchObject({ status: "pending", taxId: "20123456786" })
    // Sin pagar no se factura ni sale en «Te toca».
    expect((await toDo()).some((t) => t.kind === "invoice" && t.orderId === made.id)).toBe(false)
    const early = await form("lucia", `${base}/orders/${made.id}/invoice/issue`, {})
    expect(early.status).toBe(409)
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    expect((await toDo()).find((t) => t.kind === "invoice" && t.orderId === made.id)).toMatchObject(
      { totalCents: made.totalCents },
    )
    const issued = await form("lucia", `${base}/orders/${made.id}/invoice/issue`, {
      pdf: new Blob([PDF], { type: "application/pdf" }),
    })
    expect(issued.status).toBe(200)
    expect(issued.json.order.invoice).toMatchObject({ status: "issued", hasPdf: true })
    expect(
      (issued.json.order.events as Json[]).some(
        (e) => e.action === "notice" && e.detail.kind === "invoice",
      ),
    ).toBe(true)
    const pdf = await app.request(`${SERVER}${base}/orders/${made.id}/invoice/pdf`, {
      headers: { origin: WEB, authorization: `Bearer ${await tokenFor("lucia")}` },
    })
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get("content-type")).toBe("application/pdf")
    const linkName = "calzados-factura"
    await db.ownerDb.insert(storeLink).values({ name: linkName, storeId, createdBy: "u-rosa" })
    const link = await db.ownerDb.transaction((tx) =>
      storefrontOrderUrl(tx as unknown as Db, storeId, made.id, randomBytes(32)),
    )
    const token = new URL(link).pathname.split("/").at(-1)
    const pagePath = `/public/stores/${linkName}/orders/${token}`
    const page = await app.request(`${SERVER}${pagePath}`)
    expect(page.status).toBe(200)
    expect(await page.json()).toMatchObject({
      invoice: { requested: { issued: true, hasPdf: true } },
    })
    const publicPdf = await app.request(`${SERVER}${pagePath}/invoice/pdf`)
    expect(publicPdf.status).toBe(200)
    expect(publicPdf.headers.get("cache-control")).toBe("private, no-store")
    expect(new Uint8Array(await publicPdf.arrayBuffer())).toEqual(PDF)
    const wrongStore = await app.request(
      `${SERVER}/public/stores/otra-tienda/orders/${token}/invoice/pdf`,
    )
    expect(wrongStore.status).toBe(404)
    const again = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      email: "x@y.pe",
    })
    expect(again.json.error.code).toBe("INVOICE_ISSUED")
  })

  it("lo vacío se conserva de su última factura en esta tienda, y otra tienda no la ve", async () => {
    const first = await create({ customerName: "Clienta Repite" })
    const customerId = (await detail(first.id)).customerId as string
    await call("lucia", "PUT", `${base}/orders/${first.id}/invoice`, {
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    const second = await create({ customerName: "Clienta Repite", customerId })
    const kept = await call("lucia", "PUT", `${base}/orders/${second.id}/invoice`, {})
    expect(kept.status).toBe(200)
    expect(kept.json.order.invoice).toMatchObject({
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
    })
    // Otra tienda: ni la ve ni la toca.
    const rows = await withPerson(
      db.appDb,
      { userId: "u-ana", email: "ana@hoja.test", storeId: otherStore },
      (tx) => tx.select().from(orderInvoice),
    )
    expect(rows).toEqual([])
    // Sofi no escribe facturas.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(orderInvoice).values({
          orderId: second.id,
          storeId,
          taxId: "20123456786",
          legalName: "X",
          taxAddress: "Y",
          email: "a@b.pe",
          requestedBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
    // Volver a boleta.
    const dropped = await call("lucia", "DELETE", `${base}/orders/${second.id}/invoice`)
    expect(dropped.json.order.invoice).toBeNull()
    const events = await db.ownerDb
      .select()
      .from(orderEvent)
      .where(eq(orderEvent.orderId, second.id))
    expect(events.filter((e) => e.action === "invoice").map((e) => e.detail.step)).toEqual([
      "requested",
      "dropped",
    ])
  })

  it("el primer comprobante real rechazado devuelve la tienda a prueba", async () => {
    const enabledSince = new Date()
    const older = await create({ customerName: "Pedido de prueba fiscal" })
    await receipt(older.id, older.totalCents)
    await confirmAll(older.id)
    const liveSince = new Date(Date.now() + 1)
    const key = randomBytes(32)
    await db.ownerDb.insert(taxConnection).values({
      storeId,
      companyId: "co_prueba",
      enabledSince,
      liveSince,
      testToken: sealSecret(key, storeId, "ck_test_ejemplo"),
      liveToken: sealSecret(key, storeId, "ck_live_ejemplo"),
    })
    const ownerSettings = await call("rosa", "GET", `${base}/settings/tax`)
    expect(ownerSettings.status).toBe(200)
    expect(ownerSettings.json).not.toHaveProperty("liveToken")
    expect(ownerSettings.json).not.toHaveProperty("testToken")
    expect((await call("lucia", "GET", `${base}/settings/tax`)).status).toBe(403)
    const first = await create({ customerName: "Primera venta real" })
    await receipt(first.id, first.totalCents)
    await confirmAll(first.id)
    const second = await create({ customerName: "Segunda venta real" })
    await receipt(second.id, second.totalCents)
    await confirmAll(second.id)
    await queuePaidSales(db.ownerDb)
    const [baseline] = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, older.id))
    expect(baseline?.live).toBe(false)
    const [firstId, duplicate] = await Promise.all([
      queueSale(db.ownerDb, storeId, first.id),
      queueSale(db.ownerDb, storeId, first.id).catch(() => null),
    ])
    expect(firstId ?? duplicate).toBeTruthy()
    await expect(queueSale(db.ownerDb, storeId, second.id)).rejects.toThrow()
    const resets: string[] = []
    const deps = {
      key,
      test: {},
      live: {
        backToTest: async (id: string) => {
          resets.push(id)
        },
      },
    } as TaxDeps
    const sent: string[] = []
    await runTaxDocuments(db.ownerDb, deps, null, (token) => ({
      issue: async (_kind, payload, operationKey) => {
        sent.push(operationKey)
        const live = token.startsWith("ck_live")
        const items = (payload as { items: { unit_price: string; quantity: number }[] }).items
        const total = items.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
        return {
          id: operationKey,
          livemode: live,
          status: live ? "rejected" : "accepted",
          full_number: "B001-1",
          total: total.toFixed(2),
          issue_date: today,
          sunat: live
            ? { code: "0001", description: "Revisa el usuario SOL.", simulated: false }
            : null,
          void: null,
        }
      },
      fetch: async () => {
        throw new Error("No se esperaba consultar")
      },
      void: async () => {
        throw new Error("No se esperaba dar de baja")
      },
      pdf: async () => {
        throw new Error("No se esperaba descargar")
      },
      archive: async () => {
        throw new Error("No se esperaba descargar la constancia")
      },
      email: async () => {
        throw new Error("No se esperaba encolar un correo")
      },
    }))
    expect(sent).toHaveLength(2)
    expect(sent).toContain(`gestoria-${baseline?.id}`)
    const [connection] = await db.ownerDb
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, storeId))
    expect(connection).toMatchObject({
      liveSince: null,
      liveToken: null,
      firstLiveAccepted: false,
      resetPending: true,
    })
    expect(connection?.problem).toContain("Revisa el usuario SOL")
    await expect(
      queueSale(db.ownerDb, storeId, first.id, false, { retryRejected: true }),
    ).rejects.toThrow("corresponde a un pedido nuevo")
    await runTaxResets(db.ownerDb, deps)
    await runTaxResets(db.ownerDb, deps)
    expect(resets).toEqual(["co_prueba"])
    await queueSale(db.ownerDb, storeId, second.id)
    const [after] = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, second.id))
    expect(after?.live).toBe(false)
    await expect(db.appDb.select().from(taxConnection)).rejects.toThrow()
  })

  it("una nota de crédito aceptada deja sin efecto el comprobante y queda en su historia", async () => {
    await db.ownerDb.delete(taxDocument).where(eq(taxDocument.storeId, storeId))
    const key = randomBytes(32)
    await db.ownerDb
      .update(taxConnection)
      .set({
        liveSince: new Date(Date.now() - 1_000),
        firstLiveAccepted: true,
        liveToken: sealSecret(key, storeId, "ck_live_ejemplo"),
      })
      .where(eq(taxConnection.storeId, storeId))
    const order = await create({ customerName: "Clienta con nota de crédito" })
    await receipt(order.id, order.totalCents)
    await confirmAll(order.id)
    const id = await queueSale(db.ownerDb, storeId, order.id)
    expect(id).toBeTruthy()
    const issued: Array<{ kind: string; payload: object }> = []
    const deps = { key, test: {}, live: null } as TaxDeps
    const fake = () => ({
      issue: async (kind: string, payload: object, operationKey: string) => {
        issued.push({ kind, payload })
        const items = (payload as { items: { unit_price: string; quantity: number }[] }).items
        const total = items.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
        return {
          id: operationKey,
          livemode: true,
          status: "accepted" as const,
          full_number: kind === "credit_note" ? "BC01-2" : "B001-1",
          total: total.toFixed(2),
          issue_date: today,
          sunat: { code: "0", description: "Aceptado en el simulador.", simulated: false },
          void: null,
        }
      },
      fetch: async () => {
        throw new Error("No se esperaba consultar")
      },
      void: async () => {
        throw new Error("No se esperaba dar de baja")
      },
      pdf: async () => PDF,
      archive: async () => PDF,
      email: async () => {
        throw new Error("Una boleta anónima no tiene correo")
      },
    })
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    await expect(
      queueCorrection(db.ownerDb, storeId, order.id, { kind: "void", reason: "Devolución" }),
    ).rejects.toThrow("Corresponde una nota")
    const note = await queueCorrection(db.ownerDb, storeId, order.id, {
      kind: "credit_note",
      reason: "Devolución",
    })
    await expect(
      queueCorrection(db.ownerDb, storeId, order.id, { kind: "credit_note", reason: "Devolución" }),
    ).rejects.toThrow("Ya hay una corrección")
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    expect(issued[1]).toMatchObject({
      kind: "credit_note",
      payload: {
        series: "BC01",
        reason_code: "01",
        affected_document: { series: "B001", number: 1 },
      },
    })
    const rows = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, order.id))
    expect(rows.find((doc) => doc.id === id)).toMatchObject({ state: "voided" })
    expect(rows.find((doc) => doc.id === note)).toMatchObject({ state: "accepted", parentId: id })

    const another = await create({
      customerName: "Clienta con devolución parcial",
      lines: [{ variantId: ids.t38, quantity: 2 }],
    })
    await receipt(another.id, another.totalCents)
    await confirmAll(another.id)
    const original = await queueSale(db.ownerDb, storeId, another.id)
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    const part = {
      kind: "credit_note" as const,
      reason: "Devolución de un par",
      items: [{ index: 0, quantity: 1 }],
    }
    const partial = await queueCorrection(db.ownerDb, storeId, another.id, part)
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    const partialRows = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, another.id))
    expect(partialRows.find((doc) => doc.id === original)?.state).toBe("accepted")
    expect(partialRows.find((doc) => doc.id === partial)).toMatchObject({
      state: "accepted",
      adjustment: part.items,
      payload: { reason_code: "07" },
    })
    await expect(
      queueCorrection(db.ownerDb, storeId, another.id, {
        ...part,
        items: [{ index: 0, quantity: 2 }],
      }),
    ).rejects.toThrow("La cantidad supera")
  })
})
