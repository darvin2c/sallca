/** Lo común de MapLibre: su hoja de estilos y dónde está su trabajador. Solo con WebGL2. */
import "maplibre-gl/dist/maplibre-gl.css"
import { type Map as MapLibre, setWorkerUrl } from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"

setWorkerUrl(workerUrl)

export const OPENFREEMAP = "https://tiles.openfreemap.org/styles/positron"
/** El mismo fondo, oscuro: para el mapa del día cuando la app está en oscuro. */
export const OPENFREEMAP_DARK = "https://tiles.openfreemap.org/styles/dark"

/** El estilo de OpenFreeMap según el tema de la app al abrir el mapa. */
export const openFreeMapStyle = () =>
  document.documentElement.classList.contains("dark") ? OPENFREEMAP_DARK : OPENFREEMAP

/**
 * Avisa si el equipo le quita WebGL2 a un mapa ya armado. Se escucha al lienzo, no al mapa:
 * MapLibre también anuncia así una pérdida que él mismo repone (al reiniciar sus trabajadores).
 * Devuelve cómo dejar de escuchar, antes de quitar el mapa (quitarlo suelta su contexto).
 */
export function onContextLost(map: MapLibre, lost: () => void): () => void {
  const canvas = map.getCanvas()
  canvas.addEventListener("webglcontextlost", lost, { once: true })
  return () => canvas.removeEventListener("webglcontextlost", lost)
}
