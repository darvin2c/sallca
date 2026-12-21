/**
 * Las palabras del horario de atención de una tienda de servicios (Ajustes › Horario de atención,
 * Equipo y Cobros). Qué vale lo decide el servidor (`apps/api/src/appointments.ts`); aquí solo se
 * dice, y se revisa lo mismo antes de enviar.
 */

/** Los días de la semana, ISO 8601: 1 = lunes … 7 = domingo. */
export const WEEK = [
  { value: 1, short: "Lun", label: "lunes" },
  { value: 2, short: "Mar", label: "martes" },
  { value: 3, short: "Mié", label: "miércoles" },
  { value: 4, short: "Jue", label: "jueves" },
  { value: 5, short: "Vie", label: "viernes" },
  { value: 6, short: "Sáb", label: "sábado" },
  { value: 7, short: "Dom", label: "domingo" },
] as const

const dayName = (day: number) => WEEK.find((d) => d.value === day)?.label ?? String(day)

/** «Lunes a sábado», «lunes, miércoles y viernes»; vacío si no hay días. */
export function daysWords(days: readonly number[]): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b)
  if (sorted.length === 0) return ""
  if (sorted.length === 7) return "Todos los días"
  const first = sorted[0]!
  const last = sorted[sorted.length - 1]!
  const text =
    sorted.length >= 3 && last - first + 1 === sorted.length
      ? `${dayName(first)} a ${dayName(last)}`
      : sorted.length === 1
        ? dayName(first)
        : `${sorted.slice(0, -1).map(dayName).join(", ")} y ${dayName(last)}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** «9:00 a. m.»: de «HH:MM» (24 h) a la hora que se lee. */
export function clockWords(hhmm: string): string {
  const h = Number(hhmm.slice(0, 2))
  const m = hhmm.slice(3, 5)
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? "a. m." : "p. m."}`
}

/** «Lunes a sábado, de 9:00 a. m. a 7:00 p. m.» */
export function openingWords(hours: { days: number[]; from: string; to: string } | null): string {
  if (!hours) return "Sin horario"
  return `${daysWords(hours.days)}, de ${clockWords(hours.from)} a ${clockWords(hours.to)}`
}

/** Minutos desde las 00:00 a «HH:MM». */
export function hhmmOf(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
}

/** «HH:MM» a minutos desde las 00:00. */
export function minutesOf(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
}

/** El horario de una persona: rangos por días, en minutos (como `store_member.work_hours`). */
export interface WorkRange {
  days: number[]
  opens: number
  closes: number
}

export function workWords(ranges: readonly WorkRange[]): string {
  if (ranges.length === 0) return "Sin horario"
  return ranges
    .map(
      (r) =>
        `${daysWords(r.days)}, de ${clockWords(hhmmOf(r.opens))} a ${clockWords(hhmmOf(r.closes === 1440 ? 1439 : r.closes))}`,
    )
    .join(" · ")
}

export type StaffChoice = "client" | "store"
export type PayTiming = "at_store" | "advance" | "upfront"

export const STAFF_CHOICE_WORDS: Record<StaffChoice, { label: string; description: string }> = {
  client: {
    label: "La clienta elige",
    description: "Elige con quién se atiende, o «Cualquiera». Con una sola persona no se pregunta.",
  },
  store: {
    label: "La tienda asigna",
    description: "Tu tienda decide con quién se agenda cada cita.",
  },
}

export const PAY_TIMING_WORDS: Record<PayTiming, { label: string; description: string }> = {
  at_store: { label: "En el local", description: "La clienta paga cuando la atienden." },
  advance: {
    label: "Un adelanto",
    description: "Paga una parte al agendar y el resto en el local.",
  },
  upfront: { label: "Todo antes", description: "Paga todo al agendar." },
}

/** «En el local», «Adelanto del 50 %», «Todo antes». */
export function payTimingWords(timing: PayTiming, percent: number | null): string {
  if (timing === "advance") return `Adelanto del ${percent ?? "—"}\u00a0%`
  return PAY_TIMING_WORDS[timing].label
}

/** Lo que está mal en el porcentaje del adelanto; undefined si está bien. */
export function percentProblem(text: string): string | undefined {
  const n = Number(text.trim())
  if (!text.trim() || !Number.isInteger(n) || n < 1 || n > 99)
    return "Escribe un número entero entre 1 y 99"
  return undefined
}

/** Lo que manda `GET /api/stores/:id/schedule`: el horario, quién atiende y cómo se cobra. */
export interface ScheduleSettings {
  sells: "products" | "services"
  timeZone: string
  staffChoice: StaffChoice
  payTiming: PayTiming
  advancePercent: number | null
  openingHours: { days: number[]; from: string; to: string } | null
  holidays: { day: string; name: string }[]
  members: {
    userId: string
    name: string
    role: string
    attends: boolean
    workHours: WorkRange[]
  }[]
}

export const SCHEDULE_KEY = (storeId: string) => ["schedule", storeId] as const

/** Los milisegundos que la hora de `zone` va por delante de UTC en ese instante. */
function offsetMs(at: number, zone: string): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(at))
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return (
    Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) -
    Math.floor(at / 1000) * 1000
  )
}

/** El instante (ISO) de un día y una hora «HH:MM» contados en la hora de la tienda. */
export function instantIn(day: string, hhmm: string, zone: string): string {
  const wall = Date.UTC(
    Number(day.slice(0, 4)),
    Number(day.slice(5, 7)) - 1,
    Number(day.slice(8, 10)),
    Number(hhmm.slice(0, 2)),
    Number(hhmm.slice(3, 5)),
  )
  const first = wall - offsetMs(wall, zone)
  return new Date(wall - offsetMs(first, zone)).toISOString()
}

/** Lo que está mal en un rango de horas de una persona; undefined si está bien. */
export function rangeProblem(range: WorkRange): string | undefined {
  if (range.days.length === 0) return "Elige al menos un día"
  if (range.opens >= range.closes) return "La hora de cierre va después de la de apertura"
  return undefined
}

/** Un bloqueo, como lo manda `GET /schedule/blocks`. */
export interface ScheduleBlock {
  id: string
  staffUserId: string | null
  startsAt: string
  endsAt: string
  reason: string | null
}

export const BLOCKS_KEY = (storeId: string) => ["schedule-blocks", storeId] as const
