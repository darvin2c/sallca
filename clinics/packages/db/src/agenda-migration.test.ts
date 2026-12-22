import { sql } from "drizzle-orm"
import { afterAll, beforeAll, expect, it } from "vitest"
import type { Db } from "./client.js"
import { databaseBefore } from "./migration-test-kit.js"

// La migración de la Agenda (ADR 0264) sobre lo que ya había en producción: las tiendas de
// gestorIA pasan a ser clientes, sin tocar las clínicas ni las demos.

let base: Awaited<ReturnType<typeof databaseBefore>>
let ownerDb: Db

beforeAll(async () => {
  base = await databaseBefore("_agenda_y_apps")
  ownerDb = base.ownerDb
  await ownerDb.execute(sql`insert into auth."user" (id, name, email) values
    ('duena', 'Rosa Ficticia', 'Rosa@Tienda.test'), ('equipo', 'Equipo', 'equipo@example.test')`)
  await ownerDb.execute(sql`insert into admin.saas_account (id, app, external_ref, name, country, owner_user_id) values
    ('tienda', 'gestoria', 'ref-tienda', 'Bodega Ficticia', 'CO', 'duena'),
    ('sin-nombre', 'gestoria', 'ref-sin-nombre', null, null, null),
    ('tienda-demo', 'gestoria', 'ref-demo', 'Demo', 'PE', 'equipo')`)
  await ownerDb.execute(sql`insert into admin.saas_demo
    (product, kind, country_code, account_id, name, slug, presenter_user_id, created_by, seed)
    values ('gestoria', 'tienda', 'PE', 'tienda-demo', 'Demo', 'demo', 'equipo', 'equipo', 1)`)
  await ownerDb.execute(
    sql`insert into admin.saas_client (name, product) values ('Clínica Andes', 'dental')`,
  )
}, 180_000)

afterAll(() => base?.stop())

it("cada cuenta de otra app queda como cliente con su dueño, y las demos no", async () => {
  await base.migrateRest()
  const rows = await ownerDb.execute(sql`
    select c.name, c.product, c.country_code, c.organization_id, p.name as contact, p.email
    from admin.saas_client c left join admin.saas_client_contact p on p.client_id = c.id
    order by c.name`)
  expect(rows).toEqual([
    {
      name: "Bodega Ficticia",
      product: "gestoria",
      country_code: "CO",
      organization_id: "tienda",
      contact: "Rosa Ficticia",
      email: "rosa@tienda.test",
    },
    {
      name: "Clínica Andes",
      product: "dental",
      country_code: "PE",
      organization_id: null,
      contact: null,
      email: null,
    },
    {
      name: "ref-sin-nombre",
      product: "gestoria",
      country_code: "PE",
      organization_id: "sin-nombre",
      contact: null,
      email: null,
    },
  ])
}, 180_000)
