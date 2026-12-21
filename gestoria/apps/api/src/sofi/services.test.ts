/**
 * Sofi en una tienda de servicios, con un modelo controlado (nunca la red) y una base real: ve las
 * horas libres, propone, agenda, cambia la hora y cancela solo con lo que consultó en el turno y con
 * una propuesta que la clienta ya vio; nunca fuera de horario ni sobre otra cita; las tiendas de
 * productos no cambian.
 */
import { randomUUID } from "node:crypto"
import {
  appointment,
  conversation,
  conversationMessage,
  orderEvent,
  saleOrder,
  store,
  storeAgent,
  storeHoliday,
  storeLink,
  storeMember,
  storePaymentMethod,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "../app.js"
import { memoryBuckets } from "../files.js"
import { addDays, dayIn } from "../time.js"
import { type ChatModel, type ChatRequest, type ModelReply, toolCall } from "./model.js"
import { DEFAULT_CHOICES } from "./options.js"
import { remindAppointmentsIn, reminderMessage, staleReminderReason } from "./reminders.js"
import { proposalKey, SOFI_SERVICE_RULES, saysHour, slotKey } from "./services.js"
import { answer, SOFI_RULES } from "./sofi.js"
import { bargainOf, newTrace, runTool, SOFI_TOOLS, type SofiToolContext, toolsOf } from "./tools.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const buckets = memoryBuckets()
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function call(method: string, path: string, body?: unknown) {
  const iat = Math.floor(Date.now() / 1000)
  const token = await new SignJWT({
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
    .sign(privateKey)
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const ids = { corte: "", color: "", yape: "", efectivo: "" }
const now = new Date()
/** Un día a una semana de hoy: las horas libres piden margen y no miran el pasado. */
const day = dayIn(ZONE, new Date(now.getTime() + 7 * 86_400_000))
const holiday = addDays(day, 2)
const today = dayIn(ZONE, now)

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
  await call("GET", "/api/me")
  await db.ownerDb.insert(store).values({
    id: storeId,
    name: "Salón Aura",
    currency: "PEN",
    sells: "services",
    createdBy: "u-rosa",
  })
  await db.ownerDb.insert(storeLink).values({ name: "salonaura", storeId, createdBy: "u-rosa" })
  const week = { days: [1, 2, 3, 4, 5, 6, 7], opens: 9 * 60, closes: 18 * 60 }
  await db.ownerDb
    .insert(storeMember)
    .values([{ storeId, userId: "u-rosa", role: "owner", attends: true, workHours: [week] }])
  await db.ownerDb.insert(storeAgent).values({
    storeId,
    updatedBy: "u-rosa",
    enabled: true,
    teamHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "18:00" },
  })
  await db.ownerDb
    .insert(storeHoliday)
    .values({ storeId, day: holiday, name: "Día de la prueba", createdBy: "u-rosa" })
  const pay = async (body: Json) =>
    (await call("POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({
    name: "Efectivo en el local",
    typeCode: "10",
    collection: "on_delivery",
  })
  const service = await call("POST", `${base}/services`, {
    name: "Corte de cabello",
    listPriceCents: 4000,
    durationMinutes: 60,
    places: ["local"],
  })
  expect(service.status).toBe(201)
  ids.corte = service.json.id
  const color = await call("POST", `${base}/services`, {
    name: "Tinte completo",
    listPriceCents: 12000,
    durationMinutes: 120,
    places: ["local"],
  })
  ids.color = color.json.id
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

/** Una conversación de WhatsApp de una clienta, y el contexto de las herramientas de Sofi sobre ella. */
async function chat(over: { test?: boolean } = {}) {
  const [conv] = await db.ownerDb
    .insert(conversation)
    .values({
      storeId,
      channel: over.test ? "test" : "whatsapp",
      createdBy: "u-rosa",
      customerName: "Carla",
    })
    .returning({ id: conversation.id })
  return conv!.id
}

const context = (conversationId: string, over: Partial<SofiToolContext> = {}): SofiToolContext => ({
  appDb: db.appDb,
  storeId,
  conversationId,
  test: false,
  channel: "whatsapp",
  currency: "PEN",
  today,
  link: { adapters: {}, secretsKey: null, apiURL: SERVER } as never,
  shownQuotes: new Set(),
  timeZone: ZONE,
  now,
  offer: null,
  offerDeadline: new Date(now.getTime() + 86_400_000),
  bargain: bargainOf([], "PEN"),
  choices: DEFAULT_CHOICES,
  answers: [],
  lastCustomerMessageId: null,
  briefId: null,
  sells: "services",
  shownProposals: new Set(),
  trace: newTrace(),
  ...over,
})

const tool = async (ctx: SofiToolContext, name: string, args: Json = {}) =>
  JSON.parse(await runTool(ctx, name, JSON.stringify(args))) as Json

/** Mira las horas del día y devuelve la primera, la de las 9:00 de la tienda. */
async function firstHour(ctx: SofiToolContext, date = day, service = ids.corte) {
  const seen = await tool(ctx, "view_free_hours", { service_id: service, day: date })
  expect(seen.ok).toBe(true)
  return seen.days[0].hours[0] as { starts_at: string; at: string }
}

describe("las herramientas de Sofi según lo que vende la tienda", () => {
  it("una tienda de servicios agenda y no tiene envío, stock ni carrito", () => {
    const names = toolsOf("services").map((t) => t.function.name)
    for (const name of [
      "view_free_hours",
      "propose_appointment",
      "book_appointment",
      "move_appointment",
      "cancel_appointment",
      "confirm_attendance",
      "payment_link",
      "record_payment",
    ])
      expect(names).toContain(name)
    for (const name of [
      "quote",
      "build_order",
      "view_shipping",
      "notify_when_back",
      "add_to_cart",
      "search_products",
      "ask_location",
      "show_products",
      "request_return",
    ])
      expect(names).not.toContain(name)
  })

  it("las tiendas de productos no cambian: sus herramientas y sus reglas no traen nada de agendar", () => {
    expect(toolsOf("products")).toBe(SOFI_TOOLS)
    expect(toolsOf(undefined)).toBe(SOFI_TOOLS)
    const names = SOFI_TOOLS.map((t) => t.function.name)
    for (const name of ["view_free_hours", "propose_appointment", "book_appointment"])
      expect(names).not.toContain(name)
    expect(SOFI_RULES).not.toContain("propose_appointment")
    expect(SOFI_RULES).toContain("search_products")
    expect(SOFI_SERVICE_RULES).not.toContain("build_order")
  })

  it("en una tienda de productos, agendar no existe; en una de servicios, el envío tampoco", async () => {
    const ctx = context(await chat(), { sells: "products" })
    expect(
      await tool(ctx, "book_appointment", { service_id: ids.corte, starts_at: "x", name: "A" }),
    ).toMatchObject({
      ok: false,
      problem: expect.stringContaining("No existe"),
    })
    const svc = context(await chat())
    expect(await tool(svc, "view_shipping", {})).toMatchObject({
      ok: false,
      problem: expect.stringContaining("No existe"),
    })
  })
})

describe("solo ofrece horas que consultó", () => {
  it("las horas libres traen el precio y la duración, y respetan el feriado", async () => {
    const ctx = context(await chat())
    const seen = await tool(ctx, "view_free_hours", {
      service_id: ids.corte,
      day,
      to: addDays(day, 3),
    })
    expect(seen).toMatchObject({ ok: true, service: "Corte de cabello", duration_minutes: 60 })
    expect(seen.price).toContain("40")
    const closed = seen.days.find((d: Json) => d.day === holiday)
    expect(closed.closed).toContain("Día de la prueba")
    expect(closed.hours).toEqual([])
    // Lo que se ve queda anotado: solo eso se puede proponer.
    expect(ctx.trace.slots.size).toBeGreaterThan(0)
  })

  it("pedir una hora en feriado no da horas", async () => {
    const ctx = context(await chat())
    const seen = await tool(ctx, "view_free_hours", { service_id: ids.corte, day: holiday })
    expect(seen.days[0].hours).toEqual([])
    expect(seen.note).toContain("No hay horas")
  })

  it("no propone una hora que no vio en este turno", async () => {
    const ctx = context(await chat())
    const hour = await firstHour(context(await chat()))
    const result = await tool(ctx, "propose_appointment", {
      action: "book",
      service_id: ids.corte,
      starts_at: hour.starts_at,
    })
    expect(result).toMatchObject({
      ok: false,
      problem: expect.stringContaining("no la consultaste"),
    })
    expect(ctx.trace.proposals.size).toBe(0)
  })

  it("propone la que vio, con el servicio, el precio, la duración y la hora", async () => {
    const ctx = context(await chat())
    const hour = await firstHour(ctx)
    const result = await tool(ctx, "propose_appointment", {
      action: "book",
      service_id: ids.corte,
      starts_at: hour.starts_at,
    })
    expect(result.propuesta).toMatchObject({ servicio: "Corte de cabello", dura: "60 min" })
    expect(result.propuesta.precio).toContain("40")
    expect(ctx.trace.proposals.size).toBe(1)
  })
})

describe("agendar, cambiar la hora y cancelar piden el sí a lo propuesto", () => {
  it("sin una propuesta que la clienta ya vio, no agenda", async () => {
    const conv = await chat()
    const ctx = context(conv)
    const hour = await firstHour(ctx)
    // Propuesta de este mismo turno: todavía no la vio.
    await tool(ctx, "propose_appointment", {
      action: "book",
      service_id: ids.corte,
      starts_at: hour.starts_at,
    })
    const denied = await tool(ctx, "book_appointment", {
      service_id: ids.corte,
      starts_at: hour.starts_at,
      name: "Carla Mendoza",
    })
    expect(denied).toMatchObject({ ok: false, problem: expect.stringContaining("espera su sí") })
    expect(await db.ownerDb.select().from(appointment)).toHaveLength(0)
  })

  it("con su sí agenda; la misma cita otra vez no se duplica; mover y cancelar también piden su sí", async () => {
    const conv = await chat()
    const first = context(conv)
    const hour = await firstHour(first)
    const at = new Date(hour.starts_at).getTime()
    // En el turno siguiente: la propuesta de antes ya salió en una respuesta suya.
    const next = context(conv, {
      shownProposals: new Set([proposalKey("book", ids.corte, at, "any")]),
    })
    const booked = await tool(next, "book_appointment", {
      service_id: ids.corte,
      starts_at: hour.starts_at,
      name: "Carla Mendoza",
      phone: "+51 987 654 321",
    })
    expect(booked).toMatchObject({ ok: true, servicio: "Corte de cabello", con: "Rosa Quispe" })
    expect(booked.total).toContain("40")
    const [made] = await db.ownerDb.select().from(appointment)
    expect(made).toMatchObject({ state: "scheduled", outsideHours: false })
    const [sale] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, made!.orderId))
    expect(sale).toMatchObject({ kind: "service", conversationId: conv, createdBy: "agente:sofi" })

    const again = await tool(next, "book_appointment", {
      service_id: ids.corte,
      starts_at: hour.starts_at,
      name: "Carla Mendoza",
    })
    expect(again.note).toContain("Ya estaba agendada")
    expect(await db.ownerDb.select().from(appointment)).toHaveLength(1)

    // Cambiar la hora: la hora nueva se mira y se propone en un turno, y se hace en el siguiente.
    const move = context(conv)
    const free = await tool(move, "view_free_hours", {
      service_id: ids.corte,
      day,
      staff_id: made!.staffUserId,
    })
    const later = free.days[0].hours[3] as { starts_at: string }
    const proposed = await tool(move, "propose_appointment", {
      action: "move",
      appointment: sale!.code,
      starts_at: later.starts_at,
    })
    expect(proposed.ok).toBe(true)
    const blocked = await tool(move, "move_appointment", {
      appointment: sale!.code,
      starts_at: later.starts_at,
    })
    expect(blocked.ok).toBe(false)
    const moved = await tool(
      context(conv, {
        shownProposals: new Set([
          proposalKey("move", made!.id, new Date(later.starts_at).getTime(), made!.staffUserId),
        ]),
      }),
      "move_appointment",
      { appointment: sale!.code, starts_at: later.starts_at },
    )
    expect(moved, JSON.stringify(moved)).toMatchObject({ ok: true })
    const [after] = await db.ownerDb.select().from(appointment).where(eq(appointment.id, made!.id))
    expect(after!.startsAt.toISOString()).toBe(later.starts_at)
    expect(after).toMatchObject({ state: "scheduled", attendance: "pending" })

    // Cancelar: propone, y con su sí la anula y la hora vuelve a estar libre.
    const cancelCtx = context(conv)
    const proposal = await tool(cancelCtx, "propose_appointment", {
      action: "cancel",
      appointment: sale!.code,
    })
    expect(proposal.ok).toBe(true)
    expect(await tool(cancelCtx, "cancel_appointment", { appointment: sale!.code })).toMatchObject({
      ok: false,
    })
    const done = await tool(
      context(conv, {
        shownProposals: new Set([
          proposalKey("cancel", made!.id, after!.startsAt.getTime(), made!.staffUserId),
        ]),
      }),
      "cancel_appointment",
      { appointment: sale!.code, reason: "No puede ese día" },
    )
    expect(done.ok).toBe(true)
    const [gone] = await db.ownerDb.select().from(appointment).where(eq(appointment.id, made!.id))
    expect(gone).toMatchObject({ state: "cancelled", cancelledBy: "customer" })
  })

  it("a domicilio: pregunta dónde, pide la dirección y el sí a «en el local» no agenda en su casa", async () => {
    const made = await call("POST", `${base}/services`, {
      name: "Manicure",
      listPriceCents: 6000,
      durationMinutes: 60,
      places: ["local", "home"],
    })
    const service_id = made.json.id as string
    const conv = await chat()
    const ctx = context(conv)
    const free = await tool(ctx, "view_free_hours", { service_id, day })
    const { starts_at } = free.days[0].hours.at(-1) as { starts_at: string }
    const at = new Date(starts_at).getTime()
    const ask = { action: "book", service_id, starts_at }
    expect((await tool(ctx, "propose_appointment", ask)).problem).toContain(
      "en el local o a domicilio",
    )
    expect((await tool(ctx, "propose_appointment", { ...ask, place: "home" })).problem).toContain(
      "dirección",
    )
    const address = "Av. Larco 345, Miraflores"
    const proposed = await tool(ctx, "propose_appointment", { ...ask, place: "home", address })
    expect(proposed.propuesta).toMatchObject({ donde: "a domicilio", direccion: address })
    const key = [...ctx.trace.proposals.keys()][0]!
    const book = { service_id, starts_at, name: "Paola Medina", place: "home", address }
    const other = context(conv, {
      shownProposals: new Set([proposalKey("book", service_id, at, "any")]),
    })
    expect((await tool(other, "book_appointment", book)).ok).toBe(false)
    // Ni en otra dirección que la que confirmó.
    const yes = { shownProposals: new Set([key]) }
    expect(
      (await tool(context(conv, yes), "book_appointment", { ...book, address: "Otra calle 9" })).ok,
    ).toBe(false)
    const done = await tool(
      context(conv, { shownProposals: new Set([key]) }),
      "book_appointment",
      book,
    )
    expect(done, JSON.stringify(done)).toMatchObject({ ok: true, direccion: address })
    const [row] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.productId, service_id))
    expect(row!.place).toBe("home")
    // La misma hora pero en el local no es «la misma cita»: no dice que quedó cambiada.
    const moved = await tool(
      context(conv, { shownProposals: new Set([proposalKey("book", service_id, at, "any")]) }),
      "book_appointment",
      { ...book, place: "local", address: undefined },
    )
    expect(moved).toMatchObject({ ok: false, problem: expect.stringContaining("una persona") })
    // No deja nada para las pruebas que cuentan las citas.
    await db.ownerDb.delete(appointment).where(eq(appointment.id, row!.id))
  })

  it("nunca sobre otra cita: la hora ocupada no se agenda aunque la clienta la haya visto", async () => {
    const conv = await chat()
    const probe = context(conv)
    const hour = await firstHour(probe, addDays(day, 1))
    const at = new Date(hour.starts_at).getTime()
    const proposals = new Set([proposalKey("book", ids.corte, at, "any")])
    const a = await tool(context(conv, { shownProposals: proposals }), "book_appointment", {
      service_id: ids.corte,
      starts_at: hour.starts_at,
      name: "Una clienta",
    })
    expect(a.ok).toBe(true)
    // Otra clienta pide la misma hora con la misma propuesta vista: no hay quién atienda.
    const other = await chat()
    const b = await tool(context(other, { shownProposals: proposals }), "book_appointment", {
      service_id: ids.corte,
      starts_at: hour.starts_at,
      name: "Otra clienta",
    })
    expect(b).toMatchObject({ ok: false, problem: expect.stringContaining("ya tiene una cita") })
    // Y tampoco se ofrece: esa hora ya no sale libre.
    const seen = await tool(context(other), "view_free_hours", {
      service_id: ids.corte,
      day: addDays(day, 1),
    })
    expect(seen.days[0].hours.map((h: Json) => h.starts_at)).not.toContain(hour.starts_at)
  })

  it("una cita con un pago la anula una persona, no Sofi; y solo toca las de su conversación", async () => {
    const conv = await chat()
    const probe = context(conv)
    const hour = await firstHour(probe, addDays(day, 3), ids.color)
    const at = new Date(hour.starts_at).getTime()
    const booked = await tool(
      context(conv, { shownProposals: new Set([proposalKey("book", ids.color, at, "any")]) }),
      "book_appointment",
      { service_id: ids.color, starts_at: hour.starts_at, name: "Carla" },
    )
    expect(booked.ok).toBe(true)
    const [made] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.startsAt, new Date(hour.starts_at)))
    // Una captura anotada: hay dinero en la venta.
    await db.ownerDb.execute(
      sql`insert into order_payment (store_id, order_id, kind, status, amount_cents, method_name, method_type, created_by)
        values (${storeId}, ${made!.orderId}, 'proof', 'to_confirm', 12000, 'Yape', '68', 'u-rosa')`,
    )
    const ctx = context(conv)
    const refused = await tool(ctx, "propose_appointment", {
      action: "cancel",
      appointment: booked.cita,
    })
    expect(refused).toMatchObject({
      ok: false,
      problem: expect.stringContaining("la anula una persona"),
    })
    // La cita de otra conversación no es suya.
    const stranger = await tool(context(await chat()), "view_appointments")
    expect(stranger.citas).toEqual([])
    expect(
      await tool(context(await chat()), "propose_appointment", {
        action: "cancel",
        appointment: booked.cita,
      }),
    ).toMatchObject({ ok: false, problem: expect.stringContaining("no es de esta conversación") })
  })

  it("una conversación de prueba valida todo y no toma ninguna hora", async () => {
    const conv = await chat({ test: true })
    const before = (await db.ownerDb.select().from(appointment)).length
    const ctx = context(conv, { test: true })
    const hour = await firstHour(ctx, addDays(day, 4))
    const at = new Date(hour.starts_at).getTime()
    const result = await tool(
      context(conv, {
        test: true,
        shownProposals: new Set([proposalKey("book", ids.corte, at, "any")]),
      }),
      "book_appointment",
      { service_id: ids.corte, starts_at: hour.starts_at, name: "Prueba" },
    )
    expect(result).toMatchObject({ ok: true, simulada: true })
    expect((await db.ownerDb.select().from(appointment)).length).toBe(before)
  })

  it("confirmar la asistencia pide que el recordatorio haya salido", async () => {
    const conv = await chat()
    const hour = await firstHour(context(conv), addDays(day, 5))
    const at = new Date(hour.starts_at).getTime()
    const booked = await tool(
      context(conv, { shownProposals: new Set([proposalKey("book", ids.corte, at, "any")]) }),
      "book_appointment",
      { service_id: ids.corte, starts_at: hour.starts_at, name: "Carla" },
    )
    const ctx = context(conv)
    expect(await tool(ctx, "confirm_attendance", { appointment: booked.cita })).toMatchObject({
      ok: false,
      problem: expect.stringContaining("todavía no le salió un recordatorio"),
    })
    const [made] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.startsAt, new Date(hour.starts_at)))
    await db.ownerDb.insert(orderEvent).values({
      storeId,
      orderId: made!.orderId,
      actorUserId: "agente:sofi",
      action: "notice",
      detail: { kind: "appointment_reminder", text: "Hola", sent: false },
    })
    expect(await tool(ctx, "confirm_attendance", { appointment: booked.cita })).toMatchObject({
      ok: true,
    })
    const [after] = await db.ownerDb.select().from(appointment).where(eq(appointment.id, made!.id))
    expect(after!.attendance).toBe("confirmed")
    // Sigue por atender: confirmar solo informa.
    expect(after!.state).toBe("scheduled")
  })
})

