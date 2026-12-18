import { randomUUID } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { afterAll, expect, it } from "vitest"
import { MIGRATIONS_FOLDER } from "./migrate.js"
import { startTestDb, type TestDb } from "./testing.js"

/**
 * La 0165 quita «Aceptar pago al recibir» (ADR 0260): la tienda que lo tenía apagado queda sin
 * ningún lugar marcado, para que no empiece a ofrecerlo; las demás no cambian.
 */
const BEFORE = "0164_otro_producto"

let dir: string
let db: TestDb

afterAll(async () => {
  try {
    await db?.stop()
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true })
  }
})

function migrationsUpTo(tag: string): string {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] }
  const last = journal.entries.findIndex((entry) => entry.tag === tag)
  if (last < 0) throw new Error(`falta la migración «${tag}» en el journal`)
  const entries = journal.entries.slice(0, last + 1)
  const out = mkdtempSync(join(tmpdir(), "gestoria-on-delivery-"))
  mkdirSync(join(out, "meta"))
  writeFileSync(join(out, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(out, `${entry.tag}.sql`))
  return out
}

it("la tienda que no aceptaba pago al recibir sigue sin aceptarlo; las demás quedan igual", async () => {
  dir = migrationsUpTo(BEFORE)
  db = await startTestDb(dir)
  const owner = db.ownerDb
  const [off, on, never] = [randomUUID(), randomUUID(), randomUUID()]
  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  const zones = JSON.stringify([
    { name: "Centro", priceCents: 800, districts: ["150101"], payOnDelivery: true },
    // Sin su marca, la zona tomaba la de la forma de entrega.
    { name: "Norte", priceCents: 1200, districts: ["150110"], freeShipping: false },
  ])
  for (const [id, name] of [
    [off, "Apagado"],
    [on, "Encendido"],
    [never, "Sin guardar"],
  ] as const) {
    await owner.execute(
      sql`insert into store (id, name, currency, created_by) values (${id}, ${name}, 'PEN', 'equipo')`,
    )
    await owner.execute(sql`insert into store_delivery_method
      (store_id, name, type, cost, zones, accepts_pay_on_delivery, is_active) values
      (${id}, 'Reparto', 'DeliveryModeOwnFleet', 'by_zone', ${zones}::jsonb, true, true),
      (${id}, 'Recojo', 'OnSitePickup', 'free', '[]'::jsonb, true, false)`)
  }
  await owner.execute(sql`insert into store_on_delivery_policy (store_id, enabled, max_cents, updated_by)
    values (${off}, false, 30000, 'equipo'), (${on}, true, null, 'equipo')`)
  const read = async (id: string) =>
    (await owner.execute(sql`select name, zones, accepts_pay_on_delivery as accepts
      from store_delivery_method where store_id = ${id} order by name`)) as unknown as {
      name: string
      zones: Record<string, unknown>[]
      accepts: boolean
    }[]
  const before = await read(on)

  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })

  expect(await read(off)).toEqual([
    { name: "Recojo", zones: [], accepts: false },
    {
      name: "Reparto",
      accepts: false,
      zones: [
        { name: "Centro", priceCents: 800, districts: ["150101"], payOnDelivery: false },
        {
          name: "Norte",
          priceCents: 1200,
          districts: ["150110"],
          freeShipping: false,
          payOnDelivery: false,
        },
      ],
    },
  ])
  expect(await read(on)).toEqual(before)
  expect(await read(never)).toEqual(before)
}, 180_000)
