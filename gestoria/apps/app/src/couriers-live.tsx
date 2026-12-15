import { Button, ButtonGroup } from "@shared/ui"
import { LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Minus, Plus } from "lucide-react"
import { type CSSProperties, useEffect, useRef, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import {
  backgroundLoader,
  drawnProvinces,
  useDeliverySetup,
  useShapes,
} from "./delivery-settings/data"
import { api } from "./lib/api"
import { closeMap, type Engine, hasWebGL2, hostIn, openMap } from "./map/open"
import type { CourierView, Cover, Pin } from "./map/types"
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
  cover: covered,
  controls = false,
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
  /** Lo que tapan los cajones encima, a cada lado (px): se encuadra en lo que queda a la vista. */
  cover?: Cover
  /** «+» y «−» abajo a la derecha, para acercar sin la rueda ni dos dedos. */
  controls?: boolean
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
      current.frame(
        pins.map((pin) => pin.point),
        cover.current,
      )
      fitted.current = frameKey ?? true
    }
  }, [engine, pins, frameKey])
  // Con `frameKey`, la caja cambia de ancho cuando se abre o se cierra un panel o el pedido (a veces
  // un cuadro después): al terminar de cambiar, se vuelve a encuadrar en lo que quedó.
  const points = useRef(pins)
  points.current = pins
  const cover = useRef(covered)
  cover.current = covered
  useEffect(() => {
    const el = container.current
    if (!engine || !el || frameKey === undefined) return
    let wait = 0
    let width = el.clientWidth
    const watch = new ResizeObserver(() => {
      if (el.clientWidth === width) return
      width = el.clientWidth
      clearTimeout(wait)
      wait = window.setTimeout(() => {
        const list = points.current
        if (list.length)
          view.current?.frame(
            list.map((pin) => pin.point),
            cover.current,
          )
      }, 120)
    })
    watch.observe(el)
    return () => {
      clearTimeout(wait)
      watch.disconnect()
    }
  }, [engine, frameKey])
  // Al abrir o cerrar un pedido o un panel encima, el mapa se queda donde está (no salta ni
  // parpadea); solo se vuelve a encuadrar si alguna parada quedó tapada.
  const coverKey = covered ? `${covered.left}/${covered.right}` : ""
  const lastCover = useRef(coverKey)
  useEffect(() => {
    const el = container.current
    if (!engine || !el || lastCover.current === coverKey) return
    lastCover.current = coverKey
    const box = el.getBoundingClientRect()
    const left = box.left + (cover.current?.left ?? 0)
    const right = box.right - (cover.current?.right ?? 0)
    const hidden = [...el.querySelectorAll<HTMLElement>("[data-stop]")].some((pin) => {
      const r = pin.getBoundingClientRect()
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      return x < left || x > right || y < box.top || y > box.bottom
    })
    const list = points.current
    if (hidden && list.length)
      view.current?.frame(
        list.map((pin) => pin.point),
        cover.current,
        true,
      )
  }, [engine, coverKey])
  if (engine === null) return <MapUnavailable className="self-start" hint={COURIERS_HINT} />
  return (
    <section
      aria-label={label}
      className={`flex min-w-0 flex-col gap-2 ${fill ? "h-full" : ""}`}
      data-map={engine}
    >
      <div
        // Con cajones encima, «+», «−» y la «i» de los datos se corren a lo que queda a la vista.
        style={{ "--cover-right": `${covered?.right ?? 0}px` } as CSSProperties}
        className={`relative isolate overflow-hidden [&_.leaflet-bottom.leaflet-right]:right-(--cover-right) [&_.maplibregl-ctrl-bottom-right]:right-(--cover-right) ${fill ? "min-h-0 flex-1" : `rounded-lg border ${className}`}`}
      >
        <div ref={container} className="size-full" />
        {engine ? null : (
          <div className="absolute inset-0 grid place-items-center">
            <LoadingState message="Abriendo el mapa" />
          </div>
        )}
        {engine && controls ? (
          // Sobre la «i» de los datos del mapa, que va en la esquina.
          <ButtonGroup
            orientation="vertical"
            className="absolute right-[calc(var(--cover-right)+0.75rem)] bottom-10 z-10 shadow-md"
          >
            <Button
              variant="outline"
              size="icon"
              className="bg-card touch:size-11"
              aria-label="Acercar"
              onClick={() => view.current?.zoom(1)}
            >
              <Plus aria-hidden />
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="bg-card touch:size-11"
              aria-label="Alejar"
              onClick={() => view.current?.zoom(-1)}
            >
              <Minus aria-hidden />
            </Button>
          </ButtonGroup>
        ) : null}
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
