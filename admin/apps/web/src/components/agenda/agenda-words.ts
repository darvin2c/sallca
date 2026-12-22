/** Las fechas de la Agenda, en Lima; lo demás es de la venta (`arm/sale-words.ts`). */
export { postJson } from "../arm/sale-api"
export { addDays, dueWords, limaDay, limaInstant, limaTime } from "../arm/sale-words"

const format = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("es-PE", { timeZone: "UTC", ...options })
const LONG = format({ weekday: "long", day: "numeric", month: "long" })
const SHORT = format({ weekday: "short", day: "numeric", month: "short" })
const DAY_MONTH = format({ day: "numeric", month: "short" })
const at = (day: string) => new Date(`${day}T12:00:00Z`)
const clean = (text: string) => text.replaceAll(".", "").replace(",", "")

export const cap = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** «miércoles 23 de diciembre». */
export const longDay = (day: string) => clean(LONG.format(at(day)))
/** «mié 23 dic». */
export const shortDay = (day: string) => clean(SHORT.format(at(day)))
/** «23 dic». */
export const dayMonth = (day: string) => clean(DAY_MONTH.format(at(day)))
/** «hoy», «mañana» o «mié 23 dic». */
export function nearDay(day: string, today: string, tomorrow: string): string {
  return day === today ? "hoy" : day === tomorrow ? "mañana" : shortDay(day)
}
export const viaWords = (via: "whatsapp" | "correo" | "chat") =>
  via === "correo" ? "correo" : via === "chat" ? "su chat" : "WhatsApp"
