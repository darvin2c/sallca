/**
 * La Agenda de presentaciones de Sallca (ADR 0264): quién presenta, a quién, a qué hora y qué
 * sabe el cliente. Una sola operación para el equipo y para un partner; lo que cambia es lo que
 * ve cada uno.
 *
 * Reglas que rigen aquí:
 * - El equipo ve todas las presentaciones. Un partner ve las de sus clientes y puede agendarlas
 *   consigo o con alguien de Sallca: de esa persona ve sus horas libres, nunca a quién atiende.
 * - Una persona puede agendar fuera de esas horas tras el aviso (`force`). Un partner, solo en
 *   su propia agenda: la hora de otra persona no la ocupa.
 * - Al cliente se le avisa si quien agenda lo dejó marcado. Lo envía el worker
 *   (`kairosPresentationNotices`), una sola vez, y aquí se ve lo que de verdad salió.
 */
import type { Db } from "@clinics/db"
import {
  adminAudit,
  adminStaff,
  adminStaffAbsence,
  adminStaffHours,
} from "@clinics/db/schema/admin-core"
import {
  saasChat,
  saasClient,
  saasClientContact,
  saasInboundEmail,
  saasTask,
} from "@clinics/db/schema/admin-arm"
import { saasDemo } from "@clinics/db/schema/admin-demos"
import { user } from "@clinics/db/schema/auth"
import { saasSellerCommission } from "@clinics/db/schema/saas-billing"
import { and, asc, count, desc, eq, gt, gte, inArray, isNull, ne, sql } from "drizzle-orm"
import {
  type ClientList,
  type ClientListFilter,
  type ClientPhase,
  type ClientStage,
  createClient,
  listClients,
  seesTask,
} from "./admin-clients.js"
import { type AdminActor, writeAdminAudit } from "./admin-core.js"
import { assignChat, chatFreeWindow } from "./admin-inbound-chat.js"
import { assignInboundEmail } from "./admin-inbound-email.js"
import {
  lockPresenter,
  type PresentationOutcome,
  PRESENTATION_MS,
  presentationEndsAt,
  presenterCheck,
  recordPresentation,
  schedulePresentation,
} from "./admin-sales.js"
import {
  cancelPresentation,
  freeSlotsOf,
  isFree,
  lockPresentation,
  ownerFromPresenter,
  PRESENTATION_HORIZON_DAYS,
  presentationWhenWords,
  requireBookable,
  slotTaken,
  tellPresenter,
} from "./admin-staff-schedule.js"
import { isMailApp } from "./admin-staff-mail.js"
import { invalidField, notFound, ServiceError } from "./errors.js"
import {
  CLIENT_NOTICE_ACTION,
  dayBeforeNine,
  noticeRoute,
  presentationNoticeText,
  presentationTemplateParams,
} from "./kairos-sells.js"
import { limaDate } from "./peru-business-days.js"
import {
  type Presenter,
  partnerOfClient,
  partnerOfClientSql,
  presenterOf,
  presenterRoomSql,
  requireOwnClient,
} from "./presenters.js"
import { saasAppName } from "./saas-apps.js"
import { monthStartUTC } from "./saas-billing.js"

const DAY = 24 * 60 * 60_000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Quien puede presentar, como se elige en la Agenda. */
export interface AgendaPerson {
  userId: string
  name: string
  me: boolean
  partner: boolean
  hasRoom: boolean
  /** Sus horas libres (ISO) del tramo pedido, de 45 min, a la hora en punto o a la media. */
  free: string[]
}

export type AgendaRoute = "whatsapp" | "correo" | "chat"

export interface AgendaEvent {
  id: string
  status: "abierta" | "hecha"
  /** Nula en una vieja que se agendó sin hora. */
  startsAt: string | null
  endsAt: string | null
  dueOn: string
  client: { id: string; name: string; product: string; app: string; hasAccount: boolean }
  contact: { id: string; name: string; phone: string | null; email: string | null } | null
  presenter: { userId: string; name: string; partner: boolean; me: boolean } | null
  /** Quien presenta está ausente a esa hora: hay que pasarla o pedir otra. */
  presenterAbsent: boolean
  room: string | null
  bookedBy: string
  /** La demo de quien presenta, con su enlace desde la ficha; un partner no la ve. */
  demo: { id: string; name: string } | null
  /** Lo que preparó Kairós para presentar; un partner no lo ve. */
  script: string | null
  /** Se le pidió otra hora y todavía no la dio. */
  askedNewTime: boolean
  /** Lo que sabe el cliente. */
  notice: {
    /** ¿Se le avisa? Lo decidió quien agendó. */
    on: boolean
    /** El último aviso que salió, y si de verdad salió. */
    last: {
      kind: string
      by: AgendaRoute
      at: string
      status: "pendiente" | "enviado" | "incierto" | "no_salio"
    } | null
    /** Por dónde se le avisaría ahora; nulo si no hay WhatsApp ni correo. */
    via: AgendaRoute | null
    /** Por dónde se le diría que se cancela, si ya sabía de ella. */
    cancelVia: AgendaRoute | null
  }
}

export interface Agenda {
  people: AgendaPerson[]
  events: AgendaEvent[]
}

/* ---------- Quién presenta ---------- */

