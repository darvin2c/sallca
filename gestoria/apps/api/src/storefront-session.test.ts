/**
 * La compra que empieza en WhatsApp y sigue en la tienda (`storefront-session.ts`), contra una base
 * real y con Meta y el modelo controlados (nunca la red): el botón «Ver en la tienda» lleva un enlace
 * personal que vale una vez, el pedido es uno solo en los dos lados y la tienda no muestra nada de lo
 * hablado por WhatsApp.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  conversationTopic,
  promotion,
  promotionAd,
  promotionItem,
  saleOrder,
  store,
  storeAgent,
  storefrontCart,
  storefrontChat,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, desc, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { addressText, addressWithLocation, locationForOrderIn } from "./chat-location.js"
import { memoryBuckets } from "./files.js"
import { defaultLinkAdapters } from "./payment-link.js"
import type { ChatModel, ChatRequest, ToolCall } from "./sofi/model.js"
import { withoutPersonalLinks } from "./storefront-chat.js"
import type { WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const APP_SECRET = "secreto-de-la-app"
const WABA = "102290129340398"
const NUMBER = "106540352242922"
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const shop = "/public/stores/calzadosrosa"
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

/** Cada paso del modelo: una herramienta o lo que escribe. */
const steps: (string | { tool: string; args: Json })[] = []
const seen: ChatRequest[] = []
const model: ChatModel = {
  name: "gpt-6-luna",
  async complete(request) {
    seen.push(request)
    const step = steps.shift()
    if (!step) throw new Error("El modelo de prueba no tiene más respuestas")
    const usage = { input: 100, cached: 0, output: 10 }
    if (typeof step === "string") return { content: step, toolCalls: [], usage }
    const call = {
      id: randomUUID(),
      type: "function",
      function: { name: step.tool, arguments: JSON.stringify(step.args) },
    } as ToolCall
    return { content: null, toolCalls: [call], usage }
  },
}

/** Lo que se le mandó a Meta como mensaje. */
const sent: Json[] = []
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
let wamid = 0
const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const { pathname } = new URL(input instanceof Request ? input.url : input)
  if (pathname.endsWith("/app")) return json({ id: "800" })
  if (pathname.endsWith("/debug_token"))
    return json({
      data: {
        is_valid: true,
        type: "USER",
        expires_at: 0,
        scopes: ["whatsapp_business_messaging"],
      },
    })
  if (pathname.endsWith("/subscribed_apps")) return json({ success: true })
  if (pathname.endsWith(`/${NUMBER}`))
    return json({ id: NUMBER, display_phone_number: "+51 987 000 111", verified_name: "Rosa" })
  const body = JSON.parse(String(init.body)) as Json
  if (body.status === "read") return json({ success: true })
  sent.push(body)
  return json({ messages: [{ id: `wamid.salio${++wamid}` }] })
}) as typeof fetch

const background: Promise<void>[] = []
const settle = async () => {
  while (background.length) await Promise.all(background.splice(0))
}

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""
let productId = ""
let black = ""
let white = ""
let deliveryMethodId = ""
let paymentMethodId = ""

async function call(method: string, path: string, body?: unknown, bearer = token) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

