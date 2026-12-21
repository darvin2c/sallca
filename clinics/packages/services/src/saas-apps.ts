/**
 * Las apps de Sallca (`saas_app`, ADR 0263): un cliente, una presentación o una conversación
 * pueden ser de cualquiera, esté o no en este repositorio. Administración agrega una con su
 * nombre y no hace falta tocar el código. Lo que solo saben hacer las clínicas (invitar, proponer,
 * el alta) pregunta antes por su producto (`isClinicalProduct`), nunca lo supone.
 */
import type { Db } from "@clinics/db"
import { saasApp } from "@clinics/db/schema/admin-arm"
import { asc, eq, sql } from "drizzle-orm"
import { type AdminActor, writeAdminAudit } from "./admin-core.js"
import { invalidField, ServiceError } from "./errors.js"

export interface SaasAppRow {
  key: string
  name: string
}

/** Las apps, en el orden en que nacieron. */
export async function listSaasApps(tx: Db): Promise<SaasAppRow[]> {
  return tx
    .select({ key: saasApp.key, name: saasApp.name })
    .from(saasApp)
    .orderBy(asc(saasApp.createdAt), asc(saasApp.name))
}

/** El nombre de una app («gestorIA»), o su clave si ya no está. */
export async function saasAppName(tx: Db, key: string): Promise<string> {
  const [row] = await tx.select({ name: saasApp.name }).from(saasApp).where(eq(saasApp.key, key))
  return row?.name ?? key
}

/** La app elegida existe. */
export async function requireSaasApp(tx: Db, key: string, field = "product"): Promise<string> {
  const [row] = await tx.select({ key: saasApp.key }).from(saasApp).where(eq(saasApp.key, key))
  if (!row) throw invalidField(field, "Elige una de las apps de Sallca")
  return row.key
}

/** «Mi App Nueva» → `mi-app-nueva`. */
function keyOf(name: string): string {
  return name
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/, "")
}

/** Agrega una app de Sallca con su nombre. Solo Administración. */
export async function addSaasApp(
  tx: Db,
  actor: AdminActor,
  input: { name: string },
): Promise<SaasAppRow> {
  if (actor.role !== "admin")
    throw new ServiceError("FORBIDDEN", 403, "Solo Administración agrega una app")
  const name = input.name.trim()
  if (!name) throw invalidField("name", "Escribe el nombre de la app")
  if (name.length > 60) throw invalidField("name", "Usa como máximo 60 caracteres")
  const key = keyOf(name)
  if (key.length < 2) throw invalidField("name", "El nombre necesita al menos dos letras")
  const [row] = await tx
    .insert(saasApp)
    .values({ key, name, createdBy: actor.userId })
    .onConflictDoNothing()
    .returning({ key: saasApp.key, name: saasApp.name })
  if (!row) {
    const [same] = await tx
      .select({ name: saasApp.name })
      .from(saasApp)
      .where(sql`${saasApp.key} = ${key} or lower(${saasApp.name}) = lower(${name})`)
    throw new ServiceError("APP_EXISTS", 409, `Ya está ${same?.name ?? name}`, {
      name: "Esa app ya está en la lista",
    })
  }
  await writeAdminAudit(tx, actor, {
    action: "arm.app_added",
    entityId: row.key,
    metadata: { name },
  })
  return row
}