/** El equipo activo; con un cliente de un partner, también ese partner. */
async function peopleFor(
  tx: Db,
  actor: AdminActor,
  sellerId: string | null,
): Promise<Array<Omit<AgendaPerson, "free">>> {
  const staff = await tx
    .select({
      userId: adminStaff.userId,
      name: user.name,
      room: adminStaff.meetingUrl,
      hours: sql<boolean>`exists (select 1 from ${adminStaffHours} h where h.user_id = ${adminStaff.userId})`,
    })
    .from(adminStaff)
    .innerJoin(user, eq(user.id, adminStaff.userId))
    .where(eq(adminStaff.active, true))
    .orderBy(asc(user.name))
  const people = staff
    // Un partner solo puede tomar horas libres: quien no marcó su horario no tiene.
    .filter((person) => actor.role !== "partner" || person.hours)
    .map((person) => ({
      userId: person.userId,
      name: person.name,
      me: person.userId === actor.userId,
      partner: false,
      hasRoom: person.room !== null,
    }))
  const partnerUser = sellerId ? await partnerUserOf(tx, sellerId) : null
  const partner = partnerUser ? await presenterOf(tx, partnerUser) : null
  if (partner?.sellerId)
    people.push({
      userId: partner.userId,
      name: partner.name,
      me: partner.userId === actor.userId,
      partner: true,
      hasRoom: partner.meetingUrl !== null,
    })
  // Uno mismo, primero.
  return people.sort((a, b) => Number(b.me) - Number(a.me))
}

async function partnerUserOf(tx: Db, sellerId: string): Promise<string | null> {
  const [row] = [
    ...(await tx.execute<{ user_id: string | null }>(
      sql`select user_id from admin.saas_seller where id = ${sellerId}`,
    )),
  ]
  return row?.user_id ?? null
}

/** Con quién y a qué horas se puede presentar a un cliente (o a uno nuevo) en los próximos 14 días. */
export async function agendaPresenters(
  tx: Db,
  actor: AdminActor,
  query: {
    clientId?: string | null
    exceptTaskId?: string | null
    /** Un día más allá de los próximos catorce: sus horas también. */
    day?: string | null
  } = {},
  now = new Date(),
): Promise<AgendaPerson[]> {
  if (query.clientId) {
    if (!UUID.test(query.clientId)) throw notFound("Cliente")
    await requireOwnClient(tx, actor, query.clientId)
  }
  const sellerId =
    actor.partner?.sellerId ?? (query.clientId ? await partnerOfClient(tx, query.clientId) : null)
  const people = await peopleFor(tx, actor, sellerId)
  const options = { now, exceptTaskId: query.exceptTaskId ?? undefined }
  const horizon = new Date(now.getTime() + PRESENTATION_HORIZON_DAYS * DAY)
  const near = await withFree(tx, people, now, horizon, options)
  const dayEnd = query.day ? new Date(new Date(`${query.day}T00:00:00-05:00`).getTime() + DAY) : null
  if (!dayEnd || dayEnd <= horizon) return near
  // Un partner solo toma horas de Sallca dentro de los catorce días; en su agenda, cualquiera.
  const from = new Date(Math.max(horizon.getTime(), dayEnd.getTime() - DAY))
  const far = await withFree(
    tx,
    people.filter((person) => person.me || actor.role !== "partner"),
    from,
    dayEnd,
    options,
  )
  return near.map((person) => ({
    ...person,
    free: [
      ...new Set([
        ...person.free,
        ...(far.find((other) => other.userId === person.userId)?.free ?? []),
      ]),
    ],
  }))
}

async function withFree(
  tx: Db,
  people: Array<Omit<AgendaPerson, "free">>,
  from: Date,
  to: Date,
  options: { now: Date; exceptTaskId?: string },
): Promise<AgendaPerson[]> {
  const free = await freeSlotsOf(
    tx,
    people.map((person) => person.userId),
    { from, to, ...options },
  )
  return people.map((person) => ({
    ...person,
    free: (free.get(person.userId) ?? []).map((at) => at.toISOString()),
  }))
}

/* ---------- La semana ---------- */

const iso = (value: string) =>
  sql.raw(`to_char(${value} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`)

type EventRecord = {
  id: string
  status: "abierta" | "hecha"
  starts_at: string | null
  ends_at: string | null
  due_on: string
  kind: string
  admin_only: boolean
  by_kairos: boolean
  notify_client: boolean
  needs_new_time: boolean
  channel_chat_id: string | null
  client_id: string
  client_name: string
  product: string
  app: string
  has_account: boolean
  contact_id: string | null
  contact_name: string | null
  phone: string | null
  email: string | null
  presenter_id: string | null
  presenter_name: string | null
  presenter_partner: boolean
  absent: boolean
  room: string | null
  booked_by: string | null
  demo_id: string | null
  demo_name: string | null
  script: string | null
  told_kind: string | null
  told_by: string | null
  told_at: string | null
  told_status: string | null
  booked_in_chat: boolean
}

/**
 * Las presentaciones de `[from, to)` (días de Lima) y las abiertas de antes, que esperan que
 * alguien diga cómo fueron. Las canceladas no salen.
 */