/** La clienta escribe por WhatsApp. */
async function says(phone: string, text: string, extra: Json = {}) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: WABA,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "51987000111", phone_number_id: NUMBER },
              contacts: [{ profile: { name: "Valeria Núñez" }, wa_id: phone }],
              messages: [
                {
                  from: phone,
                  id: `wamid.${randomUUID()}`,
                  timestamp: `${Math.floor(Date.now() / 1000)}`,
                  type: "text",
                  text: { body: text },
                  ...extra,
                },
              ],
            },
          },
        ],
      },
    ],
  })
  const signature = `sha256=${createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex")}`
  const response = await app.request(`${SERVER}/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body,
  })
  expect(response.status).toBe(200)
  await settle()
}

const chatOf = async (phone: string) =>
  (
    await db.ownerDb
      .select()
      .from(conversation)
      .where(and(eq(conversation.storeId, storeId), sql`external_thread_id like ${`%${phone}`}`))
  )[0]!

const lastMessage = async (conversationId: string, author: "customer" | "sofi") =>
  (
    await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.conversationId, conversationId),
          eq(conversationMessage.author, author),
        ),
      )
      .orderBy(desc(conversationMessage.seq))
      .limit(1)
  )[0]!

const buttonOf = (message: Json | undefined) =>
  message?.interactive?.action?.parameters as { display_text: string; url: string } | undefined

/** Sofi habla de la zapatilla y la clienta recibe el botón. Devuelve su enlace. */
async function asksForShoe(phone: string, text = "¿Tienes zapatillas?") {
  sent.length = 0
  steps.push({ tool: "search_products", args: { text: "zapatilla" } })
  steps.push("La Zapatilla urbana la tengo en negra y en blanca.")
  await says(phone, text)
  const button = buttonOf(sent[0])
  expect(button, JSON.stringify(sent)).toBeDefined()
  return button!
}

const tokenOf = (url: string) => url.split("#")[1]!
async function opens(url: string, cart?: { id: string; key: string }) {
  const { status, json: data } = await call(
    "POST",
    `${shop}/chat/sessions`,
    { token: tokenOf(url), cart },
    "",
  )
  return { status, session: data.session as string, data }
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const buckets = memoryBuckets()
  const whatsapp: WhatsAppDeps = {
    attachments: buckets.attachments,
    app: { appId: "800", appSecret: APP_SECRET, graphVersion: "v25.0" },
    verifyToken: "token",
    secretsKey: randomBytes(32),
    fetch: fakeFetch,
    track: (work) => {
      background.push(work)
    },
  }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: buckets.store,
    attachments: buckets.attachments,
    model,
    whatsapp,
    link: { adapters: defaultLinkAdapters(), secretsKey: randomBytes(32), apiURL: SERVER },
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
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values({ storeId, userId: "u-rosa", role: "owner" })
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  const connected = await call("POST", `${base}/whatsapp`, {
    phoneNumberId: NUMBER,
    wabaId: WABA,
    accessToken: "EAA-clave-de-prueba-1234567890",
  })
  expect(connected.status, JSON.stringify(connected.json)).toBe(200)
  const method = async (path: string, body: Json) =>
    (await call("POST", `${base}/${path}`, body)).json.method.id as string
  paymentMethodId = await method("payment-methods", {
    name: "Yape",
    typeCode: "68",
    collection: "proof",
    details: "Yape al 987 654 321, a nombre de Rosa Quispe",
  })
  deliveryMethodId = await method("delivery-methods", {
    name: "Reparto",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1000,
  })
  const made = await call("POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [{ name: "Color", values: ["Negra", "Blanca"] }],
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  productId = made.json.product.id
  const detail = await call("GET", `${base}/products/${productId}`)
  const variantOf = (color: string) =>
    (detail.json.product.variants as Json[]).find((v) => JSON.stringify(v).includes(color))!
      .id as string
  black = variantOf("Negra")
  white = variantOf("Blanca")
  for (const id of [black, white])
    await call("POST", `${base}/variants/${id}/movements`, { kind: "entry", quantity: 9 })
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

beforeEach(() => {
  steps.length = 0
  sent.length = 0
  seen.length = 0
})

describe("«Ver en la tienda», en el mensaje de Sofi", () => {
  it("lleva al producto del que habla, con un enlace que no queda escrito en ningún lado", async () => {
    const button = await asksForShoe("51900000011")
    expect(button.display_text).toBe("Ver en la tienda")
    expect(button.url).toMatch(
      /^https:\/\/calzadosrosa\.gestoria24\.com\/[a-z0-9-]+#[A-Za-z0-9_-]{43}$/,
    )
    expect(sent[0]!.interactive.body.text).toBe(
      "La Zapatilla urbana la tengo en negra y en blanca.",
    )
    const chat = await chatOf("51900000011")
    const message = await lastMessage(chat.id, "sofi")
    expect(message.detail.storeLink).toEqual({ productId })
    expect(JSON.stringify(message)).not.toContain(tokenOf(button.url))
    const [row] = await db.ownerDb
      .select()
      .from(storefrontChat)
      .where(eq(storefrontChat.conversationId, chat.id))
    expect(row).toMatchObject({ orderId: null, redeemedAt: null })
    expect(JSON.stringify(row)).not.toContain(tokenOf(button.url))
  })

  it("un mensaje que no habla de ningún producto sale como texto", async () => {
    steps.push("Atendemos de lunes a sábado.")
    await says("51900000012", "¿A qué hora abren?")
    expect(sent[0]).toMatchObject({ type: "text" })
  })

  it("si lo arma otro programa con el rol de la aplicación, la base no lo deja sin pedido", async () => {
    await asksForShoe("51900000013")
    const chat = await chatOf("51900000013")
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.execute(sql`insert into storefront_chat (store_id, conversation_id, token_hash)
          values (${storeId}, ${chat.id}, ${"a".repeat(64)})`),
      ),
    ).rejects.toThrow()
  })
})

describe("abrir la tienda desde WhatsApp", () => {
  it("el pedido es uno solo: lo que puso Sofi y lo que ya había elegido en este navegador", async () => {
    const phone = "51900000021"
    await asksForShoe(phone)
    const chat = await chatOf(phone)
    // Sofi la pone en su pedido con su herramienta, y el botón abre lo que lleva.
    steps.push({ tool: "add_to_cart", args: { variant_id: black, quantity: 1 } })
    steps.push("Listo, la negra ya está en tu pedido.")
    sent.length = 0
    await says(phone, "Quiero la negra")
    const added = (await lastMessage(chat.id, "sofi")).detail
    expect(added.tools).toEqual([{ name: "add_to_cart", ok: true }])
    const { url } = buttonOf(sent[0])!
    expect(url).toMatch(/^https:\/\/calzadosrosa\.gestoria24\.com\/\?cart=1#/)
    const web = await call("POST", `${shop}/carts`, {
      lines: [
        { variantId: black, quantity: 1 },
        { variantId: white, quantity: 2 },
      ],
    })
    const held = { id: web.json.cart.id as string, key: web.json.key as string }
    const { status, session } = await opens(url, held)
    expect(status).toBe(200)

    const mine = await call("GET", `${shop}/carts/chat`, undefined, session)
    expect(mine.status, JSON.stringify(mine.json)).toBe(200)
    // Lo mismo elegido en los dos lados no se compra dos veces.
    expect(mine.json.cart.lines.map((l: Json) => [l.variantId, l.quantity])).toEqual([
      [black, 1],
      [white, 2],
    ])
    expect(mine.json.cart.person).toEqual({ name: "Valeria Núñez", phone: "+51900000021" })
    const [old] = await db.ownerDb
      .select()
      .from(storefrontCart)
      .where(eq(storefrontCart.id, held.id))
    expect(old!.lines).toEqual([])

    // Lo que cambia en la tienda es lo que Sofi ve después, también su entrega.
    await call(
      "PUT",
      `${shop}/carts/chat/lines`,
      { version: mine.json.cart.version, lines: [{ variantId: white, quantity: 1 }] },
      session,
    )
    const saved = await call(
      "PUT",
      `${shop}/carts/chat/delivery`,
      {
        version: mine.json.cart.version + 1,
        deliveryMethodId,
        address: "Av. Larco 100",
        customerName: "Valeria Núñez",
        customerPhone: "900000021",
      },
      session,
    )
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    steps.push("Sí, te la mando a la dirección que pusiste.")
    await says(phone, "¿Me lo mandas?")
    const facts = JSON.stringify(seen.at(-1)!.messages)
    expect(facts).toContain("1 × Zapatilla urbana Blanca")
    expect(facts).not.toContain("Zapatilla urbana Negra (variant_id")
    expect(facts).toContain("YA ESCRIBIÓ SU ENTREGA EN LA TIENDA")
    expect(facts).toContain("Av. Larco 100")

    // Pide en la tienda: el pedido es de esa misma conversación.
    const ordered = await call(
      "POST",
      `${shop}/carts/chat/orders`,
      { version: saved.json.cart.version, paymentMethodId },
      session,
    )
    expect(ordered.status, JSON.stringify(ordered.json)).toBe(201)
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.id, ordered.json.cart.order.id))
    expect(order!.conversationId).toBe(chat.id)
    expect(ordered.json.cart.order.url).toContain("/order/")
  })

  it("vale una vez; al usarlo, los otros que no abrió dejan de valer", async () => {
    const phone = "51900000022"
    const first = await asksForShoe(phone)
    const second = await asksForShoe(phone, "Pásame otra vez el link")
    // Uno nuevo no vence al anterior: puede tocar el primero de los dos productos.
    expect((await opens(first.url)).status).toBe(200)
    expect((await opens(first.url)).status).toBe(410)
    expect((await opens(second.url)).status).toBe(410)
  })

  it("la tienda solo muestra lo hablado en la web, aunque pida la conversación completa", async () => {
    const phone = "51900000023"
    const { url } = await asksForShoe(phone)
    const { session } = await opens(url)
    const before = await call("GET", `${shop}/chat/history`, undefined, session)
    expect(before.json).toMatchObject({ full: false, messages: [] })
    steps.push("Calza normal.")
    const said = await call(
      "POST",
      `${shop}/chat/messages`,
      { id: randomUUID(), text: "¿Calza grande?" },
      session,
    )
    expect(said.json.messages.map((m: Json) => m.text)).toEqual(["¿Calza grande?", "Calza normal."])
    expect(JSON.stringify(said.json)).not.toContain("¿Tienes zapatillas?")
    const back = await call("POST", `${shop}/chat/whatsapp`, {}, session)
    expect(back.json.url).toBe("https://wa.me/51987000111")
  })

  it("sin una sesión que valga no hay pedido, y la de otra tienda tampoco sirve", async () => {
    const { url } = await asksForShoe("51900000024")
    const { session } = await opens(url)
    expect((await call("GET", `${shop}/carts/chat`, undefined, "x".repeat(43))).status).toBe(401)
    expect((await call("GET", `${shop}/carts/chat`, undefined, "")).status).toBe(401)
    expect(
      (await call("GET", "/public/stores/otratienda/carts/chat", undefined, session)).status,
    ).toBe(401)
    await db.ownerDb.execute(sql`update storefront_chat
      set session_expires_at = now() where session_hash is not null`)
    expect((await call("GET", `${shop}/carts/chat`, undefined, session)).status).toBe(401)
  })
})

describe("el enlace lo abrió otra persona", () => {
  const webCart = async (lines: { variantId: string; quantity: number }[]) => {
    const { json: made } = await call("POST", `${shop}/carts`, { lines })
    return { id: made.cart.id as string, key: made.key as string }
  }
  const linesOf = async (id: string, key: string) =>
    (await call("GET", `${shop}/carts/${id}`, undefined, key)).json.cart.lines.map((l: Json) => [
      l.variantId,
      l.quantity,
    ])

  it("Sofi no lee en la tienda lo hablado por WhatsApp; por WhatsApp lo lee todo", async () => {
    const phone = "51900000041"
    const { url } = await asksForShoe(phone)
    const { session } = await opens(url)
    seen.length = 0
    steps.push({ tool: "search_history", args: { query: "zapatillas" } })
    steps.push("Eso lo siguen por WhatsApp.")
    await call(
      "POST",
      `${shop}/chat/messages`,
      { id: randomUUID(), text: "¿Qué te pregunté antes?" },
      session,
    )
    const inStore = JSON.stringify(seen.at(-1)!.messages)
    expect(inStore).toContain("¿Qué te pregunté antes?")
    expect(inStore).toContain("ABRIÓ LA TIENDA DESDE UN MENSAJE DE WHATSAPP")
    expect(inStore).toContain("En la tienda no se ve lo de WhatsApp")
    expect(inStore).not.toContain("¿Tienes zapatillas?")
    expect(inStore).not.toContain("la tengo en negra y en blanca")

    steps.push("Sí, sigo aquí.")
    await says(phone, "¿Sigues ahí?")
    const inWhatsapp = JSON.stringify(seen.at(-1)!.messages)
    expect(inWhatsapp).toContain("¿Tienes zapatillas?")
    expect(inWhatsapp).toContain("¿Qué te pregunté antes?")
    expect(inWhatsapp).not.toContain("ABRIÓ LA TIENDA DESDE UN MENSAJE DE WHATSAPP")
  })

  it("«No soy yo» cierra la sesión y cada uno se queda con lo suyo", async () => {
    const phone = "51900000042"
    await asksForShoe(phone)
    steps.push({ tool: "add_to_cart", args: { variant_id: black, quantity: 1 } })
    steps.push("Listo, la negra ya está en tu pedido.")
    sent.length = 0
    await says(phone, "Quiero la negra")
    const held = await webCart([
      { variantId: black, quantity: 3 },
      { variantId: white, quantity: 2 },
    ])
    const { session } = await opens(buttonOf(sent[0])!.url, held)
    expect(await linesOf("chat", session)).toEqual([
      [black, 3],
      [white, 2],
    ])
    expect(await linesOf(held.id, held.key)).toEqual([])
    const left = await call("POST", `${shop}/chat/leave`, { cart: held }, session)
    expect(left.status).toBe(200)
    expect((await call("GET", `${shop}/carts/chat`, undefined, session)).status).toBe(401)
    expect(await linesOf(held.id, held.key)).toEqual([
      [black, 2],
      [white, 2],
    ])
    const chat = await chatOf(phone)
    const [own] = await db.ownerDb
      .select()
      .from(storefrontCart)
      .where(eq(storefrontCart.conversationId, chat.id))
    expect(own!.lines).toEqual([{ variantId: black, quantity: 1 }])
    // Otra vez, o con una que no existe, no rompe ni cambia nada.
    expect((await call("POST", `${shop}/chat/leave`, { cart: held }, session)).status).toBe(200)
    expect((await call("POST", `${shop}/chat/leave`, {}, "")).status).toBe(200)
  })

  it("con un pedido por pagar no arma otro encima: lo del navegador espera en su carrito", async () => {
    const phone = "51900000043"
    const first = await asksForShoe(phone)
    const mine = await opens(first.url, await webCart([{ variantId: black, quantity: 1 }]))
    const cart = await call("GET", `${shop}/carts/chat`, undefined, mine.session)
    const saved = await call(
      "PUT",
      `${shop}/carts/chat/delivery`,
      {
        version: cart.json.cart.version,
        deliveryMethodId,
        address: "Av. Larco 100",
        customerName: "Valeria Núñez",
        customerPhone: "900000043",
      },
      mine.session,
    )
    const ordered = await call(
      "POST",
      `${shop}/carts/chat/orders`,
      { version: saved.json.cart.version, paymentMethodId },
      mine.session,
    )
    expect(ordered.status, JSON.stringify(ordered.json)).toBe(201)
    const { url } = await asksForShoe(phone, "Pásame otra vez el link")
    const held = await webCart([{ variantId: white, quantity: 2 }])
    const again = await opens(url, held)
    const view = await call("GET", `${shop}/carts/chat`, undefined, again.session)
    expect(view.json.cart.order.id).toBe(ordered.json.cart.order.id)
    expect(await linesOf(held.id, held.key)).toEqual([[white, 2]])
    const chat = await chatOf(phone)
    const carts = await db.ownerDb
      .select({ id: storefrontCart.id })
      .from(storefrontCart)
      .where(eq(storefrontCart.conversationId, chat.id))
    expect(carts).toHaveLength(1)
  })

  it("un texto que se registra no repite la clave del enlace", () => {
    const url = `https://calzadosrosa.gestoria24.com/zapatilla#${"k".repeat(43)}`
    expect(withoutPersonalLinks(`Invalid url: ${url}.`)).toBe("Invalid url: (tu enlace personal).")
  })
})

