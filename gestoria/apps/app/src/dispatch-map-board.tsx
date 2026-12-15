import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  ScrollArea,
} from "@shared/ui"
import { LoadingState, PersonAvatar } from "@shared/ui-patterns"
import { ChevronDown, ChevronLeft, ChevronRight, MapPin, Package } from "lucide-react"
import { lazy, type ReactNode, Suspense, useEffect, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { NothingHere, StopRow, whoOf } from "./dispatch-card"
import { BOARD_HEIGHT } from "./dispatch-columns"
import { backCount, DoneBar, liveStateOf, SignalLine } from "./dispatch-couriers"
import { Elsewhere } from "./dispatch-stages"
import {
  counted,
  courierBoard,
  type Delivery,
  type DispatchBoard,
  type StageColumn,
  stageColumns,
} from "./lib/dispatch"
import { useStoreContext } from "./stores"

const DayMap = lazy(() => import("./dispatch-map"))

/**
 * «Mapa» (prototipo r5 de Despachos): el panel «Pedidos» a la izquierda, el mapa al centro y el panel
 * «Repartidores» a la derecha. Cada panel se minimiza a una píldora sobre el mapa («Pedidos · 38»,
 * «Repartidores · 3»), para darle el ancho al mapa. Arriba se dice cuántas entregas tienen su punto:
 * las demás están igual en «Pedidos». Tocar un punto baja la lista hasta su fila y la marca; tocar a
 * un repartidor deja solo lo suyo (el filtro de siempre). En el celular va todo uno debajo del otro.
 */
export function MapBoard({
  data,
  day,
  live,
  wide,
  marked,
  onStop,
  onCourier,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  wide: boolean
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  onCourier: (courierId: string) => void
}) {
  const [ordersOpen, setOrdersOpen] = useState(true)
  const [couriersOpen, setCouriersOpen] = useState(true)
  const { deliveries } = data
  const columns = stageColumns(deliveries)
  // Cuántas hay y cuántas tienen punto: del servidor, que las cuenta todas aunque la lista venga cortada.
  const { withPoint } = data
  const total = Object.values(data.stages).reduce((sum, n) => sum + n, 0)
  const map = (
    <Suspense fallback={<LoadingState message="Abriendo el mapa" />}>
      <DayMap
        deliveries={deliveries}
        live={live}
        marked={marked}
        onStop={onStop}
        onCourier={onCourier}
      />
    </Suspense>
  )
  const strip =
    total && withPoint < total ? (
      <p className="flex items-start gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
        <MapPin aria-hidden className="mt-px size-3.5 shrink-0" />
        <span>
          <b className="font-semibold text-foreground">
            {withPoint === 0
              ? "Ninguna entrega de este día tiene punto en el mapa."
              : total === 1
                ? "Solo 1 de 1 entrega tiene punto en el mapa."
                : `Solo ${withPoint} de ${total} entregas ${withPoint === 1 ? "tiene" : "tienen"} punto en el mapa.`}
          </b>{" "}
          Las demás tienen la dirección escrita y están en Pedidos.
        </span>
      </p>
    ) : null
  const orders = <OrdersList columns={columns} marked={marked} />
  const couriers = <CouriersList data={data} day={day} live={live} onCourier={onCourier} />
  if (!wide)
    return (
      <div className="flex flex-col gap-3">
        <div className="overflow-hidden rounded-2xl border">
          {strip}
          <div className="h-72">{map}</div>
        </div>
        <Panel title="Pedidos" count={deliveries.length}>
          {orders}
        </Panel>
        <Panel title="Repartidores">{couriers}</Panel>
      </div>
    )
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border", BOARD_HEIGHT)}>
      {strip}
      <div className="flex min-h-0 flex-1">
        {ordersOpen ? (
          <aside aria-label="Pedidos" className="flex w-[26rem] shrink-0 flex-col border-r">
            <PanelHead
              title={`Pedidos · ${deliveries.length}`}
              side="left"
              onMinimize={() => setOrdersOpen(false)}
            />
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-2">{orders}</div>
            </ScrollArea>
          </aside>
        ) : null}
        <div className="relative isolate min-w-0 flex-1">
          {map}
          {ordersOpen ? null : (
            <Pill
              className="left-3"
              label="Abrir el panel Pedidos"
              onOpen={() => setOrdersOpen(true)}
            >
              <b className="font-semibold">Pedidos · {deliveries.length}</b>
              <MiniCount
                tone="bg-warning"
                n={columns[0]?.deliveries.length ?? 0}
                label="te tocan"
              />
              <MiniCount
                tone="bg-primary"
                n={columns[1]?.deliveries.length ?? 0}
                label="por empacar"
              />
            </Pill>
          )}
          {couriersOpen ? null : (
            <Pill
              className="right-3"
              label="Abrir el panel Repartidores"
              onOpen={() => setCouriersOpen(true)}
            >
              <CouriersPill data={data} day={day} live={live} />
            </Pill>
          )}
        </div>
        {couriersOpen ? (
          <aside aria-label="Repartidores" className="flex w-[19rem] shrink-0 flex-col border-l">
            <PanelHead
              title="Repartidores"
              extra={day === data.today ? `${live.length} en ruta` : undefined}
              side="right"
              onMinimize={() => setCouriersOpen(false)}
            />
            <ScrollArea className="min-h-0 flex-1">
              <div className="p-2">{couriers}</div>
            </ScrollArea>
          </aside>
        ) : null}
      </div>
    </div>
  )
}

