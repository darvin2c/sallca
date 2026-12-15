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
    frame(points) {
      map.fitBounds(L.latLngBounds(points.map(ll)), {
        paddingTopLeft: [40, 60],
        paddingBottomRight: [200, 40],
        maxZoom: 16,
        animate: false,
      })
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
