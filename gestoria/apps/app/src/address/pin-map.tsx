import { type KeyboardEvent, useEffect, useRef, useState } from "react"
import type { LngLat } from "../lib/zones"
import { closeMap } from "../map/open"
import type { PinView } from "../map/pin-maplibre"
import type { Pin } from "./pin"

/** Cuán cerca se mira: una puerta, una calle o un distrito entero. */
const zoomOf = (pin: Pin) =>
  pin.from === "area" || pin.from === "own"
    ? 13
    : pin.from === "rough"
      ? 12
      : pin.from === "street"
        ? 15
        : 16.5

/**
 * El mapa para poner el pin en la puerta: tocar, arrastrar o las flechas. Su motor se baja recién
 * cuando hay una dirección; si no se puede armar, desaparece y la dirección se escribe igual.
 */
export function PinMap({
  pin,
  onMove,
  onUnavailable,
  className,
}: {
  pin: Pin
  onMove: (point: LngLat) => void
  onUnavailable: () => void
  className: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const view = useRef<PinView | null>(null)
  const last = useRef({ pin, onMove, onUnavailable })
  last.current = { pin, onMove, onUnavailable }
  const [ready, setReady] = useState(false)

  useEffect(() => {
    // La página que arma el servidor de la tienda en línea no lleva el motor del mapa.
    if (import.meta.env.SSR) return
    let alive = true
    import("../map/pin-maplibre")
      .then(({ createPin }) => {
        if (!alive || !box.current) return
        const now = last.current
        view.current = createPin(box.current, {
          point: now.pin.point,
          zoom: zoomOf(now.pin),
          onMove: (point) => last.current.onMove(point),
          onLost: () => alive && last.current.onUnavailable(),
        })
        setReady(true)
      })
      .catch((error) => {
        console.warn("No se pudo abrir el mapa", error)
        if (alive) last.current.onUnavailable()
      })
    return () => {
      alive = false
      closeMap(view.current)
      view.current = null
    }
  }, [])

  const [lng, lat] = pin.point
  // biome-ignore lint/correctness/useExhaustiveDependencies: sigue al punto y a de dónde salió
  useEffect(() => {
    const map = view.current
    if (!ready || !map) return
    if (pin.from === "moved") map.place(pin.point)
    else map.show(pin.point, zoomOf(pin))
    map.error(pin.point, pin.from === "rough" ? (pin.accuracy ?? null) : null)
  }, [ready, lng, lat, pin.from])

  // Con las flechas se acomoda varias veces: se pregunta por el punto cuando se detiene.
  const settle = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => () => clearTimeout(settle.current), [])
  const onKey = (e: KeyboardEvent) => {
    const map = view.current
    if (!map || e.target !== e.currentTarget) return
    const step = (
      { ArrowUp: [0, -10], ArrowDown: [0, 10], ArrowLeft: [-10, 0], ArrowRight: [10, 0] } as Record<
        string,
        [number, number]
      >
    )[e.key]
    if (step) {
      e.preventDefault()
      const point = map.nudge(...step)
      map.place(point)
      clearTimeout(settle.current)
      settle.current = setTimeout(() => last.current.onMove(point), 500)
    } else if (e.key === "+" || e.key === "=") map.zoom(1)
    else if (e.key === "-") map.zoom(-1)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: es un mapa que se maneja entero con el teclado
    <div
      role="group"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: las flechas mueven el pin
      tabIndex={0}
      aria-label="Mapa: toca, arrastra el pin o muévelo con las flechas"
      onKeyDown={onKey}
      className={className}
      style={{ position: "relative", overflow: "hidden", background: "#f5f4f0" }}
    >
      <div ref={box} style={{ position: "absolute", inset: 0 }} />
    </div>
  )
}
