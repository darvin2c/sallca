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
    frame(points, cover = { left: 0, right: 0 }, smooth = false) {
      const bounds = new LngLatBounds()
      for (const point of points) bounds.extend(point)
      // La caja pudo cambiar de ancho (un panel se abrió o se cerró): se mide antes de encuadrar.
      map.resize()
      // A la derecha, el ancho de las etiquetas («0003 · Rocío Vega»): que no se corten.
      // En una caja angosta (el pedido y su acción abiertos al lado) el margen se achica: si no cabe,
      // el mapa no se acerca y los puntos quedan uno encima del otro, sin poder tocarlos.
      const { clientWidth: full, clientHeight: h } = map.getContainer()
      const w = full - cover.left - cover.right
      map.fitBounds(bounds, {
        padding: {
          top: Math.min(60, h * 0.15),
          bottom: Math.min(40, h * 0.1),
          left: cover.left + Math.min(40, w * 0.1),
          right: cover.right + Math.min(200, w * 0.5),
        },
        maxZoom: 15,
        duration: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? 350 : 0,
      })
    },
    zoom(step) {
      if (step > 0) map.zoomIn()
      else map.zoomOut()
    },
    // Este ya trae su mapa de calles.
    background() {},
    destroy() {
      unwatch()
      map.remove()
    },
  }
}
