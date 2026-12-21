import { dayName, storeToday } from "./orders"

/**
 * La cita de una tienda de servicios, como la dicen `GET agenda`, `GET appointments/:id` y la lista
 * de Ventas (`apps/api/src/appointments.ts`). Qué paso es la venta y qué se puede hacer lo decide el
 * servidor; aquí solo se dicen las horas con la zona de la tienda y se eligen los textos.
 */
export type AppointmentState = "scheduled" | "attended" | "no_show" | "cancelled"
export type Attendance = "pending" | "confirmed"
export type ServiceStepKey = "to_pay" | "to_confirm" | "paid" | "delivered" | "cancelled"

export interface AppointmentBalance {
  paid: boolean
  pendingCents: number
  dueCents: number
  confirmedCents: number
}

export interface AppointmentStep {
  key: ServiceStepKey
  label: string
  status: "done" | "current" | "todo" | "skipped"
}

export interface Appointment {
  id: string
  orderId: string
  number: string
  state: AppointmentState
  attendance: Attendance
  place: string
  startsAt: string
  endsAt: string
  arrivedAt: string | null
  cancelReason: string | null
  cancelledBy: string | null
  outsideHours: boolean
  version: number
  staffUserId: string
  staffName: string
  productId: string
  serviceName: string
  durationMinutes: number | null
  orderState: string
  customerId: string | null
  customerName: string
  customerPhone: string | null
  address: string | null
  notes: string | null
  conversationId: string | null
  totalCents: number
  advanceCents: number
  paymentName: string | null
  paymentCollection: string | null
  currency: string
  balance: AppointmentBalance
  step: ServiceStepKey
  label: string
  path: AppointmentStep[]
  attendanceLabel: string
}

/** El detalle de una cita: la misma fila con la hora dicha por el servidor. */
export interface AppointmentDetail extends Appointment {
  timeZone: string
  when: string
  /** La foto del servicio (la primera de su catálogo), si la tiene. */
  photoId?: string | null
}

export interface AgendaStaff {
  userId: string
  name: string
  workHours: { days: number[]; opens: number; closes: number }[] | null
}

export interface AgendaBlock {
  id: string
  staffUserId: string | null
  startsAt: string
  endsAt: string
  reason: string | null
}

export interface Agenda {
  timeZone: string
  today: string
  from: string
  to: string
  view: "day" | "week"
  openingHours: { days: number[]; opens: number; closes: number }[] | null
  staff: AgendaStaff[]
  appointments: Appointment[]
  blocks: AgendaBlock[]
  holidays: { day: string; name: string }[]
}

/** La cita que trae una fila de la lista de Ventas (`GET orders`), sin la venta. */
export interface OrderAppointment {
  id: string
  state: AppointmentState
  attendance: Attendance
  startsAt: string
  endsAt: string
  place: string
  staffUserId: string
  staffName?: string | null
}

export const isServices = (store: { sells?: string }) => store.sells === "services"

/** La hora de la tienda, «10:30» (24 h, como el reloj de la Agenda). */
export function clockOf(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-PE", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso))
}

/** El día de la tienda de un instante, «2026-12-21». */
export const dayOf = (iso: string, timeZone: string) => storeToday(timeZone, new Date(iso))

/** «hoy 10:30», «mañana 15:00», «jue 24 dic 15:00». */
export function whenWords(iso: string, timeZone: string, now = new Date()): string {
  const day = dayName(dayOf(iso, timeZone), storeToday(timeZone, now)).replace(/\.$/, "")
  return `${day} ${clockOf(iso, timeZone)}`
}

/** «10:00–10:45». */
export const spanWords = (a: Appointment | OrderAppointment, timeZone: string) =>
  `${clockOf(a.startsAt, timeZone)}–${clockOf(a.endsAt, timeZone)}`

