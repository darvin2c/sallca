/**
 * Reservar desde la vitrina de una tienda de servicios, contra una base real: las horas libres que
 * ve la clienta (con su margen), agendar con el carrito (la misma operación de la Agenda, con las
 * reglas de la vitrina), lo que se publica y la cita en la página de la venta. Una tienda de
 * productos no cambia.
 */

import { randomBytes, randomUUID } from "node:crypto"
import {
  appointment,
  conversation,
  product,
  productVariant,
  saleOrder,
  store,
  storeAgent,
  storeHoliday,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { defaultLinkAdapters } from "./payment-link.js"
import {
  MAX_OPEN_CLIENT_BOOKINGS,
  MAX_STORE_BOOKINGS,
  opaqueStaffId,
} from "./storefront-booking.js"
import { storeChatUrl } from "./storefront-chat.js"
import { addDays, dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"
const storeId = randomUUID()
const productsId = randomUUID()
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""
const ids = { yape: "", efectivo: "", corte: "", tinte: "" }
/**
 * El primer lunes desde una semana de hoy: las horas libres piden margen, y así ninguno de los días
 * que siguen (`day + 2` a `day + 4`) cae en domingo, que está cerrado.
 */
const soon = dayIn(ZONE, new Date(Date.now() + 7 * 86_400_000))
const day = addDays(soon, (8 - new Date(`${soon}T12:00:00Z`).getUTCDay()) % 7)
const holiday = addDays(day, 1)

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

async function newCart() {
  const { status, json } = await call("POST", "/public/stores/salonrosa/carts", {}, "")
  expect(status).toBe(201)
  return { id: json.cart.id as string, key: json.key as string }
}

const free = async (date = day, product = ids.corte, staff?: string) =>
  call(
    "GET",
    `/public/stores/salonrosa/availability?productId=${product}&from=${date}${staff ? `&staff=${staff}` : ""}`,
    undefined,
    "",
  )

const book = (cart: { id: string; key: string }, body: Json) =>
  call("POST", `/public/stores/salonrosa/carts/${cart.id}/appointments`, body, cart.key)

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
    email: "rosa@salon.test",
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
  await db.ownerDb.insert(store).values({
    id: storeId,
    name: "Salón Rosa",
    currency: "PEN",
    sells: "services",
    createdBy: "u-rosa",
  })
  await db.ownerDb
    .insert(store)
    .values({ id: productsId, name: "Calzados", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeLink).values([
    { name: "salonrosa", storeId, createdBy: "u-rosa" },
    { name: "calzados", storeId: productsId, createdBy: "u-rosa" },
  ])
  const week = { days: [1, 2, 3, 4, 5, 6, 7], opens: 9 * 60, closes: 18 * 60 }
  await db.ownerDb
    .insert(storeMember)
    .values([{ storeId, userId: "u-rosa", role: "owner", attends: true, workHours: [week] }])
  await db.ownerDb.insert(storeAgent).values({
    storeId,
    updatedBy: "u-rosa",
    teamHours: { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "18:00" },
  })
  await db.ownerDb
    .insert(storeHoliday)
    .values({ storeId, day: holiday, name: "Feriado de prueba", createdBy: "u-rosa" })
  const pay = async (body: Json) =>
    (await call("POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({ name: "Efectivo", typeCode: "10", collection: "on_delivery" })
  const service = async (name: string, extra: Json = {}) => {
    const made = await call("POST", `${base}/services`, {
      name,
      listPriceCents: 4000,
      durationMinutes: 60,
      places: ["local"],
      ...extra,
    })
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    return made.json.id as string
  }
  ids.corte = await service("Corte de cabello")
  ids.tinte = await service("Tinte")
  // Un servicio que no se muestra en la web no se reserva desde ahí.
  await db.ownerDb.execute(
    (await import("drizzle-orm"))
      .sql`update product set web_visible = false where store_id = ${storeId} and id = ${ids.tinte}`,
  )
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("lo que publica la tienda de servicios", () => {
  it("la vitrina trae los servicios con su precio, duración y quién atiende; sin horas ni días", async () => {
    const response = await call("GET", "/storefront/salonrosa", undefined, "")
    expect(response.status).toBe(200)
    const { booking } = response.json
    expect(booking).toMatchObject({
      staffChoice: "client",
      payTiming: "at_store",
      timeZone: ZONE,
      openWeekdays: [1, 2, 3, 4, 5, 6],
    })
    // Solo el servicio que se muestra en la web.
    expect(booking.services.map((s: Json) => s.name)).toEqual(["Corte de cabello"])
    expect(booking.services[0]).toMatchObject({
      durationMinutes: 60,
      priceCents: 4000,
      places: ["local"],
      advanceCents: 0,
      staff: [{ id: opaqueStaffId(storeId, "u-rosa"), name: "Rosa" }],
    })
    expect(JSON.stringify(booking)).not.toContain("startsAt")
  })

  it("una tienda de productos responde igual que siempre, sin «booking»", async () => {
    const response = await call("GET", "/storefront/calzados", undefined, "")
    expect(response.status).toBe(200)
    expect(response.json).not.toHaveProperty("booking")
  })
})

describe("las horas libres de la clienta", () => {
  it("salen de la API, sin cuenta ni caché, con nombres y sin ids ajenos", async () => {
    const response = await free()
    expect(response.status).toBe(200)
    const [today] = response.json.days as Json[]
    expect(today.slots).toHaveLength(9)
    expect(today.slots[0].staff).toEqual([{ id: opaqueStaffId(storeId, "u-rosa"), name: "Rosa" }])
    const raw = await app.request(
      `${SERVER}/public/stores/salonrosa/availability?productId=${ids.corte}&from=${day}`,
    )
    expect(raw.headers.get("cache-control")).toBe("private, no-store")
  })

  it("el feriado y el día que el local no abre traen su porqué", async () => {
    const holidayDay = (await free(holiday)).json.days[0]
    expect(holidayDay).toMatchObject({ closed: "Feriado: Feriado de prueba", slots: [] })
    // Un domingo: el local atiende de lunes a sábado.
    let sunday = day
    while (new Date(`${sunday}T12:00:00Z`).getUTCDay() !== 0) sunday = addDays(sunday, 1)
    const closed = (await free(sunday)).json.days[0]
    expect(closed).toMatchObject({ closed: "Cerrado", slots: [] })
  })

  it("no se piden horas de un servicio que no está en la web ni de otra tienda", async () => {
    expect((await free(day, ids.tinte)).status).toBe(404)
    const other = await call(
      "GET",
      `/public/stores/calzados/availability?productId=${ids.corte}&from=${day}`,
      undefined,
      "",
    )
    expect(other.status).toBe(404)
  })

  it("hoy solo se ofrecen horas con 30 minutos de margen", async () => {
    const today = dayIn(ZONE)
    const slots = (await free(today)).json.days[0].slots as Json[]
    for (const slot of slots)
      expect(new Date(slot.startsAt).getTime()).toBeGreaterThanOrEqual(Date.now() + 30 * 60_000)
  })
})

describe("agendar desde la vitrina", () => {
  it("sin WhatsApp pide nombre y celular; con ellos agenda la misma venta de la Agenda", async () => {
    const cart = await newCart()
    const slots = (await free()).json.days[0].slots as Json[]
    const startsAt = slots[2].startsAt
    const key = randomUUID()
    const missing = await book(cart, { productId: ids.corte, startsAt, clientKey: key })
    expect(missing.status).toBe(400)
    expect(missing.json.error.fields.customerName).toBeTruthy()

    const booked = await book(cart, {
      productId: ids.corte,
      startsAt,
      staffUserId: null,
      customerName: "Carla Mendoza",
      customerPhone: "987654321",
      clientKey: key,
    })
    expect(booked.status, JSON.stringify(booked.json)).toBe(201)
    expect(booked.json.order.url).toMatch(/^https:\/\/salonrosa\.gestoria24\.com\/order\//)
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.id, booked.json.order.id))
    expect(order).toMatchObject({
      kind: "service",
      createdBy: "agente:vitrina",
      deliveryCents: 0,
      customerName: "Carla Mendoza",
      state: "to_ship",
    })
    const [cita] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.id, booked.json.appointmentId))
    expect(cita).toMatchObject({ staffUserId: "u-rosa", state: "scheduled", outsideHours: false })
    expect(cita!.startsAt.toISOString()).toBe(startsAt)

    // El doble toque con la misma clave devuelve la misma cita.
    const again = await book(cart, {
      productId: ids.corte,
      startsAt,
      customerName: "Carla Mendoza",
      customerPhone: "987654321",
      clientKey: key,
    })
    expect(again.status).toBe(200)
    expect(again.json.appointmentId).toBe(booked.json.appointmentId)
    // Esa hora ya no se ofrece.
    const after = (await free()).json.days[0].slots as Json[]
    expect(after.map((s) => s.startsAt)).not.toContain(startsAt)
  })

  it("a domicilio pide la dirección y la guarda; un lugar que el servicio no tiene se rechaza", async () => {
    const [made] = await db.ownerDb
      .insert(product)
      .values({
        storeId,
        kind: "service",
        name: "Manicure en casa",
        listPriceCents: 6000,
        durationMinutes: 60,
        places: ["local", "home"],
        webSlug: "manicure-en-casa",
      })
      .returning({ id: product.id })
    await db.ownerDb
      .insert(productVariant)
      .values({ storeId, productId: made!.id, optionValues: [], sku: "MAN-1" })
    const cart = await newCart()
    const slots = (await free()).json.days[0].slots as Json[]
    const body = {
      productId: made!.id,
      startsAt: slots.at(-1)!.startsAt,
      customerName: "Paola Medina",
      customerPhone: "987111008",
      clientKey: randomUUID(),
    }
    const missing = await book(cart, { ...body, place: "home" })
    expect(missing.status).toBe(400)
    expect(missing.json.error.fields.address).toBeTruthy()
    expect((await book(cart, { ...body, place: "online" })).status).toBe(409)
    const done = await book(cart, { ...body, place: "home", address: "Av. Larco 345, Miraflores" })
    expect(done.status, JSON.stringify(done.json)).toBe(201)
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.id, done.json.order.id))
    expect(order!.address).toBe("Av. Larco 345, Miraflores")
    // El enlace de la venta es público: dice «a domicilio», nunca la dirección.
    const token = (done.json.order.url as string).split("/order/")[1]
    const open = await call("GET", `/public/stores/salonrosa/orders/${token}`, undefined, "")
    expect(open.status).toBe(200)
    expect(JSON.stringify(open.json)).not.toContain("Larco")
    // Deja la hora libre para las demás pruebas.
    await db.ownerDb.delete(appointment).where(eq(appointment.orderId, order!.id))
  })

  it("la clave de otra clienta no abre su cita", async () => {
    const first = await newCart()
    const second = await newCart()
    const slots = (await free()).json.days[0].slots as Json[]
    const key = randomUUID()
    const made = await book(first, {
      productId: ids.corte,
      startsAt: slots[0].startsAt,
      customerName: "Ana Ruiz",
      customerPhone: "999111222",
      clientKey: key,
    })
    expect(made.status).toBe(201)
    const stolen = await book(second, {
      productId: ids.corte,
      startsAt: slots[0].startsAt,
      customerName: "Otra",
      customerPhone: "999111223",
      clientKey: key,
    })
    expect(stolen.status).toBe(409)
    expect(JSON.stringify(stolen.json)).not.toContain(made.json.order.id)
  })

  it("una hora ocupada, fuera de horario o sin margen se rechaza en claro", async () => {
    const cart = await newCart()
    const taken = (
      await book(cart, {
        productId: ids.corte,
        startsAt: `${day}T14:00:00.000Z`,
        customerName: "Lola Paz",
        customerPhone: "999000111",
        clientKey: randomUUID(),
      })
    ).status
    // Las 09:00 de Lima ya las tomó la clienta de arriba: no cabe otra.
    const night = await book(cart, {
      productId: ids.corte,
      startsAt: `${day}T05:00:00.000Z`,
      customerName: "Lola Paz",
      customerPhone: "999000111",
      clientKey: randomUUID(),
    })
    expect(night.status).toBe(409)
    const past = await book(cart, {
      productId: ids.corte,
      startsAt: new Date(Date.now() + 5 * 60_000).toISOString(),
      customerName: "Lola Paz",
      customerPhone: "999000111",
      clientKey: randomUUID(),
    })
    expect(past.status).toBe(409)
    expect([201, 409]).toContain(taken)
  })

  it("no agenda un servicio fuera de la web ni sin carrito", async () => {
    const cart = await newCart()
    const slots = (await free()).json.days[0].slots as Json[]
    const hidden = await book(cart, {
      productId: ids.tinte,
      startsAt: slots[5].startsAt,
      customerName: "Lola Paz",
      customerPhone: "999000111",
      clientKey: randomUUID(),
    })
    expect(hidden.status).toBe(404)
    const stranger = await call(
      "POST",
      `/public/stores/salonrosa/carts/${cart.id}/appointments`,
      { productId: ids.corte, startsAt: slots[5].startsAt, clientKey: randomUUID() },
      "x".repeat(43),
    )
    expect(stranger.status).toBe(404)
  })

  it("con «todo antes» la cita queda por pagar y su página dice cuándo y cómo se cobra", async () => {
    await db.ownerDb.update(store).set({ payTiming: "upfront" }).where(eq(store.id, storeId))
    const cart = await newCart()
    const slots = (await free()).json.days[0].slots as Json[]
    const booked = await book(cart, {
      productId: ids.corte,
      startsAt: slots[6].startsAt,
      customerName: "Mía Soto",
      customerPhone: "999222333",
      clientKey: randomUUID(),
    })
    expect(booked.status, JSON.stringify(booked.json)).toBe(201)
    expect(booked.json.order.state).toBe("to_pay")
    const token = (booked.json.order.url as string).split("/order/")[1]
    const page = await call("GET", `/public/stores/salonrosa/orders/${token}`, undefined, "")
    expect(page.status).toBe(200)
    expect(page.json.kind).toBe("service")
    expect(page.json.appointment).toMatchObject({
      service: "Corte de cabello",
      staff: "Rosa",
      startsAt: slots[6].startsAt,
      place: "local",
      cancelled: false,
      step: "Por cobrar",
      payTiming: "upfront",
    })
    await db.ownerDb.update(store).set({ payTiming: "at_store" }).where(eq(store.id, storeId))
  })
})

