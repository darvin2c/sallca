/** El mapa de repartidores con MapLibre y el fondo de OpenFreeMap. */
import { LngLatBounds, Map as MapLibre, Marker } from "maplibre-gl"
import { declutter, eachFrame } from "./declutter"
import { LIMA } from "./geo"
import { onContextLost, openFreeMapStyle } from "./maplibre"
import type { CourierView } from "./types"

export function createCouriers(host: HTMLElement, onLost: () => void): CourierView {
  const map = new MapLibre({
    container: host,
    style: openFreeMapStyle(),
    locale: {
      "Map.Title": "Mapa de repartidores",
      "Map.Description": "Mapa de las entregas",
      "AttributionControl.ToggleAttribution": "Ver de dónde son los datos",
    },
    // El botón «i» de MapLibre, con los colores del tema y no su caja blanca.
    attributionControl: { compact: true },
    center: LIMA,
    zoom: 11,
  })
  host
    .querySelector(".maplibregl-ctrl-attrib")
    ?.classList.add(
      "bg-card!",
      "text-muted-foreground!",
      "[&_a]:text-muted-foreground!",
      "dark:[&_.maplibregl-ctrl-attrib-button]:invert",
    )
  // MapLibre la abre sola en mapas anchos: que empiece cerrada, solo la «i».
  map.once("load", () => {
    const attrib = host.querySelector(".maplibregl-ctrl-attrib")
    attrib?.classList.remove("maplibregl-compact-show")
    attrib?.removeAttribute("open")
  })
  const unwatch = onContextLost(map, onLost)
  let marks: Marker[] = []
  let elements: HTMLElement[] = []
  const tidy = eachFrame(() => declutter(elements))
  map.on("move", tidy)
  return {
    show(pins) {
      for (const mark of marks) mark.remove()
      elements = pins.map((pin) => pin.element)
      marks = pins.map(({ point, element }) => new Marker({ element }).setLngLat(point).addTo(map))
      tidy()
    },
    frame(points) {
      const bounds = new LngLatBounds()
      for (const point of points) bounds.extend(point)
      // A la derecha, el ancho de las etiquetas («0003 · Rocío Vega»): que no se corten.
      map.fitBounds(bounds, {
        padding: { top: 60, bottom: 40, left: 40, right: 200 },
        maxZoom: 15,
        duration: 0,
      })
    },
    // Este ya trae su mapa de calles.
    background() {},
    destroy() {
      unwatch()
      map.remove()
    },
  }
}
