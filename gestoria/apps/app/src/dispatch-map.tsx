import { useEffect, useMemo, useRef } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { PinMap } from "./couriers-live"
import { type Delivery, needsSomeone } from "./lib/dispatch"
import { STEP } from "./lib/order-steps"
import { dayPins } from "./map/day-pins"
import { MapBoundary } from "./map/unavailable"
import { useStoreContext } from "./stores"

const HINT = "Sigue con la lista y con «Repartidores»: ahí están todas las paradas."

/**
 * El mapa del día (propuesta UX de Despachos, entrega 1): cada parada con su punto, numerada como
 * en «Repartidores», y hoy los repartidores en la calle. Tocar una parada la marca en la lista;
 * tocarla otra vez la abre. Lo que no trae ubicación exacta va debajo, para no esconderlo. El
 * mapa se baja aparte: sin WebGL2, Leaflet; sin ninguno, se dice y quedan la lista y la línea.
 */
export default function DayMap({
  deliveries,
  tags,
  live,
  marked,
  onStop,
  onCourier,
}: {
  deliveries: Delivery[]
  tags: Map<string, string>
  live: LiveCourier[]
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  onCourier: (courierId: string) => void
}) {
  const { store } = useStoreContext()
  // Con el teclado: marcar una parada vuelve a dibujar el mapa; el foco vuelve a esa parada.
  const refocus = useRef<string | null>(null)
  // Un pedido una vez (en el día no se repite, pero no cuesta asegurarlo).
  const stops = useMemo(() => [...new Map(deliveries.map((d) => [d.id, d])).values()], [deliveries])
  const pins = useMemo(() => {
    const label = (d: Delivery, tag: string) =>
      `${tag === "?" ? "" : `Parada ${tag}: `}${d.customerName}, ${STEP[d.step].label}${needsSomeone(d) ? ", te toca algo" : ""}${d.id === marked ? ". Tócala otra vez para abrirla" : ""}`
    return dayPins(
      stops.map((d) => ({
        id: d.id,
        point: d.point,
        tag: tags.get(d.id) ?? "?",
        label: label(d, tags.get(d.id) ?? "?"),
        onTheWay: d.step === "on_the_way",
        needsSomeone: needsSomeone(d),
      })),
      live,
      marked,
      (id) => {
        const d = stops.find((x) => x.id === id)
        // La primera vez la marca en la lista; tocar la marcada la abre.
        if (!d) return
        refocus.current = document.activeElement?.closest("[data-stop]") ? id : null
        onStop(d, id === marked)
      },
      onCourier,
      Date.now(),
    )
  }, [stops, tags, live, marked, onStop, onCourier])
  // Corre después de que `PinMap` dibujó los puntos nuevos (los efectos del hijo van primero).
  useEffect(() => {
    if (!pins.length || !refocus.current) return
    document.querySelector<HTMLElement>(`[data-stop="${CSS.escape(refocus.current)}"]`)?.focus()
    refocus.current = null
  }, [pins])
  const without = stops.filter((d) => !d.point && d.deliveryType !== "ParcelService")
  const anyPoint = stops.some((d) => d.point) || live.some((r) => r.lat !== null)
  return (
    <div className="flex min-h-0 flex-col gap-2">
      {anyPoint ? (
        <MapBoundary hint={HINT} className="self-start">
          <PinMap
            storeId={store.id}
            pins={pins}
            label="Mapa de las entregas del día"
            className="h-[min(70vh,640px)]"
          />
        </MapBoundary>
      ) : (
        <p role="status" className="rounded-xl border bg-muted/60 p-4 text-sm">
          Ninguna entrega de este día trae su ubicación exacta ni hay repartidores en la calle: todo
          está en la lista y en «Repartidores».
        </p>
      )}
      {without.length ? (
        <div className="flex flex-wrap items-center gap-1.5 text-sm">
          <span className="text-muted-foreground">
            {without.length === 1
              ? "1 sin ubicación exacta:"
              : `${without.length} sin ubicación exacta:`}
          </span>
          {without.map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => onStop(d, d.id === marked)}
              aria-pressed={d.id === marked}
              className="min-h-9 rounded-full border bg-card px-3 text-xs font-medium outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-foreground"
            >
              {d.customerName}
              {d.deliveryZone ? ` · ${d.deliveryZone}` : ""}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}
