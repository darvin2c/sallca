import { Button, cn, Tabs, TabsList, TabsTrigger } from "@shared/ui"
import {
  DetailDrawer,
  ErrorState,
  FILTER_TONE_COLORS,
  HeaderUtilitiesProvider,
  LoadingState,
  PageNotice,
  ScheduleDropProvider,
  type ScheduleDropTarget,
  ScheduleStepArrow,
  SearchInput,
  SideDockProvider,
  SideDockSlot,
  useHeaderUtilities,
  useMediaQuery,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { CalendarClock, UserRound } from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { useLiveCouriers } from "./couriers-live"
import { CardContext } from "./dispatch-card"
import { BOARD_HEIGHT } from "./dispatch-columns"
import { CouriersBoard } from "./dispatch-couriers"
import { DispatchFilters } from "./dispatch-filters"
import { MapBoard } from "./dispatch-map-board"
import { StagesBoard } from "./dispatch-stages"
import { WeekBoard } from "./dispatch-week"
import { api } from "./lib/api"
import {
  addDays,
  type DayShow,
  type Delivery,
  DISPATCH_KEY,
  type DispatchBoard,
  dayButton,
  dispatchSearch,
  FILTER_KEYS,
  mondayOf,
  onceEach,
  progressOf,
  weekRange,
} from "./lib/dispatch"
import { DraftGuard } from "./lib/draft-guard"
import { fillHeight } from "./lib/fill-height"
import { HOME_KEY, isCard, longDay, type StoreHome } from "./lib/home"
import { type OrderStep, PATH, STEP } from "./lib/order-steps"
import { dayName, storeToday } from "./lib/orders"
import { money } from "./lib/store"
import { ActionSlot, ActionSlotProvider, DRAWER_PAIR } from "./order/action-slot"
import {
  destinationText,
  OrderDrawerHost,
  useOrderDrawer,
  useOrderDrawerBeside,
  useOrderDrawerInPage,
} from "./order/drawer"
import { ToDoCards } from "./orders"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Entregas (prototipo r5 aprobado; lienzo de Entregas y ADR 0245 y 0259): qué sale cada día, en qué
 * etapa va y quién lo lleva.
 *
 * - Arriba, el día (o la semana) con sus flechas, «Día | Semana», el buscador y un solo «Filtros»;
 *   en el día, también cómo mirarlo: «Mapa · Etapas · Repartidores». Debajo, la barra de lo
 *   entregado. Todo queda en la dirección (`dispatchSearch`), también el pedido abierto: «Volver a
 *   Entregas» desde la Bandeja la deja igual.
 * - Cada pedido aparece una sola vez por vista; si algo te toca, en «Te toca en entregas».
 * - Tocar una entrega o su botón abre el cajón común del pedido con lo que toca; en escritorio grande,
 *   pegado a la izquierda, y las columnas se corren sin apretarse.
 * - Arrastrar a otra persona (en «Repartidores») o a otro día (en la semana) no mueve nada: abre el
 *   cajón con «Cambiar el día» ya lleno. Siempre está también «Cambiar el día» del cajón.
 * - Lo que toca, lo que falta, los conteos y el paso vienen del servidor; la pantalla no los calcula.
 */

/** El tablero de un día o de su semana, con los filtros de la dirección. */
function useBoard(day: string, view: "day" | "week", filters: Record<string, string>) {
  const { store } = useStoreContext()
  const query = new URLSearchParams({ day, view, ...filters }).toString()
  return useQuery({
    queryKey: [...DISPATCH_KEY(store.id), query],
    queryFn: () => api<DispatchBoard>(`/api/stores/${store.id}/dispatch?${query}`),
    // Cada acción lo invalida; además se pone al día cada minuto, y conserva lo de antes mientras
    // llega lo nuevo (al cambiar un filtro no parpadea).
    staleTime: 30_000,
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
}

/** Nadie en la calle (la misma lista siempre: el mapa no se vuelve a dibujar por eso). */
const NOBODY: LiveCourier[] = []

const SHOWS: { value: DayShow; label: string }[] = [
  { value: "map", label: "Mapa" },
  { value: "stages", label: "Etapas" },
  { value: "couriers", label: "Repartidores" },
]

/** El orden de los tramos de la barra: lo entregado primero, después el camino hacia atrás. */
const BAR_STEPS: OrderStep[] = [
  "delivered",
  "picked_up",
  "on_the_way",
  "returning",
  "to_ship",
  "to_pick_up",
  "not_delivered",
  "at_store",
  ...PATH.filter((s) => !["delivered", "on_the_way", "to_ship"].includes(s)).reverse(),
]

export function DispatchPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const drawer = useOrderDrawer()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = dispatchSearch(raw)
  // Columnas una al lado de la otra; en el celular, una a la vez.
  const wide = useMediaQuery("(min-width: 768px)")
  // En escritorio grande el pedido se abre pegado a la izquierda, dentro de la pantalla.
  const desk = useMediaQuery("(min-width: 1280px)")
  const localToday = storeToday(store.timeZone)
  const day = search.day ?? localToday
  const week = search.view === "week"
  const show: DayShow = (search.show as DayShow | undefined) ?? "stages"
  const filters = Object.fromEntries(
    FILTER_KEYS.filter((key) => search[key]).map((key) => [key, search[key] as string]),
  )
  const monday = mondayOf(day)
  const board = useBoard(week ? monday : day, week ? "week" : "day", filters)
  const data = board.data
  const today = data?.today ?? localToday
  const isToday = day === today
  const openOrder = typeof raw.order === "string" ? raw.order : null
  // Dónde va cada repartidor: solo hoy, que es cuando lo comparte.
  const liveQuery = useLiveCouriers(store.id, !week && isToday)
  const live = (!week && isToday && liveQuery.data) || NOBODY
  const deliveries = useMemo(
    () => (data ? (week ? onceEach(data.deliveries) : data.deliveries) : []),
    [data, week],
  )
  useOrderDrawerBeside(wide && !week)
  useOrderDrawerInPage(desk && !week && Boolean(data))
  // La entrega que se tocó en el mapa: la lista baja hasta ella y la marca.
  const [marked, setMarked] = useState<string | null>(null)
  const [heard, setHeard] = useState("")
  // «Te toca · N» del encabezado: el mismo de Pedidos, con lo que le toca a quien mira en toda la
  // tienda (la lista de la Bandeja, del servidor), y sus tarjetas en el mismo cajón.
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    refetchInterval: 60_000,
  })
  const myTurn = (home.data?.toDo ?? []).filter(isCard)
  const [teToca, setTeToca] = useState(false)
  const outerUtilities = useHeaderUtilities()
  const teTocaButton = myTurn.length
    ? {
        label: `Te toca · ${myTurn.length}`,
        icon: <UserRound aria-hidden />,
        onClick: () => setTeToca(true),
      }
    : undefined

  const setSearch = (patch: Record<string, string | undefined>) =>
    void navigate({
      to: ".",
      replace: true,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        // Lo de antes («Por repartidor», «En la calle», el centro) ya lo dice `show`.
        delete next.sort
        delete next.center
        if (next.view === "street") delete next.view
        for (const [key, value] of Object.entries(patch))
          if (value === undefined || value === "") delete next[key]
          else next[key] = value
        return next
      },
    } as Parameters<typeof navigate>[0])
  const goDay = (next: string) => setSearch({ day: next === today ? undefined : next })
  // Las teclas 1, 2 y 3 pasan a «Mapa», «Etapas» y «Repartidores» del día (como el prototipo), salvo
  // al escribir, con una tecla de comando o con una ventana encima.
  const showKey = useRef(setSearch)
  showKey.current = setSearch
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const index = ["1", "2", "3"].indexOf(event.key)
      if (index < 0 || event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey)
        return
      const el = event.target as HTMLElement | null
      if (el?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']"))
        return
      if (document.querySelector("[role='dialog'][aria-modal='true'], [role='alertdialog']")) return
      const value = SHOWS[index]?.value
      if (!value) return
      showKey.current({ view: undefined, show: value === "stages" ? undefined : value })
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const describe = (target: ScheduleDropTarget) =>
    [
      target.date ? dayName(target.date, today) : null,
      target.resourceId === null
        ? "sin repartidor"
        : target.resourceId
          ? (data?.couriers.find((c) => c.id === target.resourceId)?.name ?? "otro repartidor")
          : null,
    ]
      .filter(Boolean)
      .join(", ")
  // Soltar no mueve nada: abre el cajón del pedido con «Cambiar el día» ya lleno. Soltarla donde ya
  // estaba no es pasarla: no abre nada.
  const onDrop = (itemId: string, target: ScheduleDropTarget) => {
    const [orderId, from] = itemId.split("/")
    const d = data?.deliveries.find((x) => x.id === orderId && x.day === from)
    const same =
      d &&
      (target.date === undefined || target.date === d.day) &&
      (target.resourceId === undefined || target.resourceId === d.courierId)
    if (orderId && !same)
      drawer.open(orderId, "reschedule", { destination: destinationText(target) })
  }
  const _m = (cents: number) => money(cents, store.currency)
  const can = (permission: string) => store.permissions.includes(permission)
  // Tocar una parada en el mapa: la lista baja hasta ella (sin animación si la persona la quitó) y
  // la marca; el lector lo oye. `open`: además la abre, con lo que toca.
  const onStopNow = (d: Delivery, open: boolean) => {
    setMarked(d.id)
    setHeard(open ? "" : `${d.number}, ${d.customerName}: marcada en Pedidos`)
    requestAnimationFrame(() =>
      document.querySelector(`[data-delivery="${CSS.escape(d.id)}"]`)?.scrollIntoView({
        block: "nearest",
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
      }),
    )
    if (open) drawer.open(d.id)
  }
  // Al llegar con `?order=` («Ver en Entregas» de la Bandeja): la tarjeta queda marcada y su
  // columna baja hasta ella, en la vista que se abra. Una vez por pedido y vista, cuando ya está.
  const reached = useRef("")
  useEffect(() => {
    const key = `${openOrder}/${show}/${week}`
    if (!openOrder || reached.current === key || !deliveries.some((d) => d.id === openOrder)) return
    reached.current = key
    setMarked(openOrder)
    // Dos cuadros: la sección del mapa que la tiene se abre al marcarla.
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        document.querySelector(`[data-delivery="${CSS.escape(openOrder)}"]`)?.scrollIntoView({
          block: "nearest",
          inline: "nearest",
          behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        }),
      ),
    )
  }, [openOrder, show, week, deliveries])
  // Las mismas funciones en cada vuelta: el mapa no vuelve a poner sus puntos por cada render.
  const latest = useRef({ stop: onStopNow, courier: (id: string) => setSearch({ courier: id }) })
  latest.current = { stop: onStopNow, courier: (id: string) => setSearch({ courier: id }) }
  const onStop = useCallback((d: Delivery, open: boolean) => latest.current.stop(d, open), [])
  const onCourier = useCallback((id: string) => latest.current.courier(id), [])

  const progress = data ? progressOf(data.steps) : null
  const packCount = data?.stages.pack ?? 0
  const when = week ? "esta semana" : isToday ? "hoy" : dayName(day, today)
  // El día ya lo cuenta su barra («15 de 38 entregadas»): el título solo lo dice en la semana.
  const subtitle =
    progress && week
      ? `${progress.total} ${progress.total === 1 ? "entrega" : "entregas"} ${when} · ${progress.delivered} ${progress.delivered === 1 ? "entregada" : "entregadas"}`
      : null
  const holiday = !week ? (data?.days.find((d) => d.day === day)?.holiday ?? null) : null
  const goingNow = useMemo(
    () => new Set(live.map((r) => r.stops[0]?.code).filter(Boolean) as string[]),
    [live],
  )

  const viewTabs = !week ? (
    <Tabs
      value={show}
      onValueChange={(v) => setSearch({ show: v === "stages" ? undefined : String(v) })}
      className={cn(!wide && "w-full")}
    >
      <TabsList
        aria-label="Cómo ver el día"
        className={cn("group-data-horizontal/tabs:h-11", !wide && "w-full")}
      >
        {SHOWS.map((s, i) => (
          <TabsTrigger
            key={s.value}
            value={s.value}
            title={wide ? `Tecla ${i + 1}` : undefined}
            className="min-h-9 px-4 touch:min-h-11"
          >
            {s.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  ) : null

  // El pedido abierto al lado (escritorio grande, en el día): caben tres columnas enteras.
  const split = desk && !week && Boolean(openOrder)
  const rangeTabs = (
    <Tabs
      value={week ? "week" : "day"}
      onValueChange={(v) => setSearch({ view: v === "week" ? "week" : undefined })}
    >
      <TabsList
        aria-label="Día o semana"
        className={cn(
          wide ? "ml-1 group-data-horizontal/tabs:h-9" : "group-data-horizontal/tabs:h-11",
        )}
      >
        <TabsTrigger value="day" className="min-h-7 px-2.5 touch:min-h-11">
          Día
        </TabsTrigger>
        <TabsTrigger value="week" className="min-h-7 px-2.5 touch:min-h-11">
          Semana
        </TabsTrigger>
      </TabsList>
    </Tabs>
  )
  let content = null
  if (data && week)
    content = (
      <WeekBoard
        data={{ ...data, deliveries }}
        monday={monday}
        wide={wide}
        onDay={(d) => setSearch({ day: d === today ? undefined : d, view: undefined })}
      />
    )
  else if (data && show === "map")
    content = (
      <MapBoard
        data={data}
        day={day}
        live={live}
        wide={wide}
        marked={marked}
        onStop={onStop}
        onCourier={onCourier}
        orderSlot={desk}
      />
    )
  else if (data && show === "couriers")
    content = <CouriersBoard data={data} day={day} live={live} wide={wide} split={split} />
  else if (data)
    content = <StagesBoard deliveries={deliveries} counts={data.stages} wide={wide} split={split} />

  return (
    <ScheduleDropProvider
      onDrop={onDrop}
      describe={describe}
      hint={week ? "Suéltala en otro día." : "Suéltala en otro repartidor."}
    >
      <CardContext.Provider value={{ openOrder, marked, goingNow, today }}>
        <div className="flex min-w-0 flex-col gap-3">
          {/* En el celular, «Te toca · N» va en la fila del título, entre el título y el ⋯ (el
              prototipo), sin subtítulo; en una ventana ancha, como en toda la tienda. */}
          <HeaderUtilitiesProvider
            value={{
              ...outerUtilities,
              utilities:
                !wide && teTocaButton ? (
                  <>
                    <Button
                      variant="secondary"
                      className="h-11 shrink-0 rounded-full px-3.5"
                      onClick={teTocaButton.onClick}
                    >
                      {teTocaButton.icon}
                      {teTocaButton.label}
                    </Button>
                    {outerUtilities?.utilities}
                  </>
                ) : (
                  outerUtilities?.utilities
                ),
            }}
          >
            <StoreHeader
              title="Entregas"
              subtitle={wide ? subtitle : undefined}
              secondary={wide ? teTocaButton : undefined}
              menu={[
                ...(can("settings")
                  ? [
                      {
                        label: "Feriados y franjas",
                        icon: <CalendarClock aria-hidden />,
                        onSelect: () =>
                          void navigate({
                            to: "/s/$id/settings/delivery",
                            params: { id: store.id },
                          }),
                      },
                    ]
                  : []),
                ...(can("team.manage")
                  ? [
                      {
                        label: "Cupo de cada repartidor",
                        icon: <UserRound aria-hidden />,
                        onSelect: () =>
                          void navigate({ to: "/s/$id/settings/team", params: { id: store.id } }),
                      },
                    ]
                  : []),
              ]}
            />
          </HeaderUtilitiesProvider>
          <div className="flex flex-wrap items-center gap-2">
            <div className={cn("flex items-center gap-2", !wide && "w-full")}>
              {/* El día con sus flechas y, en una ventana ancha, «Día | Semana» en la misma caja. */}
              <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-xl border bg-card pr-1">
                <ScheduleStepArrow
                  direction={-1}
                  label={week ? "Semana anterior" : "Día anterior"}
                  onStep={() => goDay(addDays(day, week ? -7 : -1))}
                  className={wide ? "size-9 rounded-lg touch:size-11" : undefined}
                />
                <span
                  className="min-w-0 flex-1 truncate px-1 text-center text-sm font-semibold sm:min-w-32"
                  aria-live="polite"
                >
                  {week ? weekRange(monday) : dayButton(day, today)}
                </span>
                <ScheduleStepArrow
                  direction={1}
                  label={week ? "Semana siguiente" : "Día siguiente"}
                  onStep={() => goDay(addDays(day, week ? 7 : 1))}
                  className={wide ? "size-9 rounded-lg touch:size-11" : undefined}
                />
                {wide ? rangeTabs : null}
              </div>
              {wide ? null : rangeTabs}
            </div>
            {(week ? monday !== mondayOf(today) : !isToday) ? (
              <Button variant="ghost" className="h-9 touch:h-11" onClick={() => goDay(today)}>
                {week ? "Esta semana" : "Hoy"}
              </Button>
            ) : null}
            <div className={cn("flex items-center gap-2", !wide && "w-full")}>
              <SearchInput
                label="Buscar en despachos"
                placeholder="Buscar clienta o pedido"
                isFetching={board.isFetching && !board.isPending}
                className={cn(wide ? "w-60 min-w-0" : "min-w-0 flex-1")}
              />
              <DispatchFilters
                data={data}
                values={search}
                shown={data ? deliveries.length : undefined}
                onChange={setSearch}
              />
            </div>
            {viewTabs && wide ? <div className="ml-auto">{viewTabs}</div> : null}
          </div>
          {progress ? (
            <Progress
              steps={data?.steps ?? {}}
              total={progress.total}
              delivered={progress.delivered}
              week={week}
              legend={[
                { label: "En camino", n: progress.onTheWay, dot: FILTER_TONE_COLORS.soft.dot },
                {
                  label: "Vuelven",
                  n: progress.returning,
                  dot: FILTER_TONE_COLORS.destructive.dot,
                },
                { label: "Por empacar", n: packCount, dot: "bg-primary" },
              ]}
              wide={wide}
            />
          ) : null}
          {viewTabs && !wide ? viewTabs : null}
          {board.isError ? (
            <ErrorState error={board.error} onRetry={() => void board.refetch()} />
          ) : null}
          {board.isPending ? <LoadingState message="Cargando las entregas…" /> : null}
          {holiday ? (
            <PageNotice tone="aviso" label="Feriado">
              {longDay(day)}: {holiday}. La tienda no reparte y Sofi no ofrece este día.
              {deliveries.length ? " Lo que se anotó antes, pásalo a otro día." : ""}
            </PageNotice>
          ) : null}
          {/* Su caja dice a qué altura empieza el tablero, para que llene justo lo que queda. */}
          {content ? (
            <div ref={fillHeight} className="min-w-0">
              {desk && !week ? (
                // El pedido abierto va pegado a la izquierda (su propia columna lateral); lo demás se
                // corre. En «Mapa» va dentro del tablero, a la derecha de «Pedidos» (lienzo `v1`). El
                // cajón lo monta esta pantalla: el del armazón se calla mientras tanto.
                <SideDockProvider draftGuard={DraftGuard}>
                  <ActionSlotProvider>
                    <div className="flex min-w-0 items-start gap-3">
                      {/* Del alto del tablero, no de la ventana: el pie del pedido queda a la vista. */}
                      {show === "map" ? null : (
                        <div
                          className={cn(
                            "hidden shrink-0 has-[aside]:flex",
                            DRAWER_PAIR,
                            BOARD_HEIGHT,
                          )}
                        >
                          {/* [la acción] [el pedido]: dos cajas, cada una con su cierre. */}
                          <ActionSlot />
                          <SideDockSlot />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">{content}</div>
                    </div>
                    <OrderDrawerHost inPage />
                  </ActionSlotProvider>
                </SideDockProvider>
              ) : (
                content
              )}
            </div>
          ) : null}
          <p className="sr-only" role="status">
            {heard}
          </p>
          {teToca ? (
            <DetailDrawer
              open
              dock={false}
              size="lg"
              onClose={() => setTeToca(false)}
              title={`Te toca · ${myTurn.length}`}
              description="Lo que necesita a una persona. Lo demás avanza solo. Cada tarjeta abre su pedido con lo que toca."
            >
              <ToDoCards
                items={myTurn}
                today={home.data?.today ?? today}
                onOpen={(item, action) => {
                  setTeToca(false)
                  drawer.openItem(item, action)
                }}
              />
            </DetailDrawer>
          ) : null}
        </div>
      </CardContext.Provider>
    </ScheduleDropProvider>
  )
}

/** «15 de 38 entregadas», la barra por etapa (del servidor) y la leyenda corta. */
function Progress({
  steps,
  total,
  delivered,
  week,
  legend,
  wide,
}: {
  steps: Partial<Record<OrderStep, number>>
  total: number
  delivered: number
  week: boolean
  legend: { label: string; n: number; dot: string }[]
  wide: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b pb-3">
      <p className="shrink-0 text-sm">
        <b className="text-base font-semibold tabular-nums">
          {delivered} de {total}
        </b>{" "}
        <span className="text-muted-foreground">
          {total === 1 ? "entregada" : "entregadas"}
          {week ? " esta semana" : ""}
        </span>
      </p>
      <span
        aria-hidden
        className="flex h-1.5 min-w-24 flex-1 gap-px overflow-hidden rounded-full bg-muted"
      >
        {total
          ? BAR_STEPS.filter((step) => (steps[step] ?? 0) > 0).map((step) => (
              <span
                key={step}
                style={{ flexGrow: steps[step] ?? 0 }}
                className={cn("h-full", FILTER_TONE_COLORS[STEP[step].tone].dot)}
              />
            ))
          : null}
      </span>
      {wide ? (
        <ul className="flex shrink-0 items-center gap-3 text-xs">
          {legend.map((item) => (
            <li key={item.label} className="flex items-center gap-1.5">
              <span aria-hidden className={cn("size-2 rounded-sm", item.dot)} />
              <span className="text-muted-foreground">{item.label}</span>
              <b className="font-semibold tabular-nums">{item.n}</b>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
