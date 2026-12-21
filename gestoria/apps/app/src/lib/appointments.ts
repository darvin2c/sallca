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
export const canNoShow = (a: Pick<Appointment, "state" | "startsAt" | "arrivedAt">, now = new Date()) =>
  a.state === "scheduled" && !a.arrivedAt && now.getTime() >= Date.parse(a.startsAt)

/** Los minutos desde las 00:00 de la tienda (lo que usan `opens` y `closes`). */
export function minutesOf(iso: string, timeZone: string): number {
  const [h, m] = clockOf(iso, timeZone).split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/** Las consultas de la cita y de la Agenda: quien cambia una cita las invalida todas. */
export const AGENDA_KEY = (storeId: string) => ["agenda", storeId] as const
export const APPOINTMENT_KEY = (storeId: string, id: string) => ["appointment", storeId, id] as const
