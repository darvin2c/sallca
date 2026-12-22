import type { Db } from "@clinics/db"
import {
  type AdminActor,
  addStaffAbsence,
  getStaffSchedule,
  kairosAbsencePass,
  removeStaffAbsence,
  setStaffHours,
  setStaffMeetingUrl,
} from "@clinics/services"
import type { Context, Hono } from "hono"
import { z } from "zod"
import { adminContextOf } from "../lib/admin-context.js"
import { runService, validationError } from "./helpers.js"

/** El horario semanal de una persona: lo valida el servicio (rangos, cruces), aquí solo la forma. */
const hoursInput = z.strictObject({
  hours: z
    .array(
      z.strictObject({
        weekday: z.number().int(),
        startMin: z.number().int(),
        endMin: z.number().int(),
      }),
    )
    .max(50, "Usa como máximo 50 franjas"),
})
const meetingUrlInput = z.strictObject({ url: z.string().max(600).nullable() })
const absenceInput = z.strictObject({
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  reason: z.string().max(400).nullable().optional(),
})
const absenceIdParam = z.uuid("Ausencia inválida")

/**
 * Horario para presentaciones, sala y ausencias de quien presenta: en Equipo, `/team/:userId/…`; de
 * un partner, lo suyo (`userIdOf` es él). Lo suyo lo cambia cada persona; lo de otra, solo
 * Administración: lo exige el servicio.
 */
export function mountScheduleRoutes(
  app: Hono,
  ownerDb: Db,
  paths: { person: string; absences: string },
  userIdOf: (c: Context, actor: AdminActor) => string,
) {
  app.get(`${paths.person}/schedule`, (c) => {
    const actor = adminContextOf(c)
    return runService(c, 200, () =>
      ownerDb.transaction((tx) => getStaffSchedule(tx, actor, userIdOf(c, actor))),
    )
  })

  app.put(`${paths.person}/hours`, async (c) => {
    const actor = adminContextOf(c)
    const parsed = hoursInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, async () => ({
      hours: await ownerDb.transaction((tx) =>
        setStaffHours(tx, actor, userIdOf(c, actor), parsed.data.hours),
      ),
    }))
  })

  app.put(`${paths.person}/meeting-url`, async (c) => {
    const actor = adminContextOf(c)
    const parsed = meetingUrlInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, async () => ({
      meetingUrl: await ownerDb.transaction((tx) =>
        setStaffMeetingUrl(tx, actor, userIdOf(c, actor), parsed.data.url),
      ),
    }))
  })

  /**
   * Una ausencia (días completos o unas horas). Devuelve también las presentaciones que
   * caen en ella; la regla de Kairós corre al momento, así ya quedan en Hoy para decidir.
   */
  app.post(`${paths.person}/absences`, async (c) => {
    const actor = adminContextOf(c)
    const parsed = absenceInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 201, () =>
      ownerDb.transaction(async (tx) => {
        const now = new Date()
        const added = await addStaffAbsence(
          tx,
          actor,
          userIdOf(c, actor),
          {
            startsAt: new Date(parsed.data.startsAt),
            endsAt: new Date(parsed.data.endsAt),
            reason: parsed.data.reason ?? null,
          },
          now,
        )
        if (added.conflicts.length > 0) await kairosAbsencePass(tx, now)
        return added
      }),
    )
  })

  app.delete(`${paths.absences}/:id`, async (c) => {
    const actor = adminContextOf(c)
    const id = absenceIdParam.safeParse(c.req.param("id"))
    if (!id.success) return validationError(c, id.error.issues)
    return runService(c, 200, () =>
      ownerDb.transaction(async (tx) => {
        await removeStaffAbsence(tx, actor, id.data)
        // Lo que ya no choca sale de Hoy al momento.
        await kairosAbsencePass(tx, new Date())
        return { ok: true as const }
      }),
    )
  })
}
