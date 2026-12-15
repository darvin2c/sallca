import { Badge, Button, cn, ScrollArea } from "@shared/ui"
import { LoadingState, PersonAvatar, personFirstName, SideDockSlot } from "@shared/ui-patterns"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { ChevronLeft, ChevronRight, MapPin, Package } from "lucide-react"
import {
  type CSSProperties,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { CardContext, NothingHere, StopRow, useDelivery, whoOf } from "./dispatch-card"
import { BOARD_HEIGHT, FoldSection, STAGE_DOT } from "./dispatch-columns"
import { backCount, DoneBar, type LiveState, liveStateOf, SignalLine } from "./dispatch-couriers"
import {
  type CourierColumn,
  courierBoard,
  type Delivery,
  type DispatchBoard,
  type StageColumn,
  stageColumns,
  stepStage,
} from "./lib/dispatch"
import { type OrderStep, STEP } from "./lib/order-steps"
import { ActionSlot, DRAWER_PAIR } from "./order/action-slot"
import { useStoreContext } from "./stores"

const DayMap = lazy(() => import("./dispatch-map"))

/** Las secciones abiertas de «Pedidos», en el orden del camino: cada paso con su nombre. */
const OPEN_STEPS: OrderStep[] = [
  "on_the_way",
  "returning",
  "to_ship",
  "to_pick_up",
  "not_delivered",
  "at_store",
]

/**
 * «Mapa» (lienzo de Despachos, `v1`): el panel «Pedidos» a la izquierda, el pedido abierto a su
 * derecha, el mapa al centro y el panel «Repartidores» a la derecha. Cada panel se minimiza a una
 * píldora sobre el mapa («Pedidos · 38 › », «‹ Repartidores · 3»). Al abrir un pedido,
 * «Repartidores» se minimiza solo para que el mapa tenga ancho (se puede volver a abrir), y el mapa
 * se vuelve a encuadrar en lo que queda. Tocar un punto abre «Pedidos» si estaba minimizado, abre su
 * sección, baja hasta su fila y la marca. Tocar a un repartidor deja en «Pedidos» su ruta numerada,
 * con «Ver todas» para volver (tocarlo otra vez también), y en el mapa lo suyo resalta. En el
 * celular (`mMap`) el mapa llena la pantalla y abajo van «Pedidos · N» hacia Etapas y una pastilla
 * por repartidor hacia Repartidores.
 */
export function MapBoard({
  data,
  day,
  live,
  wide,
  marked,
  onStop,
  orderSlot = false,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  wide: boolean
  marked: string | null
  onStop: (d: Delivery, open: boolean) => void
  /** Ya no se usa: la ruta de un repartidor es de este tablero (no se va a la dirección). */
  onCourier?: (courierId: string) => void
  /** El pedido abierto se monta aquí, a la derecha de «Pedidos» (escritorio grande). */
  orderSlot?: boolean
}) {
  const [ordersOpen, setOrdersOpen] = useState(true)
  const [couriersOpen, setCouriersOpen] = useState(true)
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const openOrder = typeof search.order === "string" ? search.order : null
  // Con un pedido abierto, «Repartidores» se minimiza; abrirlo otra vez lo deja abierto mientras
  // siga ese pedido (`peek`, como `dockMin` del lienzo).
  const [peek, setPeek] = useState<string | null>(null)
  const couriersShown = couriersOpen && (!openOrder || !wide || peek === openOrder)
  // «Pedidos» sigue a la vista al abrir un pedido (el pedido se abre a su lado: nada salta ni se
  // vuelve a armar) si al lado del pedido todavía queda mapa. Se recoge cuando no queda (una pantalla
  // de 1366 o menos) o cuando se abre también una acción; su píldora lo vuelve a abrir.
  const [ordersPeek, setOrdersPeek] = useState<string | null>(null)
  const openRef = useRef(openOrder)
  openRef.current = openOrder
  const openAction = typeof search.action === "string" ? search.action : null
  const [area, setArea] = useState<HTMLDivElement | null>(null)
  const roomy = useWidth(area) >= PEDIDOS_AND_ORDER_FIT
  const ordersShown =
    ordersOpen && (!openOrder || (roomy && !openAction) || !wide || ordersPeek === openOrder)
  // La ruta elegida: la de aquí o, si llegó con `?courier=` (Filtros), la de la dirección.
  const [picked, setPicked] = useState<string | null>(null)
  const inUrl = search.courier
  const urlCourier = typeof inUrl === "string" && inUrl !== "none" ? inUrl : null
  const route = picked ?? urlCourier
  const clearUrl = useCallback(() => {
    if (!urlCourier) return
    void navigate({
      to: ".",
      replace: true,
      search: (previous: Record<string, unknown>) => {
        const { courier: _courier, ...rest } = previous
        return rest
      },
    } as Parameters<typeof navigate>[0])
  }, [navigate, urlCourier])
  // Tocar al mismo repartidor otra vez (o «Ver todas») vuelve a todas.
  const onCourier = useCallback(
    (id: string) => {
      clearUrl()
      setPicked(route === id ? null : id)
    },
    [clearUrl, route],
  )
  const showAll = useCallback(() => {
    clearUrl()
    setPicked(null)
  }, [clearUrl])
  const all = data.deliveries
  const deliveries = useMemo(
    () => (route ? all.filter((d) => d.courierId === route) : all),
    [all, route],
  )
  // La parada marcada está en lo que se ve (si no, se vuelve a todas antes de bajar hasta ella).
  const visible = !marked || !route || deliveries.some((d) => d.id === marked)
  const seen = useRef(showAll)
  seen.current = showAll
  const asked = useRef<string | null>(null)
  // Un punto del mapa: abre «Pedidos», deja ver esa parada (fuera de la ruta, vuelve a todas) y baja hasta su fila.
  useEffect(() => {
    if (!marked) return
    setOrdersOpen(true)
    // Con un pedido abierto, el punto de OTRA entrega abre «Pedidos» igual (para ver su fila); el
    // pedido que se acaba de abrir no la vuelve a abrir.
    if (marked !== openRef.current) setOrdersPeek(openRef.current)
    // Solo al marcarla: elegir después a otro repartidor no la vuelve a pedir.
    const fresh = asked.current !== marked
    asked.current = marked
    if (!visible && fresh) {
      seen.current()
      return
    }
    // La sección y el panel se abren antes de bajar; la sección tarda en crecer, así que se baja
    // otra vez cuando ya tiene su alto.
    const go = (smooth: boolean) =>
      // Al centro de la lista: la fila marcada se ve entera, no pegada al borde.
      document.querySelector(`[data-delivery="${CSS.escape(marked)}"]`)?.scrollIntoView({
        block: "center",
        behavior:
          smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto",
      })
    const frame = requestAnimationFrame(() => go(true))
    const later = setTimeout(() => go(false), 350)
    return () => {
      cancelAnimationFrame(frame)
      clearTimeout(later)
    }
  }, [marked, visible])
  // Al elegir a un repartidor (o volver a todas), «Pedidos» sube al inicio: su «Ruta de…» a la vista.
  const ordersViewport = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: sube solo cuando cambia la ruta
  useLayoutEffect(() => {
    ordersViewport.current?.scrollTo({ top: 0 })
  }, [route])
  const board = useMemo(() => courierBoard(all, data.couriers, day), [all, data.couriers, day])
  const routeColumn = route ? board.columns.find((c) => c.courier.id === route) : undefined
  const columns = stageColumns(deliveries)
  const allColumns = useMemo(() => stageColumns(all), [all])
  // Cuántas hay y cuántas tienen punto: del servidor, que las cuenta todas aunque la lista venga cortada.
  const { withPoint } = data
  const total = Object.values(data.stages).reduce((sum, n) => sum + n, 0)
  const layout = wide ? `${ordersShown}/${couriersShown}/${openOrder ?? ""}` : "phone"
  // Los paneles flotan sobre el mapa como cajones, sin franja de fondo: el mapa se sigue viendo
  // alrededor y encuadra los puntos en lo que queda libre entre ellos.
  const [leftSide, setLeftSide] = useState<HTMLDivElement | null>(null)
  const [rightSide, setRightSide] = useState<HTMLDivElement | null>(null)
  const coverLeft = useCoverWidth(leftSide, "left")
  const coverRight = useCoverWidth(rightSide, "right")
  const cover = useMemo(() => ({ left: coverLeft, right: coverRight }), [coverLeft, coverRight])
  const map = (
    <Suspense fallback={<LoadingState message="Abriendo el mapa" />}>
      <DayMap
        deliveries={all}
        live={live}
        marked={marked}
        onStop={onStop}
        onCourier={onCourier}
        focus={route}
        compact={!wide}
        layout={layout}
        cover={cover}
      />
    </Suspense>
  )
  const strip =
    total && withPoint < total ? (
      <p className="flex items-start gap-2 border-b px-3 py-2 text-xs text-muted-foreground">
        <MapPin aria-hidden className="mt-px size-3.5 shrink-0 text-primary" />
        {wide ? (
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
        ) : (
          <span>
            <b className="font-semibold text-foreground">
              {withPoint} de {total}
            </b>{" "}
            {withPoint === 1 ? "tiene" : "tienen"} punto en el mapa
          </span>
        )}
      </p>
    ) : null
  if (!wide)
    return (
      <PhoneMap
        data={data}
        day={day}
        live={live}
        columns={allColumns}
        total={total}
        strip={strip}
        map={map}
      />
    )
  const orders = routeColumn ? (
    <RouteList column={routeColumn} live={live} today={day === data.today} onAll={showAll} />
  ) : (
    <OrdersList columns={columns} marked={marked} />
  )
  const couriers = (
    <CouriersList data={data} day={day} live={live} route={route} onCourier={onCourier} />
  )
  return (
    <div className={cn("flex flex-col overflow-hidden rounded-2xl border", BOARD_HEIGHT)}>
      {strip}
      {/* El mapa ocupa todo; los paneles flotan encima como cajones (lienzo `v1`): a la izquierda
          Pedidos | la acción | el pedido, a la derecha Repartidores. Entre ellos y alrededor se ve el
          mapa y se puede tocar; el mapa encuadra los puntos en lo que queda libre. */}
      <div ref={setArea} className="relative isolate min-h-0 flex-1">
        {map}
        <div
          ref={setLeftSide}
          className={cn(
            "pointer-events-none absolute inset-y-0 left-0 z-20 flex",
            FLOATING,
            DRAWER_PAIR,
          )}
        >
          {ordersShown ? (
            <aside aria-label="Pedidos" className="flex w-[26rem] shrink-0 flex-col">
              <PanelHead
                title={`Pedidos · ${deliveries.length}`}
                side="left"
                onMinimize={() => setOrdersOpen(false)}
              />
              <ScrollArea viewportRef={ordersViewport} className="min-h-0 flex-1">
                <div className="p-2">{orders}</div>
              </ScrollArea>
            </aside>
          ) : null}
          {orderSlot ? (
            <>
              <ActionSlot />
              <SideDockSlot />
            </>
          ) : null}
        </div>
        <div
          ref={setRightSide}
          className={cn("pointer-events-none absolute inset-y-0 right-0 z-20 flex", FLOATING)}
        >
          {couriersShown ? (
            <aside aria-label="Repartidores" className="flex w-[19rem] shrink-0 flex-col">
              <PanelHead
                title="Repartidores"
                extra={day === data.today ? `${live.length} en ruta` : undefined}
                side="right"
                onMinimize={() => {
                  setCouriersOpen(false)
                  setPeek(null)
                }}
              />
              <ScrollArea className="min-h-0 flex-1">
                <div className="p-2">{couriers}</div>
              </ScrollArea>
            </aside>
          ) : null}
        </div>
        {/* Las pastillas de lo minimizado, arriba, en lo que queda libre del mapa: si no caben en
            una fila, bajan a otra (nunca una encima de la otra). */}
        <div
          className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-wrap items-start justify-between gap-2 p-2 [&>*]:pointer-events-auto"
          style={{ left: cover.left, right: cover.right }}
        >
          {ordersShown ? (
            <span />
          ) : (
            <Pill
              className="static pr-2"
              label={`Abrir el panel Pedidos: ${deliveries.length}`}
              onOpen={() => {
                setOrdersOpen(true)
                setOrdersPeek(openOrder)
              }}
            >
              <b className="font-semibold tabular-nums">Pedidos · {deliveries.length}</b>
              <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
            </Pill>
          )}
          {couriersShown ? null : (
            <Pill
              className="static ml-auto pl-2"
              label="Abrir el panel Repartidores"
              onOpen={() => {
                setCouriersOpen(true)
                setPeek(openOrder)
              }}
            >
              <ChevronLeft aria-hidden className="size-4 text-muted-foreground" />
              <CouriersPill data={data} day={day} live={live} />
            </Pill>
          )}
        </div>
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

/** Un panel minimizado: una píldora sobre el mapa que lo vuelve a abrir. */
function Pill({
  className,
  style,
  label,
  onOpen,
  children,
}: {
  className: string
  style?: CSSProperties
  label: string
  onOpen: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={label}
      style={style}
      className={cn(
        "absolute top-3 z-10 flex min-h-10 items-center gap-2 rounded-full border bg-card px-3 text-sm shadow-md outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11",
        className,
      )}
    >
      {children}
    </button>
  )
}

/** Las dos cifras de «Pedidos»: lo que te toca (rojo si algo no se entregó) y lo que falta empacar. */
/** «6 te tocan»: con su nombre, no un número suelto (lo por empacar ya está en la barra de arriba). */
function Counts({ columns }: { columns: StageColumn[] }) {
  const todo = columns[0]?.deliveries ?? []
  if (!todo.length) return null
  const missed = todo.some((d) => d.missed && !d.missed.resolved)
  return (
    <Badge
      aria-hidden
      variant={missed ? "destructive" : "warning"}
      className="h-5.5 rounded-full font-semibold tabular-nums"
    >
      {todo.length} {todo.length === 1 ? "te toca" : "te tocan"}
    </Badge>
  )
}

/** Un repartidor en una píldora: sus iniciales con su punto de estado (en la calle, sin señal). */
function CourierInitials({ name, state }: { name: string; state: LiveState }) {
  return (
    <span className="relative shrink-0">
      <PersonAvatar name={name} decorative className="size-6.5 text-[11px]" />
      {state.signal ? (
        <span
          aria-hidden
          className={cn(
            "absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-card",
            state.signal.tone === "success" ? "bg-success" : "bg-warning",
          )}
        />
      ) : null}
    </span>
  )
}

/** La píldora de «Repartidores»: cuántos y sus iniciales con su punto de estado, sin pisarse. */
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
      <span className="flex gap-1">
        {board.columns.map((column) => (
          <CourierInitials
            key={column.courier.id}
            name={column.courier.name}
            state={liveStateOf(
              column,
              live.find((r) => r.id === column.courier.id),
              today,
              store.timeZone,
              store.country,
            )}
          />
        ))}
      </span>
    </>
  )
}

/** Lo entregado en una línea (`lineas` del lienzo): número, clienta y quién la entregó. */
function DoneLines({ list }: { list: Delivery[] }) {
  return (
    <ul className="flex flex-col">
      {list.map((d) => (
        <DoneLine key={`${d.id}/${d.day}`} d={d} />
      ))}
    </ul>
  )
}

function DoneLine({ d }: { d: Delivery }) {
  const scope = useContext(CardContext)
  const { open } = useDelivery(d)
  const selected = scope.openOrder === d.id || scope.marked === d.id
  const who = d.step === "picked_up" ? "La recogió en la tienda" : whoOf(d)
  return (
    <li
      data-delivery={d.id}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "relative flex min-h-9 items-center gap-2 rounded-lg border-b px-2 text-sm hover:bg-muted/50 has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring touch:min-h-11",
        selected && "bg-primary-soft ring-1 ring-primary",
      )}
    >
      <button
        type="button"
        onClick={open}
        aria-current={selected ? "true" : undefined}
        aria-label={`Abrir: ${d.customerName}, pedido ${d.number}. ${STEP[d.step].label}. ${who}`}
        className="min-w-0 truncate text-left font-semibold outline-none after:absolute after:inset-0 after:content-['']"
      >
        {d.number} · {d.customerName}
      </button>
      <span className="ml-auto shrink-0 text-xs text-muted-foreground">{who}</span>
    </li>
  )
}

