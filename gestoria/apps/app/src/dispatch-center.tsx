import { Badge, cn, Tabs, TabsList, TabsTrigger } from "@shared/ui"
import {
  FILTER_TONE_COLORS,
  LoadingState,
  type ScheduleDropTarget,
  useScheduleDropTarget,
} from "@shared/ui-patterns"
import { lazy, Suspense, useMemo } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { useLiveCouriers } from "./couriers-live"
import {
  boardSlots,
  type CourierGroup,
  courierGroups,
  type Delivery,
  type DispatchBoard,
  needsSomeone,
  type Slot,
  slotKeyOf,
  stopTags,
} from "./lib/dispatch"
import { STEP } from "./lib/order-steps"
import { useStoreContext } from "./stores"

/** Nadie en la calle (la misma lista siempre: el mapa no se vuelve a dibujar por eso). */
const NOBODY: LiveCourier[] = []

/**
 * El centro del día de Despachos en escritorio (propuesta UX de Despachos, entrega 1): tus
 * repartidores en una línea por franja, o el mapa a un toque. Al lado izquierdo están lo que te toca
 * y la lista del día, y el pedido abierto se pega a la lista. Nada de aquí actúa: tocar una parada
 * la marca en la lista y la abre; tocar a un repartidor muestra su ruta. Soltar una entrega de la
 * lista en una celda abre «Pasar a…» ya lleno, como en el resto de Despachos.
 */

const DayMap = lazy(() => import("./dispatch-map"))

export type Center = "couriers" | "map"

export function DispatchCenter({
  data,
  day,
  center,
  marked,
  openOrder,
  onCenter,
  onStop,
  onCourier,
}: {
  data: DispatchBoard
  day: string
  center: Center
  /** La parada marcada (en la lista y aquí). */
  marked: string | null
  openOrder: string | null
  onCenter: (center: Center) => void
  /** Tocaron una parada: `open`, abrirla; si no, solo marcarla en la lista. */
  onStop: (d: Delivery, open: boolean) => void
  /** Tocaron a un repartidor: su ruta, con lo que cobra en la puerta. */
  onCourier: (courierId: string) => void
}) {
  const { store } = useStoreContext()
  const today = day === data.today
  // Dónde está cada repartidor: solo hoy, que es cuando lo comparte.
  const liveQuery = useLiveCouriers(store.id, today)
  // Dónde va cada repartidor solo hoy: otro día no se dibuja lo que quedó de la última consulta.
  const live = (today && liveQuery.data) || NOBODY
  const groups = useMemo(
    () => courierGroups(data.deliveries, data.couriers, day, data.today),
    [data.deliveries, data.couriers, day, data.today],
  )
  const tags = useMemo(() => stopTags(groups), [groups])
  const delivered = data.deliveries.filter((d) => d.step === "delivered").length
  return (
    <section aria-label="Repartidores y mapa" className="flex min-h-0 min-w-0 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={center} onValueChange={(v) => onCenter(v === "map" ? "map" : "couriers")}>
          <TabsList aria-label="Ver al centro" className="group-data-horizontal/tabs:h-11">
            <TabsTrigger value="couriers">Repartidores</TabsTrigger>
            <TabsTrigger value="map">Mapa</TabsTrigger>
          </TabsList>
        </Tabs>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          <b className="font-semibold text-foreground">
            {delivered} de {data.deliveries.length}
          </b>{" "}
          entregadas
        </p>
      </div>
      {center === "map" ? (
        <Suspense fallback={<LoadingState message="Abriendo el mapa" />}>
          <DayMap
            deliveries={data.deliveries}
            tags={tags}
            live={live}
            marked={marked}
            onStop={onStop}
            onCourier={onCourier}
          />
        </Suspense>
      ) : (
        <CourierLines
          data={data}
          day={day}
          groups={groups}
          tags={tags}
          live={live}
          openOrder={openOrder}
          marked={marked}
          onStop={onStop}
          onCourier={onCourier}
        />
      )}
    </section>
  )
}

