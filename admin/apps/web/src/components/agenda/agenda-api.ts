/**
 * La Agenda de presentaciones (ADR 0264) leída de la API. El equipo y un partner usan las mismas
 * rutas, cada uno por su lado: lo que ve cada quien lo decide el servidor.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useCallback } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import { useRole } from "../../lib/session"
import { addDays, limaDay, limaTime, postJson } from "./agenda-words"

const routeSchema = z.enum(["whatsapp", "correo", "chat"])
export type AgendaRoute = z.infer<typeof routeSchema>

const personSchema = z.object({
  userId: z.string(),
  name: z.string(),
  me: z.boolean(),
  partner: z.boolean(),
  hasRoom: z.boolean(),
  free: z.array(z.string()),
})
export type AgendaPerson = z.infer<typeof personSchema>

const eventSchema = z.object({
  id: z.string(),
  status: z.enum(["abierta", "hecha"]),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  dueOn: z.string(),
  client: z.object({
    id: z.string(),
    name: z.string(),
    product: z.string(),
    app: z.string(),
    hasAccount: z.boolean(),
  }),
  contact: z
    .object({
      id: z.string(),
      name: z.string(),
      phone: z.string().nullable(),
      email: z.string().nullable(),
    })
    .nullable(),
  presenter: z
    .object({ userId: z.string(), name: z.string(), partner: z.boolean(), me: z.boolean() })
    .nullable(),
  presenterAbsent: z.boolean(),
  room: z.string().nullable(),
  bookedBy: z.string(),
  demo: z.object({ id: z.string(), name: z.string() }).nullable(),
  script: z.string().nullable(),
  askedNewTime: z.boolean(),
  notice: z.object({
    on: z.boolean(),
    last: z
      .object({
        kind: z.string(),
        by: routeSchema,
        at: z.string(),
        status: z.enum(["pendiente", "enviado", "incierto", "no_salio"]),
      })
      .nullable(),
    via: routeSchema.nullable(),
    cancelVia: routeSchema.nullable(),
  }),
})
export type AgendaEvent = z.infer<typeof eventSchema>
const agendaSchema = z.object({ people: z.array(personSchema), events: z.array(eventSchema) })

const previewSchema = z.object({
  text: z.string(),
  /** Sale el mensaje aprobado de WhatsApp: `text` son los datos que lleva. */
  approved: z.boolean(),
  via: routeSchema.nullable(),
  reminderAt: z.string().nullable(),
})

/** `/api/admin/agenda` del equipo o la del partner. */
export const useAgendaPath = () =>
  useRole() === "partner" ? "/api/admin/partner/agenda" : "/api/admin/agenda"

export const agendaKey = ["admin", "agenda"] as const

/** Lo agendado y las horas libres de cada quien, del día `from` al anterior a `to`. */
export function useAgenda(from: string, to: string) {
  const path = useAgendaPath()
  return useQuery({
    queryKey: [...agendaKey, "semana", path, from, to],
    queryFn: async () =>
      agendaSchema.parse(await api<unknown>(`${path}?from=${from}&to=${to}`)),
    // Lo que otro agendó o Kairós consiguió aparece sin recargar.
    refetchInterval: 60_000,
    placeholderData: (previous) => previous,
  })
}

/**
 * Quién puede presentarle a este cliente y sus horas libres de los próximos días; `except`, la que
 * se está cambiando. Con un `day` más lejano, también las de ese día.
 */
export function usePresenters(clientId: string | null, except: string | null, day?: string | null) {
  const path = useAgendaPath()
  const far = day && day >= addDays(limaDay(), 14) ? day : null
  const query = new URLSearchParams({
    ...(clientId ? { clientId } : {}),
    ...(except ? { except } : {}),
    ...(far ? { day: far } : {}),
  })
  return useQuery({
    queryKey: [...agendaKey, "quien", path, clientId, except, far],
    queryFn: async () =>
      z.array(personSchema).parse(await api<unknown>(`${path}/presenters?${query}`)),
    placeholderData: (previous) => previous,
  })
}

/** Lo que leería el cliente si se guarda así. `body` nulo: todavía falta algo. */
export function useNoticePreview(body: Record<string, unknown> | null) {
  const path = useAgendaPath()
  return useQuery({
    queryKey: [...agendaKey, "aviso", path, body],
    enabled: body !== null,
    queryFn: async () => previewSchema.parse(await postJson(`${path}/notice`, body)),
    placeholderData: (previous) => previous,
  })
}

/** Lo que cambia una presentación se ve en la Agenda, en Hoy, en Clientes y en la ficha. */
export function useRefreshAgenda(): () => void {
  const queryClient = useQueryClient()
  return useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["admin"] })
  }, [queryClient])
}

/** El día y la hora de Lima de un instante. */
export const dayOf = (iso: string) => limaDay(new Date(iso))
export const timeOf = (iso: string) => limaTime(iso).replace(/^0/, "")

/** Lo que falta en una presentación, si falta algo; con esto se marca igual en todas partes. */
export function eventNeeds(event: AgendaEvent, now = Date.now()): string | null {
  if (event.status !== "abierta") return null
  if (!event.startsAt) return "Falta elegir la hora"
  if (event.endsAt && Date.parse(event.endsAt) <= now) return "Falta anotar cómo fue"
  if (event.presenterAbsent) return `${firstName(event.presenter?.name)} no está ese día`
  if (!event.presenter) return "Falta quién presenta"
  return null
}

export const isPast = (event: AgendaEvent, now = Date.now()) =>
  Boolean(event.endsAt && Date.parse(event.endsAt) <= now)
export const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] ?? ""

/** Las semanas de la Agenda empiezan el lunes. */
export function mondayOf(day: string): string {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay()
  return addDays(day, -((weekday + 6) % 7))
}
export const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay()
