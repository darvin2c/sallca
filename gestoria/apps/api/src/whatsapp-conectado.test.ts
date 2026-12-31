/**
 * Lienzo «WhatsApp: lo que nos falta», contra una base real y con Meta simulado (nunca la red):
 * conectar con Facebook, «Se cayó», el perfil y las frases, «Lo quiero», el carrito de WhatsApp,
 * la ubicación, el carrusel y el botón del pedido, los avisos del pedido y los atajos.
 *
 * Prueba nuestro código con las formas que publica Meta, no una cuenta real de Meta: el registro
 * con Facebook, la coexistencia y el catálogo quedan por comprobar con una tienda real.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  orderEvent,
  orderPayment,
  paymentAttempt,
  product,
  productPhoto,
  productVariant,
  saleOrder,
  saleOrderLine,
  stockRequest,
  store,
  storeAgent,
  storeDeliveryMethod,
  storefrontCart,
  storeLink,
  storeMember,
  storePaymentMethod,
  storeWhatsapp,
  storeWhatsappNotice,
  whatsappSend,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, asc, desc, eq, inArray, like } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { STOREFRONT_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { createOrderIn, orderInput } from "./orders.js"
import { DEMO_STORE_ID } from "./seed.js"
import { SOFI_MAX_STEPS } from "./sofi/sofi.js"
import { DEMO_STORE, retryRegistrations, sendWhatsApp, type WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const APP_ID = "1470990151803975"
const APP_SECRET = "secreto-de-la-app-de-prueba"
const NUMBER_ID = "1379498931910941"
const WABA_ID = "1120609920548058"
const TOKEN = `EAAbusiness${"y".repeat(40)}`
const CUSTOMER = "51987111222"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`
const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

type Reply = (url: URL, init: RequestInit) => Response | Promise<Response>
const meta = new Map<string, Reply>()
const asked: { method: string; url: URL; body: Json | null }[] = []
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url)
  const method = init.method ?? "GET"
  asked.push({
    method,
    url,
    body: typeof init.body === "string" ? (JSON.parse(init.body) as Json) : null,
  })
  const reply = meta.get(`${method} ${url.pathname}`)
  if (!reply) throw new Error(`Meta simulado no sabe ${method} ${url.pathname}`)
  return reply(url, init)
}) as typeof fetch

/** Los mensajes aprobados de la cuenta: los cuatro avisos sugeridos, aprobados. */
let templates: Json[] = []
const approved = (name: string, text: string, link: boolean) => ({
  id: name,
  name,
  language: "es",
  status: "APPROVED",
  category: "UTILITY",
  components: [
    { type: "BODY", text },
    ...(link
      ? [
          {
            type: "BUTTONS",
            buttons: [
              { type: "URL", text: "Ver", url: "https://calzadosrosa.gestoria24.com/order/{{1}}" },
            ],
          },
        ]
      : []),
  ],
})

function metaAsUsual() {
  meta.clear()
  templates = []
  meta.set("GET /v25.0/oauth/access_token", () =>
    json({ access_token: TOKEN, expires_in: 5184000 }),
  )
  meta.set(`GET /v25.0/${WABA_ID}/phone_numbers`, () => json({ data: [{ id: NUMBER_ID }] }))
  meta.set(`GET /v25.0/${NUMBER_ID}`, () =>
    json({
      id: NUMBER_ID,
      display_phone_number: "+51 987 654 321",
      verified_name: "Calzados Rosa",
    }),
  )
  meta.set(`POST /v25.0/${WABA_ID}/subscribed_apps`, () => json({ success: true }))
  meta.set(`POST /v25.0/${NUMBER_ID}/smb_app_data`, () =>
    json({ messaging_product: "whatsapp", request_id: "r1" }),
  )
  meta.set(`POST /v25.0/${NUMBER_ID}/whatsapp_business_profile`, () => json({ success: true }))
  meta.set(`POST /v25.0/${NUMBER_ID}/conversational_automation`, () => json({ success: true }))
  meta.set(`GET /v25.0/${WABA_ID}/message_templates`, () => json({ data: templates }))
  meta.set(`POST /v25.0/${WABA_ID}/message_templates`, () =>
    json({ id: "tpl", status: "PENDING", category: "UTILITY" }),
  )
  let n = 0
  meta.set(`POST /v25.0/${NUMBER_ID}/messages`, (_url, init) => {
    const body = JSON.parse(String(init.body)) as Json
    if (body.status === "read") return json({ success: true })
    return json({ messages: [{ id: `wamid.salio${++n}` }] })
  })
}