export async function listAgenda(
  tx: Db,
  actor: AdminActor,
  range: { from: string; to: string },
  now = new Date(),
): Promise<Agenda> {
  const from = new Date(`${range.from}T00:00:00-05:00`)
  const to = new Date(`${range.to}T00:00:00-05:00`)
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || to <= from)
    throw invalidField("from", "Elige los días de la Agenda")
  if (to.getTime() - from.getTime() > 45 * DAY)
    throw invalidField("to", "Pide como máximo 45 días de Agenda")
  const mine = actor.partner
    ? sql`and ${partnerOfClientSql("c")} = ${actor.partner.sellerId}`
    : actor.role === "partner"
      ? sql`and false`
      : sql``
  const rows = [
    ...(await tx.execute<EventRecord>(sql`select t.id, t.status, t.kind, t.admin_only, t.by_kairos,
        ${iso("t.due_at")} as starts_at, ${iso("t.ends_at")} as ends_at, t.due_on::text as due_on,
        t.notify_client, t.needs_new_time_at is not null as needs_new_time, t.channel_chat_id,
        c.id as client_id, c.name as client_name, c.product, p.name as app,
        c.organization_id is not null as has_account,
        k.id as contact_id, k.name as contact_name, k.phone, k.email,
        t.assignee_user_id as presenter_id, coalesce(sl.display_name, u.name) as presenter_name,
        sl.id is not null as presenter_partner,
        exists (select 1 from ${adminStaffAbsence} a where a.user_id = t.assignee_user_id
          and a.starts_at < coalesce(t.ends_at, t.due_at) and a.ends_at > t.due_at) as absent,
        ${presenterRoomSql(sql`t.assignee_user_id`)} as room,
        cb.name as booked_by, d.id as demo_id, d.name as demo_name,
        (select coalesce(nullif(i.payload ->> 'body', ''), i.payload ->> 'draft') from admin.kairos_item i
          where i.kind = 'guion' and i.payload ->> 'taskId' = t.id::text and i.status <> 'descartada'
          order by i.created_at desc limit 1) as script,
        n.kind as told_kind, n.by as told_by, n.at as told_at, n.status as told_status,
        exists (select 1 from admin.kairos_proposal kp where kp.task_id = t.id and kp.status = 'confirmada') as booked_in_chat
      from admin.saas_task t
      join admin.saas_client c on c.id = t.client_id
      join admin.saas_app p on p.key = c.product
      left join lateral (select k.* from admin.saas_client_contact k where k.client_id = c.id
        order by (k.id = t.contact_id) desc nulls last, k.is_primary desc, k.created_at limit 1) k on true
      left join auth."user" u on u.id = t.assignee_user_id
      left join admin.saas_seller sl on sl.user_id = t.assignee_user_id
        and not exists (select 1 from ${adminStaff} s where s.user_id = t.assignee_user_id)
      left join auth."user" cb on cb.id = t.created_by
      left join admin.saas_demo d on d.id = t.demo_id and d.status = 'lista'
      left join lateral (select a.metadata ->> 'kind' as kind, a.metadata ->> 'by' as by, a.metadata ->> 'at' as at,
          coalesce(o.status, 'enviado') as status
        from ${adminAudit} a left join admin.saas_outreach o on o.id::text = a.metadata ->> 'outreachId'
        where a.action = 'kairos.presentation_notice' and a.metadata ->> 'taskId' = t.id::text
        order by a.created_at desc limit 1) n on true
      where t.kind = 'presentacion' and c.archived_at is null ${mine}
        and ((t.status = 'abierta' and t.due_on < ${range.to}::date)
          or (t.status = 'hecha' and t.due_on >= ${range.from}::date and t.due_on < ${range.to}::date))
      order by t.due_on, t.due_at nulls last, t.created_at`)),
  ].filter((row) => seesTask(actor, { kind: row.kind, adminOnly: row.admin_only }))
  const partner = actor.role === "partner"
  const events: AgendaEvent[] = []
  for (const row of rows) {
    const told = Boolean(row.told_at || row.booked_in_chat)
    const target = {
      client_id: row.client_id,
      product: row.product,
      channel_chat_id: row.channel_chat_id,
      contact_id: row.contact_id,
    }
    const open = row.status === "abierta" && row.starts_at !== null
    const via = open ? ((await viaOf(tx, target, now))?.via ?? null) : null
    const cancelVia = open && told ? ((await viaOf(tx, target, now, true))?.via ?? null) : null
    events.push({
      id: row.id,
      status: row.status,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      dueOn: row.due_on,
      client: {
        id: row.client_id,
        name: row.client_name,
        product: row.product,
        app: row.app,
        hasAccount: row.has_account,
      },
      contact: row.contact_id
        ? {
            id: row.contact_id,
            name: row.contact_name ?? "",
            phone: row.phone,
            email: row.email,
          }
        : null,
      presenter: row.presenter_id
        ? {
            userId: row.presenter_id,
            name: row.presenter_name ?? "",
            partner: row.presenter_partner,
            me: row.presenter_id === actor.userId,
          }
        : null,
      presenterAbsent: row.status === "abierta" && row.absent,
      room: row.room,
      bookedBy: row.by_kairos ? "Kairós" : (row.booked_by ?? "Alguien del equipo"),
      demo: !partner && row.demo_id ? { id: row.demo_id, name: row.demo_name ?? "" } : null,
      script: partner ? null : row.script,
      askedNewTime: row.needs_new_time,
      notice: {
        on: row.notify_client,
        last: row.told_at
          ? {
              kind: row.told_kind ?? "",
              by: row.told_by === "correo" ? "correo" : "whatsapp",
              at: row.told_at,
              status: (row.told_status ?? "enviado") as "enviado",
            }
          : row.booked_in_chat && row.starts_at
            ? { kind: "confirmacion", by: "chat", at: row.starts_at, status: "enviado" }
            : null,
        via,
        cancelVia,
      },
    })
  }
  const people = await peopleFor(tx, actor, actor.partner?.sellerId ?? null)
  return {
    // La semana pinta las horas libres de quien se elige; un partner, las suyas.
    people: await withFree(tx, partner ? people.filter((person) => person.me) : people, from, to, {
      now,
    }),
    events,
  }
}

