/**
 * «Te esperan» de Hoy (ADR 0264): todo lo que espera a alguien del equipo, una fila por cliente. Lo
 * que nos escribió, lo que Kairós dejó listo, sus tareas, sus casos y lo que conviene vigilar se
 * juntan aquí; cada cosa sigue resolviéndose donde siempre.
 */
import { z } from "zod"
import type { ClientTab } from "../../lib/list-search"
import { SUPPORT_KIND_LABEL, supportDay } from "../../lib/support-words"
import type { InboxItem } from "./inbox-api"
import { type KairosItem, kairosItemsSchema } from "./kairos-items"

const personShape = z.object({ userId: z.string(), name: z.string() }).nullable()
const signalShape = z.object({ code: z.string(), words: z.string() })

// Los tipos, los estados y la app van como texto: uno nuevo del servidor no rompe Hoy entero.
export const todaySchema = z.object({
  today: z.string(),
  kairosReady: kairosItemsSchema,
  tasks: z.array(
    z.object({
      id: z.string(),
      clientId: z.string(),
      clientName: z.string(),
      product: z.string(),
      kind: z.string(),
      title: z.string(),
      dueOn: z.string(),
      assignee: personShape,
      byKairos: z.boolean(),
      overdue: z.boolean(),
      why: z.string(),
      // «Revisar en Zoho si salió el informe N.º n»: con qué resolverla aquí (solo Administración).
      report: z
        .object({
          organizationId: z.string(),
          number: z.number(),
          to: z.string().nullable(),
          canResend: z.boolean(),
        })
        .optional(),
      // Lo que dice su botón cuando no es «Hecho» («Revisado»: los que no entraron en una carga).
      doneLabel: z.string().optional(),
      // Es de alguien que ahora no está: la ve el resto como suya.
      absentAssignee: z.boolean().optional(),
    }),
  ),
  cooling: z.array(
    z.object({
      clientId: z.string(),
      name: z.string(),
      product: z.string(),
      owner: personShape,
      why: z.string(),
    }),
  ),
  atRisk: z.array(
    z.object({
      clientId: z.string(),
      name: z.string(),
      product: z.string(),
      owner: personShape,
      signals: z.array(signalShape),
      why: z.string(),
    }),
  ),
  prospects: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().nullable(),
      clinicName: z.string(),
      product: z.string(),
      reason: z.string().nullable(),
      overdue: z.boolean(),
      why: z.string(),
    }),
  ),
  support: z.array(
    z.object({
      id: z.string(),
      clientId: z.string().nullable(),
      organizationName: z.string(),
      product: z.string().nullable(),
      kind: z.string(),
      assigneeUserId: z.string().nullable(),
      assigneeName: z.string().nullable(),
      answerBy: z.string().nullable(),
      why: z.string(),
    }),
  ),
  owners: z.array(
    z.object({
      clientId: z.string().nullable(),
      organizationId: z.string(),
      organizationName: z.string(),
      product: z.string(),
      expiresAt: z.string(),
      why: z.string(),
    }),
  ),
  expiring: z.array(
    z.object({
      clientId: z.string().nullable(),
      organizationId: z.string(),
      organizationName: z.string(),
      product: z.string().nullable(),
      endsAt: z.string(),
      why: z.string(),
    }),
  ),
  trials: z.array(
    z.object({
      clientId: z.string().nullable(),
      organizationId: z.string(),
      organizationName: z.string(),
      product: z.string().nullable(),
      state: z.string(),
      did: z.object({ conversacion: z.number(), consulta: z.number(), cita: z.number() }),
      why: z.string(),
    }),
  ),
})
export type Today = z.infer<typeof todaySchema>
export type TodayTask = Today["tasks"][number]

export type WaitKind = "responder" | "kairos" | "tarea" | "soporte" | "vigilar"

