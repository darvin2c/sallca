import { cn } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import { api } from "./lib/api"
import { clockOf } from "./lib/appointments"
import { useStoreContext } from "./stores"

/** Una hora libre, como la dice `GET availability`: quiénes pueden atender a esa hora. */
export interface FreeSlot {
  startsAt: string
  endsAt: string
  staff: { userId: string; name: string }[]
}

export interface FreeDayView {
  timeZone: string
  stepMinutes: number
  missing: "opening_hours" | null
  days: { day: string; closed: string | null; slots: FreeSlot[] }[]
}

/** Las horas libres de un servicio un día (con «Cualquiera» o con una persona); el servidor las calcula. */
export function useFreeDay(productId: string | null, day: string, staff?: string | null) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["agenda", store.id, "free", productId, day, staff ?? "any"],
    enabled: Boolean(productId && day),
    queryFn: () =>
      api<FreeDayView>(
        `/api/stores/${store.id}/availability?productId=${productId}&from=${day}${
          staff ? `&staff=${encodeURIComponent(staff)}` : ""
        }`,
      ),
  })
}

/** Un servicio que se puede agendar, como lo dice `GET services`. */
export interface ServiceRow {
  id: string
  name: string
  status: string | null
  listPriceCents: number
  durationMinutes: number
  staff: string[]
}

/** Los servicios que se pueden agendar (los que no se dejaron de vender), en el orden del Catálogo. */
export function useBookableServices(enabled = true) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["agenda", store.id, "services"],
    enabled,
    queryFn: async () =>
      (await api<{ services: ServiceRow[] }>(`/api/stores/${store.id}/services`)).services.filter(
        (s) => s.status !== "discontinued",
      ),
  })
}

/** Las horas libres de un servicio en la semana que empieza en `from` (para los «+» de la Agenda). */
export function useFreeWeek(productId: string | null, from: string, to: string) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["agenda", store.id, "free-week", productId, from],
    enabled: Boolean(productId),
    refetchInterval: 60_000,
    queryFn: () =>
      api<FreeDayView>(
        `/api/stores/${store.id}/availability?productId=${productId}&from=${from}&to=${to}`,
      ),
  })
}

/** Las horas que todavía no pasaron: hoy no se ofrece lo que ya fue. */
export const upcoming = (slots: FreeSlot[], now: number) =>
  slots.filter((slot) => Date.parse(slot.startsAt) > now)

/** Las `count` horas libres más cercanas a la elegida, en orden de reloj. */
export function nearestSlots(slots: FreeSlot[], startsAt: string, count = 3): FreeSlot[] {
  const at = Date.parse(startsAt)
  return [...slots]
    .sort((a, b) => Math.abs(Date.parse(a.startsAt) - at) - Math.abs(Date.parse(b.startsAt) - at))
    .slice(0, count)
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
}

/**
 * Las horas libres en fichas: una sola elegida (`aria-pressed`). Lo elegido que ya no figura libre
 * (una hora fuera de horario, la que se soltó en la Agenda) se muestra aparte, dicho como lo que es.
 */
export function SlotChips({
  slots,
  value,
  onChange,
  timeZone,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": describedBy,
  onBlur,
  showOff = true,
}: {
  /** Sin la hora elegida que no figura libre (para repetir solo las cercanas). */
  showOff?: boolean
  slots: FreeSlot[]
  value: string
  onChange: (startsAt: string) => void
  timeZone: string
  id?: string
  "aria-label": string
  "aria-describedby"?: string
  onBlur?: () => void
}) {
  const known = slots.some((slot) => Date.parse(slot.startsAt) === Date.parse(value))
  const options = [
    ...(showOff && value && !known ? [{ startsAt: value, off: true }] : []),
    ...slots.map((slot) => ({ startsAt: slot.startsAt, off: false })),
  ].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt))
  return (
    <div
      id={id}
      role="group"
      aria-label={ariaLabel}
      aria-describedby={describedBy}
      onBlur={onBlur}
      className="flex flex-wrap gap-1.5"
    >
      {options.map((slot) => {
        const on = Date.parse(slot.startsAt) === Date.parse(value)
        return (
          <button
            key={slot.startsAt}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(slot.startsAt)}
            className={cn(
              "inline-flex min-h-9 items-center rounded-full border px-3 text-sm tabular-nums touch:min-h-11",
              "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
              on
                ? "border-primary bg-primary/10 font-semibold text-primary"
                : "bg-card hover:bg-muted",
              slot.off && "border-dashed",
            )}
          >
            {clockOf(slot.startsAt, timeZone)}
            {slot.off ? <span className="sr-only"> (fuera de las horas libres)</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/** Si la hora elegida no está entre las libres: se agenda a sabiendas, y el servidor sigue negando un cruce. */
export const isOutside = (slots: FreeSlot[], startsAt: string) =>
  Boolean(startsAt) && !slots.some((slot) => Date.parse(slot.startsAt) === Date.parse(startsAt))