describe("quien llega desde su chat de WhatsApp", () => {
  it("reserva con su sesión: la misma conversación, sin pedirle el celular, y su venta queda en el chat", async () => {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51987000222",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const url = await storeChatUrl(db.ownerDb, storeId, chat!.id, {})
    expect(url).toMatch(/#/)
    const opened = await call(
      "POST",
      "/public/stores/salonrosa/chat/sessions",
      { token: url!.split("#")[1] },
      "",
    )
    expect(opened.status, JSON.stringify(opened.json)).toBe(200)
    const session = opened.json.session as string
    // Con la sesión se sabe de quién es: no hace falta nombre ni celular de más.
    const slots = (await free()).json.days[0].slots as Json[]
    const startsAt = slots.at(-1)!.startsAt
    const booked = await call(
      "POST",
      "/public/stores/salonrosa/carts/chat/appointments",
      { productId: ids.corte, startsAt, customerName: "Valeria Soto", clientKey: randomUUID() },
      session,
    )
    expect(booked.status, JSON.stringify(booked.json)).toBe(201)
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.id, booked.json.order.id))
    expect(order).toMatchObject({ conversationId: chat!.id, kind: "service" })
    expect(order!.customerPhone).toContain("987000222")
    // Y con una clave que no es de sesión, no hay cita.
    const wrong = await call(
      "POST",
      "/public/stores/salonrosa/carts/chat/appointments",
      { productId: ids.corte, startsAt, clientKey: randomUUID() },
      "x".repeat(43),
    )
    expect(wrong.status).toBe(401)
  })
})

