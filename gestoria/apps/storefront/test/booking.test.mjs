import assert from "node:assert/strict"
import { registerHooks } from "node:module"
import test from "node:test"

// Los imports sin extensión y `import.meta.env` son de Vite: aquí se resuelven a mano.
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "./origin")
      return {
        url: 'data:text/javascript,export const API_ORIGIN = "https://api.test"; export const withVisitor = (send) => send',
        shortCircuit: true,
      }
    return next(/^\.\/[a-z-]+$/.test(specifier) ? `${specifier}.ts` : specifier, context)
  },
})
const {
  addDays,
  appointmentWords,
  dayWords,
  durationText,
  firstFreeDay,
  hourText,
  monthYear,
  nextFreeDay,
  opensOn,
  shiftOf,
  shiftsOf,
  shiftWeek,
  termsOf,
  todayIn,
  weekOf,
  weekdayOf,
  whenWords,
} = await import("../../app/src/lib/booking.ts")
const { bookAppointment, readAvailability } = await import("../src/lib/cart-proxy.ts")

const LIMA = "America/Lima"
// 15:00 en Lima (UTC-5) es 20:00 UTC.
const at = (hour, minute = 0, day = "2026-12-25") =>
  `${day}T${String((hour + 5) % 24).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00.000Z`

test("las horas se dicen en la hora de la tienda y caen en Mañana, Tarde o Noche", () => {
  assert.equal(hourText(at(15), LIMA), "15:00")
  assert.equal(hourText(at(9, 30), LIMA), "09:30")
  assert.equal(shiftOf(at(9), LIMA), "morning")
  assert.equal(shiftOf(at(11, 55), LIMA), "morning")
  assert.equal(shiftOf(at(12), LIMA), "afternoon")
  assert.equal(shiftOf(at(17, 30), LIMA), "afternoon")
  assert.equal(shiftOf(at(18), LIMA), "night")
  // La misma hora de reloj en otra zona cae en otro turno: manda la zona de la tienda.
  assert.equal(shiftOf(at(9), "Asia/Tokyo"), "night")
})

test("cada turno junta sus horas y el que no tiene ninguna no sale", () => {
  const day = {
    day: "2026-12-25",
    closed: null,
    slots: [at(9), at(10), at(15)].map((startsAt) => ({ startsAt, endsAt: startsAt, staff: [] })),
  }
  const shifts = shiftsOf(day, LIMA)
  assert.deepEqual(
    shifts.map((s) => [s.label, s.slots.length]),
    [
      ["Mañana", 2],
      ["Tarde", 1],
    ],
  )
})

test("«hoy» es el día de la tienda, no el del navegador", () => {
  // 02:00 UTC del 22 es todavía el 21 en Lima.
  assert.equal(todayIn(LIMA, new Date("2026-12-22T02:00:00Z")), "2026-12-21")
  assert.equal(todayIn("Asia/Tokyo", new Date("2026-12-22T02:00:00Z")), "2026-12-22")
})

test("la fila de la semana: siete días, sin ir antes de hoy ni más allá de las cuatro semanas", () => {
  assert.deepEqual(weekOf("2026-12-21").slice(0, 2), ["2026-12-21", "2026-12-22"])
  assert.equal(weekOf("2026-12-21").length, 7)
  assert.equal(addDays("2026-12-30", 3), "2027-01-02")
  assert.equal(shiftWeek("2026-12-21", "2026-12-21", -1), "2026-12-21")
  assert.equal(shiftWeek("2026-12-21", "2026-12-21", 1), "2026-12-28")
  assert.equal(shiftWeek("2027-01-11", "2026-12-21", 1), "2027-01-11")
})

test("los días de la semana van con el lunes como 1", () => {
  assert.equal(weekdayOf("2026-12-21"), 1)
  assert.equal(weekdayOf("2026-12-27"), 7)
  assert.equal(opensOn([1, 2, 3, 4, 5, 6], "2026-12-27"), false)
  assert.equal(opensOn([1, 2, 3, 4, 5, 6], "2026-12-26"), true)
  // Sin horario dicho no se tachan días por su cuenta: eso lo dice la API.
  assert.equal(opensOn([], "2026-12-27"), true)
})

test("«Hoy», «Mañana» o el día; y la hora elegida con su día", () => {
  assert.equal(dayWords("2026-12-21", "2026-12-21"), "Hoy")
  assert.equal(dayWords("2026-12-22", "2026-12-21"), "Mañana")
  assert.equal(dayWords("2026-12-25", "2026-12-21"), "vie 25 dic")
  assert.equal(whenWords(at(15), LIMA, "2026-12-21"), "vie 25 dic · 15:00")
})

test("si no hay horas ese día se ofrece el siguiente que sí tiene", () => {
  const days = [
    { day: "2026-12-21", closed: null, slots: [] },
    { day: "2026-12-22", closed: "Feriado: Navidad", slots: [] },
    { day: "2026-12-23", closed: null, slots: [{ startsAt: at(9), endsAt: at(10), staff: [] }] },
  ]
  assert.equal(firstFreeDay(days), "2026-12-23")
  assert.equal(nextFreeDay(days, "2026-12-21"), "2026-12-23")
  assert.equal(nextFreeDay(days, "2026-12-23"), null)
})

