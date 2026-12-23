/**
 * Servicios con agenda: se vende un servicio de punta a punta (crearlo, ver sus horas libres, agendar,
 * cobrar por captura, cambiar la hora, «Llegó» y «Atendida»), se anula una cita pagada, dos citas de la
 * misma persona no se cruzan (tampoco si llegan a la vez), una tienda no ve las citas de otra y las
 * automatizaciones de entrega no tocan una venta de servicio. Contra una base real.
 */

import { randomUUID } from "node:crypto"
import {
  appointment,
  conversation,
  saleOrder,
  store,
  storeAgent,
  storeLink,
  storeMember,
  storePaymentMethod,
  type TeamHours,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { translated } from "./appointments.js"
import { cancelExpiredIn, prepareDueIn } from "./automations.js"
import { memoryBuckets } from "./files.js"
import { addDays, dayIn, weekdayOf } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"

let db: TestDb
const buckets = memoryBuckets()
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@salon.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@salon.test", name: "Mario Huamán" },
  lucia: { id: "u-lucia", email: "lucia@salon.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otro.test", name: "Ajena" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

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

async function call(who: Who, method: string, path: string, body?: unknown, form?: FormData) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${await tokenFor(who)}`,
      ...(form || body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(form ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  const json = (response.headers.get("content-type") ?? "").includes("json") && text
  return { status: response.status, json: (json ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", efectivo: "", corte: "", color: "" }
/** Un día a una semana de hoy (las horas libres piden margen y no miran el pasado). */
const day = dayIn(ZONE, new Date(Date.now() + 7 * 86_400_000))
const nextDay = addDays(day, 1)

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
    attachments: buckets.attachments,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Salón Rosa", currency: "PEN", sells: "services", createdBy: "u-rosa" },
    {
      id: otherStore,
      name: "Otro salón",
      currency: "PEN",
      sells: "services",
      createdBy: "u-ajena",
    },
  ])
  await db.ownerDb.insert(storeLink).values({ name: "salonrosa", storeId, createdBy: "u-rosa" })
  const week = { days: [1, 2, 3, 4, 5, 6, 7], opens: 9 * 60, closes: 18 * 60 }
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner", attends: true, workHours: [week] },
    {
      storeId,
      userId: "u-mario",
      role: "admin",
      addedBy: "u-rosa",
      attends: true,
      workHours: [week],
    },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: otherStore, userId: "u-ajena", role: "owner", attends: true, workHours: [week] },
  ])
  await db.ownerDb.insert(storeAgent).values({
    storeId,
    updatedBy: "u-rosa",
    teamHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "18:00" },
  })
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({ name: "Efectivo", typeCode: "10", collection: "on_delivery" })
  const service = await call("rosa", "POST", `${base}/services`, {
    name: "Corte de cabello",
    listPriceCents: 4000,
    durationMinutes: 60,
    places: ["local"],
  })
  expect(service.status).toBe(201)
  ids.corte = service.json.id
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

const slotsOf = async (date = day, staff?: string) => {
  const response = await call(
    "lucia",
    "GET",
    `${base}/availability?productId=${ids.corte}&from=${date}${staff ? `&staff=${staff}` : ""}`,
  )
  expect(response.status).toBe(200)
  return (response.json.days as Json[])[0]!.slots as Json[]
}

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])
async function payByCapture(orderId: string, amountCents: number) {
  const form = new FormData()
  form.set("amountCents", String(amountCents))
  form.set("captura", new File([png], "captura.png", { type: "image/png" }))
  const sent = await call("lucia", "POST", `${base}/orders/${orderId}/receipt`, undefined, form)
  expect(sent.status).toBe(200)
  const payment = (sent.json.order.payments as Json[]).find((p) => p.status === "to_confirm")!
  return call("lucia", "POST", `${base}/orders/${orderId}/payments/${payment.id}/review`, {
    decision: "confirm",
  })
}

describe("vender un servicio de punta a punta", () => {
  let appointmentId = ""
  let orderId = ""

  it("el horario del local y de la persona dan las horas libres (de 15 a 60 minutos de paso)", async () => {
    const slots = await slotsOf()
    // De 09:00 a 18:00, citas de 60 minutos con paso de 60: nueve horas, atiende Rosa o Mario.
    expect(slots).toHaveLength(9)
    expect(slots[0]!.startsAt).toBe(`${day}T14:00:00.000Z`)
    expect(slots[0]!.staff.map((s: Json) => s.name).sort()).toEqual(["Mario Huamán", "Rosa Quispe"])
  })

  it("«Cuándo te pagan: todo antes» agenda por pagar y la hora queda reservada", async () => {
    const set = await call("rosa", "PATCH", `${base}/schedule`, { payTiming: "upfront" })
    expect(set.json.payTiming).toBe("upfront")
    const slots = await slotsOf()
    const booked = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: slots[0]!.startsAt,
      staffUserId: "u-rosa",
      customerName: "Carla Mendoza",
      customerPhone: "+51 987 654 321",
      channel: "whatsapp",
      paymentMethodId: ids.yape,
    })
    expect(booked.status).toBe(201)
    const a = booked.json.appointment
    appointmentId = a.id
    orderId = a.orderId
    expect(a).toMatchObject({ state: "scheduled", step: "to_pay", staffName: "Rosa Quispe" })
    expect(a.path.map((s: Json) => s.label)).toEqual([
      "Por cobrar",
      "Pago por confirmar",
      "Pagada",
      "Atendida",
    ])
    // Rosa ya no está libre a esa hora; Mario sí.
    const after = await slotsOf()
    expect(after[0]!.staff.map((s: Json) => s.name)).toEqual(["Mario Huamán"])
  })

  it("la captura y su confirmación dejan la venta pagada, sin entrega ni stock", async () => {
    const confirmed = await payByCapture(orderId, 4000)
    expect(confirmed.status).toBe(200)
    const detail = await call("lucia", "GET", `${base}/appointments/${appointmentId}`)
    expect(detail.json.appointment).toMatchObject({ step: "paid", orderState: "to_ship" })
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    expect(row).toMatchObject({ kind: "service", deliveryCents: 0, courierId: null })
    // Sin `service`, la app abre la venta como un pedido con su empaque y su entrega.
    const sale = await call("lucia", "GET", `${base}/orders/${orderId}`)
    expect(sale.json.order).toMatchObject({
      service: true,
      appointmentId,
      step: "paid",
      missing: [],
    })
  })

  it("cambiar la hora es la misma cita y la misma venta; la asistencia vuelve a pendiente", async () => {
    await call("lucia", "POST", `${base}/appointments/${appointmentId}/confirm`)
    const slots = await slotsOf()
    const moved = await call("lucia", "POST", `${base}/appointments/${appointmentId}/move`, {
      startsAt: slots[2]!.startsAt,
      version: 2,
    })
    expect(moved.status).toBe(200)
    expect(moved.json.appointment).toMatchObject({
      id: appointmentId,
      orderId,
      attendance: "pending",
      step: "paid",
      version: 3,
    })
    expect(moved.json.appointment.startsAt).toBe(slots[2]!.startsAt)
    const stale = await call("lucia", "POST", `${base}/appointments/${appointmentId}/move`, {
      startsAt: slots[3]!.startsAt,
      version: 1,
    })
    expect(stale.status).toBe(409)
  })

  it("«No vino» solo después de la hora; «Llegó» y «Atendida» cierran la venta", async () => {
    const early = await call("lucia", "POST", `${base}/appointments/${appointmentId}/no-show`)
    expect(early.status).toBe(409)
    expect(early.json.error.message).toContain("Todavía no es la hora")
    const arrived = await call("lucia", "POST", `${base}/appointments/${appointmentId}/arrived`)
    expect(arrived.json.appointment.arrivedAt).not.toBeNull()
    const done = await call("lucia", "POST", `${base}/appointments/${appointmentId}/attended`, {})
    expect(done.status).toBe(200)
    expect(done.json.appointment).toMatchObject({
      state: "attended",
      step: "delivered",
      orderState: "delivered",
    })
    const again = await call("lucia", "POST", `${base}/appointments/${appointmentId}/attended`, {})
    expect(again.status).toBe(409)
    // Reportes la cuenta como atendida: un servicio no mueve stock.
    const report = await call("rosa", "GET", `${base}/reports`)
    expect((report.json.report ?? report.json).products).toContainEqual(
      expect.objectContaining({ productId: ids.corte, sold: 1 }),
    )
    const events = await call("lucia", "GET", `${base}/orders/${orderId}`)
    const steps = (events.json.order.events as Json[])
      .filter((e) => e.action === "appointment")
      .map((e) => e.detail.step)
    expect(steps).toEqual(expect.arrayContaining(["booked", "moved", "arrived", "attended"]))
  })

  it("en la agenda del día cada cita lleva su paso, y la lista de ventas filtra por quién atiende", async () => {
    const agenda = await call("lucia", "GET", `${base}/agenda?day=${day}&view=week`)
    expect(agenda.status).toBe(200)
    expect(agenda.json.appointments).toHaveLength(1)
    const mine = await call(
      "lucia",
      "GET",
      `${base}/orders?filtro=delivered&staff=u-rosa&kind=service`,
    )
    expect(mine.json.orders.map((o: Json) => o.id)).toEqual([orderId])
    const none = await call("lucia", "GET", `${base}/orders?filtro=delivered&staff=u-mario`)
    expect(none.json.orders).toEqual([])
  })
})

describe("anular una cita pagada", () => {
  it("anula la venta con su regla de siempre y la hora queda libre", async () => {
    const slots = await slotsOf(nextDay)
    const booked = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: slots[0]!.startsAt,
      staffUserId: "u-rosa",
      customerName: "Diana Paz",
      customerPhone: "+51 987 000 111",
      channel: "whatsapp",
      paymentMethodId: ids.yape,
    })
    const { id, orderId } = booked.json.appointment
    await payByCapture(orderId, 4000)
    const preview = await call("rosa", "POST", `${base}/appointments/${id}/cancel/preview`, {
      refundAll: true,
    })
    expect(preview.status).toBe(200)
    const cancelled = await call("rosa", "POST", `${base}/appointments/${id}/cancel`, {
      reason: "La clienta avisó que no puede",
      by: "customer",
      refundAll: true,
    })
    expect(cancelled.status).toBe(200)
    expect(cancelled.json.appointment).toMatchObject({
      state: "cancelled",
      cancelledBy: "customer",
      orderState: "cancelled",
      step: "cancelled",
    })
    const again = await slotsOf(nextDay, "u-rosa")
    expect(again[0]!.startsAt).toBe(slots[0]!.startsAt)
  })
})

describe("dos citas de la misma persona no se cruzan", () => {
  it("la misma hora se rechaza en claro, con otra persona se puede", async () => {
    const slots = await slotsOf(nextDay)
    const body = (staffUserId: string | null, name: string) => ({
      productId: ids.corte,
      startsAt: slots[4]!.startsAt,
      staffUserId,
      customerName: name,
      customerPhone: "+51 987 111 222",
      channel: "whatsapp",
      paymentMethodId: ids.efectivo,
    })
    await call("rosa", "PATCH", `${base}/schedule`, { payTiming: "at_store" })
    const first = await call("lucia", "POST", `${base}/appointments`, body("u-mario", "Ana"))
    expect(first.status).toBe(201)
    expect(first.json.appointment.step).toBe("to_pay")
    expect(first.json.appointment.orderState).toBe("to_ship")
    const second = await call("lucia", "POST", `${base}/appointments`, body("u-mario", "Beto"))
    expect(second.status).toBe(409)
    expect(second.json.error.message).toContain("ya tiene una cita")
    const other = await call("lucia", "POST", `${base}/appointments`, body("u-rosa", "Beto"))
    expect(other.status).toBe(201)
    // «Cualquiera»: con las dos ocupadas no hay a quién asignar.
    const nobody = await call("lucia", "POST", `${base}/appointments`, body(null, "Cleo"))
    expect(nobody.status).toBe(409)
  })

  it("con tres a la vez gana una y las otras reciben el 409 en español", async () => {
    const slots = await slotsOf(nextDay)
    const results = await Promise.all(
      ["Uno", "Dos", "Tres"].map((name) =>
        call("lucia", "POST", `${base}/appointments`, {
          productId: ids.corte,
          startsAt: slots[6]!.startsAt,
          staffUserId: "u-mario",
          customerName: name,
          customerPhone: "+51 987 333 444",
          channel: "whatsapp",
          paymentMethodId: ids.efectivo,
        }),
      ),
    )
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409])
    for (const lost of results.filter((r) => r.status === 409))
      expect(lost.json.error.message).toMatch(/ya tiene una cita|ya no está libre/)
  })

  it("el equipo agenda fuera de horario a sabiendas, nunca sobre otra cita", async () => {
    const late = `${nextDay}T23:00:00.000Z`
    const refused = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: late,
      staffUserId: "u-rosa",
      customerName: "Eli",
      customerPhone: "+51 987 555 666",
      channel: "whatsapp",
      paymentMethodId: ids.efectivo,
    })
    expect(refused.status).toBe(409)
    const ok = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: late,
      staffUserId: "u-rosa",
      outsideHours: true,
      customerName: "Eli",
      customerPhone: "+51 987 555 666",
      channel: "whatsapp",
      paymentMethodId: ids.efectivo,
    })
    expect(ok.status).toBe(201)
    expect(ok.json.appointment.outsideHours).toBe(true)
    const over = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: `${nextDay}T23:30:00.000Z`,
      staffUserId: "u-rosa",
      outsideHours: true,
      customerName: "Fer",
      customerPhone: "+51 987 555 777",
      channel: "whatsapp",
      paymentMethodId: ids.efectivo,
    })
    expect(over.status).toBe(409)
    expect(over.json.error.message).toContain("ya tiene una cita")
  })

  it("agendada desde un chat sin decir el canal, la venta viene por el de ese chat", async () => {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({ storeId, channel: "whatsapp", customerName: "Gina", createdBy: "canal" })
      .returning({ id: conversation.id })
    const ok = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: `${nextDay}T21:00:00.000Z`,
      staffUserId: "u-rosa",
      outsideHours: true,
      customerName: "Gina",
      conversationId: chat!.id,
      paymentMethodId: ids.efectivo,
    })
    expect(ok.status, JSON.stringify(ok.json)).toBe(201)
    const [sale] = await db.ownerDb
      .select({ channel: saleOrder.channel })
      .from(saleOrder)
      .where(eq(saleOrder.conversationId, chat!.id))
    expect(sale?.channel).toBe("whatsapp")
  })
})

describe("cada tienda ve lo suyo", () => {
  it("otra tienda no ve ni toca las citas de esta", async () => {
    const [mine] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.storeId, storeId))
      .limit(1)
    const peek = await call("ajena", "GET", `/api/stores/${otherStore}/appointments/${mine!.id}`)
    expect(peek.status).toBe(404)
    const meddle = await call("ajena", "GET", `/api/stores/${storeId}/agenda?day=${day}`)
    expect([403, 404]).toContain(meddle.status)
    const agenda = await call(
      "ajena",
      "GET",
      `/api/stores/${otherStore}/agenda?day=${nextDay}&view=week`,
    )
    expect(agenda.json.appointments).toEqual([])
  })

  it("quien tiene citas por atender no sale del equipo", async () => {
    const out = await call("rosa", "DELETE", `${base}/team/u-mario`)
    expect(out.status).toBe(409)
    expect(out.json.error.message).toContain("citas")
  })
})

describe("las automatizaciones de entrega no tocan una venta de servicio", () => {
  it("no la preparan ni la anulan; lo reservado sin pagar sí se libera con su cita", async () => {
    const [kept] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.kind, "service"))
      .limit(1)
    expect(kept).toBeTruthy()
    const afterDay = new Date(Date.now() + 30 * 86_400_000)
    const ready = await prepareDueIn(db.ownerDb, storeId, ZONE, afterDay)
    expect(ready.prepared).toBe(0)
    const atStore = await db.ownerDb
      .select({ id: saleOrder.id, state: saleOrder.state, packedAt: saleOrder.packedAt })
      .from(saleOrder)
      .where(eq(saleOrder.state, "to_ship"))
    expect(atStore.length).toBeGreaterThan(0)
    expect(atStore.every((o) => o.packedAt === null)).toBe(true)
    await cancelExpiredIn(db.ownerDb, storeId, afterDay)
    const stillShip = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(eq(saleOrder.state, "to_ship"))
    expect(stillShip.length).toBe(atStore.length)

    // Por pagar con la hora reservada: al vencer se anula la venta y su cita deja libre la hora.
    await call("rosa", "PATCH", `${base}/schedule`, { payTiming: "upfront" })
    const slots = await slotsOf(addDays(day, 2))
    const held = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: slots[0]!.startsAt,
      staffUserId: "u-rosa",
      customerName: "Gina",
      customerPhone: "+51 987 888 999",
      channel: "whatsapp",
      paymentMethodId: ids.yape,
    })
    expect(held.status).toBe(201)
    const cancelled = await cancelExpiredIn(db.ownerDb, storeId, afterDay)
    expect(cancelled).toBeGreaterThanOrEqual(1)
    const [row] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.id, held.json.appointment.id))
    expect(row).toMatchObject({ state: "cancelled" })
    // Los métodos de pago siguen intactos.
    expect(await db.ownerDb.select().from(storePaymentMethod)).not.toHaveLength(0)
  })
})

describe("el catálogo de una tienda de servicios", () => {
  it("la lista del catálogo trae el servicio con su duración, y «Ya no se vende» lo saca de las horas libres", async () => {
    const created = await call("rosa", "POST", `${base}/services`, {
      name: "Peinado de fiesta",
      listPriceCents: 6000,
      durationMinutes: 90,
    })
    expect(created.status).toBe(201)
    const listed = await call("rosa", "GET", `${base}/catalog`)
    const row = (listed.json.products as Json[]).find((p) => p.id === created.json.id)!
    expect(row).toMatchObject({ kind: "service", durationMinutes: 90, listPriceCents: 6000 })

    const stopped = await call("rosa", "PATCH", `${base}/services/${created.json.id}`, {
      onSale: false,
    })
    expect(stopped.status).toBe(200)
    const after = await call("rosa", "GET", `${base}/services`)
    expect((after.json.services as Json[]).find((s) => s.id === created.json.id)!.status).toBe(
      "discontinued",
    )
    const back = await call("rosa", "PATCH", `${base}/services/${created.json.id}`, {
      onSale: true,
      staff: ["u-mario"],
      places: ["local", "online"],
    })
    expect(back.status).toBe(200)
    const again = await call("rosa", "GET", `${base}/services`)
    expect((again.json.services as Json[]).find((s) => s.id === created.json.id)).toMatchObject({
      status: null,
      staff: ["u-mario"],
      places: ["local", "online"],
    })
  })
})

describe("lo que corrigió la revisión", () => {
  const productsStore = randomUUID()
  const bookAt = async (date: string, index: number, extra: Json = {}) => {
    const slots = await slotsOf(date, "u-mario")
    const booked = await call("lucia", "POST", `${base}/appointments`, {
      productId: ids.corte,
      startsAt: slots[index]!.startsAt,
      staffUserId: "u-mario",
      customerName: "Clienta de prueba",
      customerPhone: "+51 987 111 222",
      channel: "whatsapp",
      paymentMethodId: ids.efectivo,
      ...extra,
    })
    expect(booked.status, JSON.stringify(booked.json)).toBe(201)
    return booked.json.appointment as Json
  }

  beforeAll(async () => {
    await call("rosa", "PATCH", `${base}/schedule`, { payTiming: "at_store" })
  })

  it("«Entregado» no cierra una venta de servicio: solo «Atendida»", async () => {
    const a = await bookAt(addDays(day, 3), 0)
    expect(a.orderState).toBe("to_ship")
    const delivered = await call("lucia", "POST", `${base}/orders/${a.orderId}/delivered`, {})
    expect(delivered.status).toBe(409)
    expect(delivered.json.error.code).toBe("SERVICE_ORDER")
    for (const route of ["shipped", "packed"]) {
      const response = await call("lucia", "POST", `${base}/orders/${a.orderId}/${route}`, {})
      expect(response.status, route).toBe(409)
    }
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, a.orderId))
    expect(order!.state).toBe("to_ship")
  })

  it("«Atendida» no se marca antes de la hora, salvo que la persona ya haya llegado", async () => {
    const a = await bookAt(addDays(day, 3), 1)
    const early = await call("lucia", "POST", `${base}/appointments/${a.id}/attended`, {})
    expect(early.status).toBe(409)
    expect(early.json.error.code).toBe("TOO_EARLY")
    expect(early.json.error.message).toContain("Todavía no es la hora")
    await call("lucia", "POST", `${base}/appointments/${a.id}/arrived`)
    const done = await call("lucia", "POST", `${base}/appointments/${a.id}/attended`, {
      collectedCents: 4000,
      payments: [{ methodId: ids.efectivo, amountCents: 4000 }],
    })
    expect(done.status, JSON.stringify(done.json)).toBe(200)
    expect(done.json.appointment.state).toBe("attended")
  })

  it("«No vino» deja de sumar en lo que falta cobrar; con otra hora vuelve a sumar", async () => {
    const customerName = "Clienta que no vino"
    const phone = "+51 987 333 444"
    const a = await bookAt(addDays(day, 5), 0, { customerName, customerPhone: phone })
    const owed = async () => {
      const report = await call("rosa", "GET", `${base}/reports`)
      const home = await call("rosa", "GET", `${base}/home`)
      const list = await call("rosa", "GET", `${base}/customers`)
      const due = (report.json.report ?? report.json).pending.due as Json
      expect((home.json.home ?? home.json).figures.due).toEqual(due)
      const customer = (list.json.customers as Json[]).find((c) => c.name === customerName)!
      const record = await call("rosa", "GET", `${base}/customers/${customer.id}`)
      const sale = ((record.json.customer ?? record.json).orders as Json[]).find(
        (o) => o.id === a.orderId,
      )!
      return { ...due, customer: customer.dueCents, noShow: sale.noShow } as Json
    }
    const before = await owed()
    expect(before).toMatchObject({ customer: 4000, noShow: false })
    // La cita ya pasó: hace dos horas.
    const past = Date.now() - 7_200_000
    await db.ownerDb
      .update(appointment)
      .set({ startsAt: new Date(past), endsAt: new Date(past + 3_600_000) })
      .where(eq(appointment.id, a.id))
    const missed = await call("lucia", "POST", `${base}/appointments/${a.id}/no-show`)
    expect(missed.status, JSON.stringify(missed.json)).toBe(200)
    // Su venta sigue abierta con su saldo; solo deja de sumar.
    expect(missed.json.appointment).toMatchObject({
      orderState: "to_ship",
      balance: { dueCents: 4000 },
    })
    expect(await owed()).toEqual({
      orders: before.orders - 1,
      cents: before.cents - 4000,
      customer: 0,
      noShow: true,
    })
    const moved = await call("lucia", "POST", `${base}/appointments/${a.id}/move`, {
      startsAt: a.startsAt,
      staffUserId: "u-mario",
      version: missed.json.appointment.version,
    })
    expect(moved.status, JSON.stringify(moved.json)).toBe(200)
    expect(await owed()).toEqual(before)
  })

  it("lo que mandó y nadie revisó sigue «por confirmar» aunque no haya venido", async () => {
    const a = await bookAt(addDays(day, 6), 0, { paymentMethodId: ids.yape })
    const pending = async () => {
      const report = await call("rosa", "GET", `${base}/reports`)
      return (report.json.report ?? report.json).pending as Json
    }
    const before = await pending()
    const form = new FormData()
    form.set("amountCents", "1500")
    form.set("captura", new File([png], "captura.png", { type: "image/png" }))
    const sent = await call("lucia", "POST", `${base}/orders/${a.orderId}/receipt`, undefined, form)
    expect(sent.status, JSON.stringify(sent.json)).toBe(200)
    await db.ownerDb.update(appointment).set({ state: "no_show" }).where(eq(appointment.id, a.id))
    const after = await pending()
    expect(after.toConfirm.cents).toBe(before.toConfirm.cents + 1500)
    expect(after.due.cents).toBe(before.due.cents - 4000)
  })

  it("quien iba a pagar por Yape y paga en el local: al llegar ya no vence, y «Atendida» lo cobra", async () => {
    const a = await bookAt(addDays(day, 4), 1, { paymentMethodId: ids.yape })
    expect(a.orderState).toBe("to_pay")
    const attend = (body: Json) =>
      call("lucia", "POST", `${base}/appointments/${a.id}/attended`, body)
    await call("lucia", "POST", `${base}/appointments/${a.id}/arrived`)
    await cancelExpiredIn(db.ownerDb, storeId, new Date(Date.parse(a.startsAt) + 3_600_000))
    const unpaid = await attend({})
    expect(unpaid.status).toBe(400)
    const done = await attend({ collectedCents: 4000, methodId: ids.efectivo })
    expect(done.status, JSON.stringify(done.json)).toBe(200)
    expect(done.json.appointment).toMatchObject({ state: "attended", orderState: "delivered" })
    expect(done.json.appointment.balance).toMatchObject({ dueCents: 0, paid: true })
  })

  it("a domicilio, el equipo agenda sin dirección y la escribe después; sin lugar va al local si lo tiene", async () => {
    const made = async (name: string, places: string[]) => {
      const response = await call("rosa", "POST", `${base}/services`, {
        name,
        listPriceCents: 5000,
        durationMinutes: 60,
        places,
      })
      expect(response.status, JSON.stringify(response.json)).toBe(201)
      return response.json.id as string
    }
    const homeOnly = await made("Masaje a domicilio", ["home"])
    const both = await made("Manicure", ["home", "local"])
    for (const [productId, place, index] of [
      [homeOnly, "home", 2],
      [both, "local", 3],
    ] as const) {
      const slots = await slotsOf(addDays(day, 3), "u-mario")
      const booked = await call("lucia", "POST", `${base}/appointments`, {
        productId,
        startsAt: slots[index]!.startsAt,
        staffUserId: "u-mario",
        customerName: "Clienta de prueba",
        customerPhone: "+51 987 111 222",
        channel: "whatsapp",
        paymentMethodId: ids.efectivo,
      })
      expect(booked.status, JSON.stringify(booked.json)).toBe(201)
      const [row] = await db.ownerDb
        .select()
        .from(appointment)
        .where(eq(appointment.id, booked.json.appointment.id))
      expect(row!.place).toBe(place)
      const path = `${base}/appointments/${row!.id}/address`
      expect((await call("lucia", "POST", path, { address: "  " })).status).toBe(400)
      const written = await call("lucia", "POST", path, { address: "Av. Larco 345, Miraflores" })
      if (place === "home") {
        expect(written.status, JSON.stringify(written.json)).toBe(200)
        expect(written.json.appointment.address).toBe("Av. Larco 345, Miraflores")
        // Quien no es de la tienda no la cambia.
        expect(
          (await call("ajena", "POST", path, { address: "Otra 1" })).status,
        ).toBeGreaterThanOrEqual(403)
        await call("lucia", "POST", `${base}/appointments/${row!.id}/cancel`, {
          reason: "Ya no puede",
          by: "customer",
        })
        expect((await call("lucia", "POST", path, { address: "Otra 1" })).status).toBe(409)
      } else expect(written.status).toBe(409)
    }
  })

  it("«Cuándo te pagan» es de las tiendas de servicios: una de productos lo rechaza", async () => {
    await db.ownerDb
      .insert(store)
      .values({ id: productsStore, name: "Calzados", currency: "PEN", createdBy: "u-rosa" })
    await db.ownerDb
      .insert(storeMember)
      .values({ storeId: productsStore, userId: "u-rosa", role: "owner" })
    const response = await call("rosa", "PATCH", `/api/stores/${productsStore}/schedule`, {
      payTiming: "upfront",
    })
    expect(response.status).toBe(409)
    expect(response.json.error.code).toBe("NOT_SERVICES")
    const [after] = await db.ownerDb.select().from(store).where(eq(store.id, productsStore))
    expect(after!.payTiming).toBe("at_store")
  })

  it("un deadlock (40P01) se dice como «otra persona cambió esta cita», no como un cruce", () => {
    let said: { message?: string; code?: string } = {}
    try {
      translated({ cause: { code: "40P01" } })
    } catch (error) {
      said = error as typeof said
    }
    expect(said.code).toBe("APPOINTMENT_BUSY")
    expect(said.message).toBe("Otra persona cambió esta cita al mismo tiempo; vuelve a intentarlo.")
    expect(said.message).not.toContain("ya tiene una cita")
  })

  it("cambiar la hora y anular a la vez no se traban: siempre la venta primero", async () => {
    for (let i = 0; i < 4; i++) {
      const a = await bookAt(addDays(day, 4), i)
      const slots = await slotsOf(addDays(day, 5), "u-mario")
      const [moved, cancelled] = await Promise.all([
        call("lucia", "POST", `${base}/appointments/${a.id}/move`, {
          startsAt: slots[i]!.startsAt,
        }),
        call("lucia", "POST", `${base}/appointments/${a.id}/cancel`, { reason: "Prueba" }),
      ])
      for (const r of [moved, cancelled]) {
        expect([200, 409]).toContain(r.status)
        expect(JSON.stringify(r.json)).not.toContain("ya tiene una cita")
      }
      expect(cancelled.status === 200 || moved.status === 200).toBe(true)
    }
  })
})

describe("el horario por día: sábado corto y domingo cerrado", () => {
  // El primer sábado después de las citas de las otras pruebas, y el domingo siguiente.
  let saturday = addDays(day, 14)
  while (weekdayOf(saturday) !== 5) saturday = addDays(saturday, 1)
  const sunday = addDays(saturday, 1)
  const full = { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "18:00" }
  const setLocal = (teamHours: TeamHours) =>
    db.ownerDb.update(storeAgent).set({ teamHours }).where(eq(storeAgent.storeId, storeId))
  afterAll(async () => {
    await setLocal(full)
  })

  it("el local cierra el domingo y el sábado termina antes", async () => {
    await setLocal({
      days: [1, 2, 3, 4, 5, 6],
      from: "09:00",
      to: "18:00",
      byDay: { "6": { from: "09:00", to: "13:00" } },
    })
    const lastHour = (slots: Json[]) => slots.at(-1)!.startsAt
    const sat = await slotsOf(saturday)
    // De 09:00 a 13:00 con citas de 60 minutos: cuatro horas, la última a las 12:00 (17:00 UTC).
    expect(sat).toHaveLength(4)
    expect(lastHour(sat)).toBe(`${saturday}T17:00:00.000Z`)
    expect(await slotsOf(sunday)).toHaveLength(0)
    expect(await slotsOf(addDays(saturday, 2))).toHaveLength(9)
  })

  it("una persona con sábado corto y domingo cerrado, dentro del horario del local", async () => {
    await setLocal(full)
    const patched = await call("rosa", "PATCH", `${base}/team/u-mario/schedule`, {
      workHours: [
        { days: [1, 2, 3, 4, 5], opens: 9 * 60, closes: 18 * 60 },
        { days: [6], opens: 10 * 60, closes: 12 * 60 },
      ],
    })
    expect(patched.status).toBe(200)
    try {
      const sat = await slotsOf(saturday, "u-mario")
      expect(sat).toHaveLength(2)
      expect(sat[0]!.startsAt).toBe(`${saturday}T15:00:00.000Z`)
      expect(await slotsOf(sunday, "u-mario")).toHaveLength(0)
      // Rosa sigue atendiendo el domingo.
      expect((await slotsOf(sunday, "u-rosa")).length).toBeGreaterThan(0)
    } finally {
      await call("rosa", "PATCH", `${base}/team/u-mario/schedule`, {
        workHours: [{ days: [1, 2, 3, 4, 5, 6, 7], opens: 9 * 60, closes: 18 * 60 }],
      })
    }
  })
})