describe("la conversación completa, con el modelo controlado", () => {
  const steps: ((r: ChatRequest) => Partial<ModelReply>)[] = []
  const model: ChatModel = {
    name: "gpt-6-luna",
    async complete(request) {
      const step = steps.shift()
      if (!step) throw new Error("El modelo de prueba no tiene más respuestas")
      const reply = step(request)
      return {
        content: reply.content ?? null,
        toolCalls: reply.toolCalls ?? [],
        usage: { input: 1000, cached: 0, output: 50 },
      }
    },
  }
  const lastTool = (r: ChatRequest) => JSON.parse(r.messages.at(-1)!.content as string) as Json

  it("ve las horas, propone con su hora dicha, y con el sí de la clienta agenda", async () => {
    const conv = await chat()
    const deps = {
      appDb: db.appDb,
      lockDb: db.ownerDb,
      model,
      link: { adapters: {}, secretsKey: null, apiURL: SERVER } as never,
    }
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: conv,
      author: "customer",
      text: "Hola, quiero un corte de cabello mañana en la tarde",
      actorUserId: "canal",
    })
    let picked: { starts_at: string; at: string } | null = null
    let sawTools: string[] = []
    steps.push(
      (r) => {
        sawTools = (r.tools ?? []).map((t) => t.function.name)
        // El mensaje de sistema es el de servicios, con sus servicios y su precio.
        expect(String(r.messages[0]!.content)).toContain("CÓMO AGENDAS")
        expect(String(r.messages[1]!.content)).toContain("Corte de cabello")
        expect(String(r.messages[1]!.content)).toContain("dura 60 min")
        expect(String(r.messages[1]!.content)).not.toContain("FORMAS DE ENTREGA")
        return { toolCalls: [toolCall("view_free_hours", { service_id: ids.corte, day })] }
      },
      (r) => {
        picked = lastTool(r).days[0].hours[0]
        return {
          toolCalls: [
            toolCall("propose_appointment", {
              action: "book",
              service_id: ids.corte,
              starts_at: picked!.starts_at,
            }),
          ],
        }
      },
      () => ({
        content: `Te propongo un corte de cabello de 60 min a las ${picked!.at}, por S/ 40. ¿Lo confirmo?`,
      }),
    )
    const first = await answer(deps, storeId, conv)
    const [spoken] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(
        and(eq(conversationMessage.conversationId, conv), eq(conversationMessage.author, "sofi")),
      )
    expect(spoken!.detail).toMatchObject({})
    expect(first, JSON.stringify(spoken!.detail)).toMatchObject({
      status: "replied",
      handoff: false,
    })
    expect(sawTools).toContain("book_appointment")
    expect(sawTools).not.toContain("quote")
    const [saved] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(
        and(eq(conversationMessage.conversationId, conv), eq(conversationMessage.author, "sofi")),
      )
    expect((saved!.detail as Json).proposals).toHaveLength(1)

    // Su sí: ahora sí agenda.
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: conv,
      author: "customer",
      text: "Sí, confírmalo. Soy Carla Mendoza",
      actorUserId: "canal",
    })
    steps.push(
      () => ({
        toolCalls: [
          toolCall("book_appointment", {
            service_id: ids.corte,
            starts_at: picked!.starts_at,
            name: "Carla Mendoza",
          }),
        ],
      }),
      (r) => {
        expect(lastTool(r)).toMatchObject({ ok: true, servicio: "Corte de cabello" })
        return {
          content: `Listo, Carla: quedó agendada tu cita de corte de cabello a las ${picked!.at}.`,
        }
      },
    )
    expect(await answer(deps, storeId, conv)).toMatchObject({ status: "replied" })
    const made = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.startsAt, new Date(picked!.starts_at)))
    expect(made).toHaveLength(1)
  })

  it("una propuesta que no dice la hora no cuenta como vista", () => {
    const at = new Date(`${day}T14:00:00.000Z`)
    expect(saysHour("Te agendo a las 9:00 a. m., ¿va?", ZONE, at)).toBe(true)
    expect(saysHour("Te agendo a las 9 a. m.", ZONE, at)).toBe(true)
    expect(saysHour("¿Te va bien por la mañana?", ZONE, at)).toBe(false)
    expect(saysHour("Te agendo a las 10:00 a. m.", ZONE, at)).toBe(false)
    expect(slotKey("p", 1, "any")).toBe("p|1|any")
  })
})

