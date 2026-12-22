import type { Db } from "@clinics/db"
import {
  addSaasApp,
  agendaPresenters,
  askAgendaNewTime,
  bookAgenda,
  cancelAgenda,
  changeAgenda,
  clientCreateSchema,
  issueFields,
  listAgenda,
  listSaasApps,
  PRESENTATION_OUTCOMES,
  previewAgendaNotice,
  recordAgenda,
  ServiceError,
  tellAgendaClient,
} from "@clinics/services"
import { type Context, Hono } from "hono"
import { z } from "zod"
import { adminContextOf } from "../lib/admin-context.js"
import { runService } from "./helpers.js"

const day = z.iso.date("Elige el día")
const instant = z.iso
  .datetime({ offset: true, message: "Elige la hora" })
  .transform((value) => new Date(value))
const id = z.uuid("Elige el cliente")
const presenter = z
  .string("Elige quién presenta")
  .trim()
  .min(1, "Elige quién presenta")
  .max(120, "Elige quién presenta")
const newClient = clientCreateSchema.pick({
  name: true,
  product: true,
  contact: true,
  confirmNew: true,
})

const rangeQuery = z.object({ from: day, to: day })
const presentersQuery = z.object({
  clientId: id.optional(),
  except: z.uuid().optional(),
  day: day.optional(),
})
const noticeBody = z.strictObject({
  clientId: id.nullable().optional(),
  contactId: z.uuid().nullable().optional(),
  newClient: z
    .strictObject({
      product: z.string().trim().min(1).max(40),
      contactName: z.string().trim().max(160),
      phone: z.string().trim().max(40).nullable(),
      email: z.string().trim().max(254).nullable(),
    })
    .optional(),
  startsAt: instant,
  presenterUserId: presenter,
  change: z.boolean().optional(),
  taskId: z.uuid().nullable().optional(),
  chatId: z.uuid().nullable().optional(),
})
const bookBody = z.strictObject({
  clientId: id.nullable().optional(),
  newClient: newClient.optional(),
  contactId: z.uuid().nullable().optional(),
  startsAt: instant,
  presenterUserId: presenter,
  notify: z.boolean(),
  force: z.boolean().optional(),
  chatId: z.uuid().nullable().optional(),
  emailId: z.uuid().nullable().optional(),
})
const changeBody = z.strictObject({
  startsAt: instant,
  presenterUserId: presenter,
  notify: z.boolean(),
  force: z.boolean().optional(),
})
const cancelBody = z.strictObject({
  reason: z.string().trim().max(2000).nullable().optional(),
  notify: z.boolean(),
})
const outcomeBody = z.strictObject({
  outcome: z.enum(PRESENTATION_OUTCOMES, "Elige cómo fue"),
  note: z.string().trim().min(1, "Cuenta cómo fue").max(2000, "Usa como máximo 2000 caracteres"),
  startsAt: instant.nullable().optional(),
  force: z.boolean().optional(),
})

function parse<T extends z.ZodType>(schema: T, raw: unknown): z.output<T> {
  const parsed = schema.safeParse(raw)
  if (parsed.success) return parsed.data
  throw new ServiceError(
    "VALIDATION",
    400,
    parsed.error.issues[0]?.message ?? "Revisa los datos marcados.",
    issueFields(parsed.error.issues),
  )
}

/**
 * La Agenda de presentaciones (ADR 0264). Las mismas rutas para el equipo
 * (`/api/admin/agenda`) y para un partner (`/api/admin/partner/agenda`): lo que ve y toca cada uno
 * lo decide el servicio con quien pasó el guard.
 */
export function createAdminAgendaRoute({ ownerDb }: { ownerDb: Db }) {
  const app = new Hono()
  const run = <T>(
    c: Context,
    status: 200 | 201,
    fn: (tx: Db, actor: ReturnType<typeof adminContextOf>, raw: unknown) => Promise<T>,
  ) =>
    runService(c, status, async () => {
      const actor = adminContextOf(c)
      const raw = c.req.method === "GET" ? c.req.query() : await c.req.json().catch(() => null)
      return ownerDb.transaction((tx) => fn(tx as Db, actor, raw))
    })
  const ok = { ok: true as const }
  const one = "/:id{[0-9a-fA-F-]{36}}"
  const idOf = (c: Context) => c.req.param("id") ?? ""

  app.get("/", (c) =>
    run(c, 200, (tx, actor, raw) => listAgenda(tx, actor, parse(rangeQuery, raw))),
  )

  app.get("/presenters", (c) =>
    run(c, 200, (tx, actor, raw) => {
      const { clientId, except, day } = parse(presentersQuery, raw)
      return agendaPresenters(tx, actor, {
        clientId: clientId ?? null,
        exceptTaskId: except ?? null,
        day: day ?? null,
      })
    }),
  )

  /** Lo que le llegaría al cliente, antes de agendar o cambiar. No envía nada. */
  app.post("/notice", (c) =>
    run(c, 200, (tx, actor, raw) => previewAgendaNotice(tx, actor, parse(noticeBody, raw))),
  )

  app.post("/", (c) => run(c, 201, (tx, actor, raw) => bookAgenda(tx, actor, parse(bookBody, raw))))

  app.patch(one, (c) =>
    run(c, 200, async (tx, actor, raw) => {
      await changeAgenda(tx, actor, idOf(c), parse(changeBody, raw))
      return ok
    }),
  )

  app.post(`${one}/tell`, (c) =>
    run(c, 200, async (tx, actor) => {
      await tellAgendaClient(tx, actor, idOf(c))
      return ok
    }),
  )

  app.post(`${one}/new-time`, (c) =>
    run(c, 200, async (tx, actor) => {
      await askAgendaNewTime(tx, actor, idOf(c))
      return ok
    }),
  )

  app.post(`${one}/cancel`, (c) =>
    run(c, 200, async (tx, actor, raw) => {
      await cancelAgenda(tx, actor, idOf(c), parse(cancelBody, raw))
      return ok
    }),
  )

  app.post(`${one}/outcome`, (c) =>
    run(c, 200, async (tx, actor, raw) => {
      await recordAgenda(tx, actor, idOf(c), parse(outcomeBody, raw))
      return ok
    }),
  )

  return app
}

/** Las apps de Sallca (`/api/admin/apps`): el equipo las ve y Administración agrega una. */
export function createSaasAppsRoute({ ownerDb }: { ownerDb: Db }) {
  const app = new Hono()
  app.get("/", (c) => runService(c, 200, () => listSaasApps(ownerDb)))
  app.post("/", (c) =>
    runService(c, 201, async () => {
      const body = parse(
        z.strictObject({ name: z.string("Escribe el nombre de la app") }),
        await c.req.json().catch(() => null),
      )
      return ownerDb.transaction((tx) => addSaasApp(tx as Db, adminContextOf(c), body))
    }),
  )
  return app
}
