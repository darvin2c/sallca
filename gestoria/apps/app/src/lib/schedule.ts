/**
 * Las palabras del horario de atención de una tienda de servicios (Ajustes › Horario de atención,
 * Equipo y Cobros). Qué vale lo decide el servidor (`apps/api/src/appointments.ts`); aquí solo se
 * dice, y se revisa lo mismo antes de enviar.
 */

import { hourLabel } from "@shared/ui-patterns"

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

/** El horario del local como se guarda (`store_agent.team_hours`): `byDay` cambia las horas de un día. */
export interface LocalHours {
  days: number[]
  from: string
  to: string
  byDay?: Record<string, { from: string; to: string }>
}

/** «Lunes a sábado, de 9:00 a. m. a 7:00 p. m.»; con un sábado corto, cada horario por separado. */
export function openingWords(hours: LocalHours | null): string {
  if (!hours) return "Sin horario"
  const week = weekOfLocal(hours)
  const groups: { text: string; days: number[] }[] = []
  for (const row of week) {
    if (!row.open) continue
    const text = `de ${clockWords(row.from)} a ${clockWords(row.to)}`
    const same = groups.find((g) => g.text === text)
    if (same) same.days.push(row.day)
    else groups.push({ text, days: [row.day] })
  }
  return groups.map((g) => `${daysWords(g.days)}, ${g.text}`).join(" · ")
}

/** Un día de la semana en la tabla de horarios: abierto con sus horas, o cerrado. */
export interface WeekRow {
  day: number
  open: boolean
  from: string
  to: string
}

const DEFAULT_FROM = "09:00"
const DEFAULT_TO = "18:00"

/** Los siete días del horario del local; sin horario, lunes a sábado de 9 a 19. */
export function weekOfLocal(hours: LocalHours | null): WeekRow[] {
  const base = hours ?? { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "19:00" }
  return WEEK.map(({ value: day }) => {
    const own = base.byDay?.[String(day)]
    return {
      day,
      open: base.days.includes(day),
      from: own?.from ?? base.from,
      to: own?.to ?? base.to,
    }
  })
}

/** El horario del local, a partir de la tabla; las horas más repetidas son las de siempre. */
export function localOfWeek(week: readonly WeekRow[]): LocalHours {
  const open = week.filter((r) => r.open)
  const counts = new Map<string, number>()
  for (const r of open) counts.set(`${r.from}|${r.to}`, (counts.get(`${r.from}|${r.to}`) ?? 0) + 1)
  const [common] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [
    `${DEFAULT_FROM}|${DEFAULT_TO}`,
  ]
  const [from, to] = common!.split("|") as [string, string]
  const byDay = Object.fromEntries(
    open
      .filter((r) => r.from !== from || r.to !== to)
      .map((r) => [String(r.day), { from: r.from, to: r.to }]),
  )
  return {
    days: open.map((r) => r.day),
    from,
    to,
    ...(Object.keys(byDay).length > 0 ? { byDay } : {}),
  }
}

/** Los siete días de una persona: las horas del primer rango de cada día; sin rango, cerrado. */
export function weekOfRanges(ranges: readonly WorkRange[]): WeekRow[] {
  return WEEK.map(({ value: day }) => {
    const range = ranges.find((r) => r.days.includes(day))
    return {
      day,
      open: Boolean(range),
      from: range ? hhmmOf(range.opens) : DEFAULT_FROM,
      to: range ? hhmmOf(Math.min(range.closes, 1435)) : DEFAULT_TO,
    }
  })
}

/** Los días de una persona con más de un rango (la tabla guarda uno por día): se avisa. */
export function splitDaysOf(ranges: readonly WorkRange[]): number[] {
  return WEEK.map((d) => d.value).filter(
    (day) => ranges.filter((r) => r.days.includes(day)).length > 1,
  )
}

/** El horario de una persona, a partir de la tabla: un rango por cada horario distinto. */
export function rangesOfWeek(week: readonly WeekRow[]): WorkRange[] {
  const out: WorkRange[] = []
  for (const r of week) {
    if (!r.open) continue
    const opens = minutesOf(r.from)
    const closes = minutesOf(r.to)
    const same = out.find((o) => o.opens === opens && o.closes === closes)
    if (same) same.days.push(r.day)
    else out.push({ days: [r.day], opens, closes })
  }
  return out
}

/** Lo que está mal en la tabla; undefined si está bien. */
export function weekProblem(week: readonly WeekRow[]): string | undefined {
  if (!week.some((r) => r.open)) return "Deja abierto al menos un día"
  const bad = week.find((r) => r.open && r.from >= r.to)
  if (bad) return `${dayLabel(bad.day)}: la hora de cierre va después de la de apertura`
  return undefined
}

/** «Lunes», «Sábado»: el nombre del día con mayúscula. */
export function dayLabel(day: number): string {
  const name = dayName(day)
  return name.charAt(0).toUpperCase() + name.slice(1)
}

/** Lo que dice la tabla de un día: «09:00–19:00», como la Agenda (`hourLabel`), o «Cerrado». */
export function rowWords(row: WeekRow): string {
  return row.open ? `${hourLabel(minutesOf(row.from))}–${hourLabel(minutesOf(row.to))}` : "Cerrado"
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
  openingHours: LocalHours | null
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
