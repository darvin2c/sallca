import { LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import {
  backgroundLoader,
  drawnProvinces,
  useDeliverySetup,
  useShapes,
} from "./delivery-settings/data"
import { api } from "./lib/api"
import { closeMap, type Engine, hasWebGL2, hostIn, openMap } from "./map/open"
import type { CourierView, Pin } from "./map/types"
import { COURIERS_HINT, MapUnavailable } from "./map/unavailable"

/**
 * Un mapa con puntos: el de las paradas del día en Despachos, con los repartidores en la calle.
 * MapLibre y, en un equipo sin WebGL2 o donde no se puede armar, Leaflet sobre los distritos y
 * avenidas de la tienda. Sin ninguno, se dice y queda la lista. Se encuadra una vez, con los primeros puntos: los
 * que llegan después no mueven lo que la persona está mirando.
 */
export function PinMap({
  storeId,
  pins,
  label,
  className = "h-72 lg:h-[60vh]",
  fill = false,
  frameKey,
}: {
  storeId: string
  /** Lo que se dibuja; cambiarlo (otra referencia) vuelve a ponerlos. */
  pins: Pin[]
  label: string
  /** El alto de la caja del mapa. */
  className?: string
  /** Ocupa todo el alto de donde está (el mapa del día, entre sus dos paneles). */
  fill?: boolean
  /** Al cambiar (otro día u otros filtros), vuelve a encuadrar; si no, encuadra solo la primera vez. */
  frameKey?: string
}) {
  const container = useRef<HTMLDivElement>(null)
  const view = useRef<CourierView | null>(null)
  const fitted = useRef<string | boolean>(false)
  // `undefined`: abriéndose; `null`: no se pudo con ninguno.
  const [engine, setEngine] = useState<Engine | null | undefined>(undefined)
  // El equipo le quitó WebGL2 a MapLibre: se vuelve a abrir sin él, con el mismo elegido.
  const [lost, setLost] = useState(false)
  useEffect(() => {
    const el = container.current
    if (!el) return
    let alive = true
    let opened: CourierView | null = null
    const onLost = () => {
      if (!alive) return
      view.current = null
      setEngine(undefined)
      setLost(true)
    }
    void openMap<HTMLDivElement, CourierView>({
      webgl2: lost ? () => false : hasWebGL2,
      maplibre: () =>
        import("./map/courier-maplibre").then(
          (m) => (host: HTMLElement) => m.createCouriers(host, onLost),
        ),
      leaflet: () => import("./map/courier-leaflet").then((m) => m.createCouriers),
      host: hostIn(el),
      alive: () => alive,
    }).then((result) => {
      if (!result) return
      if (result.engine) {
        opened = result.map
        view.current = opened
      }
      setEngine(result.engine)
    })
    return () => {
      alive = false
      view.current = null
      fitted.current = false
      closeMap(opened)
      el.replaceChildren()
    }
  }, [lost])
  useEffect(() => {
    const current = view.current
    if (!engine || !current) return
    current.show(pins)
    if (pins.length && fitted.current !== (frameKey ?? true)) {
      current.frame(pins.map((pin) => pin.point))
      fitted.current = frameKey ?? true
    }
  }, [engine, pins, frameKey])
  if (engine === null) return <MapUnavailable className="self-start" hint={COURIERS_HINT} />
  return (
    <section
      aria-label={label}
      className={`flex min-w-0 flex-col gap-2 ${fill ? "h-full" : ""}`}
      data-map={engine}
    >
      <div
        className={`relative isolate overflow-hidden ${fill ? "min-h-0 flex-1" : `rounded-lg border ${className}`}`}
      >
        <div ref={container} className="size-full" />
        {engine ? null : (
          <div className="absolute inset-0 grid place-items-center">
            <LoadingState message="Abriendo el mapa" />
          </div>
        )}
      </div>
      {engine === "leaflet" ? <OwnBackground storeId={storeId} view={view} /> : null}
    </section>
  )
}

/** Sin mapa de calles: los distritos y avenidas de la tienda, pedidos solo cuando hacen falta. */
function OwnBackground({
  storeId,
  view,
}: {
  storeId: string
  view: { current: CourierView | null }
}) {
  const setup = useDeliverySetup(storeId)
  const codes = drawnProvinces(setup.data?.city ?? null)
  const version = setup.data?.geo.version ?? ""
  const shapes = useShapes(codes, version)
  const lines = useQuery({
    queryKey: ["geo", "fondo", version, ...codes],
    enabled: Boolean(version),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: backgroundLoader(codes, version),
  })
  useEffect(() => {
    if (shapes.data) view.current?.background(shapes.data, lines.data ?? null)
  }, [view, shapes.data, lines.data])
  const districts = Boolean(shapes.data?.features.length)
  return (
    // Debajo del mapa: encima taparía a un repartidor en el teléfono.
    <p className="text-xs text-muted-foreground">
      Sin el mapa de calles: se ven los repartidores y sus paradas
      {districts ? " sobre tus distritos" : ""}.
    </p>
  )
}

/** Dónde está cada repartidor con pedidos de la tienda en la calle: cada 20 segundos. */
export function useLiveCouriers(storeId: string, enabled = true) {
  return useQuery({
    queryKey: ["couriers-live", storeId],
    queryFn: () => api<LiveCourier[]>(`/api/stores/${storeId}/dispatch/couriers-live`),
    refetchInterval: 20000,
    gcTime: 0,
    enabled,
  })
}
