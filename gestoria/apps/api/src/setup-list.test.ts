import { socialConnection, store, storeMember, storePaymentLink, storeSetup } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq } from "drizzle-orm"
import {
  type CryptoKey,
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWK,
  SignJWT,
} from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { configureChats } from "./onboarding.js"

/**
 * «Lo que falta» es una sola lista (ADR 0260): el menú y la Bandeja (`…/home`), Ajustes
 * (`…/settings/summary`) y «Lo que sabe» de Sofi (`…/sofi/sources`) dicen siempre lo mismo, y un paso
 * está listo solo mientras funciona.
 */
const ACCOUNT = "http://localhost:3004"
const storeId = "0d9a4c1e-5b1f-4a53-9c62-3a1d1f0c7b11"
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las respuestas de la API se miran campo por campo
type Json = any

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""

const call = async (method: string, path: string, body?: unknown) => {
  const response = await app.request(path, {
    method,
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : null) as Json }
}

/** Lo que falta en cada pantalla: si una dice otra cosa, la prueba falla aquí. */
async function missing(at = base): Promise<string[]> {
  const left = (steps: Json[]) =>
    steps.filter((s) => s.sells && s.state === "falta").map((s) => s.step as string)
  const summary = (await call("GET", `${at}/settings/summary`)).json
  const home = (await call("GET", `${at}/home`)).json
  const sources = (await call("GET", `${at}/sofi/sources`)).json
  const settings = left(summary.steps)
  expect(home.setup ? left(home.setup.steps) : []).toEqual(settings)
  expect(sources.missing.includes("payment")).toBe(settings.includes("payments"))
  expect(sources.missing.includes("catalog")).toBe(settings.includes("catalog"))
  expect(sources.missing.includes("delivery")).toBe(settings.includes("deliveries"))
  return settings
}

beforeAll(async () => {
  configureChats(true)
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  token = await new SignJWT({
    email: "rosa@example.test",
    emailVerified: true,
    name: "Rosa Quispe",
    image: null,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setSubject("u-rosa")
    .setIssuedAt()
    .setExpirationTime("10m")
    .sign(pair.privateKey as CryptoKey)
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: "http://localhost:3010",
  })
  await call("GET", "/api/yo")
  await db.ownerDb.insert(store).values({
    id: storeId,
    name: "Calzados Rosa",
    country: "PE",
    currency: "PEN",
    createdBy: "u-rosa",
  })
  await db.ownerDb.insert(storeMember).values({ storeId, userId: "u-rosa", role: "owner" })
}, 180_000)

afterAll(async () => {
  configureChats(false)
  await db?.stop()
})

