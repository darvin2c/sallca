process.env.DOCKER_HOST ??= "unix:///mnt/wsl/podman-sockets/odentia.sock"

import { createOwnerDb, type Db } from "@clinics/db"
import { adminStaff } from "@clinics/db/schema/admin-core"
import { user } from "@clinics/db/schema/auth"
import { saasSeller } from "@clinics/db/schema/saas-billing"
import { type AdminActor, limaDate } from "@clinics/services"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { Hono } from "hono"
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers"
import { afterAll, beforeAll, expect, it } from "vitest"
import { createAdminAgendaRoute, createSaasAppsRoute } from "./admin-agenda.js"
import { createPartnerRoute } from "./partner.js"

/**
 * La Agenda contra Postgres real, montada como en app.ts (el guard lo reemplaza un middleware que
 * pone el actor): un partner solo ve y toca lo suyo por su ruta, y la misma operación sirve al
 * equipo.
 */
const DAY = 86_400_000
const SELLERS = {
  marco: "0190a000-0000-7000-8000-00000000000a",
  lucia: "0190a000-0000-7000-8000-00000000000b",
}
const ACTORS: Record<string, AdminActor> = {
  ada: { userId: "ada", role: "admin" },
  sol: { userId: "sol", role: "support" },
  marco: {
    userId: "marco",
    role: "partner",
    partner: { sellerId: SELLERS.marco, organizationIds: [] },
  },
  lucia: {
    userId: "lucia",
    role: "partner",
    partner: { sellerId: SELLERS.lucia, organizationIds: [] },
  },
}
const TEAM = "/api/admin/agenda"
const PARTNER = "/api/admin/partner"

let container: StartedTestContainer
let ownerDb: Db
let app: Hono<{ Variables: { adminActor: AdminActor } }>

/** Un día hábil próximo, a la hora pedida de Lima. */
function slot(hour: string, skip = 1): string {
  let at = new Date(Date.now() + skip * DAY)
  while ([0, 6].includes(new Date(`${limaDate(at)}T12:00:00Z`).getUTCDay()))
    at = new Date(at.getTime() + DAY)
  return `${limaDate(at)}T${hour}:00-05:00`
}
const range = `?from=${limaDate(new Date())}&to=${limaDate(new Date(Date.now() + 20 * DAY))}`

