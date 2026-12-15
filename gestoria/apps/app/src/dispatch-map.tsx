import { useEffect, useMemo, useRef } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { PinMap } from "./couriers-live"
import { useDeliverySetup } from "./delivery-settings/data"
import { type Delivery, needsSomeone } from "./lib/dispatch"
import { STEP } from "./lib/order-steps"
import { dayPins } from "./map/day-pins"
import type { Cover } from "./map/types"
import { MapBoundary } from "./map/unavailable"
import { useStoreContext } from "./stores"

const HINT = "Sigue con el panel «Pedidos»: ahí están todas las entregas del día."

/**
 * El mapa del día (prototipo r5 de Despachos): cada parada que trae su punto, con su número de
 * pedido y su clienta, la tienda si confirmó desde dónde despacha y hoy los repartidores en la
 * calle. Tocar una parada baja la lista de «Pedidos» hasta ella y la marca; tocarla otra vez la
 * abre. Con un repartidor elegido (`focus`), su ruta resalta y lo demás se atenúa. Lleva «+» y «−».
 * Se baja aparte: sin WebGL2, Leaflet; sin ninguno, se dice y quedan los paneles.
 */
export default function DayMap({
  deliveries,
  live,
  marked,
  onStop,
  onCourier,
  focus = null,
  compact = false,
  layout = "",
  cover,
}: {
  deliveries: Delivery[]
  live: LiveCourier[]
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  onCourier: (courierId: string) => void
  /** El repartidor cuya ruta se mira. */
  focus?: string | null
  /** En el celular: solo la marcada lleva etiqueta. */
  compact?: boolean
  /** Lo que ocupa el mapa (paneles abiertos, pedido abierto): al cambiar, vuelve a encuadrar. */
  layout?: string
  /** Lo que tapan los cajones que flotan encima, a cada lado (px): se encuadra en lo libre. */
  cover?: Cover
}) {
  const { store } = useStoreContext()
  const setup = useDeliverySetup(store.id)
  // Sin confirmar, el punto es la plaza de su distrito: no se dibuja una tienda donde no está.
  const shop = setup.data?.pointConfirmed && setup.data.point ? setup.data.point : null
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
        label: `${d.number}, ${d.customerName}, ${STEP[d.step].label}${needsSomeone(d) ? ", te toca algo" : ""}`,
        needsSomeone: needsSomeone(d),
        courierId: d.courierId,
      })),
      live,
      marked,
      (id) => {
        const d = deliveries.find((x) => x.id === id)
        if (!d) return
        refocus.current = document.activeElement?.closest("[data-stop]") ? id : null
        // Un toque: la marca en la lista, baja hasta ella y abre su pedido.
        onStop(d, true)
      },
      onCourier,
      Date.now(),
      time,
      { focus, compact, store: shop ? { point: shop, name: store.name } : null },
    )
  }, [
    deliveries,
    live,
    marked,
    onStop,
    onCourier,
    store.timeZone,
    store.name,
    focus,
    compact,
    shop,
  ])
  // Corre después de que `PinMap` dibujó los puntos nuevos (los efectos del hijo van primero).
  useEffect(() => {
    if (!pins.length || !refocus.current) return
    document.querySelector<HTMLElement>(`[data-stop="${CSS.escape(refocus.current)}"]`)?.focus()
    refocus.current = null
  }, [pins])
  // Otro día, otros filtros u otra ruta: otras paradas a la vista, y el mapa vuelve a encuadrarlas.
  // Abrir un pedido o un panel no lo mueve (ver `cover` en `CouriersMap`).
  const frameKey = useMemo(
    () =>
      [
        deliveries
          .filter((d) => d.point && (!focus || d.courierId === focus))
          .map((d) => d.id)
          .join(","),
        layout,
      ].join("|"),
    [deliveries, focus, layout],
  )
  return (
    <MapBoundary hint={HINT} className="h-full">
      <PinMap
        storeId={store.id}
        pins={pins}
        frameKey={frameKey}
        cover={cover}
        label="Mapa de las entregas del día"
        fill
        controls
      />
    </MapBoundary>
  )
}