/** El modelo controlado: lo que cada prueba le pone, o un saludo. */
const script: { content: string; toolCalls?: { name: string; args: Json }[] }[] = []
const toolResults: string[] = []
/** Lo que leyó el modelo en cada llamada, y lo que pasa mientras piensa. */
const readByModel: { role: string; content?: unknown }[][] = []
let whileThinking: (() => Promise<unknown>) | null = null
let toolChoice: string | undefined
const model = {
  name: "gpt-6-luna",
  async complete(input: { messages: { role: string; content?: unknown }[]; toolChoice?: string }) {
    readByModel.push(input.messages)
    toolChoice = input.toolChoice
    const meanwhile = whileThinking
    whileThinking = null
    await meanwhile?.()
    const last = input.messages.at(-1)
    if (last?.role === "tool") toolResults.push(String(last.content))
    const next = script.shift()
    return {
      content: next?.content ?? "¡Hola! Ya te ayudo.",
      toolCalls: (next?.toolCalls ?? []).map((call, i) => ({
        id: `t${i}`,
        type: "function" as const,
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
      usage: { input: 1, cached: 0, output: 1 },
    }
  },
}

let background: Promise<void>[] = []
const deps: WhatsAppDeps = {
  app: { appId: APP_ID, appSecret: APP_SECRET, graphVersion: "v25.0" },
  signupConfigId: "123456789012",
  verifyToken: "token-de-la-suscripcion",
  secretsKey: randomBytes(32),
  fetch: fakeFetch,
  apiURL: SERVER,
  track: (work) => {
    background.push(work)
  },
}
const settle = async () => {
  while (background.length) {
    const work = background
    background = []
    await Promise.all(work)
  }
}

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

/** Un aviso de Meta firmado como lo firma Meta. */
function webhook(changes: Json[]) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: WABA_ID, changes }],
  })
  const signature = `sha256=${createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex")}`
  return app.request(`${SERVER}/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body,
  })
}

const fromCustomer = (message: Json) =>
  webhook([
    {
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "51987654321", phone_number_id: NUMBER_ID },
        contacts: [{ profile: { name: "Carla Ríos" }, wa_id: CUSTOMER }],
        messages: [{ from: CUSTOMER, timestamp: `${Math.floor(Date.now() / 1000)}`, ...message }],
      },
    },
  ])

const signup = (who: Who = "rosa", extra: Json = {}) =>
  call(who, "POST", `${base}/whatsapp/signup`, {
    code: "codigo-de-la-ventana-de-meta",
    wabaIds: [WABA_ID],
    businessApp: true,
    ...extra,
  })

async function theChat() {
  const [chat] = await db.ownerDb
    .select()
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "whatsapp")))
  return chat!
}

let productId = ""
let variantId = ""
let photoId = ""
let secondProduct = ""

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
    model,
    whatsapp: deps,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  const made = await call("rosa", "POST", `${base}/products`, {
    name: "Botín Lima",
    listPriceCents: 18900,
  })
  productId = made.json.product.id
  const other = await call("rosa", "POST", `${base}/products`, {
    name: "Botín Cusco",
    listPriceCents: 19900,
  })
  secondProduct = other.json.product.id
  const [variant] = await db.ownerDb
    .select({ id: productVariant.id })
    .from(productVariant)
    .where(eq(productVariant.productId, productId))
  variantId = variant!.id
  await db.ownerDb
    .update(productVariant)
    .set({ sku: "BOT-LIMA-37" })
    .where(eq(productVariant.id, variantId))
  const entry = await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
    kind: "entry",
    quantity: 4,
    unitCostCents: 9000,
  })
  expect(entry.status).toBe(201)
  const webp = await sharp({
    create: { width: 400, height: 400, channels: 3, background: "#222222" },
  })
    .webp()
    .toBuffer()
  for (const id of [productId, secondProduct]) {
    const [photo] = await db.ownerDb
      .insert(productPhoto)
      .values({
        storeId,
        productId: id,
        contentType: "image/webp",
        content: webp,
        createdBy: "u-rosa",
      })
      .returning({ id: productPhoto.id })
    if (id === productId) photoId = photo!.id
  }
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

beforeEach(() => {
  metaAsUsual()
  asked.length = 0
})

describe("conectar con Facebook", () => {
  it("la tienda demo es la de la semilla", () => {
    expect(DEMO_STORE).toBe(DEMO_STORE_ID)
  })

  it("Ventas no conecta; pegar los datos queda para la tienda demo", async () => {
    expect((await signup("lucia")).status).toBe(403)
    const pasted = await call("rosa", "POST", `${base}/whatsapp`, {
      phoneNumberId: NUMBER_ID,
      wabaId: WABA_ID,
      accessToken: TOKEN,
    })
    expect(pasted.status).toBe(403)
    expect(pasted.json.error.code).toBe("USE_FACEBOOK")
    expect(asked).toHaveLength(0)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json).toMatchObject({
      connected: null,
      pasteAllowed: false,
      facebook: { appId: APP_ID, configId: "123456789012", graphVersion: "v25.0" },
    })
  })

  it("mientras Meta revisa el botón, se ve con «Muy pronto»: no abre la ventana ni conecta", async () => {
    deps.inReview = ["whatsapp"]
    try {
      const status = await call("rosa", "GET", `${base}/whatsapp`)
      // Sin la ventana, la pantalla muestra el botón apagado; pegar datos sigue siendo de la demo.
      expect(status.json).toMatchObject({ connected: null, facebook: null, pasteAllowed: false })
      const sent = await signup()
      expect(sent.status).toBe(503)
      expect(sent.json.error.code).toBe("UNAVAILABLE")
      expect(asked).toHaveLength(0)
    } finally {
      deps.inReview = undefined
    }
  })

  it("con lo que devuelve la ventana de Meta queda conectado, conserva su app y prepara el número", async () => {
    const sent = await signup()
    expect(sent.status).toBe(200)
    expect(sent.json).toEqual({
      displayNumber: "+51 987 654 321",
      verifiedName: "Calzados Rosa",
      registered: true,
    })
    await settle()
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row).toMatchObject({
      connectedWith: "facebook",
      businessApp: true,
      phoneNumberId: NUMBER_ID,
    })
    expect(row?.tokenExpiresAt).not.toBeNull()
    expect(row?.accessTokenEnc).not.toContain(TOKEN)
    // Meta solo prometió la cuenta: el número lo buscó el servidor.
    expect(asked.some((a) => a.url.pathname.endsWith("/phone_numbers"))).toBe(true)
    // El número sigue en el celular: Meta pide sincronizar en 24 horas y no se registra con PIN.
    expect(
      asked
        .filter((a) => a.url.pathname.endsWith(`/${NUMBER_ID}/smb_app_data`))
        .map((a) => a.body?.sync_type),
    ).toEqual(["smb_app_state_sync", "history"])
    expect(asked.some((a) => a.url.pathname.endsWith("/register"))).toBe(false)
    // El perfil y las frases sugeridas, y los cuatro avisos del pedido a revisión.
    const prompts = asked.find((a) => a.url.pathname.endsWith("/conversational_automation"))
    expect(prompts?.body?.prompts).toHaveLength(4)
    const created = asked.filter(
      (a) => a.method === "POST" && a.url.pathname.endsWith("/message_templates"),
    )
    expect(created.map((c) => c.body?.name).sort()).toEqual([
      "gestoria_pedido_confirmado",
      "gestoria_pedido_entregado",
      "gestoria_recordar_pago",
      "gestoria_salio_envio",
    ])
    const payment = created.find((c) => c.body?.name === "gestoria_recordar_pago")!.body!
    expect(JSON.stringify(payment.components)).toContain(
      "https://calzadosrosa.gestoria24.com/order/{{1}}",
    )
    // Ningún aviso nombra un país ni lleva una oferta.
    expect(JSON.stringify(created.map((c) => c.body))).not.toMatch(/Perú|Lima|oferta|descuento/i)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.connected).toMatchObject({ connectedWith: "facebook", businessApp: true })
    expect(JSON.stringify(status.json)).not.toContain(TOKEN)
  })

  it("con varias cuentas se queda con la que tiene el número; si ninguna lo tiene, no conecta", async () => {
    const other = "2200330044005500"
    // Ni una cuenta que Meta no deja leer ni un no al sincronizar el celular impiden conectar.
    const no = () => json({ error: { code: 200, message: "Permissions error" } }, 403)
    meta.set(`GET /v25.0/${other}/phone_numbers`, no)
    meta.set(`POST /v25.0/${NUMBER_ID}/smb_app_data`, no)
    const sent = await signup("rosa", { wabaIds: [other, WABA_ID], phoneNumberId: NUMBER_ID })
    expect(sent.status).toBe(200)
    await settle()
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row).toMatchObject({ wabaId: WABA_ID, phoneNumberId: NUMBER_ID, lostAt: null })
    meta.set(`GET /v25.0/${WABA_ID}/phone_numbers`, () => json({ data: [] }))
    const none = await signup("rosa", { wabaIds: [other, WABA_ID], phoneNumberId: NUMBER_ID })
    expect(none.json.error.code).toBe("SIGNUP_NO_NUMBER")
  })

  it("los archivos del historial del celular no entran a la Bandeja ni le quitan el chat a Sofi", async () => {
    const before = await db.ownerDb.select().from(conversationMessage)
    const res = await webhook([
      {
        field: "history",
        value: {
          messaging_product: "whatsapp",
          metadata: { display_phone_number: "51987654321", phone_number_id: NUMBER_ID },
          message_echoes: [
            {
              from: "51987654321",
              to: CUSTOMER,
              id: "wamid.historial-1",
              timestamp: "1790000000",
              type: "image",
              image: { id: "777", mime_type: "image/jpeg", caption: "El botín negro" },
            },
          ],
        },
      },
    ])
    expect(res.status).toBe(200)
    await settle()
    expect(await db.ownerDb.select().from(conversationMessage)).toHaveLength(before.length)
  })

  it("un número nuevo se registra con un PIN de 6 dígitos que queda guardado cifrado", async () => {
    let pin = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      pin = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    const sent = await signup("rosa", { businessApp: false, phoneNumberId: NUMBER_ID })
    expect(sent.status).toBe(200)
    await settle()
    expect(pin).toMatch(/^\d{6}$/)
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row).toMatchObject({ businessApp: false, connectedWith: "facebook" })
    expect(row?.registrationPinEnc).toBeTruthy()
    expect(row?.registrationPinEnc).not.toContain(pin)
    // Volver a registrar el mismo número usa el mismo PIN (Meta pide el que ya tiene).
    let again = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      again = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    expect((await signup("rosa", { businessApp: false, phoneNumberId: NUMBER_ID })).status).toBe(
      200,
    )
    await settle()
    expect(again).toBe(pin)
    const [connected] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    // Si Meta no deja registrarlo, no se conecta y lo de antes sigue igual.
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, () =>
      json({ error: { code: 100, message: "Invalid parameter" } }, 400),
    )
    const refused = await signup("rosa", { businessApp: false, phoneNumberId: NUMBER_ID })
    expect(refused.json.error.code).toBe("SIGNUP_REGISTER")
    const [left] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(left).toMatchObject({ connectedAt: connected!.connectedAt, lostAt: null })
    // Si Meta no responde, queda «por registrar» (no sale nada) y la vuelta de cada hora reintenta
    // con el mismo PIN.
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, () =>
      json({ error: { code: 2, message: "Service temporarily unavailable" } }, 503),
    )
    const pending = await signup("rosa", { businessApp: false, phoneNumberId: NUMBER_ID })
    expect(pending.status).toBe(200)
    expect(pending.json.registered).toBe(false)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.lost).toMatchObject({ reason: "not_registered" })
    let retried = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      retried = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    expect(await retryRegistrations(db.ownerDb, deps)).toEqual({ registered: 1, failed: 0 })
    await settle()
    expect(retried).toBe(pin)
    const [registered] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(registered?.lostAt).toBeNull()
    await db.ownerDb.delete(storeWhatsapp).where(eq(storeWhatsapp.storeId, storeId))
    // Vuelve como estaba: el número de la app del celular.
    expect((await signup()).status).toBe(200)
    await settle()
  })

  it("un número de otra tienda no se conecta, sin decir cuál", async () => {
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ storeId: otherStore })
      .where(eq(storeWhatsapp.storeId, storeId))
    const sent = await signup()
    expect(sent.status).toBe(409)
    expect(sent.json.error.message).toBe("Ese número ya está conectado a otra tienda.")
    expect(sent.json.error.message).not.toContain("Otra tienda")
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ storeId })
      .where(eq(storeWhatsapp.storeId, otherStore))
  })
})

describe("se cayó", () => {
  it("Meta avisa que se cortó: «Se cayó» con su motivo, no sale nada y volver a conectar lo limpia", async () => {
    const res = await webhook([
      {
        field: "account_update",
        value: { event: "PARTNER_REMOVED", waba_info: { waba_id: WABA_ID } },
      },
    ])
    expect(res.status).toBe(200)
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row?.lostAt).not.toBeNull()
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.lost).not.toBeNull()
    // Con el WhatsApp caído no sale nada: queda esperando.
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "person",
      actorUserId: "u-rosa",
      text: "Hola Carla",
      delivery: "unsent",
    })
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 0 })
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    // Volver a conectar limpia «Se cayó» y lo que esperaba sale.
    expect((await signup()).status).toBe(200)
    await settle()
    const [after] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(after?.lostAt).toBeNull()
  })
})

/** El chat de Carla, abierto hace un momento (dentro de las 24 horas). */
async function ensureChat() {
  const [found] = await db.ownerDb
    .select()
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "whatsapp")))
  if (found) {
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date(), handler: "sofi", closedAt: null })
      .where(eq(conversation.id, found.id))
    return found
  }
  const res = await fromCustomer({
    id: `wamid.${randomUUID()}`,
    type: "text",
    text: { body: "Hola" },
  })
  expect(res.status).toBe(200)
  await settle()
  return theChat()
}

describe("lo que manda la clienta", () => {
  it("«Lo quiero» de una tarjeta llega con el producto exacto", async () => {
    await ensureChat()
    const res = await fromCustomer({
      id: "wamid.loquiero",
      type: "interactive",
      interactive: {
        type: "button_reply",
        button_reply: { id: `want:${productId}`, title: "Lo quiero" },
      },
    })
    expect(res.status).toBe(200)
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.loquiero"))
    expect(message?.text).toBe("Lo quiero: Botín Lima")
    expect(message?.detail).toMatchObject({ wantedProductId: productId, tapped: "Lo quiero" })
  })

  it("el carrito de WhatsApp pasa a nuestro carrito con lo que se reconoce", async () => {
    const chat = await ensureChat()
    const res = await fromCustomer({
      id: "wamid.carrito",
      type: "order",
      order: {
        catalog_id: "CAT",
        text: "¿Llega el sábado?",
        product_items: [
          { product_retailer_id: "BOT-LIMA-37", quantity: 1, item_price: 189, currency: "PEN" },
          { product_retailer_id: "NO-EXISTE", quantity: 1, item_price: 99, currency: "PEN" },
        ],
      },
    })
    expect(res.status).toBe(200)
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.carrito"))
    expect(message?.text).toContain("carrito de WhatsApp con 2 productos")
    expect(message?.detail.cart).toEqual([{ variantId, quantity: 1 }])
    const [cart] = await db.ownerDb
      .select()
      .from(storefrontCart)
      .where(eq(storefrontCart.conversationId, chat.id))
    expect(cart?.lines).toEqual([{ variantId, quantity: 1 }])
    // Llega dos veces (Meta reintenta): entra una sola.
    await fromCustomer({
      id: "wamid.carrito",
      type: "order",
      order: { product_items: [{ product_retailer_id: "BOT-LIMA-37", quantity: 3 }] },
    })
    await settle()
    const again = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.carrito"))
    expect(again).toHaveLength(1)
  })

  it("la ubicación queda con su mapa y en el pedido con reparto que no salió", async () => {
    const chat = await ensureChat()
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 143,
        conversationId: chat.id,
        state: "to_pay",
        channel: "whatsapp",
        customerName: "Carla Ríos",
        address: "Av. Primavera 120",
        deliveryName: "Reparto",
        deliveryType: "DeliveryModeOwnFleet",
        deliveryListCents: 800,
        deliveryCents: 800,
        paymentName: "Transferencia",
        paymentCollection: "proof",
        itemsAutoCents: 18900,
        subtotalCents: 18900,
        totalCents: 19700,
        createdBy: "u-rosa",
      })
      .returning({ id: saleOrder.id })
    await fromCustomer({
      id: "wamid.ubicacion",
      type: "location",
      location: { latitude: -12.1391, longitude: -76.9919 },
    })
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.ubicacion"))
    expect(message?.text).toContain("https://www.google.com/maps?q=-12.139100,-76.991900")
    const [saved] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order!.id))
    expect(saved?.address).toBe(
      "Av. Primavera 120 · https://www.google.com/maps?q=-12.139100,-76.991900",
    )
    // El mensaje guarda en qué pedido quedó: la Bandeja lo dice sin adivinarlo.
    expect(message?.detail.orders).toEqual([order!.id])
    // Vale la última que manda: reemplaza a la anterior, no se suma (ADR 0266).
    await fromCustomer({
      id: "wamid.ubicacion2",
      type: "location",
      location: { latitude: -12.2, longitude: -77 },
    })
    await settle()
    const [same] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order!.id))
    expect(same?.address).toBe(
      "Av. Primavera 120 · https://www.google.com/maps?q=-12.200000,-77.000000",
    )
    const [second] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.ubicacion2"))
    expect(second?.detail.orders).toEqual([order!.id])
  })
})

describe("lo que sale por WhatsApp", () => {
  it("el carrusel de Sofi sale como un solo mensaje con «Lo quiero» en cada tarjeta", async () => {
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "sofi",
      actorUserId: "agente:sofi",
      text: "¡Mira estos dos! 👇",
      delivery: "unsent",
      detail: {
        whatsapp: {
          type: "products",
          currency: "PEN",
          cards: [
            { productId, name: "Botín Lima", priceCents: 18900, listCents: null, photoId },
            {
              productId: secondProduct,
              name: "Botín Cusco",
              priceCents: 19900,
              listCents: null,
              photoId,
            },
          ],
        },
      },
    })
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("carousel")
    const cards = out?.body?.interactive.action.cards as Json[]
    expect(cards).toHaveLength(2)
    expect(cards.map((c) => c.action.buttons[0].quick_reply.id)).toEqual([
      `want:${productId}`,
      `want:${secondProduct}`,
    ])
    expect(cards[0]?.body.text).toContain("189")
  })

  it("si WhatsApp no acepta el carrusel, sale el texto y la clienta no se queda sin respuesta", async () => {
    const chat = await ensureChat()
    meta.set(`POST /v25.0/${NUMBER_ID}/messages`, (_url, init) => {
      const body = JSON.parse(String(init.body)) as Json
      if (body.type === "interactive") return json({ error: { code: 131009, message: "bad" } }, 400)
      return json({ messages: [{ id: "wamid.texto" }] })
    })
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "sofi",
        actorUserId: "agente:sofi",
        text: "Mira estos dos: Botín Lima y Botín Cusco.",
        delivery: "unsent",
        detail: {
          whatsapp: {
            type: "products",
            currency: "PEN",
            cards: [
              { productId, name: "Botín Lima", priceCents: 18900, listCents: null, photoId },
              {
                productId: secondProduct,
                name: "Botín Cusco",
                priceCents: 19900,
                listCents: null,
                photoId,
              },
            ],
          },
        },
      })
      .returning({ id: conversationMessage.id })
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send).toMatchObject({ state: "sent", externalId: "wamid.texto" })
  })

  it("la página del pedido sale como el botón «Ver mi pedido», sin la dirección a la vista", async () => {
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "sofi",
      actorUserId: "agente:sofi",
      text: "Tu pedido está listo, Carla. Ahí eliges la entrega y pagas: https://calzadosrosa.gestoria24.com/order/AbCdEfGhIjKlMnOpQrStUv",
      delivery: "unsent",
    })
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive).toMatchObject({
      type: "cta_url",
      action: {
        name: "cta_url",
        parameters: {
          display_text: "Ver mi pedido",
          url: "https://calzadosrosa.gestoria24.com/order/AbCdEfGhIjKlMnOpQrStUv",
        },
      },
    })
    expect(out?.body?.interactive.body.text).not.toContain("https://")
  })

  it("«Pedir ubicación» de la Bandeja lo usa Ventas y sale con el botón de WhatsApp", async () => {
    const chat = await ensureChat()
    asked.length = 0
    const res = await call("lucia", "POST", `${base}/inbox/${chat.id}/shortcut`, {
      id: randomUUID(),
      kind: "location",
    })
    expect(res.status).toBe(200)
    await settle()
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("location_request_message")
    const [after] = await db.ownerDb.select().from(conversation).where(eq(conversation.id, chat.id))
    expect(after?.handler).toBe("person")
  })

  it("«Pedirle el pago» escribe lo que falta con la página del pedido; sin saldo o con un pedido ajeno, no", async () => {
    const chat = await ensureChat()
    const [owing] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.conversationId, chat.id)))
    const path = `${base}/inbox/${chat.id}/shortcut`
    const id = randomUUID()
    asked.length = 0
    const res = await call("lucia", "POST", path, { id, kind: "payment", orderId: owing!.id })
    expect(res.status).toBe(200)
    await settle()
    const [saved] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.id, id))
    expect(saved?.text).toMatch(
      /^Para tu pedido .+ falta pagar S\/\s?197(?:[.,]00)?\. Elige cómo pagarlo aquí: https:\/\/calzadosrosa\.gestoria24\.com\/order\//,
    )
    expect(saved?.detail).toMatchObject({ shortcut: "payment", orderId: owing!.id })
    const out = asked.find((a) => a.url.pathname.endsWith("/messages"))
    expect(JSON.stringify(out?.body)).toContain("falta pagar")
    // Sin orderId, el más reciente del chat que no se anuló: el mismo.
    expect((await call("lucia", "POST", path, { id: randomUUID(), kind: "payment" })).status).toBe(
      200,
    )
    // Un pedido de otro chat no se cobra desde este.
    const [elsewhere] = await db.ownerDb
      .insert(conversation)
      .values({ storeId, channel: "instagram", createdBy: "canal:instagram" })
      .returning()
    const [foreign] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 7001,
        conversationId: elsewhere!.id,
        state: "to_pay",
        channel: "instagram",
        customerName: "Otra",
        deliveryName: "Recojo",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Yape",
        paymentCollection: "proof",
        itemsAutoCents: 1000,
        subtotalCents: 1000,
        totalCents: 1000,
        createdBy: "u-rosa",
      })
      .returning()
    expect(
      (
        await call("lucia", "POST", path, {
          id: randomUUID(),
          kind: "payment",
          orderId: foreign!.id,
        })
      ).status,
    ).toBe(404)
    // Un pedido ya pagado no debe nada: 409 con su motivo.
    const [paid] = await db.ownerDb
      .insert(orderPayment)
      .values({
        storeId,
        orderId: owing!.id,
        kind: "proof",
        status: "confirmed",
        amountCents: 19700,
        methodName: "Transferencia",
        methodType: "1",
        createdBy: "u-rosa",
        reviewedBy: "u-rosa",
        reviewedAt: new Date(),
      })
      .returning()
    const none = await call("lucia", "POST", path, {
      id: randomUUID(),
      kind: "payment",
      orderId: owing!.id,
    })
    expect(none.status).toBe(409)
    expect(JSON.stringify(none.json)).toContain("no debe nada")
    await db.ownerDb.delete(orderPayment).where(eq(orderPayment.id, paid!.id))
  })
})

describe("el carrusel de Sofi, de punta a punta", () => {
  it("con su herramienta: sin foto o agotado no entra, y sale un carrusel por WhatsApp", async () => {
    await ensureChat()
    // El Botín Cusco no tiene stock: no entra. El Botín Lima sí (con foto y stock).
    script.push(
      {
        content: "",
        toolCalls: [{ name: "show_products", args: { product_ids: [productId, secondProduct] } }],
      },
      { content: "¡Mira este! 👇" },
    )
    toolResults.length = 0
    asked.length = 0
    await fromCustomer({ id: "wamid.botines", type: "text", text: { body: "¿Tienes botines?" } })
    await settle()
    expect(toolResults[0]).toContain("Botín Lima")
    expect(toolResults[0]).toContain("está agotado")
    // Uno solo: su foto con «Lo quiero» y «Ver otros».
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("button")
    expect(out?.body?.interactive.header.type).toBe("image")
    expect(out?.body?.interactive.action.buttons.map((b: Json) => b.reply.title)).toEqual([
      "Lo quiero",
      "Ver otros",
    ])
  })
})

describe("vender por WhatsApp sin repetir ni saltarse pasos", () => {
  let n = 0
  let customer = ""
  const writes = async (body: string) => {
    await fromCustomer({ id: `wamid.vende${++n}`, from: customer, type: "text", text: { body } })
    await settle()
  }
  const taps = async (id: string, title: string) => {
    await fromCustomer({
      id: `wamid.toca${++n}`,
      from: customer,
      type: "interactive",
      interactive: { type: "button_reply", button_reply: { id, title } },
    })
    await settle()
  }
  const sent = () =>
    asked
      .filter((a) => a.url.pathname.endsWith("/messages") && a.body?.status !== "read")
      .map((a) => a.body!)
  const button = () =>
    sent().find((b) => b.interactive?.type === "cta_url")?.interactive.action.parameters as
      | { display_text: string; url: string }
      | undefined
  const talk = (messages: { role: string; content?: unknown }[]) =>
    messages
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.content)
      .map((m) => `${m.role}: ${m.content}`)
  const herChat = async () => {
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(eq(conversation.externalThreadId, `wa:${customer}`))
    return chat!
  }
  /** Cada prueba, con una clienta que nunca escribió: su chat, su carrito y nada de otra prueba. */
  beforeEach(async () => {
    if (!(await call("rosa", "GET", `${base}/whatsapp`)).json.connected) await signup()
    customer = `5190000${String(++n).padStart(4, "0")}`
    script.length = 0
    toolResults.length = 0
    readByModel.length = 0
    asked.length = 0
  })

  it("lee la conversación en su orden: solo lo último queda por responder", async () => {
    script.push(
      { content: "¿Qué buscas?" },
      { content: "¿Qué talla usas?" },
      { content: "Sí hay." },
    )
    await writes("Hola, soy nueva")
    await writes("¿Tienen botines negros?")
    await writes("37")
    expect(talk(readByModel.at(-1)!).slice(-5)).toEqual([
      "user: Hola, soy nueva",
      "assistant: ¿Qué buscas?",
      "user: ¿Tienen botines negros?",
      "assistant: ¿Qué talla usas?",
      "user: 37",
    ])
  })

  it("si sigue escribiendo mientras Sofi piensa, sale una sola respuesta con todo", async () => {
    whileThinking = async () =>
      db.ownerDb.insert(conversationMessage).values({
        storeId,
        conversationId: (await herChat()).id,
        author: "customer",
        text: "¿Qué zapatos tienes?",
        actorUserId: "canal:whatsapp",
      })
    script.push({ content: "¡Claro! ¿Qué buscas?" }, { content: "Tengo el Botín Lima." })
    await writes("¿Me ayudas con unos zapatos?")
    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0])).toContain("Tengo el Botín Lima.")
    expect(talk(readByModel.at(-1)!).slice(-2)).toEqual([
      "user: ¿Me ayudas con unos zapatos?",
      "user: ¿Qué zapatos tienes?",
    ])
  })

  it("una foto que ya vio no se manda otra vez, salvo que la pida", async () => {
    await db.ownerDb
      .update(productPhoto)
      .set({ objectKey: `stores/${storeId}/photos/${photoId}` })
      .where(eq(productPhoto.id, photoId))
    const photo = (again?: true) => ({
      content: "",
      toolCalls: [
        { name: "send_photo", args: { product_id: productId, ...(again ? { again } : {}) } },
      ],
    })
    script.push(photo(), { content: "Mira el Botín Lima." })
    await writes("¿Me mandas una foto?")
    script.push(photo(), { content: "Es de cuero." })
    await writes("¿De qué es?")
    expect(toolResults.at(-1)).toContain("ya la vio")
    script.push(photo(true), { content: "Aquí va otra vez." })
    await writes("Mándamela otra vez")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
  })

  it("con las tarjetas no quedan anotadas fotos sueltas, y el precio va con el símbolo de la tienda", async () => {
    script.push(
      {
        content: "",
        toolCalls: [
          { name: "send_photo", args: { product_id: productId } },
          { name: "show_products", args: { product_ids: [productId] } },
        ],
      },
      { content: "¡Mira!" },
    )
    await writes("¿Qué botines tienes?")
    const [last] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, (await herChat()).id))
      .orderBy(desc(conversationMessage.seq))
      .limit(1)
    expect(last?.detail.media).toBeUndefined()
    expect(sent()).toHaveLength(1)
    expect(sent()[0]?.interactive.body.text).toMatch(/S\/\s189/)
  })

  it("«Ver otros» pide otros: ese producto no vuelve a salir", async () => {
    script.push(
      { content: "", toolCalls: [{ name: "show_products", args: { product_ids: [productId] } }] },
      { content: "Por ahora es lo que queda." },
    )
    await taps(`more:${productId}`, "Ver otros")
    const facts = readByModel[0]!.filter((m) => m.role === "system").map((m) => String(m.content))
    expect(facts.join("\n")).toContain("TOCÓ «VER OTROS» EN: «Botín Lima»")
    expect(facts.join("\n")).not.toContain("LLEGÓ DESDE EL LINK DE")
    expect(toolResults.at(-1)).toContain("pidió ver otros")
  })

  it("si pide el catálogo sale el botón a la tienda entera, no unas tarjetas", async () => {
    script.push(
      { content: "", toolCalls: [{ name: "show_products", args: { product_ids: [productId] } }] },
      { content: "Aquí lo ves completo. ¿Qué buscas?" },
    )
    await writes("Hola, ¿tienes catálogo?")
    expect(toolResults.at(-1)).toContain("Ver catálogo")
    expect(button()?.display_text).toBe("Ver catálogo")
    expect(button()?.url).toMatch(/^https:\/\/calzadosrosa\.gestoria24\.com\/#/)
  })

  it("si pregunta cómo pagar lo que lleva, sale el botón para poner su entrega y pagar", async () => {
    script.push(
      { content: "", toolCalls: [{ name: "add_to_cart", args: { variant_id: variantId } }] },
      { content: "Listo, el Botín Lima está en tu pedido." },
    )
    await taps(`want:${productId}`, "Lo quiero")
    expect(button()?.display_text).toBe("Ver lo que llevas")
    asked.length = 0
    script.push({ content: "Puedes pagar con Yape. Toca el botón y completa tu entrega." })
    await writes("ya los agregué pero como pago")
    expect(String(readByModel.at(-1)!.at(-1)!.content)).toContain("QUIERE PAGAR LO QUE LLEVA")
    expect(button()?.display_text).toBe("Completar mi pedido")
    expect(button()?.url).toContain("/?cart=1#")
  })

  it("primero se paga: al recibir ni se lee, ni se cotiza, ni sale, hasta que ella lo pide", async () => {
    const id = async (path: string, body: Json) =>
      (await call("rosa", "POST", `${base}/${path}`, body)).json.method.id as string
    const yape = await id("payment-methods", {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321",
    })
    const cash = await id("payment-methods", {
      name: "Efectivo al recibir",
      typeCode: "10",
      collection: "on_delivery",
    })
    const home = await id("delivery-methods", {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
    const quote = {
      content: "",
      toolCalls: [
        {
          name: "quote",
          args: {
            lines: [{ variant_id: variantId, quantity: 1 }],
            delivery_id: home,
            payment_id: cash,
          },
        },
      ],
    }
    const facts = () => String(readByModel.at(-1)![1]!.content)
    script.push(
      quote,
      { content: "Puedes pagar en efectivo al recibir." },
      { content: "Puedes pagar con Yape." },
    )
    await writes("Es para la avenida Costanera 2210. ¿Cuándo llega?")
    expect(facts()).toContain("Yape")
    expect(facts()).not.toMatch(/al recibir/i)
    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0])).toContain("Puedes pagar con Yape.")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: false })
    expect(toolResults.at(-1)).toContain(yape)
    script.push(quote, { content: "Sí, puedes pagar al recibir." })
    await writes("¿Puedo pagar contra entrega?")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
    expect(facts()).toContain("Efectivo al recibir")
    expect(JSON.stringify(sent().at(-1))).toContain("Sí, puedes pagar al recibir.")
  })

  it("no pone en el carrito lo que ella no eligió, y repetirlo no lo duplica", async () => {
    const [made] = await db.ownerDb
      .insert(product)
      .values({ storeId, name: "Labial Barranco", listPriceCents: 3500, minPriceCents: 3500 })
      .returning()
    const tones = await db.ownerDb
      .insert(productVariant)
      .values(
        ["nude", "rojo carmín"].map((tone) => ({
          storeId,
          productId: made!.id,
          optionValues: [tone],
          sku: `tono-${tone.slice(0, 4)}`,
          stock: 5,
        })),
      )
      .returning()
    const add = (tone: string) => ({
      content: "",
      toolCalls: [
        {
          name: "add_to_cart",
          args: { variant_id: tones.find((v) => v.optionValues[0] === tone)!.id },
        },
      ],
    })
    const cart = async () => {
      const [row] = await db.ownerDb
        .select()
        .from(storefrontCart)
        .where(eq(storefrontCart.conversationId, (await herChat()).id))
      return row?.lines ?? []
    }
    script.push(add("nude"), { content: "¿Qué tono quieres: nude o rojo carmín?" })
    await writes("Quiero un labial")
    expect(toolResults.at(-1)).toContain("Ella no eligió «nude»")
    expect(await cart()).toEqual([])
    script.push(add("rojo carmín"), { content: "Listo." })
    await writes("El rojo")
    script.push(add("rojo carmín"), { content: "Sigue ahí." })
    await writes("¿Quedó?")
    expect(await cart()).toMatchObject([{ quantity: 1 }])
    // Lo que Sofi le propuso solo y ella aceptó también es elegir.
    customer = `5190000${String(++n).padStart(4, "0")}`
    script.push({ content: "Me queda en nude. ¿Te lo agrego?" })
    await writes("¿Tienes labiales?")
    script.push(add("nude"), { content: "Listo." })
    await writes("Sí, porfa")
    expect(await cart()).toMatchObject([{ quantity: 1 }])
    await db.ownerDb.update(product).set({ status: "discontinued" }).where(eq(product.id, made!.id))
  })

  it("con envío por zona, pide la dirección antes de anotarlo y no lo anota dos veces", async () => {
    const created = await call("rosa", "POST", `/api/stores/${storeId}/delivery-methods`, {
      name: "Reparto por zona",
      type: "DeliveryModeOwnFleet",
      cost: "by_zone",
      zones: [{ name: "Centro", priceCents: 1000, districts: ["150116"] }],
    })
    expect(created.status).toBe(201)
    const zones = created.json.method.id as string
    const args = {
      lines: [{ variant_id: variantId, quantity: 1 }],
      delivery_id: zones,
      district: "Lince",
    }
    const use = (name: string, more: Json = {}) => ({
      content: "",
      toolCalls: [{ name, args: { ...args, ...more } }],
    })
    const orders = async () =>
      db.ownerDb
        .select()
        .from(saleOrder)
        .where(eq(saleOrder.conversationId, (await herChat()).id))
    script.push(use("quote"), { content: "Son S/ 199 con el envío. ¿Lo confirmas?" })
    await writes("Quiero el Botín Lima, a Lince")
    // Con solo el distrito nadie sabría a dónde llevarlo.
    script.push(use("build_order", { name: "Eva", address: "Distrito de Lince" }), {
      content: "¿Cuál es tu dirección exacta?",
    })
    await writes("Sí, soy Eva")
    expect(toolResults.at(-1)).toContain("dirección exacta")
    expect(await orders()).toEqual([])
    const order = use("build_order", { name: "Eva", address: "Av. Arequipa 2450" })
    script.push(order, { content: "Listo, quedó anotado." })
    await writes("Av. Arequipa 2450")
    script.push(order, { content: "Quedo atenta a tu captura." })
    await writes("Gracias, ahora hago el pago")
    expect(toolResults.at(-1)).toContain("Ya estaba anotado así")
    expect(await orders()).toMatchObject([{ state: "to_pay", deliveryZone: "Centro" }])
    await call("rosa", "DELETE", `/api/stores/${storeId}/delivery-methods/${zones}`)
  })

  it("con el link enviado, si pide pagar al recibir se rehace una vez; nunca salen dos", async () => {
    const [cash] = await db.ownerDb
      .select()
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.storeId, storeId),
          eq(storePaymentMethod.collection, "on_delivery"),
        ),
      )
    const [yape] = await db.ownerDb
      .select()
      .from(storePaymentMethod)
      .where(
        and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.collection, "proof")),
      )
    const [home] = await db.ownerDb
      .select()
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.storeId, storeId),
          eq(storeDeliveryMethod.type, "DeliveryModeOwnFleet"),
        ),
      )
    const lines = [{ variant_id: variantId, quantity: 1 }]
    const quote = (payment: string) => ({
      content: "",
      toolCalls: [{ name: "quote", args: { lines, delivery_id: home!.id, payment_id: payment } }],
    })
    const build = (payment: string, more: Json = {}) => ({
      content: "",
      toolCalls: [
        {
          name: "build_order",
          args: {
            lines,
            delivery_id: home!.id,
            payment_id: payment,
            name: "Ana Flores",
            address: "Av. Costanera 2210",
            ...more,
          },
        },
      ],
    })
    const orders = async () =>
      db.ownerDb
        .select()
        .from(saleOrder)
        .where(eq(saleOrder.conversationId, (await herChat()).id))
        .orderBy(asc(saleOrder.number))
    script.push(quote(yape!.id), { content: "Son S/ 199 con el envío. ¿Lo confirmas?" })
    await writes("Quiero el Botín Lima, a Av. Costanera 2210. Soy Ana Flores")
    // Ya confirmó: antes de darle el número para pagar, el pedido queda anotado.
    script.push(
      quote(yape!.id),
      { content: "Son S/ 199. Paga por Yape al 987 654 321." },
      build(yape!.id),
      { content: "Listo, son S/ 199: Yape al 987 654 321." },
    )
    await writes("Sí, confirmo")
    expect(JSON.stringify(readByModel.at(-1))).toContain("todavía no anotaste su pedido")
    expect(await orders()).toHaveLength(1)
    const [first] = await orders()
    expect(first).toMatchObject({ state: "to_pay" })
    await db.ownerDb
      .update(saleOrder)
      .set({ linkUrl: "https://pagos.prueba.test/uno", linkCents: first!.totalCents })
      .where(eq(saleOrder.id, first!.id))

    // Mientras lo está pagando, no se rehace.
    const [attempt] = await db.ownerDb
      .insert(paymentAttempt)
      .values({
        storeId,
        orderId: first!.id,
        provider: "mercadopago",
        amountCents: first!.totalCents,
        currency: "PEN",
        status: "open",
      })
      .returning()
    script.push(quote(cash!.id), build(cash!.id, { pays_with: 200 }), {
      content: "Son S/ 199 al recibir.",
    })
    await writes("Mejor pago contra entrega")
    expect(await orders()).toHaveLength(1)
    await db.ownerDb.delete(paymentAttempt).where(eq(paymentAttempt.id, attempt!.id))

    // El modelo puso el total exacto y ella no lo dijo: primero se le pregunta.
    script.push(build(cash!.id, { pays_with: 199 }), { content: "¿Con cuánto vas a pagar?" })
    await writes("En efectivo, por favor")
    expect(toolResults.at(-1)).toContain("antes de anotarlo pregúntale")
    expect(await orders()).toHaveLength(1)

    script.push(build(cash!.id, { pays_with: 200 }), { content: "Listo, pagas al recibir." })
    await writes("Con doscientos")
    expect((await orders()).map((o) => o.state)).toEqual(["cancelled", "to_ship"])

    // Cambió de idea con el vuelto: el pedido ya va a salir y no se anota otro.
    script.push(
      quote(cash!.id),
      build(cash!.id, { pays_with: 220, address: "Av. Costanera 2212" }),
      {
        content: "Eso te lo confirma una persona del equipo por aquí.",
      },
    )
    await writes("Perdón, es el 2212 y pago con 220")
    expect(toolResults.at(-1)).toContain("no anotes otro")
    expect(await orders()).toHaveLength(2)
  })

  it("si pide que se lo separen, Sofi lee que primero se paga; los botones de otra pregunta no salen", async () => {
    script.push(
      {
        content: "",
        toolCalls: [
          {
            name: "offer_choices",
            args: { button: "Horario", options: [{ title: "10 a 1" }, { title: "2 a 6" }] },
          },
        ],
      },
      { content: "No lo separamos: es de quien lo paga primero. ¿Me dices tu nombre?" },
    )
    asked.length = 0
    await writes("¿Me separas el Botín Lima?")
    expect(JSON.stringify(readByModel.at(-1))).toContain("PIDE QUE SE LO SEPAREN")
    expect(JSON.stringify(sent())).toContain("¿Me dices tu nombre?")
    expect(JSON.stringify(sent())).not.toContain("2 a 6")
  })

  it("si el modelo copia mal el final del código de lo que eligió, igual se cotiza", async () => {
    const [home] = await db.ownerDb.select().from(storeDeliveryMethod)
    const quote = (variant_id: string) => ({
      content: "",
      toolCalls: [
        {
          name: "quote",
          args: { lines: [{ variant_id, quantity: 1 }], delivery_id: home!.id },
        },
      ],
    })
    const last = variantId.endsWith("0") ? "1" : "0"
    script.push(quote(variantId.slice(0, -1) + last), { content: "Te lo cotizo." })
    await writes("Quiero el Botín Lima")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
    // Uno que no se parece a ninguno no se adivina.
    const other = variantId.startsWith("0") ? "1" : "0"
    script.push(quote(other + variantId.slice(1)), { content: "Lo reviso." })
    await writes("¿Y cuánto es?")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: false })
  })

  it("si todavía hay, no anota «te aviso»: lee que no quedó ningún aviso y cuáles salen solos", async () => {
    script.push(
      { content: "", toolCalls: [{ name: "notify_when_back", args: { variant_id: variantId } }] },
      { content: "Es de quien lo paga primero. ¿Lo pedimos?" },
    )
    await writes("¿Me avisas si el sábado sigue disponible el Botín Lima?")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: false })
    expect(toolResults.at(-1)).toContain("no quedó anotado ningún aviso")
    expect(await db.ownerDb.select().from(stockRequest)).toEqual([])
    expect(String(readByModel.at(-1)![1]!.content)).toMatch(
      /AVISOS QUE SALEN SOLOS[\s\S]*Si queda uno solo de lo que tiene en su carrito/,
    )
  })

  it("con ese aviso apagado en Argos, Sofi no promete avisar cuando vuelva", async () => {
    const [before] = await db.ownerDb
      .select()
      .from(productVariant)
      .where(eq(productVariant.id, variantId))
    const stock = (n: number) =>
      db.ownerDb.update(productVariant).set({ stock: n }).where(eq(productVariant.id, variantId))
    const follow = (on: boolean) =>
      db.ownerDb
        .update(storeAgent)
        .set({ followRestock: on })
        .where(eq(storeAgent.storeId, storeId))
    await stock(0)
    await follow(false)
    script.push(
      { content: "", toolCalls: [{ name: "notify_when_back", args: { variant_id: variantId } }] },
      { content: "Se acabó. ¿Te muestro algo parecido?" },
    )
    await writes("¿Me avisas cuando vuelva el Botín Lima?")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: false })
    expect(String(readByModel.at(-1)![1]!.content)).toMatch(/no ofrezcas avisarle cuando vuelva/)
    await follow(true)
    await stock(before!.stock)
  })

  it("no anota que quiere avisos si no los pidió ni se le preguntó", async () => {
    const yes = {
      content: "",
      toolCalls: [{ name: "record_consent", args: { answer: "yes", quote: "Gracias" } }],
    }
    script.push(yes, { content: "De nada." })
    await writes("Gracias, pago en un rato")
    expect(toolResults.at(-1)).toContain("no se anotó")
    script.push({ content: "¿Quieres que te avise cuando llegue algo nuevo?" })
    await writes("Ya pagué")
    script.push(yes, { content: "¡Listo!" })
    await writes("Sí, Gracias")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
    // «Les aviso» es de ella; «un aviso» lo está pidiendo.
    const words = "mándenme un aviso cuando llegue algo en mi talla"
    script.push({ content: "¡Claro!" })
    await writes("Gracias")
    script.push(
      {
        content: "",
        toolCalls: [{ name: "record_consent", args: { answer: "yes", quote: words } }],
      },
      { content: "¡Listo!" },
    )
    await writes(words)
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
  })

  it("con una rebaja en pie se cierra por el chat: el carrito de la web cobra el precio de siempre", async () => {
    script.push({
      content: "",
      toolCalls: [{ name: "add_to_cart", args: { variant_id: variantId } }],
    })
    script.push({ content: "Va en tu carrito." })
    await writes("Quiero el Botín Lima")
    expect(button()?.display_text).toBe("Ver lo que llevas")
    await db.ownerDb
      .update(conversationMessage)
      .set({
        detail: {
          offer: { cededCents: 500, expiresAt: new Date(Date.now() + 3_600_000).toISOString() },
        },
      })
      .where(
        and(
          eq(conversationMessage.conversationId, (await herChat()).id),
          eq(conversationMessage.author, "sofi"),
        ),
      )
    asked.length = 0
    script.push({ content: "Puedes pagar con Yape. ¿En qué distrito estás?" })
    await writes("¿Cómo pago?")
    expect(JSON.stringify(readByModel.at(-1))).toContain("TIENE UN PRECIO NEGOCIADO")
    expect(button()).toBeUndefined()
  })

  it("si prefiere el chat, no la manda a la web ni le nombra el botón", async () => {
    script.push(
      { content: "", toolCalls: [{ name: "add_to_cart", args: { variant_id: variantId } }] },
      { content: "Toca «Completar mi pedido»." },
      { content: "¿En qué distrito estás?" },
    )
    await writes("Quiero el Botín Lima, pero mejor por aquí")
    expect(JSON.stringify(readByModel[0])).toContain("PREFIERE COMPRAR POR ESTE CHAT")
    expect(JSON.stringify(sent().at(-1))).toContain("¿En qué distrito estás?")
    expect(button()).toBeUndefined()
  })

  it("«¿me muestras otros?» escrito vale como el botón: no repite lo que ya vio", async () => {
    const show = {
      content: "",
      toolCalls: [{ name: "show_products", args: { product_ids: [productId] } }],
    }
    script.push(show, { content: "¡Mira!" })
    await writes("¿Qué botines tienes?")
    asked.length = 0
    script.push(show, { content: "De botines es lo que hay hoy. ¿Qué más buscas?" })
    await writes("¿Me muestras otros?")
    expect(toolResults.at(-1)).toContain("Esos ya los vio")
    expect(button()?.display_text).toBe("Ver catálogo")
  })

  it("«Ver en la tienda» sale la primera vez que habla del producto, no en cada respuesta", async () => {
    const search = {
      content: "",
      toolCalls: [{ name: "search_products", args: { text: "botín" } }],
    }
    script.push(search, { content: "Tenemos el Botín Lima." })
    await writes("¿Tienes botines?")
    expect(button()?.display_text).toBe("Ver en la tienda")
    asked.length = 0
    script.push(search, { content: "El Botín Lima es de cuero." })
    await writes("¿Me cuentas más?")
    script.push(search, { content: "El Botín Lima tiene 3 meses." })
    await writes("¿Y tienes garantía?")
    expect(sent()).toHaveLength(2)
    expect(button()).toBeUndefined()
  })

  it("no sigue con una talla que ella no dijo", async () => {
    script.push(
      { content: "Tiene 3 meses. ¿Seguimos con la talla 38?" },
      { content: "Tiene 3 meses. ¿Qué talla usas?" },
    )
    await writes("¿Tiene garantía?")
    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0])).toContain("¿Qué talla usas?")
    script.push({ content: "¿Seguimos con la talla 38?" })
    await writes("Uso 38")
    expect(JSON.stringify(sent()[1])).toContain("talla 38")
  })

  it("lo que da por elegido vale para cualquier opción, no solo la talla", async () => {
    await db.ownerDb.insert(productVariant).values(
      ["vainilla", "chocolate"].map((flavor) => ({
        storeId,
        productId,
        optionValues: [flavor],
        sku: `sabor-${flavor}`,
      })),
    )
    script.push({ content: "¿Seguimos con el de vainilla?" }, { content: "¿Qué sabor quieres?" })
    await writes("¿Hacen envíos?")
    expect(JSON.stringify(sent()[0])).toContain("¿Qué sabor quieres?")
    script.push({ content: "¿Seguimos con el de vainilla?" })
    await writes("Vainilla")
    expect(JSON.stringify(sent()[1])).toContain("de vainilla")
    await db.ownerDb.delete(productVariant).where(like(productVariant.sku, "sabor-%"))
  })

  it("si gasta sus pasos buscando, igual responde", async () => {
    for (let i = 0; i < SOFI_MAX_STEPS; i++)
      script.push({
        content: "",
        toolCalls: [{ name: "search_products", args: { text: `botín ${i}` } }],
      })
    script.push({ content: "Ese es su precio. ¿Te ayudo a pagarlo?" })
    await writes("¿Me haces un descuento?")
    expect(toolChoice).toBe("none")
    expect(sent()).toHaveLength(1)
    expect(JSON.stringify(sent()[0])).toContain("¿Te ayudo a pagarlo?")
  })

  it("una lista que no alcanza para todo lo que hay no sale: pregunta una cosa primero", async () => {
    const [made] = await db.ownerDb
      .insert(product)
      .values({ storeId, name: "Polo Ancón", listPriceCents: 5000, minPriceCents: 4000 })
      .returning()
    const all = ["negro", "blanco", "gris"].flatMap((color) =>
      ["S", "M", "L", "XL"].map((size) => ({ color, size })),
    )
    await db.ownerDb.insert(productVariant).values(
      all.map(({ color, size }) => ({
        storeId,
        productId: made!.id,
        optionValues: [color, size],
        sku: `polo-${color}-${size}`,
        stock: 1,
      })),
    )
    const offer = (options: { title: string }[]) => ({
      content: "",
      toolCalls: [{ name: "offer_choices", args: { button: "Elegir", options } }],
    })
    script.push(
      offer(all.slice(0, 10).map(({ color, size }) => ({ title: `${size} · ${color}` }))),
      offer(["S", "M", "L", "XL"].map((title) => ({ title }))),
      { content: "¿Qué talla usas?" },
    )
    await writes("Quiero el polo")
    expect(toolResults.at(-2)).toContain("hay 12 y en tu lista van 10")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
    await db.ownerDb.update(product).set({ status: "discontinued" }).where(eq(product.id, made!.id))
  })

  it("lo que pidió en la web y ya se vendió no se cobra; y su aviso dice cómo pagarlo", async () => {
    await writes("Hola")
    const { id } = await herChat()
    const [yape] = await db.ownerDb
      .select()
      .from(storePaymentMethod)
      .where(eq(storePaymentMethod.collection, "proof"))
    const [home] = await db.ownerDb.select().from(storeDeliveryMethod)
    const made = await withAgent(db.appDb, STOREFRONT_ACTOR, storeId, (tx) =>
      createOrderIn(
        tx,
        storeId,
        STOREFRONT_ACTOR,
        orderInput.parse({
          channel: "other",
          customerName: "Ana",
          customerPhone: "987654321",
          address: "Av. Larco 1",
          deliveryMethodId: home!.id,
          paymentMethodId: yape!.id,
          lines: [{ variantId, quantity: 1 }],
        }),
        { conversationId: id },
      ),
    )
    const [notice] = await db.ownerDb
      .select()
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, made.id), eq(orderEvent.action, "notice")))
    expect(notice!.detail.text).toContain(`págalo por ${yape!.name}: ${yape!.details}`)
    expect(notice!.detail.text).not.toMatch(/separa/)
    const facts = () => String(readByModel.at(-1)![1]!.content)
    await writes("¿Me haces un descuento?")
    expect(facts()).toMatch(/armado en la web · por pagar/)
    expect(facts()).toContain("puede pagarlo hasta")
    const [before] = await db.ownerDb
      .select()
      .from(productVariant)
      .where(eq(productVariant.id, variantId))
    await db.ownerDb
      .update(productVariant)
      .set({ stock: 0 })
      .where(eq(productVariant.id, variantId))
    await writes("Ya voy a pagar")
    expect(facts()).toContain("YA NO ALCANZA Botín Lima")
    // Pidió más de las que quedan: ese pedido no se puede pagar y no traba anotar otro que sí alcanza.
    await db.ownerDb
      .update(productVariant)
      .set({ stock: 1 })
      .where(eq(productVariant.id, variantId))
    await db.ownerDb
      .update(saleOrderLine)
      .set({ quantity: 5 })
      .where(eq(saleOrderLine.orderId, made.id))
    const lines = [{ variant_id: variantId, quantity: 1 }]
    const quote = {
      content: "",
      toolCalls: [{ name: "quote", args: { lines, delivery_id: home!.id, payment_id: yape!.id } }],
    }
    script.push(quote, { content: "Uno son S/ 199 con el envío. ¿Lo confirmas?" })
    await writes("Entonces quiero un Botín Lima, a Av. Larco 100. Soy Ana Flores")
    script.push(
      quote,
      {
        content: "",
        toolCalls: [
          {
            name: "build_order",
            args: {
              lines,
              delivery_id: home!.id,
              payment_id: yape!.id,
              name: "Ana Flores",
              address: "Av. Larco 100",
            },
          },
        ],
      },
      { content: "Listo, son S/ 199." },
    )
    await writes("Sí, confirmo")
    expect(JSON.parse(toolResults.at(-1)!)).toMatchObject({ ok: true })
    // Y no quedan dos que se puedan pagar cuando vuelva a haber.
    const [dead] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, made.id))
    expect(dead!.state).toBe("cancelled")
    await db.ownerDb
      .update(productVariant)
      .set({ stock: before!.stock })
      .where(eq(productVariant.id, variantId))
  })

  it("«sin tacón» no trae lo que tiene tacón", async () => {
    await db.ownerDb
      .update(product)
      .set({ description: "Botín de cuero con tacón de bloque" })
      .where(eq(product.id, productId))
    script.push(
      {
        content: "",
        toolCalls: [{ name: "search_products", args: { text: "zapatos sin tacón" } }],
      },
      { content: "", toolCalls: [{ name: "show_products", args: { product_ids: [productId] } }] },
      { content: "Déjame ver qué te sirve." },
    )
    await writes("¿Sin tacón?")
    expect(toolResults.at(-2)).not.toContain("Botín Lima")
    expect(toolResults.at(-1)).toContain("pidió que no tenga")
  })

  it("al encender a Sofi, contesta lo que esperaba por estar apagada; no lo que tomó una persona", async () => {
    const status = (enabled: boolean) => call("rosa", "PATCH", `${base}/sofi/status`, { enabled })
    await status(false)
    await writes("Hola, ¿están?")
    expect((await herChat()).waitingReason).toBe("Sofi está apagada")
    expect(sent()).toHaveLength(0)
    script.push({ content: "¡Hola! Sí, dime." })
    expect((await status(true)).status).toBe(200)
    await settle()
    expect(await herChat()).toMatchObject({ handler: "sofi", waitingReason: null })
    expect(sent()).toHaveLength(1)

    const { id } = await herChat()
    // Uno que quedó esperando por estar apagada vuelve a ella cuando la clienta escribe otra vez.
    await db.ownerDb
      .update(conversation)
      .set({ handler: "person", waitingReason: "Sofi está apagada" })
      .where(eq(conversation.id, id))
    script.push({ content: "Sí, sigo aquí." })
    await writes("¿Siguen ahí?")
    expect(await herChat()).toMatchObject({ handler: "sofi", waitingReason: null })
    expect(JSON.stringify(sent().at(-1))).toContain("Sí, sigo aquí.")
    asked.length = 0
    // Lo que atiende una persona sigue con ella; si se lo devuelve a Sofi, contesta lo pendiente.
    await call("rosa", "POST", `${base}/inbox/${id}`, { action: "take" })
    await writes("¿Sigues ahí?")
    await status(false)
    asked.length = 0
    await status(true)
    await settle()
    expect((await herChat()).handler).toBe("person")
    expect(sent()).toHaveLength(0)
    script.push({ content: "Sí, aquí sigo." })
    await call("rosa", "POST", `${base}/inbox/${id}`, { action: "return" })
    await settle()
    expect(sent()).toHaveLength(1)
  })
})

describe("los avisos del pedido", () => {
  async function lateNotice(kind: string, orderId: string) {
    const chat = await ensureChat()
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date(Date.now() - 30 * 3_600_000) })
      .where(eq(conversation.id, chat.id))
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "system:orders",
        text: "Puedes pagar tu pedido aquí.",
        delivery: "unsent",
        detail: { orderNotice: kind, orderId },
      })
      .returning({ id: conversationMessage.id })
    return saved!.id
  }

  it("pasadas 24 horas sale el aviso aprobado con su botón a la página del pedido", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    templates = [
      approved(
        "gestoria_recordar_pago",
        "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}. Puedes pagarlo aquí.",
        true,
      ),
    ]
    const messageId = await lateNotice("reminder", order!.id)
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "template",
    )
    expect(out?.body?.template.name).toBe("gestoria_recordar_pago")
    const components = out?.body?.template.components as Json[]
    expect(components[0]?.parameters.map((p: Json) => p.text).slice(0, 3)).toEqual([
      "Carla",
      order!.code,
      "Calzados Rosa",
    ])
    expect(components[1]).toMatchObject({ type: "button", sub_type: "url" })
    expect(components[1]?.parameters[0].text).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, messageId))
    expect(send?.state).toBe("sent")
  })

  it("un aviso que la tienda apagó no sale, y los demás siguen", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    templates = [
      approved(
        "gestoria_recordar_pago",
        "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}. Puedes pagarlo aquí.",
        true,
      ),
      approved(
        "gestoria_salio_envio",
        "Hola, {{1}}. Tu pedido {{2}} de {{3}} salió hoy. Aquí sigues tu envío.",
        true,
      ),
    ]
    const off = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "payment",
      enabled: false,
    })
    expect(off.status).toBe(200)
    expect(off.json.notices.find((n: Json) => n.notice === "payment").state).toBe("off")
    const stopped = await lateNotice("reminder", order!.id)
    const going = await lateNotice("on_the_way", order!.id)
    // «Salió el envío» sale solo si el pedido sigue en camino al enviarlo.
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "on_the_way" })
      .where(eq(saleOrder.id, order!.id))
    await sendWhatsApp(db.ownerDb, deps)
    await db.ownerDb.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, order!.id))
    const sends = await db.ownerDb.select().from(whatsappSend)
    expect(sends.find((s) => s.messageId === stopped)).toMatchObject({
      state: "out_of_window",
      error: "La tienda apagó este aviso",
    })
    expect(sends.find((s) => s.messageId === going)?.state).toBe("sent")
    await call("rosa", "PUT", `${base}/whatsapp/notices`, { notice: "payment", enabled: true })
  })

  it("«ya no queda» sale con Sofi apagada; pasadas 24 horas no puede, y si volvió a haber ya no sale", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    const [before] = await db.ownerDb
      .select()
      .from(productVariant)
      .where(eq(productVariant.id, variantId))
    await db.ownerDb.insert(saleOrderLine).values({
      storeId,
      orderId: order!.id,
      productId: before!.productId,
      variantId,
      position: 1,
      productName: "Botín Lima",
      variantName: "39",
      sku: before!.sku,
      quantity: 1,
      listUnitCents: 18900,
      autoUnitCents: 18900,
      floorUnitCents: 18900,
      unitCents: 18900,
    })
    const stock = (n: number) =>
      db.ownerDb.update(productVariant).set({ stock: n }).where(eq(productVariant.id, variantId))
    const stateOf = async (messageId: string) =>
      (await db.ownerDb.select().from(whatsappSend).where(eq(whatsappSend.messageId, messageId)))[0]
        ?.state
    await db.ownerDb.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, order!.id))
    await db.ownerDb.update(storeAgent).set({ enabled: false })
    await stock(0)
    const late = await lateNotice("sold_out", order!.id)
    await sendWhatsApp(db.ownerDb, deps)
    expect(await stateOf(late)).toBe("out_of_window")
    const inTime = await lateNotice("sold_out", order!.id)
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date() })
      .where(eq(conversation.id, (await ensureChat()).id))
    await sendWhatsApp(db.ownerDb, deps)
    expect(await stateOf(inTime)).toBe("sent")
    await stock(before!.stock)
    const stale = await lateNotice("sold_out", order!.id)
    await sendWhatsApp(db.ownerDb, deps)
    expect(await stateOf(stale)).toBe("rejected")
    await db.ownerDb.update(storeAgent).set({ enabled: true })
  })

  it("antes de enviar se revisa el pedido de ahora: lo que ya no corresponde no sale y queda dicho", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    templates = [
      approved(
        "gestoria_salio_envio",
        "Hola, {{1}}. Tu pedido {{2}} de {{3}} salió hoy. Aquí sigues tu envío.",
        true,
      ),
    ]
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "delivered" })
      .where(eq(saleOrder.id, order!.id))
    const stale = await lateNotice("on_the_way", order!.id)
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, stale))
    expect(send).toMatchObject({
      state: "rejected",
      error: "Ya no correspondía: el pedido ya se entregó.",
    })
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    await db.ownerDb.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, order!.id))
  })

  it("de un pedido anulado sí sale la devolución (y que se anuló, y su comprobante)", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    const before = order!.state
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "cancelled", cancelReason: "La clienta se arrepintió" })
      .where(eq(saleOrder.id, order!.id))
    const chat = await ensureChat()
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "system:orders",
        text: "Te devolvimos S/ 120 de tu pedido.",
        delivery: "unsent",
        detail: { orderNotice: "refunded", orderId: order!.id },
      })
      .returning({ id: conversationMessage.id })
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send?.state).toBe("sent")
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(1)
    await db.ownerDb
      .update(saleOrder)
      .set({ state: before, cancelReason: null })
      .where(eq(saleOrder.id, order!.id))
  })

  it("pasadas 24 horas, un aviso sin mensaje aprobado no espera y queda en la historia del pedido", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    const messageId = await lateNotice("changed", order!.id)
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, messageId))
    expect(send?.state).toBe("out_of_window")
    expect(send?.error).toMatch(/^No se pudo avisar por WhatsApp: pasaron 24 horas/)
  })

  it("«Esperando un mensaje aprobado» vence a las 72 horas", async () => {
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.storeId, storeId))
      .orderBy(asc(saleOrder.number))
    templates = []
    const fresh = await lateNotice("reminder", order!.id)
    const old = await lateNotice("reminder", order!.id)
    await db.ownerDb
      .update(conversationMessage)
      .set({ createdAt: new Date(Date.now() - 73 * 3_600_000) })
      .where(eq(conversationMessage.id, old))
    // Lo escrito antes de conectar no sale: el número se conectó «antes».
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ connectedAt: new Date(Date.now() - 80 * 3_600_000) })
      .where(eq(storeWhatsapp.storeId, storeId))
    await sendWhatsApp(db.ownerDb, deps)
    const sends = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(inArray(whatsappSend.messageId, [fresh, old]))
    expect(sends.find((s) => s.messageId === fresh)?.state).toBe("waiting_template")
    expect(sends.find((s) => s.messageId === old)).toMatchObject({
      state: "out_of_window",
      error: "No se pudo avisar por WhatsApp: el mensaje aprobado no llegó en 3 días.",
    })
  })

  it("si Meta frena por ritmo, no salió: queda para la vuelta siguiente sin caer al texto", async () => {
    const chat = await ensureChat()
    meta.set(`POST /v25.0/${NUMBER_ID}/messages`, () =>
      json({ error: { code: 4, message: "Application request limit reached" } }, 400),
    )
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "u-rosa",
        text: "Te escribo en un momento",
        delivery: "unsent",
      })
      .returning({ id: conversationMessage.id })
    await sendWhatsApp(db.ownerDb, deps)
    const tries = asked.filter((a) => a.url.pathname.endsWith("/messages")).length
    expect(tries).toBeGreaterThan(0)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send).toBeUndefined()
    metaAsUsual()
    await sendWhatsApp(db.ownerDb, deps)
    const [after] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(after?.state).toBe("sent")
  })

  it("la tienda ajusta las palabras: va a revisión con otro nombre y el botón no se toca", async () => {
    const bad = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "confirmed",
      body: "Mira lo nuevo en https://otra.example",
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.body).toBeTruthy()
    asked.length = 0
    const ok = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "confirmed",
      body: "Hola, {nombre}. Te guardamos tu pedido {pedido} de {tienda}. Aquí ves cómo va.",
    })
    expect(ok.status).toBe(200)
    const requested = asked.filter(
      (a) => a.method === "POST" && a.url.pathname.endsWith("/message_templates"),
    )
    const custom = requested.find((a) => a.body?.name === "gestoria_pedido_confirmado_t1")
    expect(custom?.body?.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "BODY",
          text: "Hola, {{1}}. Te guardamos tu pedido {{2}} de {{3}}. Aquí ves cómo va.",
        }),
      ]),
    )
    // El botón sigue abriendo la página del pedido.
    expect(JSON.stringify(custom?.body?.components)).toContain("/order/{{1}}")
    const [saved] = await db.ownerDb
      .select()
      .from(storeWhatsappNotice)
      .where(
        and(eq(storeWhatsappNotice.storeId, storeId), eq(storeWhatsappNotice.notice, "confirmed")),
      )
    expect(saved).toMatchObject({ notice: "confirmed", version: 1 })
    // Mientras WhatsApp revisa el texto de la tienda, sale el sugerido.
    const row = ok.json.notices.find((n: Json) => n.notice === "confirmed")
    expect(row.customState).toBe("missing")
    // Ventas no ve ni cambia los avisos.
    expect((await call("lucia", "GET", `${base}/whatsapp/notices`)).status).toBe(403)
  })
})

describe("perfil y frases", () => {
  it("se proponen, se quitan todas y nada falla; Ventas no las cambia", async () => {
    const first = await call("rosa", "GET", `${base}/whatsapp/profile`)
    expect(first.json.iceBreakers).toHaveLength(4)
    expect(first.json.profile.website).toBe("https://calzadosrosa.gestoria24.com")
    asked.length = 0
    const none = await call("rosa", "PUT", `${base}/whatsapp/profile`, { iceBreakers: [] })
    expect(none.status).toBe(200)
    expect(none.json).toMatchObject({ iceBreakers: [], chosen: true })
    expect(asked.find((a) => a.url.pathname.endsWith("/conversational_automation"))?.body).toEqual({
      prompts: [],
    })
    const back = await call("rosa", "PUT", `${base}/whatsapp/profile`, { iceBreakers: null })
    expect(back.json.iceBreakers).toEqual(back.json.suggested)
    const twice = await call("rosa", "PUT", `${base}/whatsapp/profile`, {
      iceBreakers: ["Hola", "hola"],
    })
    expect(twice.status).toBe(400)
    expect(
      (await call("lucia", "PUT", `${base}/whatsapp/profile`, { iceBreakers: [] })).status,
    ).toBe(403)
  })

  it("si Meta no deja escribirlo (la app del celular), queda dicho y se puede copiar", async () => {
    meta.set(`POST /v25.0/${NUMBER_ID}/conversational_automation`, () =>
      json(
        { error: { code: 100, message: "Not allowed", error_user_msg: "Cámbialo en tu app" } },
        400,
      ),
    )
    const res = await call("rosa", "PUT", `${base}/whatsapp/profile`, {
      iceBreakers: ["¿Tienen mi talla?"],
    })
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ problem: "Cámbialo en tu app", applied: null })
  })
})
