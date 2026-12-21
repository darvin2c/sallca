/**
 * Lo que la pantalla sabe de un servicio del catálogo (tienda de servicios): sus tipos, como los
 * dice el servidor (`GET /api/stores/:id/services`, `apps/api/src/appointments.ts`), y sus palabras.
 */

export type ServicePlace = "local" | "home" | "online"

export interface ServiceRow {
  id: string
  name: string
  description: string
  category: string | null
  /** `discontinued`: «Ya no se vende». */
  status: string | null
  listPriceCents: number
  durationMinutes: number
  places: ServicePlace[]
  /** Quiénes lo atienden (ids del equipo); vacío: todo el que atiende. */
  staff: string[]
}

export const SERVICES_KEY = (storeId: string) => ["servicios", storeId]

/** «45 min», «90 min», «2 h» o «2 h 30 min»: en minutos hasta 90, y en horas desde ahí. */
export function durationText(minutes: number): string {
  if (minutes <= 90) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`
}

/**
 * Los minutos que escribió la persona: «45», «1h», «1h 30», «1:30» o «90 min». Nulo si no se
 * entiende; que sean de 5 en 5 y de 5 a 480 lo dice el servidor.
 */
export function readMinutes(text: string): number | null {
  const clean = text.trim().toLowerCase().replace(/\s+/g, " ")
  if (!clean) return null
  const plain = /^(\d{1,3})(?: ?(?:min|minutos|m))?$/.exec(clean)
  if (plain) return Number(plain[1])
  const hours =
    /^(\d{1,2})(?:[:.](\d{1,2})| ?(?:h|horas?)(?: ?(\d{1,2})(?: ?(?:min|minutos|m))?)?)$/.exec(
      clean,
    )
  if (!hours) return null
  const minutes = Number(hours[2] ?? hours[3] ?? 0)
  return minutes >= 60 ? null : Number(hours[1]) * 60 + minutes
}

export const PLACE_WORDS: Record<ServicePlace, string> = {
  local: "En el local",
  home: "A domicilio",
  online: "En línea",
}

/** «En el local» o «En el local y en línea». */
export function placesText(places: readonly ServicePlace[]): string {
  const names = (places.length > 0 ? places : (["local"] as const)).map((p) => PLACE_WORDS[p])
  return names.length === 1
    ? names[0]!
    : `${names.slice(0, -1).join(", ")} y ${names.at(-1)!.toLowerCase()}`
}

/** Quién atiende, en una línea: «Todo el equipo que atiende», «Lucía» o «Lucía y Camila». */
export function staffText(chosen: readonly string[], names: ReadonlyMap<string, string>): string {
  if (chosen.length === 0) return "Todo el equipo que atiende"
  const list = chosen.map((id) => names.get(id) ?? "Alguien que ya no está")
  return list.length === 1 ? list[0]! : `${list.slice(0, -1).join(", ")} y ${list.at(-1)}`
}