/** Un título de sección abierta: «En camino 3». */
function SectionTitle({ title, n }: { title: string; n: number }) {
  return (
    <h3 className="px-2 pt-3 pb-1 text-sm font-semibold">
      {title} <span className="font-normal text-muted-foreground tabular-nums">{n}</span>
    </h3>
  )
}

/**
 * La lista del panel «Pedidos» (`listV1` del lienzo): lo que te toca, «Por empacar» plegada, cada
 * paso del camino abierto con sus filas («En camino», «Por salir», «Por recoger»…) y «Entregadas»
 * plegada, en una línea. Lo marcado en el mapa abre su sección.
 */
function OrdersList({ columns, marked }: { columns: StageColumn[]; marked: string | null }) {
  const [todo, pack, ready, out, done] = columns
  // Una plegada abierta a la vez; lo marcado en el mapa abre la suya.
  const [openKey, setOpenKey] = useState<string | null>(null)
  const markedKey = [pack, done].find((c) => c?.deliveries.some((d) => d.id === marked))?.key
  useEffect(() => {
    if (marked && markedKey) setOpenKey(markedKey)
  }, [marked, markedKey])
  if (!todo || !pack || !ready || !out || !done) return null
  if (columns.every((c) => c.deliveries.length === 0))
    return <NothingHere>Sin entregas este día.</NothingHere>
  const onTheRoad = Map.groupBy([...out.deliveries, ...ready.deliveries], (d) => d.step)
  const rows = (list: Delivery[]) => (
    <ul className="flex flex-col">
      {list.map((d) => (
        <StopRow key={`${d.id}/${d.day}`} d={d} />
      ))}
    </ul>
  )
  const fold = (key: string) => ({
    open: openKey === key,
    onOpenChange: (next: boolean) => setOpenKey(next ? key : null),
  })
  return (
    <div className="flex flex-col gap-1">
      {todo.deliveries.length ? (
        <section aria-label={`${todo.title}, ${todo.deliveries.length}`}>
          <SectionTitle title={todo.title} n={todo.deliveries.length} />
          {rows(todo.deliveries)}
        </section>
      ) : null}
      {pack.deliveries.length ? (
        <FoldSection
          {...fold("pack")}
          count={pack.deliveries.length}
          title={pack.title}
          dot={STAGE_DOT.pack}
        >
          {rows(pack.deliveries)}
        </FoldSection>
      ) : null}
      {OPEN_STEPS.map((step) => {
        const list = onTheRoad.get(step)
        if (!list?.length) return null
        return (
          <section key={step} aria-label={`${STEP[step].label}, ${list.length}`}>
            <SectionTitle title={STEP[step].label} n={list.length} />
            {rows(list)}
          </section>
        )
      })}
      {done.deliveries.length ? (
        <FoldSection
          {...fold("done")}
          count={done.deliveries.length}
          title={done.title}
          dot={STAGE_DOT.done}
        >
          <DoneLines list={done.deliveries} />
        </FoldSection>
      ) : null}
    </div>
  )
}