/* ---------- Lo que sabe el cliente ---------- */

type NoticeTarget = Parameters<typeof noticeRoute>[1]

interface NoticeVia {
  via: AgendaRoute
  /** Fuera de las 24 horas WhatsApp solo deja enviar su plantilla, no nuestro texto. */
  approved: boolean
}

/**
 * Por dónde le llegaría ahora: su conversación, su WhatsApp o su correo. Una cancelación no tiene
 * plantilla que la diga: sale dentro de las 24 horas o por correo.
 */
async function viaOf(
  tx: Db,
  target: NoticeTarget,
  now: Date,
  cancelling = false,
): Promise<NoticeVia | null> {
  const template = cancelling ? null : "recordatorio_presentacion"
  const route = await noticeRoute(tx, target, now, template, [], "")
  if (!route) return null
  if (route.by === "correo") return { via: "correo", approved: false }
  if (route.by === "nuevo_chat") return { via: "whatsapp", approved: true }
  const [chat] = await tx
    .select({ channel: saasChat.channel })
    .from(saasChat)
    .where(eq(saasChat.id, route.chatId))
    .limit(1)
  return {
    via: chat?.channel === "whatsapp" ? "whatsapp" : "chat",
    approved: route.template !== null,
  }
}

/** Lo mismo con quien todavía no es cliente: al agendar, su conversación queda en su ficha. */
async function viaOfNew(
  tx: Db,
  actor: AdminActor,
  person: { product: string; phone: string | null; email: string | null },
  chatId: string | null,
  now: Date,
): Promise<NoticeVia | null> {
  // A un partner no se le dice si ese número ya nos escribió; las conversaciones son de Administración.
  const looks = actor.role !== "partner"
  const [chat] = actor.role === "admin" && chatId ? await tx.select().from(saasChat).where(eq(saasChat.id, chatId)) : []
  const free = chat ? chatFreeWindow(chat.lastInboundAt, now).canReplyFreely : false
  if (chat && (free || chat.channel === "whatsapp"))
    return { via: chat.channel === "whatsapp" ? "whatsapp" : "chat", approved: !free }
  if (person.phone) {
    const [busy] = looks
      ? await tx
          .select({ id: saasChat.id })
          .from(saasChat)
          .where(and(eq(saasChat.channel, "whatsapp"), eq(saasChat.address, person.phone)))
          .limit(1)
      : []
    if (!busy) return { via: "whatsapp", approved: true }
  }
  return person.email && isMailApp(person.product) ? { via: "correo", approved: false } : null
}

export interface AgendaNoticePreview {
  /** El mensaje; si sale el aprobado de WhatsApp, los datos que lleva. */
  text: string
  approved: boolean
  /** Nulo: no hay WhatsApp ni correo suyo por donde avisarle. */
  via: AgendaRoute | null
  /** El recordatorio sale desde esta hora; nulo si la presentación es antes de que toque. */
  reminderAt: string | null
}

/** Lo que leería el cliente si se agenda o se cambia así: el mismo texto que después sale. */
export async function previewAgendaNotice(
  tx: Db,
  actor: AdminActor,
  input: {
    clientId?: string | null
    contactId?: string | null
    /** Uno que todavía no se registra. */
    newClient?: { product: string; contactName: string; phone: string | null; email: string | null }
    startsAt: Date
    presenterUserId: string
    change?: boolean
    /** La que se cambia, o la conversación desde donde se agenda: el aviso sale por ahí. */
    taskId?: string | null
    chatId?: string | null
  },
  now = new Date(),
): Promise<AgendaNoticePreview> {
  const presenter = await presenterOf(tx, input.presenterUserId)
  if (!presenter) throw invalidField("presenterUserId", "Elige quién presenta")
  let product: string
  let contactName: string | null
  let clientName = ""
  let route: NoticeVia | null
  if (input.clientId) {
    if (!UUID.test(input.clientId)) throw notFound("Cliente")
    await requireOwnClient(tx, actor, input.clientId)
    const client = await clientOf(tx, input.clientId)
    const contact = await contactFor(tx, client.id, input.contactId)
    product = client.product
    contactName = contact?.name ?? null
    clientName = client.name
    const [task] = input.taskId
      ? await tx
          .select({ chatId: saasTask.channelChatId })
          .from(saasTask)
          .where(and(eq(saasTask.id, input.taskId), eq(saasTask.clientId, client.id)))
          .limit(1)
      : []
    route = await viaOf(
      tx,
      {
        client_id: client.id,
        product,
        channel_chat_id: task?.chatId ?? input.chatId ?? null,
        contact_id: contact?.id ?? null,
      },
      now,
    )
  } else if (input.newClient) {
    product = input.newClient.product
    contactName = input.newClient.contactName
    route = await viaOfNew(tx, actor, input.newClient, input.chatId ?? null, now)
  } else throw invalidField("clientId", "Elige el cliente")
  const reminderAt = dayBeforeNine(input.startsAt)
  const facts = { contactName, clientName, startsAt: input.startsAt, presenter }
  return {
    text: route?.approved
      ? presentationTemplateParams(facts).join("\n")
      : presentationNoticeText(input.change ? "cambio" : "confirmacion", {
          ...facts,
          app: await saasAppName(tx, product),
          presenter: { ...presenter, partner: presenter.sellerId !== null },
        }),
    via: route?.via ?? null,
    approved: route?.approved ?? false,
    reminderAt: reminderAt > now ? reminderAt.toISOString() : null,
  }
}

