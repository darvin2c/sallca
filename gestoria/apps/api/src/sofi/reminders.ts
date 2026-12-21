import type { Db } from "@gestoria/db"
import type { ChannelAdapterDeps, OutboundMessage, ProviderTemplate } from "@shared/channels"
import { whatsappCloudApiAdapter } from "@shared/channels"
import { sql } from "drizzle-orm"
import { SOFI_ACTOR } from "../agent.js"
import { logOnce, NOT_SENT } from "../orders.js"
import { momentWords } from "../time.js"
import { NOTICE_LANGUAGE } from "../whatsapp-notices.js"

/**
 * Los recordatorios de una cita (ADR 0262): 24 horas y 3 horas antes, en la vuelta de cada 5
 * minutos. Uno por cita, por momento y por hora (si se cambia la hora, el nuevo recordatorio es de
 * la hora nueva). Dentro de las 24 horas del último mensaje de la clienta sale un texto normal;
 * pasadas, solo sale un mensaje aprobado por WhatsApp: si no lo está, el envío queda «esperando
 * mensaje aprobado» o «fuera de plazo» y nunca se da por enviado (lo dice la Bandeja).
 */
export const REMINDER_KIND = "appointment_reminder"

const HOUR = 3_600_000
export const REMINDER_MOMENTS = [
  { key: "24h", before: 24 * HOUR },
  { key: "3h", before: 3 * HOUR },
] as const

/** Si la vuelta se atrasó más que esto, ese momento ya pasó: no se avisa tarde («en 24 h» a 20 h). */
const LATE_MS = HOUR

/** El mensaje aprobado de los recordatorios: sin país, que no empieza ni termina con un dato. */
export const REMINDER_TEMPLATE = {
  name: "gestoria_recordatorio_cita",
  body: "Hola, {{1}}. Te recordamos tu cita de {{2}} en {{3}}, {{4}}. Responde que sí si vas a venir.",
  examples: ["Carla", "Corte de cabello", "Tu tienda", "mañana a las 10:00 a. m."],
} as const

const textOf = (name: string, service: string, shop: string, when: string) =>
  `Hola, ${name}. Te recordamos tu cita de ${service} en ${shop}, ${when}. Responde que sí si vas a venir.`

export async function remindAppointmentsIn(
  ownerDb: Db,
  storeId: string,
  timeZone: string,
  now: Date,
): Promise<number> {
  const horizon = new Date(now.getTime() + REMINDER_MOMENTS[0].before)
  const rows = (await ownerDb.execute<{
    id: string
    order_id: string
    starts_at: Date
    created_at: Date
    customer_name: string
    service: string
    shop: string
  }>(sql`
    select a.id, a.order_id, a.starts_at, a.created_at, o.customer_name,
      p.name as service, s.name as shop
    from appointment a
      join sale_order o on o.id = a.order_id and o.store_id = a.store_id
      join product p on p.id = a.product_id and p.store_id = a.store_id
      join store s on s.id = a.store_id
      join conversation c on c.id = o.conversation_id and c.store_id = o.store_id
    where a.store_id = ${storeId} and s.sells = 'services' and not o.test
      and a.state = 'scheduled' and a.attendance in ('pending', 'confirmed')
      and a.starts_at > ${now.toISOString()}::timestamptz
      and a.starts_at <= ${horizon.toISOString()}::timestamptz
      and o.state <> 'cancelled'
      and c.channel = 'whatsapp' and c.external_thread_id is not null
      and coalesce((select g.follow_reminders from store_agent g where g.store_id = a.store_id), true)
    order by a.starts_at`)) as unknown as {
    id: string
    order_id: string
    starts_at: Date
    created_at: Date
    customer_name: string
    service: string
    shop: string
  }[]
  let sent = 0
  for (const row of rows) {
    const startsAt = new Date(row.starts_at)
    const booked = new Date(row.created_at)
    const left = startsAt.getTime() - now.getTime()
    // Solo el momento más cercano que ya llegó: con 2 horas por delante, el de 3 horas.
    const moment = REMINDER_MOMENTS.filter(
      (m) =>
        left <= m.before &&
        left > m.before - LATE_MS &&
        // Una cita agendada dentro del plazo no lo recibe: ya sabe cuándo es.
        booked.getTime() <= startsAt.getTime() - m.before,
    ).at(-1)
    if (!moment) continue
    const name = row.customer_name.trim().split(/\s+/)[0] || "Hola"
    const when = momentWords(timeZone, startsAt, now)
    try {
      const done = await ownerDb.transaction((tx) =>
        logOnce(
          tx as unknown as Db,
          storeId,
          row.order_id,
          SOFI_ACTOR,
          "notice",
          `${REMINDER_KIND}:${moment.key}:${row.id}:${startsAt.getTime()}`,
          {
            kind: REMINDER_KIND,
            text: textOf(name, row.service, row.shop, when),
            sent: false,
            reason: NOT_SENT,
            appointmentId: row.id,
            startsAt: startsAt.toISOString(),
            moment: moment.key,
            params: [name, row.service, row.shop, when],
          },
        ),
      )
      if (done) sent++
    } catch (error) {
      console.error(`gestoria-api: el recordatorio de la cita ${row.id} falló`, error)
    }
  }
  return sent
}

