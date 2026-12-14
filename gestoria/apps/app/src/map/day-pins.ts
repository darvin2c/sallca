/**
 * Los puntos del mapa del día en Despachos, con cualquier motor: cada parada con su punto y cada
 * repartidor en la calle. Una parada se nombra como en la lista: la inicial de quien la lleva y su
 * número en su ruta («K3»); sin repartidor, «?». Lo entregado lleva «✓». Tocar una parada la marca
 * en la lista; tocar a un repartidor abre su ruta.
 */
import type { LiveCourier } from "../../../api/src/couriers-live"
import { courierPins } from "./courier-pins"
import type { Pin } from "./types"

export interface DayStop {
  id: string
  point: [number, number] | null
  /** «K3», «?» o «K✓». */
  tag: string
  /** Lo que lee el lector de pantalla: la parada, la clienta, su paso y su cobro. */
  label: string
  /** Va en camino: el punto lleno. */
  onTheWay: boolean
  /** Algo le toca a una persona: lleva el «!». */
  needsSomeone: boolean
}

export function dayPins(
  stops: DayStop[],
  live: LiveCourier[],
  marked: string | null,
  onStop: (id: string) => void,
  onCourier: (id: string) => void,
  now: number,
  doc: Pick<Document, "createElement"> = document,
): Pin[] {
  const pins: Pin[] = []
  for (const stop of stops) {
    if (!stop.point) continue
    const el = doc.createElement("button")
    el.type = "button"
    el.textContent = stop.needsSomeone ? `${stop.tag} !` : stop.tag
    el.setAttribute("aria-label", stop.label)
    el.setAttribute("aria-pressed", String(stop.id === marked))
    el.dataset.stop = stop.id
    el.onclick = () => onStop(stop.id)
    el.className = [
      "min-h-8 min-w-8 rounded-full border-2 px-1.5 text-xs font-bold shadow",
      stop.onTheWay
        ? "border-primary bg-primary text-primary-foreground"
        : "border-primary bg-card",
      stop.id === marked ? "ring-4 ring-foreground" : "",
    ].join(" ")
    pins.push({ element: el, point: stop.point })
  }
  // Los repartidores, como en «En la calle»: sin señal, con el borde cortado; en pausa, ámbar.
  return [...pins, ...courierPins(live, null, onCourier, now, doc)]
}
