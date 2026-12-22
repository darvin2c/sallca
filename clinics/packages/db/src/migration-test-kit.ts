import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { GenericContainer, Wait } from "testcontainers"
import { createOwnerDb, type Db } from "./client.js"

const IMAGE = "dentalagent-postgres:18.6"
const FOLDER = join(dirname(fileURLToPath(import.meta.url)), "..", "drizzle")

function migrationsBefore(suffix: string): string {
  const journal = JSON.parse(readFileSync(join(FOLDER, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[]
  }
  const position = journal.entries.findIndex((entry) => entry.tag.endsWith(suffix))
  if (position < 0) throw new Error(`falta la migración «${suffix}» en el journal`)
  const entries = journal.entries.slice(0, position)
  const dir = mkdtempSync(join(tmpdir(), "odentia-acuerdo-"))
  mkdirSync(join(dir, "meta"))
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(FOLDER, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`))
  return dir
}

/** Una base con las migraciones hasta antes de una: se siembra lo de entonces y se aplica el resto. */
export async function databaseBefore(suffix: string): Promise<{
  ownerDb: Db
  migrateRest: () => Promise<void>
  stop: () => Promise<void>
}> {
  const container = await new GenericContainer(IMAGE)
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
  const ownerDb = createOwnerDb(
    `postgres://dentalagent:dentalagent@${container.getHost()}:${container.getMappedPort(5432)}/dentalagent`,
  )
  const before = migrationsBefore(suffix)
  await migrate(ownerDb, { migrationsFolder: before })
  return {
    ownerDb,
    migrateRest: () => migrate(ownerDb, { migrationsFolder: FOLDER }),
    stop: async () => {
      try {
        await container.stop()
      } finally {
        rmSync(before, { recursive: true, force: true })
      }
    },
  }
}