/**
 * Lo que se ve en «Pedidos» al elegir a un repartidor (`listRoute` del lienzo): su avatar con su
 * estado, «Ruta de Kevin Ramos» con cómo va y «Ver todas»; debajo sus paradas numeradas en el orden
 * de su ruta (el del servidor). Con muchas paradas, lo entregado se pliega arriba.
 */
function RouteList({
  column,
  live,
  today,
  onAll,
}: {
  column: CourierColumn
  live: LiveCourier[]
  today: boolean
  onAll: () => void
}) {
  const { store } = useStoreContext()
  const { marked } = useContext(CardContext)
  const c = column.courier
  const state = liveStateOf(
    column,
    live.find((r) => r.id === c.id),
    today,
    store.timeZone,
    store.country,
  )
  const total = column.deliveries.length
  const left = total - column.done
  const back = backCount(column.deliveries)
  const stops = column.deliveries.map((d, i) => ({ d, n: i + 1 }))
  const isDone = (d: Delivery) => stepStage(d.step) === "done" && !d.toDo
  const folded = total > 12 ? stops.filter(({ d }) => isDone(d)) : []
  const shown = stops.filter((s) => !folded.includes(s))
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (marked && folded.some(({ d }) => d.id === marked)) setOpen(true)
  }, [marked, folded])
  return (
    <div className="flex flex-col">
      <div className="flex items-start gap-2.5 border-b px-2 pt-2 pb-3">
        <PersonAvatar
          name={c.name}
          className={cn(
            "size-9 shrink-0",
            state.signal?.tone === "success" &&
              "ring-2 ring-success ring-offset-2 ring-offset-card",
            state.signal?.tone === "warning" &&
              "ring-2 ring-warning ring-offset-2 ring-offset-card",
          )}
        />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h3 className="truncate text-sm font-semibold">Ruta de {c.name}</h3>
          <span className="text-xs text-muted-foreground">
            <b className="font-semibold text-foreground">{state.main}</b> · {column.done} de {total}{" "}
            {total === 1 ? "entregada" : "entregadas"}
            {left ? ` · ${left === 1 ? "queda 1" : `quedan ${left}`}` : ""}
            {back ? (
              <span className="text-destructive">
                {" "}
                · {back} {back === 1 ? "vuelve" : "vuelven"} a la tienda
              </span>
            ) : null}
          </span>
        </span>
        <Button variant="outline" size="sm" className="shrink-0 touch:h-11" onClick={onAll}>
          Ver todas
        </Button>
      </div>
      {folded.length ? (
        <FoldSection
          open={open}
          onOpenChange={setOpen}
          count={folded.length}
          title={`Entregadas · paradas 1 a ${folded.length}`}
          dot={STAGE_DOT.done}
        >
          <DoneLines list={folded.map(({ d }) => d)} />
        </FoldSection>
      ) : null}
      {shown.length ? (
        <ol aria-label={`Paradas de ${c.name}`} className="flex flex-col pt-1">
          {shown.map(({ d, n }) => (
            <li key={`${d.id}/${d.day}`} className="flex items-center gap-1">
              <span
                aria-hidden
                className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums"
              >
                {n}
              </span>
              <ul className="min-w-0 flex-1">
                <StopRow d={d} sub={`Parada ${n} · ${d.slot?.label ?? "sin franja"}`} />
              </ul>
            </li>
          ))}
        </ol>
      ) : (
        <NothingHere>Ya entregó todo lo suyo.</NothingHere>
      )}
    </div>
  )
}