/**
 * Una sola dirección entre WhatsApp y la tienda en línea (ADR 0266): vale lo último que dio, el
 * pedido lleva su punto y la tienda en línea nunca muestra dónde queda lo que mandó por WhatsApp.
 */
describe("una sola dirección", () => {
  const SURCO = { latitude: -12.1308, longitude: -76.9925 }
  const SURCO_2 = { latitude: -12.1351, longitude: -76.9902 }
  const VILLA = { latitude: -12.2128, longitude: -76.9365 }
  const linkOf = (p: { latitude: number; longitude: number }) =>
    `https://www.google.com/maps?q=${p.latitude.toFixed(6)},${p.longitude.toFixed(6)}`
  let zoned = ""

  beforeAll(async () => {
    zoned = (
      await call("POST", `${base}/delivery-methods`, {
        name: "Reparto por distrito",
        type: "DeliveryModeOwnFleet",
        cost: "by_zone",
        zones: [
          { name: "Media", priceCents: 1200, districts: ["150140"] },
          { name: "Lejos", priceCents: 1500, districts: ["150142"] },
        ],
      })
    ).json.method.id
  })

  const sendsLocation = async (phone: string, location: typeof SURCO) => {
    steps.push("Gracias por tu ubicación.")
    await says(phone, "", { type: "location", location })
    steps.length = 0
  }
  /** Entra a la tienda desde su chat, con la zapatilla negra en el pedido. */
  async function inShop(phone: string, before?: () => Promise<void>) {
    const { url } = await asksForShoe(phone)
    await before?.()
    const web = await call("POST", `${shop}/carts`, { lines: [{ variantId: black, quantity: 1 }] })
    const { session } = await opens(url, { id: web.json.cart.id, key: web.json.key })
    const view = async () => (await call("GET", `${shop}/carts/chat`, undefined, session)).json.cart
    const deliver = async (body: Json) =>
      call(
        "PUT",
        `${shop}/carts/chat/delivery`,
        {
          version: (await view()).version,
          deliveryMethodId: zoned,
          address: "Av. Caminos del Inca 1250",
          customerName: "Valeria Núñez",
          customerPhone: phone,
          ...body,
        },
        session,
      )
    const order = async () => {
      const placed = await call(
        "POST",
        `${shop}/carts/chat/orders`,
        { version: (await view()).version, paymentMethodId },
        session,
      )
      expect(placed.status, JSON.stringify(placed.json)).toBe(201)
      return orderRow(placed.json.cart.order.id)
    }
    return { session, view, deliver, order }
  }
  const orderRow = async (id: string) =>
    (await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, id)))[0]!
  const topicsOf = async (orderId: string) =>
    db.ownerDb.select().from(conversationTopic).where(eq(conversationTopic.orderId, orderId))
  const threadOf = async (conversationId: string) =>
    (await call("GET", `${base}/conversations/${conversationId}`)).json.conversation as Json

  it("la que mandó por WhatsApp sirve en la tienda: su distrito, su precio y, en el pedido, su punto", async () => {
    const phone = "51900000071"
    const { view, deliver, order, session } = await inShop(phone, () => sendsLocation(phone, SURCO))
    const cart = await view()
    expect(cart.chatPlace).toMatchObject({
      district: { code: "150140", name: "Santiago de Surco" },
      zones: { [zoned]: "Media" },
      used: false,
    })
    // Su enlace lo podría abrir otra persona: ni el punto ni el enlace del mapa llegan a la página.
    const hidden = /12\.13|76\.99|google\.com\/maps/
    expect(JSON.stringify(cart)).not.toMatch(hidden)

    // El distrito y la zona los pone el servidor aunque la página mande otros.
    const saved = await deliver({ chatPlace: cart.chatPlace.id, district: "150142", zone: "Lejos" })
    expect(saved.status, JSON.stringify(saved.json)).toBe(200)
    expect(saved.json.cart).toMatchObject({
      delivery: { district: "150140", zone: "Media", point: null },
      quote: { deliveryCents: 1200 },
      chatPlace: { used: true },
      problem: null,
    })
    expect(JSON.stringify(saved.json)).not.toMatch(hidden)
    // «Lo que hay ahí» tampoco la revela.
    const start = await call("POST", `${shop}/carts/chat/places`, { start: null }, session)
    expect(JSON.stringify(start.json)).not.toMatch(hidden)

    const row = await order()
    expect(row.address).toBe(`Av. Caminos del Inca 1250, Santiago de Surco · ${linkOf(SURCO)}`)
    // La Bandeja dice en qué pedido quedó esa ubicación.
    const chat = await threadOf(row.conversationId!)
    const sentHere = (chat.messages as Json[]).find((m) => m.whatsapp?.kind === "location")!
    expect(sentHere.orders).toEqual([row.id])
  })

  it("la Bandeja dice cuál ubicación se usará y cuál ya no", async () => {
    const phone = "51900000079"
    const { deliver } = await inShop(phone, () => sendsLocation(phone, SURCO))
    const chat = await chatOf(phone)
    const uses = async () =>
      ((await threadOf(chat.id)).messages as Json[])
        .filter((m) => m.whatsapp?.kind === "location")
        .map((m) => m.locationUse)
    expect(await uses()).toEqual([{ district: "Santiago de Surco" }])
    await sendsLocation(phone, VILLA)
    expect(await uses()).toEqual(["replaced", { district: "Villa El Salvador" }])
    // En la tienda tocó «Cambiar» y escribió otra dirección, sin punto: Sofi no le suma la del chat.
    const other = await deliver({ address: "Jr. Gamarra 650", district: "150140" })
    expect(other.status, JSON.stringify(other.json)).toBe(200)
    const link = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      locationForOrderIn(tx, storeId, chat.id, "Jr. Gamarra 650, Surco", new Date()),
    )
    expect(link).toBeNull()
    // Tampoco si el pedido se anota con otra dirección: la ubicación del chat ya quedó atrás.
    const reworded = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      locationForOrderIn(tx, storeId, chat.id, "Gamarra cuadra 6, La Victoria", new Date()),
    )
    expect(reworded).toBeNull()
  })

  it("si primero guardó su entrega en la tienda y después manda su ubicación, la tienda se la ofrece", async () => {
    const phone = "51900000080"
    const { view, deliver } = await inShop(phone)
    expect((await deliver({ district: "150140" })).status).toBe(200)
    await sendsLocation(phone, VILLA)
    const now = await view()
    expect(now).toMatchObject({
      delivery: { address: "", district: null },
      chatPlace: { another: true, used: false, zones: { [zoned]: "Lejos" } },
    })
    const saved = await deliver({ chatPlace: now.chatPlace.id, address: "Mz. B Lt. 12" })
    expect(saved.json.cart).toMatchObject({ quote: { deliveryCents: 1500 }, problem: null })
  })

  it("si manda otra antes de pedir, vale la última: se pide otra vez la calle y sin eso no se pide", async () => {
    const phone = "51900000072"
    const { view, deliver, order, session } = await inShop(phone, () => sendsLocation(phone, SURCO))
    const first = (await view()).chatPlace.id
    expect((await deliver({ chatPlace: first })).status).toBe(200)
    await sendsLocation(phone, VILLA)
    const now = await view()
    expect(now).toMatchObject({
      delivery: { address: "", district: null, customerName: "Valeria Núñez" },
      chatPlace: { another: true, used: false, zones: { [zoned]: "Lejos" } },
      problem: "Mandaste otra ubicación por WhatsApp: escribe tu calle y número.",
      quote: null,
    })
    const early = await call(
      "POST",
      `${shop}/carts/chat/orders`,
      { version: now.version, paymentMethodId },
      session,
    )
    expect(early.status).toBe(409)
    // La que tenía a la vista antes ya no vale.
    expect((await deliver({ chatPlace: first })).status).toBe(409)
    const saved = await deliver({ chatPlace: now.chatPlace.id, address: "Mz. B Lt. 12" })
    expect(saved.json.cart.quote.deliveryCents).toBe(1500)
    expect((await order()).address).toBe(`Mz. B Lt. 12, Villa El Salvador · ${linkOf(VILLA)}`)
  })

  it("con el punto que marcó en la tienda, el distrito y el precio son los del punto", async () => {
    const { deliver, order } = await inShop("51900000073")
    const saved = await deliver({
      point: [VILLA.longitude, VILLA.latitude],
      district: "150140",
      address: "Mz. B Lt. 12",
    })
    expect(saved.json.cart).toMatchObject({
      delivery: { district: "150142", zone: "Lejos" },
      quote: { deliveryCents: 1500 },
    })
    expect((await order()).address).toBe(`Mz. B Lt. 12, Villa El Salvador · ${linkOf(VILLA)}`)
  })

  it("donde la tienda no llega se dice, y sin punto se compra igual que siempre", async () => {
    const { deliver, order } = await inShop("51900000074")
    const far = await deliver({ point: [-77.0297, -12.1211] })
    expect(far.status).toBe(400)
    expect(far.json.error.message).toContain("Miraflores")
    expect((await deliver({ district: "150140" })).status).toBe(200)
    expect((await order()).address).toBe("Av. Caminos del Inca 1250, Santiago de Surco")
  })

  it("el punto de la tienda vale si el pedido lo anota Sofi con esa dirección", async () => {
    const phone = "51900000075"
    const { deliver } = await inShop(phone)
    await deliver({ point: [SURCO.longitude, SURCO.latitude] })
    const chat = await chatOf(phone)
    const at = (address: string) =>
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        locationForOrderIn(tx, storeId, chat.id, address, new Date()),
      )
    expect(await at("Av. Caminos del Inca 1250, Santiago de Surco")).toEqual({
      messageId: null,
      link: linkOf(SURCO),
    })
    expect((await at("Avenida Caminos del Inca 1250"))?.link).toBe(linkOf(SURCO))
    expect(await at("Jr. Gamarra 650, La Victoria")).toBeNull()
    expect(await at("Av. Caminos del Inca 12505")).toBeNull()
    // Y si después manda otra por WhatsApp, vale esa y Sofi ya no lee la dirección vieja.
    await sendsLocation(phone, VILLA)
    expect((await at("Av. Caminos del Inca 1250"))?.link).toBe(linkOf(VILLA))
    steps.push("¿Cuál es tu calle y número?")
    await says(phone, "Mejor envíalo ahí")
    expect(JSON.stringify(seen.at(-1)!.messages)).not.toContain("Caminos del Inca 1250")
  })

  it("con el pedido anotado: de la misma zona se cambia sola; de otra, decide quien atiende", async () => {
    const phone = "51900000076"
    const { view, deliver, order } = await inShop(phone, () => sendsLocation(phone, SURCO))
    await deliver({ chatPlace: (await view()).chatPlace.id })
    const { id, code } = await order()

    await sendsLocation(phone, SURCO_2)
    expect((await orderRow(id)).address).toBe(
      `Av. Caminos del Inca 1250, Santiago de Surco · ${linkOf(SURCO_2)}`,
    )
    expect(await topicsOf(id)).toEqual([])

    await sendsLocation(phone, VILLA)
    expect((await orderRow(id)).address).toContain(linkOf(SURCO_2))
    const text = `${code} va a Santiago de Surco y esta ubicación es de Villa El Salvador: el envío pasa de S/ 12 a S/ 15.`
    const [topic, ...more] = await topicsOf(id)
    expect(more).toEqual([])
    expect(topic!.reason.replaceAll("\u00a0", " ")).toBe(`Cambio de dirección: ${text}`)
    const detail = async () => (await call("GET", `${base}/orders/${id}`)).json.order as Json
    expect((await detail()).addressChange).toMatchObject({
      topicId: topic!.id,
      link: linkOf(VILLA),
    })
    // Bajo cada ubicación: la primera la reemplazó la segunda; la que falta decidir no promete nada.
    const chat = await chatOf(phone)
    const strips = async () =>
      ((await threadOf(chat.id)).messages as Json[])
        .filter((m) => m.whatsapp?.kind === "location")
        .map((m) => m.locationUse ?? m.orders?.[0])
    expect(await strips()).toEqual(["replaced", id, undefined])
    // Otra más de esa zona no suma otro aviso.
    const last = { ...VILLA, latitude: -12.2131 }
    await sendsLocation(phone, last)
    expect(await topicsOf(id)).toHaveLength(1)

    // Quien atiende cambia la dirección: el aviso se cierra solo.
    const now = await detail()
    const change = async (zone: string, address: string) => {
      const changed = await call("POST", `${base}/orders/${id}/change`, {
        lines: now.lines.map((l: Json) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          unitCents: null,
          gift: false,
        })),
        deliveryMethodId: zoned,
        zone,
        address,
        deliverOn: null,
        notify: false,
      })
      expect(changed.status, JSON.stringify(changed.json)).toBe(200)
    }
    // Sumarle el departamento a la misma dirección no decide nada: el aviso sigue.
    await change(
      "Media",
      `Av. Caminos del Inca 1250, Santiago de Surco, dpto 3 · ${linkOf(SURCO_2)}`,
    )
    expect((await topicsOf(id))[0]!.closedAt).toBeNull()
    await change("Lejos", `Mz. B Lt. 12 · ${linkOf(last)}`)
    expect((await topicsOf(id))[0]).toMatchObject({
      closedBy: "u-rosa",
      resolution: "Se cambió la dirección del pedido.",
    })
    expect((await detail()).addressChange).toBeNull()
    expect(await strips()).toEqual(["replaced", "replaced", "replaced", id])
  })

  it("un punto que puso el equipo no se toca, y con el pedido en camino no hay nada que decidir", async () => {
    const phone = "51900000077"
    const { deliver, order } = await inShop(phone)
    await deliver({ point: [SURCO.longitude, SURCO.latitude] })
    const { id } = await order()
    const team = `Av. Caminos del Inca 1250 · ${linkOf(SURCO_2)}`
    await db.ownerDb.update(saleOrder).set({ address: team }).where(eq(saleOrder.id, id))
    await sendsLocation(phone, VILLA)
    expect((await orderRow(id)).address).toBe(team)
    expect(await topicsOf(id)).toEqual([])

    const other = "51900000078"
    const hers = await inShop(other)
    await hers.deliver({ point: [SURCO.longitude, SURCO.latitude] })
    const placed = await hers.order()
    await sendsLocation(other, VILLA)
    const chat = await chatOf(other)
    expect((await threadOf(chat.id)).topics).toHaveLength(1)
    // La fila de la Bandeja cuenta lo mismo que muestra el chat.
    const marks = async () =>
      ((await call("GET", `${base}/inbox`)).json.chats.find((c: Json) => c.id === chat.id) as Json)
        .marks
    const waiting = await marks()
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "on_the_way" })
      .where(eq(saleOrder.id, placed.id))
    expect((await threadOf(chat.id)).topics).toHaveLength(0)
    expect(await marks()).toBe(waiting - 1)
  })

  it("quien atiende deja la dirección como está: el pedido no cambia y la ubicación dice que no se usó", async () => {
    const phone = "51900000081"
    const { view, deliver, order } = await inShop(phone, () => sendsLocation(phone, SURCO))
    await deliver({ chatPlace: (await view()).chatPlace.id })
    const { id, address } = await order()
    await sendsLocation(phone, VILLA)
    const [topic] = await topicsOf(id)
    const kept = await call("POST", `${base}/topics/${topic!.id}/close`, {
      resolution: "Se dejó la dirección como estaba.",
    })
    expect(kept.status, JSON.stringify(kept.json)).toBe(200)
    expect((await orderRow(id)).address).toBe(address)
    const chat = await chatOf(phone)
    const strips = ((await threadOf(chat.id)).messages as Json[])
      .filter((m) => m.whatsapp?.kind === "location")
      .map((m) => m.locationUse ?? m.orders?.[0])
    expect(strips).toEqual([id, "declined"])
  })

  it("al anotarlo desde el chat vale la dirección que quedó en «Vender», aunque no lleve punto", async () => {
    const phone = "51900000082"
    steps.push("¡Hola!")
    await says(phone, "Hola")
    await sendsLocation(phone, SURCO)
    const chat = await chatOf(phone)
    const taken = async (more: Json) => {
      const made = await call("POST", `${base}/orders`, {
        customerName: "Valeria Núñez",
        channel: "whatsapp",
        address: "Jr. Gamarra 650, La Victoria",
        deliveryMethodId: zoned,
        zone: "Media",
        paymentMethodId,
        lines: [{ variantId: black, quantity: 1 }],
        conversationId: chat.id,
        ...more,
      })
      expect(made.status, JSON.stringify(made.json)).toBe(201)
      return (await orderRow(made.json.order.id)).address
    }
    expect(await taken({ locationShown: true })).toBe("Jr. Gamarra 650, La Victoria")
  })

  it("una dirección larga se corta antes que el punto: la base guarda hasta 300", () => {
    const full = addressWithLocation("Av. ".padEnd(300, "x"), linkOf(SURCO))!
    expect(full).toHaveLength(300)
    expect(full.endsWith(` · ${linkOf(SURCO)}`)).toBe(true)
    expect(addressText(full)).not.toContain("http")
  })
})