/** Una cita que todavía está por atender (también si figura «No vino»: se le puede dar otra hora). */
export const isOpen = (a: Pick<Appointment, "state">) => a.state === "scheduled"

/** «No vino» solo se marca pasada la hora de la cita y si no llegó. */
export const canNoShow = (
  a: Pick<Appointment, "state" | "startsAt" | "arrivedAt">,
  now = new Date(),
) => a.state === "scheduled" && !a.arrivedAt && now.getTime() >= Date.parse(a.startsAt)

/** Los minutos desde las 00:00 de la tienda (lo que usan `opens` y `closes`). */
export function minutesOf(iso: string, timeZone: string): number {
  const [h, m] = clockOf(iso, timeZone).split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Las consultas de la cita y de la Agenda: quien cambia una cita las invalida todas. */
export const AGENDA_KEY = (storeId: string) => ["agenda", storeId] as const
export const APPOINTMENT_KEY = (storeId: string, id: string) =>
  ["appointment", storeId, id] as const

/** «lun 21 dic · 15:00–16:00»: el chip de la hora de la cita, con la zona de la tienda. */
export function dateChip(startsAt: string, endsAt: string, timeZone: string): string {
  const day = new Intl.DateTimeFormat("es-PE", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  })
    .format(new Date(startsAt))
    .replace(/[.,]/g, "")
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${clockOf(startsAt, timeZone)}–${clockOf(endsAt, timeZone)}`
}

export interface CitaCell {
  key: "cita" | "pago" | "llegada" | "atencion"
  label: string
  status: "done" | "current" | "pending" | "not_reached"
}

/**
 * Los pasos de una cita: «Cita · Pago · Llegada · Atención», y lo que pasa ahora en una palabra.
 * Siguen a la cita, no solo al cobro: una cita atendida no vuelve al paso 1 ni dice «Por cobrar».
 * «Pago» se cumple al confirmarse lo cobrado (el adelanto o todo); en el local, al atender.
 */
export function citaPathOf(
  a: Pick<
    Appointment,
    "state" | "arrivedAt" | "orderState" | "balance" | "advanceCents" | "attendanceLabel"
  >,
): { now: string; cells: CitaCell[] } {
  const keys = [
    ["cita", "Cita"],
    ["pago", "Pago"],
    ["llegada", "Llegada"],
    ["atencion", "Atención"],
  ] as const
  if (a.state === "cancelled" || a.orderState === "cancelled")
    return {
      now: "Cita cancelada",
      cells: keys.map(([key, label]) => ({ key, label, status: "not_reached" as const })),
    }
  const attended = a.state === "attended"
  const noShow = a.state === "no_show"
  const { balance } = a
  const advanceDue = a.advanceCents > 0 && balance.confirmedCents < a.advanceCents
  const checkPayment = balance.pendingCents > 0 || (!attended && advanceDue)
  const owes = attended && !balance.paid && balance.dueCents > 0
  const current: CitaCell["key"] | null =
    checkPayment || owes ? "pago" : attended || noShow ? null : a.arrivedAt ? "atencion" : "llegada"
  const done = (key: CitaCell["key"]) =>
    key === "cita" ||
    (key === "pago" && balance.paid) ||
    (key === "llegada" && Boolean(a.arrivedAt || attended)) ||
    (key === "atencion" && attended)
  const cells = keys.map(([key, label]) => ({
    key,
    label,
    status: (key === current
      ? "current"
      : done(key)
        ? "done"
        : noShow && (key === "llegada" || key === "atencion")
          ? "not_reached"
          : "pending") as CitaCell["status"],
  }))
  const now =
    balance.pendingCents > 0
      ? "Pago por confirmar"
      : owes
        ? "Falta cobrar"
        : !attended && advanceDue
          ? "Adelanto pendiente"
          : attended
            ? "Atendida"
            : noShow
              ? "No vino"
              : a.arrivedAt
                ? "Llegó"
                : a.attendanceLabel
  return { now, cells }
}