function PanelHead({
  title,
  extra,
  side,
  onMinimize,
}: {
  title: string
  extra?: string
  side: "left" | "right"
  onMinimize: () => void
}) {
  return (
    <div className="flex min-h-12 items-center gap-2 border-b px-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      {extra ? <span className="text-xs text-muted-foreground">{extra}</span> : null}
      <Button
        variant="ghost"
        size="sm"
        className="ml-auto touch:h-11"
        onClick={onMinimize}
        aria-label={`Minimizar el panel ${title.split(" ·")[0]}`}
      >
        {side === "left" ? <ChevronLeft aria-hidden /> : null}
        Minimizar
        {side === "right" ? <ChevronRight aria-hidden /> : null}
      </Button>
    </div>
  )
}

/** En el celular: el panel como una tarjeta más, debajo del mapa. */
function Panel({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col rounded-2xl border">
      <h2 className="border-b px-3 py-3 text-sm font-semibold">
        {title}
        {count !== undefined ? ` · ${count}` : ""}
      </h2>
      <div className="p-2">{children}</div>
    </section>
  )
}

/** Un panel minimizado: una píldora sobre el mapa que lo vuelve a abrir. */
function Pill({
  className,
  label,
  onOpen,
  children,
}: {
  className: string
  label: string
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      className={cn(
        "absolute top-3 z-10 flex min-h-11 items-center gap-2 rounded-full border bg-card px-4 text-sm shadow-md outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {children}
    </button>
  )
}

function MiniCount({ tone, n, label }: { tone: string; n: number; label: string }) {
  if (!n) return null
  return (
    <span className="flex items-center gap-1 text-xs tabular-nums">
      <span aria-hidden className={cn("size-2 rounded-full", tone)} />
      {n}
      <span className="sr-only"> {label}</span>
    </span>
  )
}

/** La píldora de «Repartidores»: cuántos y sus iniciales con su punto de estado. */
function CouriersPill({
  data,
  day,
  live,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
}) {
  const { store } = useStoreContext()
  const board = courierBoard(data.deliveries, data.couriers, day)
  const today = day === data.today
  return (
    <>
      <b className="font-semibold">Repartidores · {board.columns.length}</b>
      <span className="flex -space-x-1.5">
        {board.columns.map((column) => {
          const state = liveStateOf(
            column,
            live.find((r) => r.id === column.courier.id),
            today,
            store.timeZone,
            store.country,
          )
          return (
            <span key={column.courier.id} className="relative">
              <PersonAvatar name={column.courier.name} className="size-6 text-[10px]" />
              {state.signal ? (
                <span
                  aria-hidden
                  className={cn(
                    "absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2 ring-card",
                    state.signal.tone === "success" ? "bg-success" : "bg-warning",
                  )}
                />
              ) : null}
            </span>
          )
        })}
      </span>
    </>
  )
}

/**
 * La lista del panel «Pedidos»: lo que te toca primero, después lo que falta empacar (plegado, con
 * sus nombres) y el resto del camino. Lo marcado en el mapa abre su sección.
 */
function OrdersList({ columns, marked }: { columns: StageColumn[]; marked: string | null }) {
  const [todo, pack, ready, out, done] = columns
  // Una sección abierta a la vez; lo marcado en el mapa abre la suya.
  const [openKey, setOpenKey] = useState<string | null>(null)
  const markedKey = columns.find((c) => c.deliveries.some((d) => d.id === marked))?.key
  useEffect(() => {
    if (marked && markedKey) setOpenKey(markedKey)
  }, [marked, markedKey])
  const fold = (column: StageColumn, preview = false) => (
    <Fold
      column={column}
      preview={preview}
      open={openKey === column.key}
      onOpenChange={(next) => setOpenKey(next ? column.key : null)}
    />
  )
  if (!todo || !pack || !ready || !out || !done) return null
  if (columns.every((c) => c.deliveries.length === 0))
    return <NothingHere>Sin entregas este día.</NothingHere>
  return (
    <div className="flex flex-col gap-3">
      <section aria-label={`${todo.title}, ${todo.deliveries.length}`} className="flex flex-col">
        <h3 className="px-2 py-1 text-sm font-semibold">
          {todo.title}{" "}
          <span className="font-normal text-muted-foreground">{todo.deliveries.length}</span>
        </h3>
        {todo.deliveries.length ? (
          <ul className="flex flex-col">
            {todo.deliveries.map((d) => (
              <StopRow key={`${d.id}/${d.day}`} d={d} />
            ))}
          </ul>
        ) : (
          <NothingHere />
        )}
        {fold(pack, true)}
      </section>
      {fold(ready)}
      {fold(out)}
      {fold(done)}
    </div>
  )
}

/** Una sección que se pliega: «› 13 Por empacar». Una abierta a la vez (la lleva `OrdersList`). */
function Fold({
  column,
  open,
  onOpenChange,
  preview = false,
}: {
  column: StageColumn
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Plegada, dice los primeros nombres («Jorge Paredes, Lorena Díaz y 10 más»). */
  preview?: boolean
}) {
  const list = column.deliveries
  if (!list.length) return null
  const names = list.slice(0, 3).map((d) => d.customerName)
  const more = list.length - names.length
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 rounded-lg px-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform motion-reduce:transition-none",
            !open && "-rotate-90",
          )}
        />
        {preview ? <Package aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : null}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-semibold">{counted(list.length, column.one, column.many)}</span>
          {preview && !open ? (
            <span className="truncate text-xs text-muted-foreground">
              {names.join(", ")}
              {more > 0 ? ` y ${more} más` : ""}
            </span>
          ) : null}
        </span>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="px-2">
          <Elsewhere column={column} />
        </div>
        <ul className="flex flex-col">
          {list.map((d) => (
            <StopRow
              key={`${d.id}/${d.day}`}
              d={d}
              dense={column.key === "done"}
              sub={column.key === "done" ? whoOf(d) : undefined}
            />
          ))}
        </ul>
      </CollapsibleContent>
    </Collapsible>
  )
}