describe("una sola lista de lo que falta", () => {
  it("una tienda nueva: las mismas cinco cosas en todas partes", async () => {
    expect(await missing()).toEqual(["catalog", "payments", "deliveries", "chats", "sofi"])
  })

  it("un producto cuenta si se puede vender: con stock, o por encargo sin él", async () => {
    const made = await call("POST", `${base}/products`, { name: "Torta", listPriceCents: 9000 })
    expect(await missing()).toContain("catalog")
    const id = made.json.product.id as string
    const order = await call("PATCH", `${base}/products/${id}`, {
      status: { kind: "made_to_order", days: 2 },
    })
    expect(order.status).toBe(200)
    expect(await missing()).not.toContain("catalog")
  })

  it("solo con efectivo, cobrar cuenta cuando algún lugar lo acepta", async () => {
    const cash = await call("POST", `${base}/payment-methods`, {
      kind: "cash",
      details: "",
      isActive: true,
    })
    expect(cash.status).toBe(201)
    // Sin ninguna entrega no hay dónde cobrarlo: Cobros dice «No se ofrece» y aquí falta.
    expect(await missing()).toEqual(["payments", "deliveries", "chats", "sofi"])
    const agency = await call("POST", `${base}/delivery-methods`, {
      name: "Agencia",
      type: "ParcelService",
      cost: "free",
      freight: "on_pickup",
    })
    expect(agency.status).toBe(201)
    // Por agencia nunca se paga al recibir: ese pedido no tiene cómo pagarse.
    expect(await missing()).toEqual(["payments", "chats", "sofi"])
    const pickup = await call("POST", `${base}/delivery-methods`, {
      name: "Recojo en tienda",
      type: "OnSitePickup",
      cost: "free",
      details: "Jr. Gamarra 650",
      acceptsPayOnDelivery: true,
    })
    expect(pickup.status).toBe(201)
    expect(await missing()).toEqual(["chats", "sofi"])
    // Sin el efectivo ya no hay con qué, aunque el recojo siga marcado.
    const id = cash.json.method.id as string
    await call("PATCH", `${base}/payment-methods/${id}`, { isActive: false })
    expect(await missing()).toEqual(["payments", "chats", "sofi"])
    // Un recojo que se guarda con «Efectivo» lo enciende: el mismo, no otro.
    const saved = await call("PATCH", `${base}/delivery-methods/${pickup.json.method.id}`, {
      ...pickup.json.method,
      version: pickup.json.method.updatedAt,
      doorMethod: "cash",
    })
    expect(saved.status).toBe(200)
    expect(await missing()).toEqual(["chats", "sofi"])
    const lists = (await call("GET", `${base}/payments-and-delivery`)).json
    expect(lists.payments).toHaveLength(1)
  })

  it("una pasarela en modo prueba no es una forma de cobrar", async () => {
    const cash = (await call("GET", `${base}/payments-and-delivery`)).json.payments[0].id
    await call("PATCH", `${base}/payment-methods/${cash}`, { isActive: false })
    await call("POST", `${base}/payment-methods`, {
      name: "Pago en línea",
      typeCode: "68",
      collection: "link",
    })
    await db.ownerDb.insert(storePaymentLink).values({
      storeId,
      provider: "mercadopago",
      accessTokenEnc: "cifrado",
      mode: "test",
      hint: "7777",
      connectedBy: "u-rosa",
    })
    expect(await missing()).toContain("payments")
    await db.ownerDb
      .update(storePaymentLink)
      .set({ mode: "live" })
      .where(eq(storePaymentLink.storeId, storeId))
    expect(await missing()).not.toContain("payments")
  })

  it("sirve cualquiera de los tres chats, y uno caído vuelve a faltar", async () => {
    await db.ownerDb.insert(socialConnection).values({
      storeId,
      channel: "instagram",
      accountId: "1789",
      appId: "app",
      displayName: "calzadosrosa",
      accessTokenEnc: "cifrado",
      connectedBy: "u-rosa",
    })
    expect(await missing()).toEqual(["sofi"])
    await db.ownerDb
      .update(socialConnection)
      .set({ lostAt: new Date(), lostReason: "app_removed" })
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, "instagram")))
    expect(await missing()).toEqual(["chats", "sofi"])
    const facts = (await call("GET", `${base}/home`)).json.setup.facts
    expect(facts).toMatchObject({ chats: false, lostChats: ["instagram"] })
    await db.ownerDb
      .update(socialConnection)
      .set({ lostAt: null, lostReason: null })
      .where(eq(socialConnection.storeId, storeId))
  })

  it("«No la uso» quita a Sofi de la cuenta; encendida, cuenta como lista", async () => {
    expect((await call("POST", `${base}/onboarding/skip`, { step: "sofi" })).status).toBe(200)
    expect(await missing()).toEqual([])
    expect((await call("GET", `${base}/home`)).json.setup).toBeNull()
    // Encenderla deja de valer como «No la uso»: si después la apaga, vuelve a faltar.
    const turn = (enabled: boolean) => call("PATCH", `${base}/sofi/status`, { enabled })
    expect((await turn(true)).status).toBe(200)
    expect(await missing()).toEqual([])
    await turn(false)
    expect(await missing()).toEqual(["sofi"])
    await turn(true)
    expect(await missing()).toEqual([])
  })

  it("una lista que ya estuvo completa vuelve si algo deja de funcionar", async () => {
    // Las tiendas de antes llevan anotado cuándo quedó lista: ya no la esconde para siempre.
    await db.ownerDb
      .update(storeSetup)
      .set({ finishedAt: new Date() })
      .where(eq(storeSetup.storeId, storeId))
    expect((await call("GET", `${base}/home`)).json.setup).toBeNull()
    await db.ownerDb
      .update(storePaymentLink)
      .set({ revokedAt: new Date() })
      .where(eq(storePaymentLink.storeId, storeId))
    expect(await missing()).toEqual(["payments"])
  })
})

describe("una tienda de servicios: la misma lista con su catálogo y su horario", () => {
  const salonId = "5b0c6a52-7d0e-4b57-9d0a-0f4c1b2e9a21"
  const salon = `/api/stores/${salonId}`

  it("el horario de atención reemplaza a las entregas y exige local con horario y alguien que atienda", async () => {
    await db.ownerDb.insert(store).values({
      id: salonId,
      name: "Salón Aura",
      country: "PE",
      currency: "PEN",
      sells: "services",
      createdBy: "u-rosa",
    })
    await db.ownerDb
      .insert(storeMember)
      .values({ storeId: salonId, userId: "u-rosa", role: "owner" })
    expect(await missing(salon)).toEqual(["catalog", "payments", "deliveries", "chats", "sofi"])

    // Un servicio cuenta sin stock ni variantes que armar.
    const made = await call("POST", `${salon}/services`, {
      name: "Corte",
      listPriceCents: 5000,
      durationMinutes: 45,
    })
    expect(made.status).toBe(201)
    expect(await missing(salon)).not.toContain("catalog")
    // Efectivo en el local alcanza para cobrar: no pide un lugar de entrega.
    const cash = await call("POST", `${salon}/payment-methods`, {
      kind: "cash",
      details: "",
      isActive: true,
    })
    expect(cash.status).toBe(201)
    expect(await missing(salon)).toEqual(["deliveries", "chats", "sofi"])

    // Solo el horario del local no basta: falta quién atiende.
    const hours = await call("PATCH", `${salon}/details`, {
      teamHours: { days: [1, 2, 3, 4, 5], from: "09:00", to: "18:00" },
    })
    expect(hours.status).toBe(200)
    expect(await missing(salon)).toContain("deliveries")
    expect((await call("GET", `${salon}/home`)).json.setup.facts).toMatchObject({
      sells: "services",
      schedule: "no_staff",
      productsWithStock: 1,
    })
    const staff = await call("PATCH", `${salon}/team/u-rosa/schedule`, {
      attends: true,
      workHours: [{ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }],
    })
    expect(staff.status).toBe(200)
    expect(await missing(salon)).toEqual(["chats", "sofi"])

    // Un servicio que ya no se vende deja de contar.
    await call("PATCH", `${salon}/services/${made.json.id}`, { onSale: false })
    expect(await missing(salon)).toContain("catalog")
  })
})