/** «En camino · visto 10:42», «Sin señal desde 10:42» o «En pausa»: lo de «En la calle». */
function liveText(row: LiveCourier | undefined, time: (at: string) => string): string | null {
  if (!row) return null
  if (row.pausedAt) return `En pausa desde ${time(row.pausedAt)}`
  if (!row.recordedAt) return "No comparte su ubicación"
  return Date.now() - Date.parse(row.recordedAt) > 180_000
    ? `No manda su ubicación desde ${time(row.recordedAt)}`
    : `En camino · visto ${time(row.recordedAt)}`
}

/**
 * Una fila por repartidor (y «Sin repartidor», y la agencia si lleva algo), una columna por franja
 * con el cupo de cada uno («2 de 4», «lleno»: avisa, no prohíbe). Cada celda es un lugar donde
 * soltar.
 */
function CourierLines({
  data,
  day,
  groups,
  tags,
  live,
  openOrder,
  marked,
  onStop,
  onCourier,
}: {
  data: DispatchBoard
  day: string
  groups: CourierGroup[]
  tags: Map<string, string>
  live: LiveCourier[]
  openOrder: string | null
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  onCourier: (courierId: string) => void
}) {
  const { store } = useStoreContext()
  const time = (at: string) =>
    new Intl.DateTimeFormat("es-PE", {
      timeZone: store.timeZone,
      hour: "numeric",
      minute: "2-digit",
    }).format(new Date(at))
  const own = new Set(data.slots.map(slotKeyOf))
  const columns: { key: string; title: string; slot: Slot | null }[] = [
    ...boardSlots(data.deliveries, data.slots).map((slot) => ({
      key: slotKeyOf(slot) ?? "",
      title: slot.label,
      slot,
    })),
    ...(data.deliveries.some((d) => d.slot === null)
      ? [{ key: "sin", title: "Sin franja", slot: null }]
      : []),
  ]
  const past = day < data.today
  return (
    <div className="min-h-0 overflow-auto">
      <table className="w-full min-w-[34rem] border-separate border-spacing-1.5 text-sm">
        <caption className="sr-only">
          Tus repartidores por franja. Toca una parada para verla en la lista y abrirla.
        </caption>
        <thead>
          <tr>
            <th
              scope="col"
              className="w-40 px-2 text-left text-xs font-semibold text-muted-foreground"
            >
              Repartidor
            </th>
            {columns.map((col) => (
              <th
                key={col.key}
                scope="col"
                className="px-2 text-left text-xs font-semibold text-muted-foreground"
              >
                {col.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.map((group) => {
            const c = group.courier
            const absent = c ? c.absent.includes(day) : false
            const state =
              c && day === data.today
                ? liveText(
                    live.find((r) => r.id === c.id),
                    time,
                  )
                : null
            const silent = state?.startsWith("No manda") ?? false
            return (
              <tr key={group.key}>
                <th
                  scope="row"
                  className={cn(
                    "rounded-xl border bg-card p-2 text-left align-top font-normal",
                    !c &&
                      group.key === "sin" &&
                      group.deliveries.length > 0 &&
                      "bg-warning-soft/60",
                  )}
                >
                  {c ? (
                    <button
                      type="button"
                      onClick={() => onCourier(c.id)}
                      className="min-h-11 w-full rounded-md text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                      aria-label={`Ver la ruta de ${c.name}`}
                    >
                      <b className="block font-semibold">{c.name}</b>
                      {absent ? (
                        <Badge variant="warning">No vino</Badge>
                      ) : state ? (
                        <span
                          className={cn(
                            "block text-xs",
                            silent ? "font-semibold text-destructive" : "text-muted-foreground",
                          )}
                        >
                          {state}
                        </span>
                      ) : null}
                    </button>
                  ) : (
                    <span className="block min-h-11 py-1">
                      <b className="block font-semibold">{group.title}</b>
                      {group.key === "sin" ? (
                        <span className="text-xs text-muted-foreground">
                          Suelta aquí o elige en el pedido
                        </span>
                      ) : null}
                    </span>
                  )}
                </th>
                {columns.map((col) => (
                  <Cell
                    key={col.key}
                    target={
                      past || group.key === "agencia" || (col.slot && !own.has(col.key))
                        ? null
                        : {
                            date: day,
                            slot: slotKeyOf(col.slot),
                            resourceId: c ? c.id : null,
                          }
                    }
                    label={`${group.title}, ${col.title}`}
                    cap={c && col.slot ? c.perSlot : null}
                    list={group.deliveries.filter((d) => slotKeyOf(d.slot) === slotKeyOf(col.slot))}
                    tags={tags}
                    openOrder={openOrder}
                    marked={marked}
                    onStop={onStop}
                  />
                ))}
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="mt-1 px-1.5 text-xs text-muted-foreground">
        Arrastra una entrega de la lista a otra celda: se abre «Pasar a…» ya lleno. El cupo avisa,
        no prohíbe.
      </p>
    </div>
  )
}

function Cell({
  target,
  label,
  cap,
  list,
  tags,
  openOrder,
  marked,
  onStop,
}: {
  target: ScheduleDropTarget | null
  label: string
  cap: number | null
  list: Delivery[]
  tags: Map<string, string>
  openOrder: string | null
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
}) {
  const drop = useScheduleDropTarget(target)
  const full = cap !== null && list.length >= cap
  return (
    <td
      {...drop.props}
      className={cn(
        "relative rounded-xl border border-dashed bg-muted/30 p-1.5 align-top transition-colors",
        drop.active && "border-border",
        drop.over && "border-solid border-primary bg-primary-soft",
      )}
    >
      <span className="sr-only">{`${label}: ${list.length}${full ? ", lleno" : ""}`}</span>
      <div
        aria-hidden
        className="flex justify-between gap-2 px-1 text-[11px] text-muted-foreground"
      >
        <span>{list.length ? "" : "Libre"}</span>
        {cap !== null ? (
          <span className={cn(full && "font-semibold text-warning")}>
            {list.length} de {cap}
            {full ? " · lleno" : ""}
          </span>
        ) : null}
      </div>
      <ul className="mt-1 flex flex-col gap-1">
        {list.map((d) => (
          <li key={`${d.id}/${d.day}`}>
            <StopChip
              d={d}
              tag={tags.get(d.id) ?? "?"}
              current={openOrder === d.id || marked === d.id}
              onOpen={() => onStop(d, true)}
            />
          </li>
        ))}
      </ul>
    </td>
  )
}

/** Una parada en la línea: su número, su primer nombre y si algo te toca o va atrasada. */
function StopChip({
  d,
  tag,
  current,
  onOpen,
}: {
  d: Delivery
  tag: string
  current: boolean
  onOpen: () => void
}) {
  const first = d.customerName.trim().split(/\s+/)[0] ?? d.customerName
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={current ? "true" : undefined}
      aria-label={`${tag === "?" ? "" : `Parada ${tag}: `}${d.customerName}, ${STEP[d.step].label}${needsSomeone(d) ? ", te toca algo" : ""}${d.late ? ", atrasada" : ""}`}
      className={cn(
        "flex min-h-11 w-full items-center gap-1.5 rounded-lg border bg-card px-1.5 py-1 text-left text-xs outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring",
        d.step === "delivered" && "opacity-60",
        current && "border-foreground ring-1 ring-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full border-2 px-1 font-bold",
          d.step === "on_the_way"
            ? "border-primary bg-primary text-primary-foreground"
            : "border-primary",
        )}
      >
        {tag}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">
          {first}
          {needsSomeone(d) ? " !" : ""}
        </span>
        <span className="flex items-center gap-1 truncate text-muted-foreground">
          <span
            aria-hidden
            className={cn(
              "inline-block size-1.5 shrink-0 rounded-full",
              FILTER_TONE_COLORS[STEP[d.step].tone].dot,
            )}
          />
          {d.late ? "Atrasada" : STEP[d.step].short}
        </span>
      </span>
    </button>
  )
}
