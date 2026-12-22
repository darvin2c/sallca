import type { Auth } from "@clinics/auth"
import type { Db } from "@clinics/db"
import {
  CLIENT_VIEW_INPUTS,
  getPartnerPlan,
  inviterOfCode,
  issueFields,
  joinPartnerNetwork,
  listPartnerClients,
  listSaasApps,
  partnerSummary,
  ServiceError,
} from "@clinics/services"
import { Hono } from "hono"
import { z } from "zod"
import { adminContextOf } from "../lib/admin-context.js"
import { errorBody } from "../lib/error.js"
import { createAdminAgendaRoute } from "./admin-agenda.js"
import { runService, validationError } from "./helpers.js"
import { mountScheduleRoutes } from "./staff-schedule.js"

const clientsQuery = z.object({
  view: z.enum(CLIENT_VIEW_INPUTS).optional(),
  product: z.string().trim().min(1).max(40).optional(),
  q: z.string().trim().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  offset: z.coerce.number().int().min(0).optional(),
})

/**
 * Lo del partner (`/api/admin/partner`, tras el guard de la administración): sus ganancias, su
 * Agenda, sus clientes y su horario. Solo lo suyo, del partner que pasó el guard.
 */
export function createPartnerRoute(deps: { ownerDb: Db }) {
  const app = new Hono()
  // Todo lo de aquí es de quien es partner; el equipo tiene sus propias rutas.
  app.use("*", async (c, next) => {
    const actor = adminContextOf(c)
    if (actor.role !== "partner" || !actor.partner)
      return c.json(errorBody(c, "FORBIDDEN", "Esto es de los partners"), 403)
    return next()
  })
  app.get("/summary", (c) =>
    runService(c, 200, () => {
      const sellerId = adminContextOf(c).partner?.sellerId ?? ""
      return deps.ownerDb.transaction((tx) => partnerSummary(tx as Db, sellerId))
    }),
  )
  app.route("/agenda", createAdminAgendaRoute(deps))
  app.get("/apps", (c) => runService(c, 200, () => listSaasApps(deps.ownerDb)))
  app.get("/clients", (c) =>
    runService(c, 200, () => {
      const query = clientsQuery.safeParse(c.req.query())
      if (!query.success)
        throw new ServiceError("VALIDATION", 400, "Revisa los filtros", issueFields(query.error.issues))
      return deps.ownerDb.transaction((tx) =>
        listPartnerClients(tx as Db, adminContextOf(c), query.data),
      )
    }),
  )
  // Su horario, su sala y sus ausencias: siempre los suyos, nunca los de un id que llegue.
  mountScheduleRoutes(
    app,
    deps.ownerDb,
    { person: "/me", absences: "/me/absences" },
    (_c, actor) => actor.userId,
  )
  return app
}

const codeParam = z.string().regex(/^[a-z0-9]{4,20}$/)

/**
 * Entrar a la red con el enlace de un partner (`/api/account/partner`): con la
 * sesión de la cuenta. Queda por activar debajo de quien lo invitó.
 */
export function createPartnerJoinRoute(deps: { auth: Auth; ownerDb: Db }) {
  const app = new Hono()
  app.get("/invite/:code", async (c) => {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    if (!session.user.emailVerified) return c.json(errorBody(c, "EMAIL_UNVERIFIED", "Verifica tu correo primero"), 403)
    const code = codeParam.safeParse(c.req.param("code"))
    if (!code.success) return c.json({ data: { inviter: null } }, 200)
    const inviter = await inviterOfCode(deps.ownerDb, code.data)
    // Lo que gana, del plan vigente: la invitación no promete un número fijo.
    const plan = await getPartnerPlan(deps.ownerDb)
    return c.json(
      {
        data: {
          inviter: inviter ? inviter.name : null,
          firstPaymentBps: plan.firstPaymentBps,
          monthlyBps: plan.monthlyBps,
        },
      },
      200,
    )
  })
  app.post("/join", async (c) => {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    if (!session.user.emailVerified) return c.json(errorBody(c, "EMAIL_UNVERIFIED", "Verifica tu correo primero"), 403)
    const parsed = z.object({ code: codeParam }).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      deps.ownerDb.transaction((tx) => joinPartnerNetwork(tx as Db, session.user.id, parsed.data.code)),
    )
  })
  return app
}