/** La lista del panel «Repartidores»: cada uno con su estado; tocarlo deja solo lo suyo. */
function CouriersList({
  data,
  day,
  live,
  onCourier,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  onCourier: (courierId: string) => void
}) {
  const { store } = useStoreContext()
  const board = courierBoard(data.deliveries, data.couriers, day)
  const today = day === data.today
  return (
    <div className="flex flex-col gap-1">
      <ul className="flex flex-col">
        {board.columns.map((column) => {
          const c = column.courier
          const state = liveStateOf(
            column,
            live.find((r) => r.id === c.id),
            today,
            store.timeZone,
            store.country,
          )
          const back = backCount(column.deliveries)
          return (
            <li
              key={c.id}
              className="relative flex items-start gap-2.5 rounded-lg px-2 py-2.5 hover:bg-muted/50"
            >
              <PersonAvatar
                name={c.name}
                className={cn(
                  "size-9 shrink-0",
                  state.signal?.tone === "success" && "ring-2 ring-success",
                  state.signal?.tone === "warning" && "ring-2 ring-warning",
                )}
              />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <button
                  type="button"
                  onClick={() => onCourier(c.id)}
                  aria-label={`Ver solo lo de ${c.name}`}
                  className="truncate text-left text-sm font-semibold outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {c.name}
                </button>
                <span className="truncate text-xs text-muted-foreground">{state.main}</span>
                <SignalLine state={state} />
                {back ? (
                  <span className="text-xs text-destructive">
                    {back} {back === 1 ? "vuelve" : "vuelven"} a la tienda
                  </span>
                ) : null}
              </span>
              <DoneBar done={column.done} total={column.deliveries.length} />
            </li>
          )
        })}
        {board.none.count ? (
          <li className="flex items-start gap-2.5 rounded-lg px-2 py-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
              <Package aria-hidden className="size-4 text-muted-foreground" />
            </span>
            <span className="flex min-w-0 flex-col">
              <span className="text-sm font-semibold">Sin repartidor</span>
              <span className="text-xs text-muted-foreground">
                {board.none.count} {board.none.count === 1 ? "entrega" : "entregas"}
                {board.none.home.length ? (
                  <span className="text-warning"> · {board.none.home.length} por asignar</span>
                ) : null}
              </span>
            </span>
          </li>
        ) : null}
      </ul>
      {board.free.length || board.away.length ? (
        <div className="flex flex-col gap-1 border-t px-2 pt-2 text-xs text-muted-foreground">
          {board.free.map((c) => (
            <p key={c.id}>
              <b className="font-semibold text-foreground">{c.name}</b> está libre{" "}
              {today ? "todo el día" : "ese día"}.
            </p>
          ))}
          {board.away.map((c) => (
            <p key={c.id}>
              <b className="font-semibold text-foreground">{c.name}</b> no viene{" "}
              {today ? "hoy" : "ese día"}.
            </p>
          ))}
        </div>
      ) : null}
      {board.columns.length ? (
        <p className="px-2 pt-1 text-xs text-muted-foreground">
          Toca a un repartidor para ver solo lo suyo.
        </p>
      ) : null}
    </div>
  )
}
