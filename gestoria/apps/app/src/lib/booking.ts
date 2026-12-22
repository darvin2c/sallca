/**
 * Reservar una cita en la vitrina de una tienda de servicios. Las horas libres las da la API
 * (`apps/api/src/storefront-booking.ts`, con el margen de 30 minutos); aquí solo se ordenan y se
 * dicen: nada de esto decide si una hora existe. Corre igual en el servidor y en el navegador.
 */

export interface BookingStaff {
  id: string
  name: string
}

export interface BookingService {
  id: string
  slug: string
  name: string
  description: string
  durationMinutes: number
  places: ("local" | "home" | "online")[]
  priceCents: number
  listCents: number
  /** Lo que se adelanta si la tienda cobra un adelanto; 0 si no. */
  advanceCents: number
  photo: { thumbnail: string; storefront: string } | null
  /** Quiénes atienden; vacío si la tienda asigna (la clienta no elige). */
  staff: BookingStaff[]
}

/** Lo que trae `GET /storefront/:link` de una tienda de servicios, sin horas ni días. */
export interface Booking {
  staffChoice: "client" | "store"
  payTiming: "at_store" | "advance" | "upfront"
  advancePercent: number | null
  timeZone: string
  /** 1 = lunes … 7 = domingo. */
  openWeekdays: number[]
  services: BookingService[]
}

export interface FreeSlot {
  startsAt: string
  endsAt: string
  staff: BookingStaff[]
}

export interface FreeDay {
  day: string
  /** Por qué no hay horas ese día («Feriado: …», «Cerrado»), si se sabe. */
  closed: string | null
  slots: FreeSlot[]
}

export interface Availability {
  timeZone: string
  stepMinutes: number
  staffChoice: "client" | "store"
  /** Sin horario de atención del local no hay horas que ofrecer. */
  missing: "opening_hours" | null
  days: FreeDay[]
}

export type Shift = "morning" | "afternoon" | "night"

export const SHIFTS: { key: Shift; label: string }[] = [
  { key: "morning", label: "Mañana" },
  { key: "afternoon", label: "Tarde" },
  { key: "night", label: "Noche" },
]

const parts = (at: Date, timeZone: string) => {
  const found = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(at)
  const get = (type: string) => found.find((p) => p.type === type)?.value ?? "00"
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    hour: Number(get("hour")) % 24,
    minute: Number(get("minute")),
  }
}

/** El día de la tienda (no el del navegador) en este momento: «2026-12-21». */
export const todayIn = (timeZone: string, now = new Date()) => parts(now, timeZone).day

/** Mañana (antes de las 12), tarde (hasta las 18) o noche, en la hora de la tienda. */
export function shiftOf(startsAt: string, timeZone: string): Shift {
  const { hour } = parts(new Date(startsAt), timeZone)
  return hour < 12 ? "morning" : hour < 18 ? "afternoon" : "night"
}

/** «15:00», como se dice en la tienda. */
export function hourText(startsAt: string, timeZone: string): string {
  const { hour, minute } = parts(new Date(startsAt), timeZone)
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
}

/** Las horas de un día, en Mañana / Tarde / Noche; el turno sin horas no sale. */
export function shiftsOf(day: FreeDay, timeZone: string) {
  return SHIFTS.map((shift) => ({
    ...shift,
    slots: day.slots.filter((slot) => shiftOf(slot.startsAt, timeZone) === shift.key),
  })).filter((shift) => shift.slots.length > 0)
}

const MS = 86_400_000
const at = (day: string) => new Date(`${day}T12:00:00Z`)

export function addDays(day: string, days: number): string {
  return new Date(at(day).getTime() + days * MS).toISOString().slice(0, 10)
}

/** El día de la semana con el lunes como 1 (ISO 8601). */
export function weekdayOf(day: string): number {
  return ((at(day).getUTCDay() + 6) % 7) + 1
}

/** Los siete días de la fila de la semana, desde `start`. */
export const weekOf = (start: string) => Array.from({ length: 7 }, (_, i) => addDays(start, i))

/** La fila de la semana no retrocede de hoy ni pasa de lo que la tienda deja agendar (28 días). */
export const MAX_AHEAD_DAYS = 28
export function shiftWeek(start: string, today: string, direction: -1 | 1): string {
  const next = addDays(start, direction * 7)
  if (next < today) return today
  const last = addDays(today, MAX_AHEAD_DAYS - 7)
  return next > last ? last : next
}

const SHORT = ["dom", "lun", "mar", "mié", "jue", "vie", "sáb"]
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"]

/** Lo que dice cada día de la fila: «vie», 25. */
export function dayParts(day: string) {
  const date = at(day)
  return {
    weekday: SHORT[date.getUTCDay()]!,
    number: date.getUTCDate(),
    month: MONTHS[date.getUTCMonth()]!,
  }
}

const MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
]

/** «Diciembre 2026»: el mes de la tarjeta de días. */
export function monthYear(day: string): string {
  const date = at(day)
  return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCFullYear()}`
}

/** «vie 25 dic». */
export function dayText(day: string): string {
  const { weekday, number, month } = dayParts(day)
  return `${weekday} ${number} ${month}`
}

/** «Hoy», «Mañana» o «vie 25 dic». */
export function dayWords(day: string, today: string): string {
  if (day === today) return "Hoy"
  if (day === addDays(today, 1)) return "Mañana"
  return dayText(day)
}

/** «Hoy · 15:00». */
export function whenWords(startsAt: string, timeZone: string, today: string): string {
  return `${dayWords(parts(new Date(startsAt), timeZone).day, today)} · ${hourText(startsAt, timeZone)}`
}

/** Si el local atiende ese día: lo dice su horario (nunca un feriado, que da la API). */
export function opensOn(openWeekdays: number[], day: string): boolean {
  return openWeekdays.length === 0 || openWeekdays.includes(weekdayOf(day))
}

/** El primer día de la fila con horas libres; si ninguno, null. */
export function firstFreeDay(days: FreeDay[]): string | null {
  return days.find((d) => d.slots.length > 0)?.day ?? null
}

/** El día siguiente a `day`, entre los que ya se leyeron, que tiene horas; si no hay, null. */
export function nextFreeDay(days: FreeDay[], day: string): string | null {
  return days.find((d) => d.day > day && d.slots.length > 0)?.day ?? null
}

/** Cómo se cobra, en palabras de la clienta («Cuándo te pagan»). */
export function termsOf(
  booking: Pick<Booking, "payTiming">,
  service: Pick<BookingService, "advanceCents">,
  money: (cents: number) => string,
  place: PublicAppointment["place"] = "local",
): string {
  const later = place === "local" ? "en el local" : "al atenderte"
  if (booking.payTiming === "upfront") return "Pagas todo al reservar"
  if (booking.payTiming === "advance" && service.advanceCents > 0)
    return `Adelanto de ${money(service.advanceCents)} · el resto ${later}`
  return `Pagas ${later}`
}

/** Dónde se atiende, si no es solo el local. */
export function placeText(places: BookingService["places"]): string | null {
  return places.length === 1 && places[0] === "local"
    ? null
    : places.map((p) => WORDS[p]).join(" · ")
}

/** «60 min» o «90 min» hasta hora y media; después «2 h» o «2 h 30 min», como en la app de la tienda. */
export function durationText(minutes: number): string {
  if (minutes <= 90) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}

/** Quién atiende una hora: con «Cualquiera», alguno de los que pueden. */
export function staffOfSlot(slot: FreeSlot): string {
  return slot.staff.map((s) => s.name).join(" o ")
}

/** Las preguntas de ejemplo a Sofi en una tienda de servicios. */
export function bookingAsks(booking: Booking): string[] {
  return [
    "¿Qué horas tienen libres?",
    ...(booking.services.length > 1 ? ["Ayúdame a elegir un servicio"] : []),
    "¿Cómo pago?",
  ].slice(0, 3)
}

/** La cita de una venta de servicio, como la da la página pública de la venta (`publicOrder`). */
export interface PublicAppointment {
  service: string
  staff: string | null
  startsAt: string
  endsAt: string
  timeZone: string
  place: "local" | "home" | "online"
  where: string
  cancelled: boolean
  step: string
  payTiming: "at_store" | "advance" | "upfront"
  advancePercent: number | null
}

export const WORDS = { local: "En el local", home: "A domicilio", online: "En línea" } as const

/** Lo que dice la página de la venta de una cita: cuándo, con quién, dónde y cómo se cobra. */
export function appointmentWords(a: PublicAppointment) {
  const day = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: a.timeZone,
  }).format(new Date(a.startsAt))
  const later = a.place === "local" ? "en el local" : "al atenderte"
  const terms =
    a.payTiming === "upfront"
      ? "Se paga todo al reservar"
      : a.payTiming === "advance"
        ? a.advancePercent
          ? `Adelanto del ${a.advancePercent}%: el resto ${later}`
          : `Adelanto ahora: el resto ${later}`
        : `Pagas ${later}`
  return {
    when: `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${hourText(a.startsAt, a.timeZone)} – ${hourText(a.endsAt, a.timeZone)}`,
    who: a.staff ? `Te atiende ${a.staff}` : null,
    where: [WORDS[a.place], a.where].filter(Boolean).join(" · "),
    terms,
  }
}