interface WaitBase {
  key: string
  title: string
  /** Cuándo toca o desde cuándo espera. */
  when: string
  late: boolean
  mine: boolean
}
export type WaitItem = WaitBase &
  (
    | { kind: "responder"; conversation: Pick<InboxItem, "kind" | "id"> }
    | { kind: "responder"; conversation: null; requestId: string }
    | { kind: "kairos"; item: KairosItem }
    | { kind: "tarea"; task: TodayTask }
    | { kind: "soporte"; caseId: string }
    | { kind: "vigilar"; tab: ClientTab }
  )

export interface WaitRow {
  key: string
  clientId: string | null
  name: string
  product: string | null
  items: WaitItem[]
}

/** Quien espera respuesta en la Bandeja más de tres días ya va en rojo, en Hoy y ahí. */
export const isLateAnswer = (since: string, now = new Date()) =>
  now.getTime() - Date.parse(since) > 3 * 24 * 3_600_000
const ORDER: Record<WaitKind, number> = { responder: 0, kairos: 1, tarea: 2, soporte: 3, vigilar: 4 }

/** La pestaña de un cliente en riesgo, según su primera señal. */
function riskTab(code: string | undefined, isAdmin: boolean): ClientTab {
  if (code === "comprobante_rechazado") return isAdmin ? "pagos" : "resumen"
  if (code === "sin_sesiones" || code === "mensajes_caen") return "uso"
  if (code === "caso_esperando") return "soporte"
  return "resumen"
}

const did = (one: Today["trials"][number]["did"]) =>
  [
    `${one.conversacion} conversaciones`,
    `${one.consulta} consultas`,
    one.cita ? `${one.cita} citas` : null,
  ]
    .filter(Boolean)
    .join(", ")

/**
 * Las filas, con lo atrasado arriba. Lo que nos escribió alguien que todavía no es cliente no entra:
 * se dice aparte y se atiende en la Bandeja.
 */