describe("llega desde un anuncio", () => {
  it("el de un solo producto ya dice cuál es; el de varios no se adivina", async () => {
    const other = await call("POST", `${base}/products`, { name: "Sandalia", listPriceCents: 7000 })
    const otherId = other.json.product.id as string
    const ad = async (name: string, adId: string, products: string[], days: number) => {
      const [made] = await db.ownerDb
        .insert(promotion)
        .values({
          storeId,
          name,
          kind: "percent",
          value: 10,
          startsAt: new Date(Date.now() + days * 86_400_000),
          endsAt: new Date(Date.now() + (days + 1) * 86_400_000),
          createdBy: "u-rosa",
        })
        .returning()
      for (const id of products)
        await db.ownerDb
          .insert(promotionItem)
          .values({ storeId, promotionId: made!.id, productId: id })
      await db.ownerDb.insert(promotionAd).values({
        storeId,
        promotionId: made!.id,
        adAccountId: "act_1",
        adId,
        objective: "messages",
        budgetCents: 5000,
        currency: "PEN",
        startsAt: new Date(),
        endsAt: new Date(Date.now() + 86_400_000),
        audience: {},
        createdBy: "u-rosa",
      } as typeof promotionAd.$inferInsert)
    }
    await ad("Una", "120200000001", [productId], 0)
    // Un producto no está en dos promociones a la vez.
    await ad("Varias", "120200000002", [productId, otherId], 5)
    const referral = (id: string) => ({ referral: { source_type: "ad", source_id: id } })
    steps.push("¡Hola!", "¡Hola!", "¡Hola!")
    await says("51900000031", "Hola, quiero más información", referral("120200000001"))
    await says("51900000032", "Hola, quiero más información", referral("120200000002"))
    await says("51900000033", "Hola, quiero más información", referral("999"))
    const arrived = async (phone: string) =>
      (await lastMessage((await chatOf(phone)).id, "customer")).detail.productId
    expect(await arrived("51900000031")).toBe(productId)
    expect(await arrived("51900000032")).toBeUndefined()
    expect(await arrived("51900000033")).toBeUndefined()
  })
})