test("cómo se cobra se dice según «Cuándo te pagan»", () => {
  const money = (c) => `S/ ${c / 100}`
  assert.equal(termsOf({ payTiming: "at_store" }, { advanceCents: 0 }, money), "Pagas en el local")
  assert.equal(
    termsOf({ payTiming: "upfront" }, { advanceCents: 0 }, money),
    "Pagas todo al reservar",
  )
  assert.equal(
    termsOf({ payTiming: "advance" }, { advanceCents: 2000 }, money),
    "Adelanto de S/ 20 · el resto en el local",
  )
})

test("la página de la venta dice cuándo, con quién, dónde y cómo se cobra", () => {
  const words = appointmentWords({
    service: "Corte",
    staff: "Camila",
    startsAt: at(15),
    endsAt: at(16),
    timeZone: LIMA,
    place: "local",
    where: "Av. Larco 123",
    cancelled: false,
    step: "Por cobrar",
    payTiming: "advance",
    advancePercent: 30,
  })
  assert.equal(words.when, "Viernes, 25 de diciembre · 15:00 – 16:00")
  assert.equal(words.who, "Te atiende Camila")
  assert.equal(words.where, "En el local · Av. Larco 123")
  assert.equal(words.terms, "Adelanto del 30%: el resto en el local")
})

const ORIGIN = "https://salon.gestoria24.com"
const ID = "3f1b2c44-9a1e-4c3b-8d2a-6f7e8a9b0c1d"
const KEY = "k".repeat(43)
const SESSION = "s".repeat(43)

function contextOf({
  cookies = {},
  origin = ORIGIN,
  path = "/api/booking/book",
  body = "{}",
} = {}) {
  const jar = new Map(Object.entries(cookies))
  return {
    jar,
    url: new URL(`${ORIGIN}${path}`),
    request: new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body,
    }),
    cookies: {
      get: (name) => (jar.has(name) ? { value: jar.get(name) } : undefined),
      set: (name, value) => jar.set(name, value),
      delete: (name) => jar.delete(name),
    },
  }
}

function apiOf(...answers) {
  const calls = []
  const send = async (url, init) => {
    calls.push({
      path: url.pathname + url.search,
      key: init.headers?.Authorization,
      body: init.body,
    })
    const [status, data] = answers.shift()
    return new Response(JSON.stringify(data), { status })
  }
  return { calls, send }
}

test("agendar sin carrito abre uno, deja su clave en la cookie y agenda con ella", async () => {
  const api = apiOf(
    [201, { key: KEY, cart: { id: ID } }],
    [201, { created: true, order: { url: "https://salon.gestoria24.com/order/x" } }],
  )
  const context = contextOf({ body: JSON.stringify({ productId: ID }) })
  const response = await bookAppointment(context, false, api.send)
  assert.equal(response.status, 201)
  assert.equal(api.calls[0].path, "/public/stores/salon/carts")
  assert.equal(api.calls[1].path, `/public/stores/salon/carts/${ID}/appointments`)
  assert.equal(api.calls[1].key, `Bearer ${KEY}`)
  assert.equal(context.jar.get("__Host-gestoria_cart"), `${ID}.${KEY}`)
  // La clave nunca llega a la página.
  assert.equal(JSON.stringify(await response.json()).includes(KEY), false)
})

test("quien llegó desde su chat agenda con su sesión, no con un carrito nuevo", async () => {
  const api = apiOf([201, { created: true, order: { url: null } }])
  const context = contextOf({ cookies: { "__Host-gestoria_chat": SESSION } })
  const response = await bookAppointment(context, false, api.send)
  assert.equal(response.status, 201)
  assert.equal(api.calls.length, 1)
  assert.equal(api.calls[0].path, "/public/stores/salon/carts/chat/appointments")
  assert.equal(api.calls[0].key, `Bearer ${SESSION}`)
})

test("si su enlace de WhatsApp venció, se dice y la sesión se suelta", async () => {
  const api = apiOf([401, { error: { code: "CHAT_SESSION_ENDED", message: "x" } }])
  const context = contextOf({ cookies: { "__Host-gestoria_chat": SESSION } })
  const response = await bookAppointment(context, false, api.send)
  assert.equal(response.status, 409)
  assert.equal(context.jar.has("__Host-gestoria_chat"), false)
})

test("solo se agenda desde la web de la tienda y con JSON", async () => {
  const api = apiOf()
  const other = await bookAppointment(contextOf({ origin: "https://otra.com" }), false, api.send)
  assert.equal(other.status, 403)
  assert.equal(api.calls.length, 0)
})

test("las horas libres pasan solo lo permitido y sin la clave del carrito", async () => {
  const api = apiOf([200, { days: [] }])
  const context = contextOf({
    path: `/api/booking/availability?productId=${ID}&from=2026-12-21&to=2026-12-27&staff=any&x=1`,
    cookies: { "__Host-gestoria_cart": `${ID}.${KEY}` },
  })
  const response = await readAvailability(context, false, api.send)
  assert.equal(response.status, 200)
  assert.equal(
    api.calls[0].path,
    `/public/stores/salon/availability?productId=${ID}&from=2026-12-21&to=2026-12-27&staff=any`,
  )
  assert.equal(api.calls[0].key, undefined)
})

test("monthYear dice el mes y el año de la tarjeta de días", () => {
  assert.equal(monthYear("2026-12-25"), "Diciembre 2026")
  assert.equal(monthYear("2027-01-03"), "Enero 2027")
})

test("la duración se dice igual que en la app de la tienda", () => {
  assert.equal(durationText(45), "45 min")
  assert.equal(durationText(60), "60 min")
  assert.equal(durationText(90), "90 min")
  assert.equal(durationText(120), "2 h")
  assert.equal(durationText(150), "2 h 30 min")
})