/** La lista del panel «Repartidores»: cada uno con su estado; tocarlo deja en «Pedidos» solo su ruta. */
function CouriersList({
  data,
  day,
  live,
  route,
  onCourier,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  /** El repartidor cuya ruta se ve en «Pedidos». */
  route: string | null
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
          const on = route === c.id
          return (
            <li
              key={c.id}
              className={cn(
                "relative flex items-start gap-2.5 rounded-lg px-2 py-2.5 hover:bg-muted/50",
                on && "bg-primary-soft ring-1 ring-primary hover:bg-primary-soft",
              )}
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
                  aria-pressed={on}
                  aria-label={`Ver solo la ruta de ${c.name}`}
                  // La fila entera es el botón; «Escribirle» queda encima, con su propio enlace.
                  className="truncate text-left text-sm font-semibold outline-none after:absolute after:inset-0 after:rounded-lg hover:underline focus-visible:after:ring-2 focus-visible:after:ring-ring"
                >
                  {c.name}
                </button>
                <span className="truncate text-xs text-muted-foreground">{state.main}</span>
                <span className="relative z-10 w-fit">
                  <SignalLine state={state} />
                </span>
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
      {board.columns.length && !route ? (
        <p className="px-2 pt-1 text-xs text-muted-foreground">
          Toca a un repartidor para ver su ruta en Pedidos.
        </p>
      ) : null}
    </div>
  )
}

/**
 * En el celular (`mMap` del lienzo): el mapa llena lo que queda de la pantalla, sin desplazar la
 * página; abajo «Pedidos · N» con sus cifras lleva a Etapas, y una pastilla por repartidor
 * («Kevin 3/12») lleva a Repartidores, a su columna.
 */
function PhoneMap({
  data,
  day,
  live,
  columns,
  total,
  strip,
  map,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  columns: StageColumn[]
  total: number
  strip: ReactNode
  map: ReactNode
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const board = courierBoard(data.deliveries, data.couriers, day)
  const today = day === data.today
  const box = useRef<HTMLDivElement>(null)
  // Del borde de arriba de la caja al de abajo de la pantalla: la página no se desplaza.
  const [height, setHeight] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let frame = 0
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY
      const fit = Math.floor(window.innerHeight - top - 8)
      el.style.height = `${fit}px`
      // Lo que la página pone debajo (su margen) también cuenta: se descuenta lo que sobra.
      const extra = document.documentElement.scrollHeight - window.innerHeight
      const next = Math.max(360, extra > 0 ? fit - extra : fit)
      el.style.height = `${next}px`
      setHeight(next)
    }
    measure()
    // Lo de arriba puede cambiar después (un aviso que llega, la tira de días): se vuelve a medir.
    const later = () => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(measure)
    }
    const watch = new ResizeObserver(later)
    watch.observe(document.body)
    window.addEventListener("resize", later)
    return () => {
      cancelAnimationFrame(frame)
      watch.disconnect()
      window.removeEventListener("resize", later)
    }
  }, [])
  const show = (next: "couriers" | null, courierName?: string) => {
    void navigate({
      to: ".",
      replace: true,
      search: (previous: Record<string, unknown>) => {
        const { show: _show, ...rest } = previous
        return next ? { ...rest, show: next } : rest
      },
    } as Parameters<typeof navigate>[0])
    if (!courierName) return
    // Repartidores se arma después de cambiar de vista: se busca su columna unos cuadros y se lleva
    // a la vista («2 de 5»).
    let tries = 0
    const reach = () => {
      // Cada columna se nombra con su encabezado (`aria-labelledby`).
      const page = [...document.querySelectorAll<HTMLElement>("[data-page]")].find((p) => {
        const id = p.querySelector("section[aria-labelledby]")?.getAttribute("aria-labelledby")
        return id ? document.getElementById(id)?.textContent?.trim() === courierName : false
      })
      // Solo de lado: la página no baja.
      let strip = page?.parentElement
      while (strip && strip.scrollWidth <= strip.clientWidth) strip = strip.parentElement
      if (page && strip)
        strip.scrollLeft =
          page.offsetLeft - Number.parseFloat(getComputedStyle(page).scrollMarginLeft)
      else if (tries++ < 30) requestAnimationFrame(reach)
    }
    requestAnimationFrame(reach)
  }
  const shown = columns.reduce((sum, c) => sum + c.deliveries.length, 0)
  return (
    <div
      ref={box}
      // Sin transición: la medida lee la altura en el mismo cuadro en que la pone; con una (aunque
      // dure casi nada) lee la de antes y salta entre dos alturas sin parar (la página sube y baja).
      className="flex flex-col gap-2 transition-none"
      style={height ? { height } : { height: "calc(100svh - 22rem)" }}
    >
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border">
        {strip}
        <div className="min-h-0 flex-1">{map}</div>
      </div>
      <button
        type="button"
        onClick={() => show(null)}
        className="flex min-h-13 shrink-0 items-center gap-2.5 rounded-2xl border bg-card px-3.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Pedidos, ${total || shown}: ${columns[0]?.deliveries.length ?? 0} te tocan. Ver en Etapas`}
      >
        <b className="font-semibold tabular-nums">Pedidos · {total || shown}</b>
        <Counts columns={columns} />
        <span className="ml-auto font-semibold text-primary">Ver en Etapas</span>
        <ChevronRight aria-hidden className="size-4 text-primary" />
      </button>
      {board.columns.length ? (
        <ScrollArea horizontal className="shrink-0">
          <div className="flex w-max gap-2 pb-2.5">
            {board.columns.map((column) => {
              const c = column.courier
              const state = liveStateOf(
                column,
                live.find((r) => r.id === c.id),
                today,
                store.timeZone,
                store.country,
              )
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => show("couriers", c.name)}
                  aria-label={`${c.name}: ${column.done} de ${column.deliveries.length} entregadas. Ver en Repartidores`}
                  className="flex min-h-11 items-center gap-2 rounded-full border bg-card pr-3 pl-2 text-sm whitespace-nowrap outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <CourierInitials name={c.name} state={state} />
                  {personFirstName(c.name) ?? c.name}
                  <b className="font-semibold tabular-nums">
                    {column.done}/{column.deliveries.length}
                  </b>
                </button>
              )
            })}
          </div>
        </ScrollArea>
      ) : null}
    </div>
  )
}