describe("los recordatorios de la cita: 24 h y 3 h antes, una vez cada uno", () => {
  /** Una cita de la clienta en una conversación de WhatsApp con hilo, para dentro de seis días. */
  async function booked(thread = true) {
    const conv = await chat()
    if (thread)
      await db.ownerDb.execute(
        sql`update conversation set channel = 'whatsapp', external_thread_id = ${`t-${conv}`} where id = ${conv}`,
      )
    const probe = context(conv)
    const hour = await firstHour(probe, addDays(day, 6), ids.corte)
    const at = new Date(hour.starts_at).getTime()
    const result = await tool(
      context(conv, { shownProposals: new Set([proposalKey("book", ids.corte, at, "any")]) }),
      "book_appointment",
      { service_id: ids.corte, starts_at: hour.starts_at, name: "Carla Mendoza" },
    )
    expect(result.ok).toBe(true)
    const [made] = await db.ownerDb
      .select()
      .from(appointment)
      .where(eq(appointment.startsAt, new Date(hour.starts_at)))
    return { made: made!, startsAt: new Date(hour.starts_at) }
  }
  const events = async (orderId: string) =>
    (await db.ownerDb.select().from(orderEvent).where(eq(orderEvent.orderId, orderId))).filter(
      (e) => (e.detail as Json).kind === "appointment_reminder",
    )
  const minutes = (n: number) => n * 60_000

  it("a las 24 h y a las 3 h, una vez cada momento, aunque la vuelta se repita", async () => {
    const { made, startsAt } = await booked()
    const at24 = new Date(startsAt.getTime() - 24 * 3_600_000 + minutes(5))
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, at24)).toBe(1)
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, at24)).toBe(0)
    expect(
      await remindAppointmentsIn(db.ownerDb, storeId, ZONE, new Date(at24.getTime() + minutes(5))),
    ).toBe(0)
    // Sin enviar todavía: queda escrito, nunca dado por enviado.
    const [first] = await events(made.orderId)
    expect(first!.detail).toMatchObject({ moment: "24h", sent: false })
    expect((first!.detail as Json).text).toContain("Corte de cabello")
    const at3 = new Date(startsAt.getTime() - 3 * 3_600_000 + minutes(5))
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, at3)).toBe(1)
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, at3)).toBe(0)
    expect(await events(made.orderId)).toHaveLength(2)
  })

  it("una cita cancelada no recibe nada, ni una atrasada fuera de su momento", async () => {
    const { made, startsAt } = await booked()
    await db.ownerDb.execute(
      sql`update appointment set state = 'cancelled', cancel_reason = 'No puede', cancelled_by = 'customer' where id = ${made.id}`,
    )
    expect(
      await remindAppointmentsIn(
        db.ownerDb,
        storeId,
        ZONE,
        new Date(startsAt.getTime() - 23 * 3_600_000),
      ),
    ).toBe(0)
    expect(await events(made.orderId)).toHaveLength(0)
  })

  it("una vuelta muy atrasada no avisa tarde: a las 20 h ya no se dice «mañana»", async () => {
    const { made, startsAt } = await booked()
    const late = new Date(startsAt.getTime() - 20 * 3_600_000)
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, late)).toBe(0)
    expect(await events(made.orderId)).toHaveLength(0)
  })

  it("sin hilo de WhatsApp no hay a quién avisar; con el aviso apagado tampoco", async () => {
    const lone = await booked(false)
    const near = new Date(lone.startsAt.getTime() - 24 * 3_600_000 + minutes(5))
    expect(await remindAppointmentsIn(db.ownerDb, storeId, ZONE, near)).toBe(0)
    const off = await booked()
    await db.ownerDb.execute(
      sql`update store_agent set follow_reminders = false where store_id = ${storeId}`,
    )
    expect(
      await remindAppointmentsIn(
        db.ownerDb,
        storeId,
        ZONE,
        new Date(off.startsAt.getTime() - 24 * 3_600_000 + minutes(5)),
      ),
    ).toBe(0)
    await db.ownerDb.execute(
      sql`update store_agent set follow_reminders = true where store_id = ${storeId}`,
    )
    expect(await events(off.made.orderId)).toHaveLength(0)
  })

  it("al salir, vale solo si la cita sigue igual; pasadas las 24 h pide el mensaje aprobado", async () => {
    const { made, startsAt } = await booked()
    await remindAppointmentsIn(
      db.ownerDb,
      storeId,
      ZONE,
      new Date(startsAt.getTime() - 24 * 3_600_000 + minutes(5)),
    )
    const [event] = await events(made.orderId)
    expect(await staleReminderReason(db.ownerDb, storeId, event!.id)).toBeNull()
    const approved = {
      name: "gestoria_recordatorio_cita",
      language: "es",
      status: "aprobada",
    } as never
    expect(await reminderMessage(db.ownerDb, storeId, event!.id, [])).toBeNull()
    expect(await reminderMessage(db.ownerDb, storeId, event!.id, [approved])).toMatchObject({
      type: "template",
      name: "gestoria_recordatorio_cita",
      params: ["Carla", "Corte de cabello", "Salón Aura", expect.any(String)],
    })
    await db.ownerDb.execute(
      sql`update appointment set starts_at = starts_at + interval '1 hour', ends_at = ends_at + interval '1 hour' where id = ${made.id}`,
    )
    expect(await staleReminderReason(db.ownerDb, storeId, event!.id)).toBe("la cita cambió de hora")
  })
})