/** Por qué un recordatorio ya no sale (la cita cambió o ya pasó), o nulo si sigue valiendo. */
export async function staleReminderReason(
  ownerDb: Db,
  storeId: string,
  eventId: string,
): Promise<string | null> {
  const [row] = (await ownerDb.execute<{
    state: string | null
    attendance: string | null
    starts_at: Date | null
    wanted: string | null
  }>(sql`
    select a.state, a.attendance, a.starts_at, e.detail->>'startsAt' as wanted
    from order_event e left join appointment a on a.id::text = e.detail->>'appointmentId'
    where e.id = ${eventId} and e.store_id = ${storeId}`)) as unknown as {
    state: string | null
    attendance: string | null
    starts_at: Date | null
    wanted: string | null
  }[]
  if (!row?.state || !row.starts_at) return "la cita ya no está"
  if (row.state !== "scheduled") return "la cita ya no está agendada"
  if (new Date(row.starts_at).toISOString() !== row.wanted) return "la cita cambió de hora"
  if (new Date(row.starts_at) <= new Date()) return "la hora de la cita ya pasó"
  return null
}

/** El mensaje aprobado listo para enviar; nulo si WhatsApp todavía no lo aprobó. */
export async function reminderMessage(
  ownerDb: Db,
  storeId: string,
  eventId: string,
  templates: ProviderTemplate[],
): Promise<Extract<OutboundMessage["kind"], { type: "template" }> | null> {
  const template = templates.find(
    (t) =>
      t.name === REMINDER_TEMPLATE.name &&
      t.language === NOTICE_LANGUAGE &&
      t.status === "aprobada",
  )
  if (!template) return null
  const [row] = (await ownerDb.execute<{ params: string[] | null }>(sql`
    select e.detail->'params' as params from order_event e
    where e.id = ${eventId} and e.store_id = ${storeId}`)) as unknown as {
    params: string[] | null
  }[]
  if (!row?.params || row.params.length !== 4) return null
  return { type: "template", name: template.name, language: template.language, params: row.params }
}

/** Crea en la cuenta de la tienda el mensaje de los recordatorios si falta; no lanza. */
export async function ensureReminderTemplate(
  config: Record<string, unknown>,
  deps: ChannelAdapterDeps,
): Promise<boolean> {
  const existing = await whatsappCloudApiAdapter.listTemplates?.(config, deps).catch(() => null)
  if (!existing) return false
  if (existing.some((t) => t.name === REMINDER_TEMPLATE.name && t.language === NOTICE_LANGUAGE))
    return false
  try {
    await whatsappCloudApiAdapter.requestTemplate?.(
      config,
      {
        name: REMINDER_TEMPLATE.name,
        language: NOTICE_LANGUAGE,
        category: "utility",
        body: REMINDER_TEMPLATE.body,
        examples: [...REMINDER_TEMPLATE.examples],
        buttons: [],
      },
      deps,
    )
    return true
  } catch (error) {
    console.warn(
      "gestoria-api: WhatsApp no aceptó crear el aviso de las citas",
      error instanceof Error ? error.message : error,
    )
    return false
  }
}
