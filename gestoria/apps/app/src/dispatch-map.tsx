import { useEffect, useMemo, useRef } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { PinMap } from "./couriers-live"
import { type Delivery, needsSomeone } from "./lib/dispatch"
import { STEP } from "./lib/order-steps"
import { dayPins } from "./map/day-pins"
import { MapBoundary } from "./map/unavailable"
import { useStoreContext } from "./stores"

const HINT = "Sigue con el panel «Pedidos»: ahí están todas las entregas del día."

/**
 * El mapa del día (prototipo r5 de Despachos): cada parada que trae su punto, con su número de
 * pedido y su clienta, y hoy los repartidores en la calle. Tocar una parada baja la lista de «Pedidos» hasta ella y
 * la marca; tocarla otra vez la abre. Se baja aparte: sin WebGL2, Leaflet; sin ninguno, se dice y
 * quedan los paneles.
 */
export default function DayMap({
  deliveries,
  live,
  marked,
  onStop,
  onCourier,
}: {
  deliveries: Delivery[]
  live: LiveCourier[]
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  onCourier: (courierId: string) => void
}) {
  const { store } = useStoreContext()
  // Con el teclado: marcar una parada vuelve a dibujar el mapa; el foco vuelve a esa parada.
  const refocus = useRef<string | null>(null)
  const pins = useMemo(() => {
    const time = (at: string) =>
      new Intl.DateTimeFormat("es-PE", {
        timeZone: store.timeZone,
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(at))
    return dayPins(
      deliveries.map((d) => ({
        id: d.id,
        point: d.point,
        title: `${d.number} · ${d.customerName}`,
        step: STEP[d.step].label,
        label: `${d.number}, ${d.customerName}, ${STEP[d.step].label}${needsSomeone(d) ? ", te toca algo" : ""}${d.id === marked ? ". Tócala otra vez para abrirla" : ""}`,
        needsSomeone: needsSomeone(d),
      })),
      live,
      marked,
      (id) => {
        const d = deliveries.find((x) => x.id === id)
        if (!d) return
        refocus.current = document.activeElement?.closest("[data-stop]") ? id : null
        // La primera vez la marca en la lista; tocar la marcada la abre.
        onStop(d, id === marked)
      },
      onCourier,
      Date.now(),
      time,
    )
  }, [deliveries, live, marked, onStop, onCourier, store.timeZone])
  // Corre después de que `PinMap` dibujó los puntos nuevos (los efectos del hijo van primero).
  useEffect(() => {
    if (!pins.length || !refocus.current) return
    document.querySelector<HTMLElement>(`[data-stop="${CSS.escape(refocus.current)}"]`)?.focus()
    refocus.current = null
  }, [pins])
  // Otro día u otros filtros: otras paradas, y el mapa vuelve a encuadrarlas.
  const frameKey = useMemo(
    () =>
      deliveries
        .filter((d) => d.point)
        .map((d) => d.id)
        .join(","),
    [deliveries],
  )
  return (
    <MapBoundary hint={HINT} className="h-full">
      <PinMap
        storeId={store.id}
        pins={pins}
        frameKey={frameKey}
        label="Mapa de las entregas del día"
        fill
      />
    </MapBoundary>
  )
}