/** Cuántos avisos puede pedir un partner en 24 horas: salen a nombre de Sallca. */
export const PARTNER_NOTICES_PER_DAY = 20

async function requireNoticeRoom(tx: Db, actor: AdminActor): Promise<void> {
  if (actor.role !== "partner") return
  const [asked] = await tx
    .select({ total: count() })
    .from(adminAudit)
    .where(
      and(
        eq(adminAudit.actorUserId, actor.userId),
        gt(adminAudit.createdAt, sql`now() - interval '24 hours'`),
        inArray(adminAudit.action, [
          CLIENT_NOTICE_ACTION,
          "arm.presentation_moved",
          "arm.presentation_reassigned",
        ]),
        sql`coalesce(${adminAudit.metadata} ->> 'notify', 'true') <> 'false'`,
      ),
    )
  if ((asked?.total ?? 0) >= PARTNER_NOTICES_PER_DAY)
    throw new ServiceError(
      "NOTICE_LIMIT",
      429,
      `Ya pediste ${PARTNER_NOTICES_PER_DAY} avisos en 24 horas. Quita el aviso y escríbele tú, o hazlo mañana.`,
    )
}

/** Deja dicho que al cliente se le avisa: el worker lo envía en su próxima vuelta. */
async function turnNoticeOn(
  tx: Db,
  actor: AdminActor,
  task: { id: string; clientId: string },
  now: Date,
): Promise<void> {
  await tx
    .update(saasTask)
    .set({ notifyClient: true, updatedAt: now })
    .where(eq(saasTask.id, task.id))
  await writeAdminAudit(tx, actor, {
    action: CLIENT_NOTICE_ACTION,
    entityId: task.clientId,
    metadata: { taskId: task.id },
  })
}

/** «Enviar por WhatsApp» (o por correo) en una que se agendó sin avisar. */
export async function tellAgendaClient(
  tx: Db,
  actor: AdminActor,
  taskId: string,
  now = new Date(),
): Promise<void> {
  const task = await openFor(tx, actor, taskId)
  if (!task.dueAt) throw invalidField("taskId", "Primero ponle hora")
  const client = await clientOf(tx, task.clientId)
  const via = await viaOf(
    tx,
    {
      client_id: task.clientId,
      product: client.product,
      channel_chat_id: task.channelChatId,
      contact_id: task.contactId,
    },
    now,
  )
  if (!via) throw noRoute()
  if (task.notifyClient) return
  await requireNoticeRoom(tx, actor)
  await turnNoticeOn(tx, actor, task, now)
}

const noRoute = () =>
  new ServiceError(
    "NO_ROUTE",
    409,
    "No tenemos por dónde escribirle: agrega su WhatsApp o su correo en su ficha",
  )

/* ---------- Agendar y cambiar ---------- */

async function clientOf(tx: Db, clientId: string) {
  const [client] = await tx
    .select()
    .from(saasClient)
    .where(and(eq(saasClient.id, clientId), isNull(saasClient.archivedAt)))
    .limit(1)
  if (!client) throw notFound("Cliente")
  return client
}

/** Con quién se habla: el elegido, o su contacto principal. */
async function contactFor(tx: Db, clientId: string, contactId: string | null | undefined) {
  if (contactId && !UUID.test(contactId))
    throw invalidField("contactId", "Ese contacto no es de este cliente")
  const [contact] = await tx
    .select()
    .from(saasClientContact)
    .where(
      and(
        eq(saasClientContact.clientId, clientId),
        contactId ? eq(saasClientContact.id, contactId) : undefined,
      ),
    )
    .orderBy(desc(saasClientContact.isPrimary), asc(saasClientContact.createdAt))
    .limit(1)
  if (contactId && !contact) throw invalidField("contactId", "Ese contacto no es de este cliente")
  return contact ?? null
}

/** Quien va a presentar puede hacerlo: es del equipo, o el partner de este cliente (`sellerId`). */
async function requirePresenter(
  tx: Db,
  sellerId: string | null,
  userId: string,
): Promise<Presenter> {
  const presenter = await presenterOf(tx, userId)
  if (!presenter) throw invalidField("presenterUserId", "Elige quién presenta")
  if (presenter.sellerId && presenter.sellerId !== sellerId)
    throw invalidField("presenterUserId", "Un partner solo presenta a sus propios clientes")
  return presenter
}

/**
 * La hora se puede tomar. Un partner toma la de alguien de Sallca solo si está libre, sin saber
 * por qué no lo está; en lo demás, se avisa el choque y con `force` se agenda igual.
 */