/**
 * Cuánto tapan los cajones de un lado del mapa, hasta el borde del más lejano (0 si en ese lado no
 * hay ninguno; la pastilla minimizada no cuenta: es chica y va arriba).
 */
/**
 * Ancho del mapa con el que «Pedidos» y el pedido caben lado a lado y todavía se ve mapa: «Pedidos»
 * (26rem), el pedido (24rem), sus márgenes y unos 260 px de mapa para ver el punto.
 */
const PEDIDOS_AND_ORDER_FIT = 1100

/** El ancho de un elemento, y sigue al cambiar. */
function useWidth(el: HTMLElement | null): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!el) return
    const measure = () => setWidth(Math.round(el.getBoundingClientRect().width))
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [el])
  return width
}

function useCoverWidth(el: HTMLElement | null, side: "left" | "right"): number {
  const [width, setWidth] = useState(0)
  useEffect(() => {
    if (!el) {
      setWidth(0)
      return
    }
    const measure = () => {
      // Los cajones de este lado: directos o dentro de su lugar (`ActionSlot`, `SideDockSlot`).
      const boxes = [...el.querySelectorAll("aside")].filter(
        (a) => a.parentElement === el || a.parentElement?.parentElement === el,
      )
      if (boxes.length === 0) return setWidth(0)
      const box = el.getBoundingClientRect()
      const far = boxes.map((a) => {
        const r = a.getBoundingClientRect()
        return side === "left" ? r.right - box.left : box.right - r.left
      })
      setWidth(Math.round(Math.max(...far)))
    }
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    const added = new MutationObserver(measure)
    added.observe(el, { childList: true, subtree: true })
    return () => {
      watch.disconnect()
      added.disconnect()
    }
  }, [el, side])
  return width
}

/** Los paneles que flotan sobre el mapa: la misma cara del cajón de la app, y solo ellos se tocan. */
const FLOATING =
  "gap-3 p-2 [&>aside]:pointer-events-auto [&>div>aside]:pointer-events-auto [&>aside]:overflow-hidden [&>aside]:rounded-4xl [&>aside]:border [&>aside]:border-popover [&>aside]:bg-popover [&>aside]:text-popover-foreground [&>aside]:shadow-xl dark:[&>aside]:border-border"
