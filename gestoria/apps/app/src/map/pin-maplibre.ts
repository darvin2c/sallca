/**
 * El mapa chico de una dirección (ADR 0266), con MapLibre y el fondo de OpenFreeMap: un pin que se
 * mueve tocando o arrastrando. Sin él la dirección se escribe igual, así que no tiene otro motor.
 */
import { type GeoJSONSource, Map as MapLibre, Marker } from "maplibre-gl"
import type { LngLat } from "../lib/zones"
import { circle } from "./geo"
import { OPENFREEMAP, onContextLost } from "./maplibre"
import { doorElement } from "./markers"

const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches
const NONE = { type: "FeatureCollection" as const, features: [] }

export interface PinView {
  /** Otro lugar: la vista va ahí. */
  show(point: LngLat, zoom: number): void
  /** El mismo lugar, acomodado. */
  place(point: LngLat): void
  /** El círculo de una ubicación aproximada; null lo quita. */
  error(point: LngLat, meters: number | null): void
  /** El punto que queda a tantos píxeles del pin, para el teclado. */
  nudge(dx: number, dy: number): LngLat
  zoom(step: number): void
  destroy(): void
}

/** Falla (y no deja nada puesto) si el equipo no puede armar el mapa. */
export function createPin(
  host: HTMLElement,
  o: { point: LngLat; zoom: number; onMove: (point: LngLat) => void; onLost: () => void },
): PinView {
  const m = new MapLibre({
    container: host,
    style: OPENFREEMAP,
    center: o.point,
    zoom: o.zoom,
    minZoom: 9,
    maxZoom: 18,
    keyboard: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    // Con un dedo se baja la página; el pin se arrastra igual.
    cooperativeGestures: true,
    attributionControl: { compact: true },
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText": "Usa Ctrl y la rueda para acercar el mapa",
      "CooperativeGesturesHandler.MacHelpText": "Usa ⌘ y la rueda para acercar el mapa",
      "CooperativeGesturesHandler.MobileHelpText": "Usa dos dedos para mover el mapa",
      "AttributionControl.ToggleAttribution": "Ver de dónde son los datos",
    },
  })
  m.touchZoomRotate.disableRotation()
  const unwatch = onContextLost(m, o.onLost)
  m.getCanvas().tabIndex = -1
  m.getCanvas().style.cursor = "crosshair"
  const mark = new Marker({ element: doorElement(), anchor: "bottom", draggable: true })
    .setLngLat(o.point)
    .addTo(m)
  mark.on("dragend", () => {
    const at = mark.getLngLat()
    o.onMove([at.lng, at.lat])
  })
  m.on("click", (e) => {
    mark.setLngLat(e.lngLat)
    o.onMove([e.lngLat.lng, e.lngLat.lat])
  })
  // En un mapa tan chico, de quién son los datos se abre con su botón: abierto tapa la mitad.
  m.once("load", () => {
    const credits = host.querySelector(".maplibregl-ctrl-attrib")
    credits?.classList.remove("maplibregl-compact-show")
    credits?.removeAttribute("open")
  })
  let area: object = NONE
  m.on("style.load", () => {
    m.addSource("pin-error", { type: "geojson", data: area as never })
    m.addLayer({
      id: "pin-error",
      type: "fill",
      source: "pin-error",
      paint: { "fill-color": "#2563eb", "fill-opacity": 0.14 },
    })
    m.addLayer({
      id: "pin-error-edge",
      type: "line",
      source: "pin-error",
      paint: { "line-color": "#2563eb", "line-width": 1.5, "line-dasharray": [2, 2] },
    })
  })
  const ro = new ResizeObserver(() => m.resize())
  ro.observe(host)
  return {
    show(point, zoom) {
      mark.setLngLat(point)
      m.easeTo({ center: point, zoom, duration: reduced() ? 0 : 500 })
    },
    place(point) {
      mark.setLngLat(point)
      if (!m.getBounds().contains(point)) m.easeTo({ center: point, duration: reduced() ? 0 : 300 })
    },
    error(point, meters) {
      area = meters
        ? {
            type: "Feature",
            properties: {},
            geometry: { type: "Polygon", coordinates: [circle(point, meters / 1000)] },
          }
        : NONE
      ;(m.getSource("pin-error") as GeoJSONSource | undefined)?.setData(area as never)
    },
    nudge(dx, dy) {
      const at = m.project(mark.getLngLat())
      const next = m.unproject([at.x + dx, at.y + dy])
      return [next.lng, next.lat]
    },
    zoom(step) {
      if (step > 0) m.zoomIn()
      else m.zoomOut()
    },
    destroy() {
      unwatch()
      ro.disconnect()
      m.remove()
    },
  }
}
