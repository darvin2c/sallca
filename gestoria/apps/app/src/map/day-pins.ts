/**
 * Los puntos del mapa del día en Despachos, con cualquier motor (prototipo r5): cada parada con su
 * pin y su etiqueta «0003 · Rocío Vega» con la etapa debajo, y cada repartidor en la calle con sus
 * iniciales y «Kevin Ramos · visto a las 10:40». Nunca un código. Las etiquetas que se pisarían
 * las oculta `declutter.ts` según `data-priority` (la marcada, lo que te toca, el resto). Tocar una
 * parada la marca en la lista; tocar a un repartidor deja solo lo suyo.
 */
import type { LiveCourier } from "../../../api/src/couriers-live"
import { courierPins } from "./courier-pins"
import type { Pin } from "./types"

export interface DayStop {
  id: string
  point: [number, number] | null
  /** «0003 · Rocío Vega». */
  title: string
  /** La etapa: «En camino». */
  step: string
  /** Lo que lee el lector de pantalla: la clienta, su paso y lo que toca. */
  label: string
  /** Algo le toca a una persona: el pin en ámbar. */
  needsSomeone: boolean
}

const PIN_PATH =
  "M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12Zm0-9.5a2.5 2.5 0 1 1 0-5 2.5 2.5 0 0 1 0 5Z"

export function dayPins(
  stops: DayStop[],
  live: LiveCourier[],
  marked: string | null,
  onStop: (id: string) => void,
  onCourier: (id: string) => void,
  now: number,
  time: (iso: string) => string,
  doc: Pick<Document, "createElement" | "createElementNS"> = document,
): Pin[] {
  const pins: Pin[] = []
  const placed = stops.filter((stop) => stop.point)
  for (const stop of placed) {
    if (!stop.point) continue
    const on = stop.id === marked
    const el = doc.createElement("button")
    el.type = "button"
    el.setAttribute("aria-label", stop.label)
    el.setAttribute("aria-pressed", String(on))
    el.dataset.stop = stop.id
    el.dataset.priority = on ? "0" : stop.needsSomeone ? "1" : "2"
    el.onclick = () => onStop(stop.id)
    el.className = [
      "group relative flex size-8 items-center justify-center outline-none hover:z-50 focus-visible:z-50",
      on ? "z-40" : "",
    ].join(" ")
    const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
    svg.setAttribute("viewBox", "0 0 24 24")
    svg.setAttribute("aria-hidden", "true")
    svg.setAttribute(
      "class",
      [
        "size-8 drop-shadow",
        stop.needsSomeone ? "fill-warning" : "fill-primary",
        on ? "scale-125" : "",
      ].join(" "),
    )
    const path = doc.createElementNS("http://www.w3.org/2000/svg", "path")
    path.setAttribute("d", PIN_PATH)
    svg.append(path)
    const label = doc.createElement("span")
    label.setAttribute("aria-hidden", "true")
    label.dataset.label = ""
    label.className = [
      "pointer-events-none absolute top-1/2 left-full ml-1 flex -translate-y-1/2 flex-col whitespace-nowrap rounded-md border bg-card/95 px-2 py-1 text-left shadow-sm",
      on ? "border-primary" : "",
    ].join(" ")
    const title = doc.createElement("span")
    title.textContent = stop.title
    title.className = "text-xs font-semibold text-foreground"
    const step = doc.createElement("span")
    step.textContent = stop.step
    step.className = "text-[11px] text-primary"
    label.append(title, step)
    el.append(svg, label)
    pins.push({ element: el, point: stop.point })
  }
  return [...pins, ...courierPins(live, onCourier, now, time, doc)]
}
