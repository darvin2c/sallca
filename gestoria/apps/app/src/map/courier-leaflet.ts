/** El mapa de repartidores sin WebGL2: los puntos sobre los distritos y avenidas de la tienda. */
import { declutter, eachFrame } from "./declutter"
import { LIMA } from "./geo"
import { createBackground, createMap, createNames, L, ll, outlineOf } from "./leaflet"
import type { CourierView } from "./types"

export function createCouriers(host: HTMLElement): CourierView {
  const base = createMap(host, { center: ll(LIMA), zoom: 12 })
  const { map, panes } = base
  const container = map.getContainer()
  container.setAttribute("role", "group")
  container.setAttribute(
    "aria-label",
    "Mapa de las entregas: las flechas lo mueven; más y menos lo acercan",
  )
  const areas = L.svg({ pane: panes.fill })
  const districtLayer = L.layerGroup().addTo(map)
  const background = createBackground(map, panes.base)
  const names = createNames(map, panes.names)
  const marks = L.layerGroup().addTo(map)
  let elements: HTMLElement[] = []
  const tidy = eachFrame(() => declutter(elements))
  map.on("move zoomend", tidy)
  return {
    show(pins) {
      marks.clearLayers()
      elements = pins.map((pin) => pin.element)
      for (const { point, element } of pins) {
        // Sin tamaño propio: lo de dentro se centra en el punto.
        const centre = document.createElement("div")
        element.style.position = "absolute"
        element.style.transform = "translate(-50%, -50%)"
        element.style.whiteSpace = "nowrap"
        centre.append(element)
        L.DomEvent.disableClickPropagation(centre)
        L.marker(ll(point), {
          // El foco va al botón de dentro, no a esta caja.
          keyboard: false,
          icon: L.divIcon({ html: centre, className: "", iconSize: [0, 0] }),
          // El botón del repartidor queda sobre los números de sus paradas.
          zIndexOffset: element.tagName === "BUTTON" ? 1000 : 0,
        }).addTo(marks)
      }
      tidy()
    },
    frame(points, cover = { left: 0, right: 0 }, smooth = false) {
      // La caja pudo cambiar de ancho (un panel se abrió o se cerró): se mide antes de encuadrar.
      map.invalidateSize(false)
      // En una caja angosta el margen se achica (ver `courier-maplibre.ts`).
      const { x: full, y: h } = map.getSize()
      const w = full - cover.left - cover.right
      map.fitBounds(L.latLngBounds(points.map(ll)), {
        paddingTopLeft: [cover.left + Math.min(40, w * 0.1), Math.min(60, h * 0.15)],
        paddingBottomRight: [cover.right + Math.min(200, w * 0.5), Math.min(40, h * 0.1)],
        maxZoom: 16,
        animate: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches,
      })
    },
    zoom(step) {
      if (step > 0) map.zoomIn()
      else map.zoomOut()
    },
    background(districts, lines) {
      districtLayer.clearLayers()
      for (const f of districts.features)
        L.polygon(outlineOf(f), {
          renderer: areas,
          interactive: false,
          color: "#7c8696",
          weight: 1.2,
          fillColor: "#e5e7eb",
          fillOpacity: 0.5,
        })
          .addTo(districtLayer)
          .getElement()
          ?.setAttribute("data-district", f.properties.u)
      names.set(districts)
      background(lines)
    },
    destroy() {
      base.destroy()
    },
  }
}