async function call(who: string, method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    headers: { "x-test-user": who, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  // biome-ignore lint/suspicious/noExplicitAny: los cuerpos de la prueba se leen sin tipo
  return { status: res.status, body: (await res.json()) as any }
}

beforeAll(async () => {
  container = await new GenericContainer("dentalagent-postgres:18.6")
    .withExposedPorts(5432)
    .withEnvironment({
      POSTGRES_DB: "dentalagent",
      POSTGRES_USER: "dentalagent",
      POSTGRES_PASSWORD: "dentalagent",
      POSTGRES_APP_PASSWORD: "dentalagent_app",
    })
    .withWaitStrategy(Wait.forLogMessage("database system is ready to accept connections", 2))
    .withCommand([
      "postgres",
      "-c",
      "shared_preload_libraries=pg_cron",
      "-c",
      "cron.database_name=dentalagent",
    ])
    .start()
  ownerDb = createOwnerDb(
    `postgres://dentalagent:dentalagent@${container.getHost()}:${container.getMappedPort(5432)}/dentalagent`,
  )
  await migrate(ownerDb, {
    migrationsFolder: new URL("../../../../packages/db/drizzle", import.meta.url).pathname,
  })
  await ownerDb
    .insert(user)
    .values(Object.keys(ACTORS).map((id) => ({ id, name: id, email: `${id}@api-agenda.test` })))
  await ownerDb.insert(adminStaff).values([
    { userId: "ada", role: "admin" },
    { userId: "sol", role: "support" },
  ])
  await ownerDb.insert(saasSeller).values([
    { id: SELLERS.marco, userId: "marco", displayName: "Marco Partner", rateBps: 2000 },
    { id: SELLERS.lucia, userId: "lucia", displayName: "Lucía Partner", rateBps: 2000 },
  ])
  app = new Hono<{ Variables: { adminActor: AdminActor } }>()
  app.use("*", async (c, next) => {
    c.set("adminActor", ACTORS[c.req.header("x-test-user") ?? ""] as AdminActor)
    await next()
  })
  app.route(PARTNER, createPartnerRoute({ ownerDb }))
  app.route(TEAM, createAdminAgendaRoute({ ownerDb }))
  app.route("/api/admin/apps", createSaasAppsRoute({ ownerDb }))
}, 180_000)

afterAll(() => container?.stop())

const bodega = (name: string) => ({
  name,
  product: "gestoria",
  contact: { name: "Rosa Ficticia", email: `${name.replace(/\W/g, "").toLowerCase()}@api.test` },
})

it("un partner agenda, cambia y cancela a su cliente; otro partner no la ve ni la toca", async () => {
  const booked = await call("marco", "POST", `${PARTNER}/agenda`, {
    newClient: bodega("Bodega Primera"),
    startsAt: slot("10:00"),
    presenterUserId: "marco",
    notify: true,
  })
  expect(booked).toMatchObject({ status: 201 })
  const { taskId, clientId } = booked.body.data
  const mine = await call("marco", "GET", `${PARTNER}/agenda${range}`)
  expect(mine.body.data.events).toHaveLength(1)
  expect(mine.body.data.people.map((person: { userId: string }) => person.userId)).toEqual([
    "marco",
  ])
  expect((await call("marco", "GET", `${PARTNER}/clients`)).body.data.items).toHaveLength(1)

  const change = { startsAt: slot("11:00"), presenterUserId: "marco", notify: true }
  expect((await call("lucia", "GET", `${PARTNER}/agenda${range}`)).body.data.events).toEqual([])
  expect((await call("lucia", "GET", `${PARTNER}/clients`)).body.data.items).toEqual([])
  for (const [method, path, body] of [
    ["PATCH", `${PARTNER}/agenda/${taskId}`, change],
    ["POST", `${PARTNER}/agenda/${taskId}/tell`, {}],
    ["POST", `${PARTNER}/agenda/${taskId}/cancel`, { notify: false }],
    ["POST", `${PARTNER}/agenda/${taskId}/outcome`, { outcome: "se_hizo", note: "x" }],
    ["GET", `${PARTNER}/agenda/presenters?clientId=${clientId}`, undefined],
    [
      "POST",
      `${PARTNER}/agenda/notice`,
      { clientId, startsAt: slot("11:00"), presenterUserId: "lucia" },
    ],
    [
      "POST",
      `${PARTNER}/agenda`,
      { clientId, startsAt: slot("11:00"), presenterUserId: "lucia", notify: true },
    ],
  ] as const)
    expect((await call("lucia", method, path, body)).status, path).toBe(404)

  expect((await call("marco", "PATCH", `${PARTNER}/agenda/${taskId}`, change)).status).toBe(200)
  // Pedir otra hora por Kairós es del equipo: la respuesta llega a la Bandeja.
  expect((await call("marco", "POST", `${PARTNER}/agenda/${taskId}/new-time`, {})).status).toBe(403)
  const team = await call("sol", "GET", `${TEAM}${range}`)
  expect(team.body.data.events[0]).toMatchObject({ presenter: { name: "Marco Partner" } })
  expect(
    (await call("marco", "POST", `${PARTNER}/agenda/${taskId}/cancel`, { notify: false })).status,
  ).toBe(200)
})

it("un partner cambia solo su horario y no presenta a clientes del equipo", async () => {
  const hours = { hours: [{ weekday: 1, startMin: 540, endMin: 780 }] }
  expect((await call("marco", "PUT", `${PARTNER}/me/hours`, hours)).status).toBe(200)
  expect((await call("marco", "GET", `${PARTNER}/me/schedule`)).body.data.hours).toHaveLength(1)
  expect((await call("lucia", "GET", `${PARTNER}/me/schedule`)).body.data.hours).toEqual([])
  const room = await call("marco", "PUT", `${PARTNER}/me/meeting-url`, {
    url: "https://meet.google.com/abc-marc-oxy",
  })
  expect(room.body.data).toEqual({ meetingUrl: "https://meet.google.com/abc-marc-oxy" })

  const booked = await call("ada", "POST", TEAM, {
    newClient: bodega("Tienda del Equipo"),
    startsAt: slot("15:00", 2),
    presenterUserId: "marco",
    notify: false,
  })
  expect(booked.status).toBe(400)
  expect(booked.body.error.fields).toHaveProperty("presenterUserId")
})

it("los errores dicen el campo, y un parecido trae la lista para preguntar", async () => {
  const input = { startsAt: slot("16:00", 2), presenterUserId: "ada", notify: true }
  const empty = await call("ada", "POST", TEAM, { ...input, startsAt: "mañana" })
  expect(empty).toMatchObject({
    status: 400,
    body: { error: { fields: { startsAt: "Elige la hora" } } },
  })
  expect(
    (await call("ada", "POST", TEAM, { ...input, newClient: bodega("Bazar Sol") })).status,
  ).toBe(201)
  const again = await call("ada", "POST", TEAM, {
    ...input,
    startsAt: slot("17:00", 2),
    newClient: bodega("Bazar Sol"),
  })
  expect(again.status).toBe(409)
  expect(again.body.error).toMatchObject({
    code: "CLIENT_MAYBE_DUPLICATE",
    duplicates: [{ name: "Bazar Sol" }],
  })
})

it("Administración agrega una app; Soporte solo las ve", async () => {
  expect((await call("sol", "POST", "/api/admin/apps", { name: "nuevaIA" })).status).toBe(403)
  expect((await call("ada", "POST", "/api/admin/apps", { name: "nuevaIA" })).body.data).toEqual({
    key: "nuevaia",
    name: "nuevaIA",
  })
  const apps = await call("sol", "GET", "/api/admin/apps")
  expect(apps.body.data.map((row: { name: string }) => row.name)).toContain("nuevaIA")
  expect((await call("marco", "GET", `${PARTNER}/apps`)).body.data).toHaveLength(5)
})
