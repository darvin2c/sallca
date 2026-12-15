/** Los repartidores en el mapa del día: sus iniciales en un círculo y, al lado, su nombre y cuándo se le vio. */
import { personInitials } from "@shared/ui-patterns"
import type { LiveCourier } from "../../../api/src/couriers-live"
import type { Pin } from "./types"

/** Pasados 3 minutos sin un punto nuevo, se dibuja como sin señal. */
const SILENT_MS = 180_000

export function courierPins(
  rows: LiveCourier[],
  choose: (id: string) => void,
  now: number,
  /** «10:40», en la hora de la tienda. */
  time: (iso: string) => string,
  doc: Pick<Document, "createElement"> = document,
  /** `focus`: el elegido; los demás se atenúan. `quiet`: sin etiqueta (en el celular). */
  { focus = null, quiet = false }: { focus?: string | null; quiet?: boolean } = {},
): Pin[] {
  const pins: Pin[] = []
  for (const row of rows) {
    if (row.lat === null || row.lng === null) continue
    const silent = Boolean(row.recordedAt && now - Date.parse(row.recordedAt) > SILENT_MS)
    const seen = row.pausedAt
      ? `en pausa desde las ${time(row.pausedAt)}`
      : row.recordedAt
        ? `visto a las ${time(row.recordedAt)}`
        : "sin ubicación"
    const el = doc.createElement("button")
    el.type = "button"
    el.onclick = () => choose(row.id)
    el.setAttribute("aria-label", `${row.name}, ${seen}`)
    el.dataset.courier = row.id
    el.dataset.priority = "1"
    const warn = Boolean(row.pausedAt) || silent
    const dim = Boolean(focus) && focus !== row.id
    el.className = [
      dim ? "opacity-30 hover:opacity-100 focus-visible:opacity-100" : "",
      "group relative flex size-8 touch:size-11 items-center justify-center rounded-full border-2 bg-card text-[11px] font-bold shadow hover:z-50 focus-visible:z-50",
      warn ? "border-warning text-warning" : "border-success text-success",
      silent ? "border-dashed" : "",
    ].join(" ")
    const initials = doc.createElement("span")
    initials.textContent = personInitials({ name: row.name })
    initials.setAttribute("aria-hidden", "true")
    const label = doc.createElement("span")
    label.textContent = `${row.name} · ${seen}`
    label.setAttribute("aria-hidden", "true")
    label.dataset.label = ""
    if (quiet || dim) label.dataset.quiet = ""
    label.className = [
      quiet || dim ? "hidden group-hover:flex group-focus-visible:flex" : "flex",
      "pointer-events-none absolute top-1/2 left-full ml-2 -translate-y-1/2 whitespace-nowrap rounded-md border bg-card/95 px-2 py-0.5 text-xs font-medium shadow-sm",
      warn ? "text-warning" : "text-success",
    ].join(" ")
    el.append(initials, label)
    pins.push({ element: el, point: [row.lng, row.lat] })
  }
  return pins
}
