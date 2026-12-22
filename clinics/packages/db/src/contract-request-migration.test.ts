import { sql } from "drizzle-orm"
import { afterAll, beforeAll, expect, it } from "vitest"
import type { Db } from "./client.js"
import { databaseBefore } from "./migration-test-kit.js"

// Prueba el despliegue sobre la tabla anterior con cada combinación de tipo y estado.

let base: Awaited<ReturnType<typeof databaseBefore>>
let ownerDb: Db

beforeAll(async () => {
  base = await databaseBefore("_columnas_del_acuerdo")
  ownerDb = base.ownerDb
  await ownerDb.execute(
    sql`insert into auth."user" (id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  await ownerDb.execute(
    sql`insert into admin.saas_account (id, app, external_ref) values ('tienda', 'gestoria', 'tienda')`,
  )
}, 180_000)

afterAll(() => base?.stop())

const types = [
  ["cuenta.abrir", "account.open"],
  ["soporte.entrar", "support.enter"],
  ["equipo.quitar", "team.remove"],
] as const
const statuses = [
  ["pendiente", "pending"],
  ["hecho", "done"],
  ["fallo", "failed"],
] as const

it("copia cada tipo y resultado y mantiene las dos versiones de la cola de acuerdo", async () => {
  const expected = []
  for (const [type, requestType] of types) {
    for (const [status, requestStatus] of statuses) {
      const [row] = await ownerDb.execute(sql`
        insert into admin.app_contract_request (app, account_id, type, status, payload, requested_by, done_at)
        values ('gestoria', 'tienda', ${type}, ${status}, '{"importe":1250}', 'equipo',
          case when ${status} = 'pendiente' then null else now() end) returning id
      `)
      expected.push({
        id: row!.id,
        type,
        status,
        request_type: requestType,
        request_status: requestStatus,
        payload: { importe: 1250 },
      })
    }
  }
  await base.migrateRest()
  const rows = await ownerDb.execute(
    sql`select id, type, status, request_type, request_status, payload from admin.app_contract_request`,
  )
  expect(rows).toHaveLength(expected.length)
  expect(rows).toEqual(expect.arrayContaining(expected))

  for (const [type, requestType] of types) {
    for (const [status, requestStatus] of statuses) {
      const doneAt = status === "pendiente" ? null : new Date().toISOString()
      for (const legacy of [false, true]) {
        const names = legacy ? sql.raw("type, status") : sql.raw("request_type, request_status")
        const [row] = await ownerDb.execute(sql`
          insert into admin.app_contract_request (app, account_id, ${names}, payload, requested_by, done_at)
          values ('gestoria', 'tienda', ${legacy ? type : requestType}, ${legacy ? status : requestStatus}, '{}', 'equipo', ${doneAt})
          returning id, type, status, request_type, request_status
        `)
        expect(row).toMatchObject({
          type,
          status,
          request_type: requestType,
          request_status: requestStatus,
        })
        const [changed] = await ownerDb.execute(sql`
          update admin.app_contract_request set ${legacy ? sql.raw("request_status = 'failed'") : sql.raw("status = 'fallo'")}, done_at = now()
          where id = ${row!.id} returning status, request_status
        `)
        expect(changed).toEqual({ status: "fallo", request_status: "failed" })
      }
    }
  }
}, 180_000)