async function requireSlot(
  tx: Db,
  actor: AdminActor,
  presenter: Presenter,
  startsAt: Date,
  options: { force?: boolean; exceptTaskId?: string },
  now: Date,
): Promise<void> {
  if (Number.isNaN(startsAt.getTime())) throw invalidField("startsAt", "Elige la hora")
  if (startsAt <= now) throw invalidField("startsAt", "Esa hora ya pasó: elige otra")
  if (actor.role === "partner" && presenter.userId !== actor.userId) {
    requireBookable("startsAt", startsAt, now)
    await lockPresenter(tx, presenter.userId)
    const endsAt = new Date(startsAt.getTime() + PRESENTATION_MS)
    if (!(await isFree(tx, presenter.userId, startsAt, endsAt, options.exceptTaskId)))
      throw slotTaken()
    return
  }
  await presenterCheck(
    tx,
    presenter.userId,
    startsAt,
    Boolean(options.force),
    options.exceptTaskId,
    actor,
  )
}

/** La demo lista de esa app con que presenta esa persona, la más nueva. */
async function demoFor(tx: Db, product: string, presenterUserId: string): Promise<string | null> {
  const [demo] = await tx
    .select({ id: saasDemo.id })
    .from(saasDemo)
    .where(
      and(
        eq(saasDemo.product, product),
        eq(saasDemo.presenterUserId, presenterUserId),
        eq(saasDemo.status, "lista"),
      ),
    )
    .orderBy(desc(saasDemo.createdAt))
    .limit(1)
  return demo?.id ?? null
}

export interface AgendaBookInput {
  /** Un cliente que ya está, o los datos de uno nuevo. */
  clientId?: string | null
  newClient?: {
    name: string
    product: string
    contact: { name: string; phone?: string; email?: string }
    confirmNew?: boolean
  }
  contactId?: string | null
  startsAt: Date
  presenterUserId: string
  /** Avisarle al cliente: viene marcado y se puede quitar. */
  notify: boolean
  /** «Agendar igual» tras el aviso de choque. */
  force?: boolean
  /** La conversación en que se quedó en la hora: el aviso sale por ahí. */
  chatId?: string | null
  /** El correo en que se quedó en la hora. */
  emailId?: string | null
}

/**
 * La conversación o el correo desde donde se agenda es de ese cliente. Si quien escribió todavía no
 * lo era, queda en su ficha con la misma operación de «¿De quién es?» (solo Administración).
 */
async function takeConversation(
  tx: Db,
  actor: AdminActor,
  clientId: string,
  contactId: string | null | undefined,
  { chatId, emailId }: Pick<AgendaBookInput, "chatId" | "emailId">,
  now: Date,
): Promise<void> {
  const mustTake = (rows: { clientId: string | null }[], what: string): boolean => {
    const free = rows[0]?.clientId === null && actor.role === "admin"
    if (!free && rows[0]?.clientId !== clientId) throw notFound(what)
    return free
  }
  if (chatId) {
    const rows = UUID.test(chatId)
      ? await tx
          .select({ clientId: saasChat.clientId })
          .from(saasChat)
          .where(eq(saasChat.id, chatId))
          .limit(1)
      : []
    if (mustTake(rows, "Conversación"))
      await assignChat(tx, actor, chatId, { clientId, contactId: contactId ?? null }, now)
  }
  if (emailId) {
    const rows = UUID.test(emailId)
      ? await tx
          .select({ clientId: saasInboundEmail.clientId })
          .from(saasInboundEmail)
          .where(eq(saasInboundEmail.id, emailId))
          .limit(1)
      : []
    if (mustTake(rows, "Correo")) await assignInboundEmail(tx, actor, emailId, clientId, now)
  }
}

/** Agenda una presentación con hora. Con un cliente nuevo, lo registra en el mismo paso. */
export async function bookAgenda(
  tx: Db,
  actor: AdminActor,
  input: AgendaBookInput,
  now = new Date(),
): Promise<{ taskId: string; clientId: string }> {
  let clientId = input.clientId ?? null
  if (!clientId && !input.newClient) throw invalidField("clientId", "Elige el cliente")
  if (clientId) {
    if (!UUID.test(clientId)) throw notFound("Cliente")
    await requireOwnClient(tx, actor, clientId)
  }
  // Quién y a qué hora se miran antes de registrar a un cliente nuevo.
  const presenter = await requirePresenter(
    tx,
    clientId ? await partnerOfClient(tx, clientId) : (actor.partner?.sellerId ?? null),
    input.presenterUserId,
  )
  await requireSlot(tx, actor, presenter, input.startsAt, { force: input.force }, now)
  if (input.notify) await requireNoticeRoom(tx, actor)
  if (!clientId && input.newClient) {
    clientId = (
      await createClient(tx, actor, {
        ...input.newClient,
        origin: actor.role === "partner" ? "referido" : "otro",
      })
    ).id
  }
  if (!clientId) throw notFound("Cliente")
  const client = await clientOf(tx, clientId)
  const contact = await contactFor(tx, clientId, input.contactId)
  await takeConversation(tx, actor, clientId, input.clientId ? input.contactId : contact?.id, input, now)
  const task = await schedulePresentation(
    tx,
    actor,
    clientId,
    {
      dueOn: limaDate(input.startsAt),
      dueAt: input.startsAt,
      contactId: contact?.id ?? null,
      demoId: await demoFor(tx, client.product, presenter.userId),
      assigneeUserId: presenter.userId,
      // El choque ya se miró arriba, con el candado de quien presenta.
      force: true,
    },
    now,
  )
  if (input.chatId)
    await tx.update(saasTask).set({ channelChatId: input.chatId }).where(eq(saasTask.id, task.id))
  if (input.notify) await turnNoticeOn(tx, actor, { id: task.id, clientId }, now)
  await ownerFromPresenter(tx, actor, clientId, presenter, now)
  await tellPresenter(
    tx,
    actor,
    { clientId, assigneeUserId: presenter.userId },
    `Presentas a ${client.name} el ${presentationWhenWords(input.startsAt)}`,
    now,
  )
  return { taskId: task.id, clientId }
}