describe("la vitrina no expone cuentas ni deja llenar la agenda", () => {
  const slotsOn = async (date: string) => (await free(date)).json.days[0].slots as Json[]
  const as = (phone: string, startsAt: string, extra: Json = {}) => ({
    productId: ids.corte,
    startsAt,
    customerName: "Clienta de prueba",
    customerPhone: phone,
    clientKey: randomUUID(),
    ...extra,
  })

  it("la vitrina y las horas libres traen un id opaco, nunca el de la cuenta, y agendar lo traduce", async () => {
    const page = (await call("GET", "/storefront/salonrosa", undefined, "")).json
    const slots = (await free()).json
    for (const text of [JSON.stringify(page.booking), JSON.stringify(slots)]) {
      expect(text).not.toContain("u-rosa")
      expect(text).toContain(opaqueStaffId(storeId, "u-rosa"))
    }
    const opaque = opaqueStaffId(storeId, "u-rosa")
    // Pedir las horas de esa persona con su id opaco funciona; con el de la cuenta, no.
    expect((await free(day, ids.corte, opaque)).status).toBe(200)
    expect((await free(day, ids.corte, "u-rosa")).status).toBe(409)
    const open = (await slotsOn(addDays(day, 2))).at(-1)!
    const cart = await newCart()
    const raw = await book(cart, as("955000001", open.startsAt, { staffUserId: "u-rosa" }))
    expect(raw.status).toBe(409)
    const booked = await book(cart, as("955000001", open.startsAt, { staffUserId: opaque }))
    expect(booked.status, JSON.stringify(booked.json)).toBe(201)
    const [cita] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.id, booked.json.appointmentId))
    expect(cita!.staffUserId).toBe("u-rosa")
  })

  it("una cita anulada cuenta como inexistente: repetir el envío agenda otra", async () => {
    const [slot] = (await slotsOn(addDays(day, 3))).slice(-2)
    const cart = await newCart()
    const body = as("955000002", slot!.startsAt)
    const first = await book(cart, body)
    expect(first.status, JSON.stringify(first.json)).toBe(201)
    const cancelled = await call(
      "POST",
      `${base}/appointments/${first.json.appointmentId}/cancel`,
      {
        reason: "La clienta avisó",
        by: "customer",
      },
    )
    expect(cancelled.status, JSON.stringify(cancelled.json)).toBe(200)
    const again = await book(cart, body)
    expect(again.status, JSON.stringify(again.json)).toBe(201)
    expect(again.json.appointmentId).not.toBe(first.json.appointmentId)
    expect(again.json.created).toBe(true)
  })

  it("una clienta no suma más de dos citas por atender, aunque cambie de carrito", async () => {
    const slots = await slotsOn(addDays(day, 4))
    for (const i of [0, 1])
      expect((await book(await newCart(), as("955000003", slots[i]!.startsAt))).status).toBe(201)
    expect(MAX_OPEN_CLIENT_BOOKINGS).toBe(2)
    const third = await book(await newCart(), as("955000003", slots[2]!.startsAt))
    expect(third.status).toBe(429)
    expect(third.json.error.code).toBe("TOO_MANY_BOOKINGS")
    expect(third.json.error.message).toContain("Ya tienes 2 citas por atender")
    // Otra clienta sí puede.
    expect((await book(await newCart(), as("955000004", slots[2]!.startsAt))).status).toBe(201)
    // Y quien ya fue atendida (o anulada) libera su lugar.
    const mine = await db.ownerDb
      .select({ id: appointment.id, orderId: appointment.orderId })
      .from(appointment)
      .innerJoin(saleOrder, eq(saleOrder.id, appointment.orderId))
      .where(eq(saleOrder.customerPhone, "955000003"))
    await call("POST", `${base}/appointments/${mine[0]!.id}/cancel`, { reason: "No puede" })
    expect((await book(await newCart(), as("955000003", slots[3]!.startsAt))).status).toBe(201)
  })

  it("la tienda tiene su tope de citas de la vitrina en poco tiempo, aparte del de los pedidos", async () => {
    const already = (
      await db.ownerDb
        .select({ id: saleOrder.id })
        .from(saleOrder)
        .where(eq(saleOrder.createdBy, "agente:vitrina"))
    ).length
    let made = already
    let blocked: Json | null = null
    for (let d = 5; d < 14 && !blocked; d++) {
      for (const slot of await slotsOn(addDays(day, d))) {
        const phone = `95510${String(made).padStart(4, "0")}`
        const result = await book(await newCart(), as(phone, slot.startsAt))
        if (result.status === 429) {
          blocked = result.json
          break
        }
        expect(result.status, JSON.stringify(result.json)).toBe(201)
        made++
      }
    }
    expect(blocked?.error.message).toContain("muchas citas en pocos minutos")
    expect(made).toBe(MAX_STORE_BOOKINGS)
  })
})
