import { type ScheduleEntry, type ScheduleStatus, weekDates } from "@shared/ui-patterns"
import type { Agenda, Appointment } from "./appointments"
import { clockOf } from "./appointments"

export type AgendaView = "day" | "week" | "list"

export interface AgendaSearch {
  /** El día que se mira («2026-12-21»); sin él, hoy de la tienda. */
  day?: string
  view?: AgendaView
  /** Solo las citas de una persona. */
  staff?: string
  /** La cita abierta en su cajón. */
  appointment?: string
  /** Lo del cajón del pedido (`?order=&action=confirm`): la Agenda lo conserva para abrirlo. */
  [orderDrawerKey: string]: string | undefined
}

/** Las claves del cajón del pedido (`order/drawer.tsx`): vienen con el cajón y no se pierden aquí. */
const ORDER_DRAWER_KEYS = [
  "order",
  "action",
  "payment",
  "next",
  "case",
  "topic",
  "charge",
  "destination",
  "not_coming",
  "setup",
  "created",
] as const

export function agendaSearch(search: Record<string, unknown>): AgendaSearch {
  const text = (value: unknown) =>
    (typeof value === "string" && value) || typeof value === "number" ? String(value) : undefined
  const out: AgendaSearch = {}
  const day = text(search.day)
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) out.day = day
  if (search.view === "day" || search.view === "week" || search.view === "list")
    out.view = search.view
  const staff = text(search.staff)
  if (staff) out.staff = staff
  const appointment = text(search.appointment)
  if (appointment) out.appointment = appointment
  for (const key of ORDER_DRAWER_KEYS) {
    const value = text(search[key])
    if (value) out[key] = value
  }
  return out
}

/** Los siete días de la semana de un día, de lunes a domingo. */
export const weekOf = (day: string): string[] => weekDates(day)

/** El día de la semana de una fecha: 1 lunes … 7 domingo (como `opens` y `days` del horario). */
export function weekdayOf(date: string): number {
  const [y, m, d] = date.split("-").map(Number)
  const js = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1)).getUTCDay()
  return js === 0 ? 7 : js
}

export interface Hours {
  days: number[]
  opens: number
  closes: number
}
export interface Range {
  from: number
  to: number
}

/** Los tramos (en minutos) que un horario atiende ese día, juntos y en orden. */
export function rangesOn(hours: Hours[] | null | undefined, date: string): Range[] {
  const weekday = weekdayOf(date)
  const found = (hours ?? [])
    .filter((h) => h.days.includes(weekday) && h.closes > h.opens)
    .map((h) => ({ from: h.opens, to: h.closes }))
    .sort((a, b) => a.from - b.from)
  const merged: Range[] = []
  for (const range of found) {
    const last = merged.at(-1)
    if (last && range.from <= last.to) last.to = Math.max(last.to, range.to)
    else merged.push({ ...range })
  }
  return merged
}

export function intersect(a: Range[], b: Range[]): Range[] {
  const out: Range[] = []
  for (const x of a)
    for (const y of b) {
      const from = Math.max(x.from, y.from)
      const to = Math.min(x.to, y.to)
      if (to > from) out.push({ from, to })
    }
  return out.sort((p, q) => p.from - q.from)
}

/**
 * Cuándo atiende alguien un día: el horario del local y el suyo a la vez (la misma cuenta que las
 * horas libres del servidor). Sin horario propio, el del local; un feriado, nada.
 */
export function workRangesOn(
  date: string,
  agenda: Pick<Agenda, "openingHours" | "holidays">,
  staffHours: Hours[] | null | undefined,
): Range[] {
  if (agenda.holidays.some((h) => h.day === date)) return []
  const local = rangesOn(agenda.openingHours, date)
  if (!staffHours || staffHours.length === 0) return local
  return intersect(local, rangesOn(staffHours, date))
}

/** Un día que el local no atiende (no está en su horario) o es feriado. */
export function closedReason(
  date: string,
  agenda: Pick<Agenda, "openingHours" | "holidays">,
): string | null {
  const holiday = agenda.holidays.find((h) => h.day === date)
  if (holiday) return holiday.name
  if (agenda.openingHours && rangesOn(agenda.openingHours, date).length === 0) return "Cerrado"
  return null
}

const STATUS: Record<Appointment["state"], ScheduleStatus> = {
  scheduled: "programada",
  attended: "atendida",
  no_show: "no_asistio",
  cancelled: "cancelada",
}

/** La cita como la entiende la agenda común: su estado, su momento y su texto de estado. */
export function entryOf(appointment: Appointment, timeZone: string): ScheduleEntry {
  const open = appointment.state === "scheduled"
  const status: ScheduleStatus =
    open && appointment.attendance === "confirmed" ? "confirmada" : STATUS[appointment.state]
  return {
    id: appointment.id,
    columnId: appointment.staffUserId,
    start: appointment.startsAt,
    end: appointment.endsAt,
    status,
    ...(open && appointment.arrivedAt ? { stage: "llego" as const } : {}),
    ...(open
      ? {
          stateLabel: appointment.arrivedAt
            ? `Llegó ${clockOf(appointment.arrivedAt, timeZone)} · ${appointment.label}`
            : `${appointment.attendanceLabel} · ${appointment.label}`,
        }
      : {}),
    title: appointment.customerName,
    subtitle: appointment.serviceName,
    ...(appointment.outsideHours ? { warning: "Fuera del horario de atención" } : {}),
  }
}

/** Cuántas citas vigentes (por atender o atendidas) hay cada día, en la zona de la tienda. */
export function countsByDay(
  appointments: Pick<Appointment, "startsAt" | "state">[],
  timeZone: string,
): Map<string, number> {
  const out = new Map<string, number>()
  for (const a of appointments) {
    if (a.state === "cancelled") continue
    const day = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(a.startsAt))
    out.set(day, (out.get(day) ?? 0) + 1)
  }
  return out
}