/** La presentación abierta, si quien mira puede tocarla. */
async function openFor(tx: Db, actor: AdminActor, taskId: string) {
  const { task } = await lockPresentation(tx, taskId).catch((error: unknown) => {
    // Para un partner, una ajena y una que no existe responden lo mismo.
    if (actor.role === "partner") throw notFound("Presentación")
    throw error
  })
  if (!seesTask(actor, task)) throw notFound("Presentación")
  await requireOwnClient(tx, actor, task.clientId).catch(() => {
    throw notFound("Presentación")
  })
  return task
}

/** Cambia la hora, quién presenta o las dos. */
export async function changeAgenda(
  tx: Db,
  actor: AdminActor,
  taskId: string,
  input: { startsAt: Date; presenterUserId: string; notify: boolean; force?: boolean },
  now = new Date(),
): Promise<void> {
  const task = await openFor(tx, actor, taskId)
  const client = await clientOf(tx, task.clientId)
  const presenter = await requirePresenter(
    tx,
    await partnerOfClient(tx, task.clientId),
    input.presenterUserId,
  )
  const passed = presenter.userId !== task.assigneeUserId
  if (!passed && task.dueAt?.getTime() === input.startsAt.getTime()) return
  if (passed && actor.role === "support" && actor.userId !== task.assigneeUserId)
    throw new ServiceError(
      "FORBIDDEN",
      403,
      "Solo Administración o quien la tiene pasa una presentación",
    )
  await requireSlot(
    tx,
    actor,
    presenter,
    input.startsAt,
    { force: input.force, exceptTaskId: task.id },
    now,
  )
  if (input.notify) await requireNoticeRoom(tx, actor)
  await tx
    .update(saasTask)
    .set({
      dueOn: limaDate(input.startsAt),
      dueAt: input.startsAt,
      endsAt: presentationEndsAt("presentacion", input.startsAt),
      assigneeUserId: presenter.userId,
      ...(passed ? { demoId: await demoFor(tx, client.product, presenter.userId) } : {}),
      needsNewTimeAt: null,
      updatedAt: now,
    })
    .where(eq(saasTask.id, task.id))
  await writeAdminAudit(tx, actor, {
    action: passed ? "arm.presentation_reassigned" : "arm.presentation_moved",
    entityId: task.clientId,
    metadata: {
      taskId: task.id,
      from: task.dueAt?.toISOString() ?? null,
      to: input.startsAt.toISOString(),
      ...(passed ? { fromUserId: task.assigneeUserId, toUserId: presenter.userId } : {}),
      // Quien la cambia dijo que le avisa por su cuenta: el aviso del cambio no sale.
      notify: input.notify,
    },
  })
  if (input.notify && !task.notifyClient) await turnNoticeOn(tx, actor, task, now)
  await tellPresenter(
    tx,
    actor,
    { clientId: task.clientId, assigneeUserId: presenter.userId },
    passed
      ? `Ahora presentas tú a ${client.name} el ${presentationWhenWords(input.startsAt)}`
      : `La presentación de ${client.name} pasó al ${presentationWhenWords(input.startsAt)}`,
    now,
  )
}

/** «Pedir otra hora»: se le escribe al cliente y la que tiene deja de valer. Solo el equipo. */
export async function askAgendaNewTime(
  tx: Db,
  actor: AdminActor,
  taskId: string,
  now = new Date(),
): Promise<void> {
  if (actor.role === "partner")
    throw new ServiceError("FORBIDDEN", 403, "Elige tú la hora nueva con «Cambiar»")
  const task = await openFor(tx, actor, taskId)
  if (task.needsNewTimeAt) return
  const client = await clientOf(tx, task.clientId)
  const target = {
    client_id: task.clientId,
    product: client.product,
    channel_chat_id: task.channelChatId,
    contact_id: task.contactId,
  }
  if (!(await noticeRoute(tx, target, now, "retomar_conversacion", [], ""))) throw noRoute()
  await tx
    .update(saasTask)
    .set({ needsNewTimeAt: now, notifyClient: true, updatedAt: now })
    .where(eq(saasTask.id, task.id))
  await writeAdminAudit(tx, actor, {
    action: "arm.presentation_new_time_asked",
    entityId: task.clientId,
    metadata: { taskIds: [task.id] },
  })
}

/** Cancela, y le avisa al cliente si se pide y ya sabía de ella. */
export async function cancelAgenda(
  tx: Db,
  actor: AdminActor,
  taskId: string,
  input: { reason?: string | null; notify: boolean },
  now = new Date(),
): Promise<void> {
  await openFor(tx, actor, taskId)
  await cancelPresentation(tx, actor, taskId, input, now)
}

