/**
 * Los puntos del mapa del día en Despachos, con cualquier motor (prototipo r5): cada parada con su
 * pin y su etiqueta «0003 · Rocío Vega» con la etapa debajo, y cada repartidor en la calle con sus
 * iniciales y «Kevin Ramos · visto a las 10:40». Nunca un código. Las etiquetas que se pisarían
 * las oculta `declutter.ts` según `data-priority` (la marcada, lo que te toca, el resto). Tocar una
 * parada la marca en la lista; tocar a un repartidor deja solo lo suyo. Con un repartidor elegido,
 * su ruta queda a la vista y lo demás se atenúa; en el celular (`compact`) solo la marcada lleva
 * etiqueta. La tienda, si confirmó desde dónde despacha, va con su cuadro y su nombre.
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
  /** Quién la lleva: con un repartidor elegido, lo suyo resalta y lo demás se atenúa. */
  courierId?: string | null
}

export interface DayPinOptions {
  /** El repartidor cuya ruta se mira. */
  focus?: string | null
  /** En el celular: sin etiquetas, salvo la marcada (se ven al enfocar el pin). */
  compact?: boolean
  /** Desde dónde despacha la tienda, si lo confirmó. */
  store?: { point: [number, number]; name: string } | null
}

/** Lo que solo se ve al pasar el mouse o con el foco en su pin. */
const QUIET = ["hidden", "group-hover:flex", "group-focus-visible:flex"]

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
  options: DayPinOptions = {},
  doc: Pick<Document, "createElement" | "createElementNS"> = document,
): Pin[] {
  const { focus = null, compact = false, store = null } = options
  const pins: Pin[] = store ? [storePin(store, doc)] : []
  const placed = stops.filter((stop) => stop.point)
  for (const stop of placed) {
    if (!stop.point) continue
    const on = stop.id === marked
    const mine = Boolean(focus && stop.courierId === focus)
    const dim = Boolean(focus) && !mine && !on
    const el = doc.createElement("button")
    el.type = "button"
    el.setAttribute("aria-label", stop.label)
    el.setAttribute("aria-pressed", String(on))
    el.dataset.stop = stop.id
    el.dataset.priority = on ? "0" : mine || stop.needsSomeone ? "1" : dim ? "3" : "2"
    el.onclick = () => onStop(stop.id)
    el.className = [
      // En una pantalla táctil, 44 px para el dedo; el pin dibujado no cambia.
      "group relative flex size-8 touch:size-11 items-center justify-center outline-none hover:z-50 hover:opacity-100 focus-visible:z-50 focus-visible:opacity-100",
      on ? "z-40" : mine ? "z-30" : "",
      dim ? "opacity-30" : "",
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
    const quiet = (compact || dim) && !on
    if (quiet) label.dataset.quiet = ""
    label.className = [
      // Es parte del botón: tocar el rótulo abre el pedido igual que el ícono.
      "absolute top-1/2 left-full ml-1 -translate-y-1/2 cursor-pointer flex-col whitespace-nowrap rounded-md border bg-card/95 px-2 py-1 text-left shadow-sm hover:border-primary",
      quiet ? QUIET.join(" ") : "flex",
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
  return [...pins, ...courierPins(live, onCourier, now, time, doc, { focus, quiet: compact })]
}

/** La tienda: un cuadro con su tienda dibujada y su nombre al lado. No se toca. */
function storePin(
  store: { point: [number, number]; name: string },
  doc: Pick<Document, "createElement" | "createElementNS">,
): Pin {
  const el = doc.createElement("span")
  el.setAttribute("role", "img")
  el.setAttribute("aria-label", `Tu tienda: ${store.name}`)
  el.dataset.store = ""
  el.dataset.priority = "1"
  el.className =
    "group relative flex size-8 items-center justify-center rounded-[10px] border-2 border-background bg-primary text-primary-foreground shadow"
  const svg = doc.createElementNS("http://www.w3.org/2000/svg", "svg")
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("aria-hidden", "true")
  svg.setAttribute(
    "class",
    "size-4 fill-none stroke-current [stroke-linecap:round] [stroke-linejoin:round] [stroke-width:2]",
  )
  const path = doc.createElementNS("http://www.w3.org/2000/svg", "path")
  path.setAttribute("d", "M4 9h16l-1-4H5zM5 9v11h14V9M10 20v-5h4v5")
  svg.append(path)
  const label = doc.createElement("span")
  label.setAttribute("aria-hidden", "true")
  label.dataset.label = ""
  label.className =
    // Solo la referencia de desde dónde sale el reparto: no se toca, así que no parece tarjeta
    // (sin caja ni sombra, como el nombre de un distrito, con un halo para leerse sobre las calles).
    "pointer-events-none absolute top-1/2 left-full ml-1.5 flex -translate-y-1/2 whitespace-nowrap text-xs font-semibold text-foreground [text-shadow:0_0_2px_var(--color-background),0_0_4px_var(--color-background),0_0_6px_var(--color-background)]"
  label.textContent = store.name
  el.append(svg, label)
  return { element: el, point: store.point }
}
