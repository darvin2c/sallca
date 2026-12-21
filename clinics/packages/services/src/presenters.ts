/**
 * Quién puede presentar una app de Sallca (ADR 0263): alguien del equipo (`admin_staff`) o un
 * partner (`saas_seller`), que no es del equipo y solo presenta a sus propios clientes. Los dos
 * tienen horario y ausencias en las mismas tablas; la sala, cada uno en su fila.
 */
import type { Db } from "@clinics/db"
import { adminStaff } from "@clinics/db/schema/admin-core"
import { user } from "@clinics/db/schema/auth"
import { saasSeller } from "@clinics/db/schema/saas-billing"
import { and, eq, isNull, type SQL, type SQLWrapper, sql } from "drizzle-orm"
import type { AdminActor } from "./admin-core.js"
import { notFound } from "./errors.js"

export interface Presenter {
  userId: string
  name: string
  /** Del equipo, su rol; de un partner, `partner`. */
  role: string
  meetingUrl: string | null
  /** El partner que es, si no es del equipo. */
  sellerId: string | null
}

/** Quien presenta, activo: del equipo o partner. Nulo si ya no lo es. */
export async function presenterOf(tx: Db, userId: string): Promise<Presenter | null> {
  const [staff] = await tx
    .select({ name: user.name, role: adminStaff.role, meetingUrl: adminStaff.meetingUrl })
    .from(adminStaff)
    .innerJoin(user, eq(user.id, adminStaff.userId))
    .where(and(eq(adminStaff.userId, userId), eq(adminStaff.active, true)))
    .limit(1)
  if (staff) return { userId, ...staff, sellerId: null }
  const [partner] = await tx
    .select({
      sellerId: saasSeller.id,
      name: saasSeller.displayName,
      meetingUrl: saasSeller.meetingUrl,
    })
    .from(saasSeller)
    .where(
      and(
        eq(saasSeller.userId, userId),
        eq(saasSeller.isActive, true),
        isNull(saasSeller.pendingSince),
      ),
    )
    .limit(1)
  return partner ? { userId, role: "partner", ...partner } : null
}

/** La sala de videollamada de quien presenta, del equipo o partner. */
export const presenterRoomSql = (userId: SQLWrapper): SQL<string | null> =>
  sql<string | null>`coalesce(
    (select ps.meeting_url from admin.admin_staff ps where ps.user_id = ${userId} and ps.active),
    (select pp.meeting_url from admin.saas_seller pp where pp.user_id = ${userId} and pp.is_active))`

/**
 * El partner de un cliente (`saas_client` con el alias `alias`): con cuenta, el de su suscripción
 * mientras no se lo hayan quitado; si no tiene uno (o todavía se le vende), el de su última venta.
 */
export function partnerOfClientSql(alias: string): SQL<string | null> {
  const c = sql.raw(alias)
  return sql<string | null>`(case
    when exists (select 1 from saas_subscription ss where ss.organization_id = ${c}.organization_id and ss.seller_id is not null)
      then (select ss.seller_id from saas_subscription ss where ss.organization_id = ${c}.organization_id and ss.seller_ended_at is null)
    else (select so.seller_id from admin.saas_opportunity so where so.client_id = ${c}.id
      order by (so.decision is null) desc, so.created_at desc limit 1) end)`
}

/** El partner de un cliente, o nulo si es de Sallca. */
export async function partnerOfClient(tx: Db, clientId: string): Promise<string | null> {
  const [row] = [
    ...(await tx.execute<{ seller_id: string | null }>(
      sql`select ${partnerOfClientSql("c")} as seller_id from admin.saas_client c where c.id = ${clientId}::uuid`,
    )),
  ]
  return row?.seller_id ?? null
}

/** ¿Puede saber de quién es? El equipo, siempre; un partner, solo de sus clientes. */
export async function ownsClient(tx: Db, actor: AdminActor, clientId: string): Promise<boolean> {
  if (actor.role !== "partner") return true
  return Boolean(actor.partner) && (await partnerOfClient(tx, clientId)) === actor.partner?.sellerId
}

/**
 * Un partner solo toca lo de sus clientes. Lo demás, para él, no existe: la misma respuesta que
 * un cliente que no hay, sin decir de quién es.
 */
export async function requireOwnClient(tx: Db, actor: AdminActor, clientId: string): Promise<void> {
  if (!(await ownsClient(tx, actor, clientId))) throw notFound("Cliente")
}