/** Cómo fue: se hizo, no se conectó o pasa a otro día (que se avisa como cualquier cambio). */
export async function recordAgenda(
  tx: Db,
  actor: AdminActor,
  taskId: string,
  input: { outcome: PresentationOutcome; note: string; startsAt?: Date | null; force?: boolean },
  now = new Date(),
): Promise<void> {
  const task = await openFor(tx, actor, taskId)
  if (input.outcome === "reprogramar") {
    await requireNoticeRoom(tx, actor)
    const presenter = task.assigneeUserId ? await presenterOf(tx, task.assigneeUserId) : null
    if (!input.startsAt) throw invalidField("startsAt", "Elige la hora nueva")
    if (presenter)
      await requireSlot(
        tx,
        actor,
        presenter,
        input.startsAt,
        { force: input.force, exceptTaskId: task.id },
        now,
      )
  }
  await recordPresentation(
    tx,
    actor,
    taskId,
    {
      outcome: input.outcome,
      body: input.note,
      ...(input.outcome === "reprogramar" && input.startsAt
        ? { nextDueOn: limaDate(input.startsAt), nextDueAt: input.startsAt, force: true }
        : {}),
    },
    now,
  )
}

/* ---------- Los clientes de un partner ---------- */

export interface PartnerClientRow {
  id: string
  name: string
  product: string
  app: string
  stage: ClientStage
  phase: ClientPhase
  /** Desde cuándo paga; todavía nulo si no pagó. */
  since: string | null
  /** Lo que gana este mes por él, en centavos de dólar. */
  earnsCents: number
  organizationId: string | null
  contact: { id: string; name: string; phone: string | null; email: string | null } | null
  /** Su presentación abierta: con quién y cuándo. */
  presentation: { id: string; startsAt: string | null; dueOn: string; presenter: string } | null
}

/**
 * Quiénes son sus clientes: los que vende y los que ya entraron. Lo que anota el equipo (tareas,
 * notas, señales de Kairós, quién lo atiende en Sallca) no viaja.
 */
export async function listPartnerClients(
  tx: Db,
  actor: AdminActor,
  filter: Pick<ClientListFilter, "view" | "product" | "q" | "limit" | "offset">,
  now = new Date(),
): Promise<{ items: PartnerClientRow[]; total: number; counts: ClientList["counts"] }> {
  if (actor.role !== "partner" || !actor.partner)
    throw new ServiceError("FORBIDDEN", 403, "Esta lista es de los partners")
  const list = await listClients(tx, actor, { ...filter, sellerId: actor.partner.sellerId }, now)
  const ids = list.items.map((row) => row.id)
  const contacts = ids.length
    ? await tx
        .select()
        .from(saasClientContact)
        .where(inArray(saasClientContact.clientId, ids))
        .orderBy(desc(saasClientContact.isPrimary), asc(saasClientContact.createdAt))
    : []
  const open = ids.length
    ? await tx
        .select({
          id: saasTask.id,
          clientId: saasTask.clientId,
          dueAt: saasTask.dueAt,
          dueOn: saasTask.dueOn,
          presenter: user.name,
        })
        .from(saasTask)
        .leftJoin(user, eq(user.id, saasTask.assigneeUserId))
        .where(
          and(
            inArray(saasTask.clientId, ids),
            eq(saasTask.kind, "presentacion"),
            eq(saasTask.status, "abierta"),
          ),
        )
        .orderBy(asc(saasTask.dueOn))
    : []
  const organizations = list.items.flatMap((row) => row.organizationId ?? [])
  // La misma cuenta que «Este mes ganas» (`partnerSummary`), cliente por cliente.
  const earned = organizations.length
    ? await tx
        .select({
          organizationId: saasSellerCommission.organizationId,
          cents: sql<number>`sum(${saasSellerCommission.commissionCents})::int`,
        })
        .from(saasSellerCommission)
        .where(
          and(
            inArray(saasSellerCommission.organizationId, organizations),
            eq(saasSellerCommission.sellerId, actor.partner.sellerId),
            eq(saasSellerCommission.tier, 0),
            eq(saasSellerCommission.currency, "USD"),
            ne(saasSellerCommission.status, "ajustada"),
            gte(saasSellerCommission.createdAt, monthStartUTC(now)),
          ),
        )
        .groupBy(saasSellerCommission.organizationId)
    : []
  const names = new Map<string, string>()
  for (const key of new Set(list.items.map((row) => row.product)))
    names.set(key, await saasAppName(tx, key))
  return {
    total: list.total,
    counts: list.counts,
    items: list.items.map((row) => {
      const contact = contacts.find((person) => person.clientId === row.id)
      const next = open.find((task) => task.clientId === row.id)
      return {
        id: row.id,
        name: row.name,
        product: row.product,
        app: names.get(row.product) ?? row.product,
        stage: row.stage,
        phase: row.phase,
        since: row.activeSince?.toISOString() ?? null,
        earnsCents: earned.find((sum) => sum.organizationId === row.organizationId)?.cents ?? 0,
        organizationId: row.organizationId,
        contact: contact
          ? { id: contact.id, name: contact.name, phone: contact.phone, email: contact.email }
          : null,
        presentation: next
          ? {
              id: next.id,
              startsAt: next.dueAt?.toISOString() ?? null,
              dueOn: next.dueOn,
              presenter: next.presenter ?? "",
            }
          : null,
      }
    }),
  }
}