export function waitRowsOf(
  today: Today,
  inbox: readonly InboxItem[],
  viewer: { userId: string; isAdmin: boolean },
  now = new Date(),
): WaitRow[] {
  const rows = new Map<string, WaitRow>()
  const put = (
    who: { clientId: string | null; name: string; product: string | null },
    item: WaitItem,
  ) => {
    const key = who.clientId ?? `sin:${item.key}`
    const row = rows.get(key) ?? {
      key,
      clientId: who.clientId,
      name: who.name,
      product: who.product,
      items: [],
    }
    row.items.push(item)
    rows.set(key, row)
  }
  const isMe = (userId: string | null | undefined) => userId === viewer.userId

  for (const one of inbox) {
    if (!one.client || one.state !== "te_toca") continue
    const late = isLateAnswer(one.lastInboundAt, now)
    put(
      { clientId: one.client.id, name: one.client.name, product: one.client.product },
      {
        kind: "responder",
        key: `${one.kind}:${one.id}`,
        title: `Escribió: «${one.subject ?? one.preview ?? "un archivo"}»`,
        when: `${late ? "Espera desde el" : "Llegó el"} ${supportDay(one.lastInboundAt)}`,
        late,
        // Sin nadie que la atienda, le toca a cualquiera de Administración.
        mine: !one.attendedBy || isMe(one.attendedBy.id),
        conversation: { kind: one.kind, id: one.id },
      },
    )
  }
  for (const item of today.kairosReady.items)
    put(
      { clientId: item.clientId, name: item.clientName ?? "Kairós", product: item.product },
      {
        kind: "kairos",
        key: item.id,
        title: item.title,
        when: `Kairós lo dejó listo. Vence el ${supportDay(item.expiresAt)}`,
        late: item.payload.urgent === true,
        mine: false,
        item,
      },
    )
  for (const task of today.tasks) {
    // Una presentación está arriba, con las demás.
    if (task.kind === "presentacion") continue
    put(
      { clientId: task.clientId, name: task.clientName, product: task.product },
      {
        kind: "tarea",
        key: task.id,
        title: task.title,
        when: [
          task.why,
          !task.assignee
            ? "Sin asignar"
            : isMe(task.assignee.userId) || task.absentAssignee
              ? null
              : `De ${task.assignee.name}`,
        ]
          .filter(Boolean)
          .join(" · "),
        late: task.overdue,
        mine: isMe(task.assignee?.userId) || task.absentAssignee === true,
        task,
      },
    )
  }
  for (const one of today.support)
    put(
      {
        clientId: one.clientId,
        name: one.organizationName,
        product: one.product,
      },
      {
        kind: "soporte",
        key: one.id,
        title: `Caso de soporte: ${SUPPORT_KIND_LABEL[one.kind as keyof typeof SUPPORT_KIND_LABEL] ?? "otro"}`,
        when: [one.why, one.assigneeName ?? "Sin asignar"].join(" · "),
        late: one.answerBy !== null && Date.parse(one.answerBy) < now.getTime(),
        mine: isMe(one.assigneeUserId),
        caseId: one.id,
      },
    )

  const cooling = new Set(today.cooling.map((one) => one.clientId))
  for (const one of today.prospects) {
    if (one.reason === "por_responder")
      put(
        { clientId: one.clientId, name: one.clinicName, product: one.product },
        {
          kind: "responder",
          key: `solicitud:${one.id}`,
          title: "Pidió su cuenta en la web",
          when: one.why,
          late: one.overdue,
          mine: false,
          conversation: null,
          requestId: one.id,
        },
      )
    // Una invitación por vencer ya la dice «se enfría», si también está ahí.
    else if (one.reason !== null && !(one.clientId && cooling.has(one.clientId)))
      put(
        { clientId: one.clientId, name: one.clinicName, product: one.product },
        {
          kind: "vigilar",
          key: `solicitud:${one.id}`,
          title: one.why,
          when: "Todavía no abre su cuenta",
          late: one.overdue,
          mine: false,
          tab: "venta",
        },
      )
  }
  for (const one of today.cooling)
    put(one, {
      kind: "vigilar",
      key: `enfria:${one.clientId}`,
      title: one.why,
      when: one.owner ? `Se enfría · La lleva ${one.owner.name}` : "Se enfría · Sin responsable",
      late: false,
      mine: isMe(one.owner?.userId),
      tab: "venta",
    })
  for (const one of today.atRisk)
    put(one, {
      kind: "vigilar",
      key: `riesgo:${one.clientId}`,
      title: one.why,
      when: one.owner ? `En riesgo · La lleva ${one.owner.name}` : "En riesgo · Sin responsable",
      late: false,
      mine: isMe(one.owner?.userId),
      tab: riskTab(one.signals[0]?.code, viewer.isAdmin),
    })
  for (const one of today.owners)
    put(
      { clientId: one.clientId, name: one.organizationName, product: one.product },
      {
        kind: "vigilar",
        key: `propietaria:${one.organizationId}`,
        title: one.why,
        when: "Se le reenvía desde sus personas",
        late: Date.parse(one.expiresAt) < now.getTime(),
        mine: false,
        tab: "contactos",
      },
    )
  for (const one of today.trials)
    put(
      { clientId: one.clientId, name: one.organizationName, product: one.product },
      {
        kind: "vigilar",
        key: `prueba:${one.organizationId}`,
        title: one.why,
        when: `En su prueba: ${did(one.did)}`,
        late: one.state === "en_pausa",
        mine: false,
        tab: "pagos",
      },
    )
  for (const one of today.expiring)
    put(
      { clientId: one.clientId, name: one.organizationName, product: one.product },
      {
        kind: "vigilar",
        key: `vence:${one.organizationId}:${one.endsAt}`,
        title: one.why,
        when: "Después paga el precio de lista",
        late: false,
        mine: false,
        tab: "pagos",
      },
    )

  const byUrgency = (a: WaitItem, b: WaitItem) =>
    Number(b.late) - Number(a.late) || ORDER[a.kind] - ORDER[b.kind]
  const list = [...rows.values()]
  for (const row of list) row.items.sort(byUrgency)
  return list.sort((a, b) => byUrgency(a.items[0] as WaitItem, b.items[0] as WaitItem))
}
