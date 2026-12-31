import { Badge, Button, cn, FieldDescription, useIsMobile } from "@shared/ui"
import {
  DataTable,
  DataTableSkeleton,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FilterBar,
  type FilterDef,
  PersonAvatar,
  TaskCard,
  ViewTabs,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import {
  Banknote,
  CalendarDays,
  Check,
  MessageCircle,
  Plus,
  ReceiptText,
  ScrollText,
  Sparkles,
  Truck,
  UserRound,
} from "lucide-react"
import { useEffect, useId, useMemo, useState } from "react"
import { BookDrawer } from "./agenda-book"
import { APPOINTMENT_WORDS, SELL } from "./lib/action-words"
import { api } from "./lib/api"
import { isServices } from "./lib/appointments"
import { CUSTOMERS_KEY, type CustomerList, channelsText, purchasesText } from "./lib/customers"
import type { CardToDo, OrderToDo, TopicToDo } from "./lib/home"
import { type OrderAction, taskOf } from "./lib/my-turn"
import { STEP } from "./lib/order-steps"
import {
  appointmentParts,
  appointmentText,
  CHARGE_LABELS,
  chargeLabel,
  dayName,
  facetOptions,
  type OrderChannel,
  type OrderFacet,
  type OrderList,
  type OrderRow,
  type OrderView,
  REP_LABELS,
  SERVICE_VIEWS,
  storeToday,
  VIEWS,
  viewsOf,
} from "./lib/orders"
import { caseOpen } from "./lib/return-cases"
import { sectionById, seesSection } from "./lib/settings"
import { money } from "./lib/store"
import { readUrl } from "./lib/url-params"
import { useMediaQuery } from "./order/action-slot"
import { useOrder, useOrderDrawer, useOrderDrawerBeside } from "./order/drawer"
import { CaseBadge, ChargeText, Photo, StepBadge } from "./parts"
import { CajaSheet } from "./sell"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Pedidos (lienzo de Pedidos, tableros 4 y 6; decisiones 3, 11, 14 y 32): la lista de los pedidos
 * por etapa, con sus filtros en la dirección y sin tarjetas de cifras. Lo que necesita a una
 * persona va en «Te toca · N», en el encabezado (en el celular, bajo el título): abre las tarjetas
 * de dos filas y cada una abre el cajón de su pedido; al cerrarlo, vuelve a «Te toca». Tocar una
 * fila abre el pedido al lado de la lista (en el celular, su página); el botón de una fila abre lo
 * que toca, donde se confirma.
 *
 * Las etapas, los filtros y cuántos hay en cada uno los cuenta el servidor (`listOrders`, con las
 * definiciones de `apps/api/src/order-steps.ts` que usa también Entregas). La pantalla no cuenta nada.
 * «Anotar un pedido» es para la venta que llega por otro lado.
 */

export const ORDERS_KEY = (storeId: string) => ["pedidos", storeId]

/** La búsqueda de la lista, para volver a ella como estaba («Volver a Pedidos»). */
let lastListSearch: Record<string, string> = {}
export const ordersListSearch = () => lastListSearch

/** Lo que la lista deja al abrir la página de un pedido: «Volver a Pedidos» es un paso atrás. */
const FROM_LIST = { fromOrdersList: true }
export const cameFromList = (state: unknown) =>
  (state as Partial<typeof FROM_LIST> | undefined)?.fromOrdersList === true

const LIST_KEYS = ["view", "day", "channel", "origin", "courier", "charge", "staff", "q"] as const

/** Lo que la lista lee de la dirección (`validateSearch` de la ruta). */
export function ordersSearch(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of [...LIST_KEYS, "my_turn", "filter"] as const) {
    const value = search[key]
    // Lo que se escribe solo con números («0164» o «164») puede llegar como número.
    if ((typeof value === "string" && value) || typeof value === "number") out[key] = String(value)
  }
  // La lista de antes abría por estado (`?filter=`): las que existen pasan a su etapa.
  const before: Record<string, OrderView> = {
    por_pagar: "to_collect",
    por_confirmar: "to_collect",
    para_entregar: "to_prepare",
    hoy: "to_prepare",
    entregados: "delivered",
    anulados: "cancelled",
  }
  const filter = readUrl("filter", out.filter)
  if (filter && !out.view && before[filter]) out.view = before[filter] as string
  delete out.filter
  if (out.view && ![...VIEWS, ...SERVICE_VIEWS].some((v) => v.value === out.view)) delete out.view
  return out
}

/** «Sandalia de tiras dorado · 38 + 1 más». */
function lineSummary(
  lines: Pick<OrderRow["lines"][number], "productName" | "variantName" | "quantity" | "gift">[],
): string {
  const sold = lines.filter((l) => !l.gift)
  const first = sold[0] ?? lines[0]
  if (!first) return ""
  const text = `${first.productName}${first.variantName === "Única" ? "" : ` ${first.variantName}`}${first.quantity > 1 ? ` × ${first.quantity}` : ""}`
  return sold.length > 1 ? `${text} + ${sold.length - 1} más` : text
}

/** «Vie 28 · 2 a 6 p. m. · Kevin», «Shalom · N.º 77812», «Lo recoge en la tienda». */
export function deliveryText(order: DeliveryFacts, today: string): string {
  return deliveryParts(order, today).filter(Boolean).join(" · ")
}

type DeliveryFacts = Pick<
  OrderRow,
  "deliveryType" | "agency" | "tracking" | "deliverOn" | "slot" | "courierName"
>

/** Lo mismo en dos partes: cuándo (o por qué agencia) y quién la lleva. */
function deliveryParts(order: DeliveryFacts, today: string): [string, string | null] {
  if (order.deliveryType === "ParcelService")
    return [order.agency ?? "Por agencia", order.tracking ? `N.º ${order.tracking}` : null]
  const day = order.deliverOn
    ? dayName(order.deliverOn, today).replace(/^./, (c) => c.toUpperCase())
    : "Sin día"
  if (order.deliveryType === "OnSitePickup") return [day, "lo recoge en la tienda"]
  return [
    [day, order.slot?.label].filter(Boolean).join(" · "),
    order.courierName ?? "sin repartidor",
  ]
}

/**
 * El cobro de la fila: el total y «pagado», «al recibir» o «falta S/ …», del saldo único. En la
 * tabla, debajo del total (`stacked`): la columna queda angosta y las cifras se comparan de corrido.
 */
function Charge({ order, stacked }: { order: OrderRow; stacked?: boolean }) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, order.currency ?? store.currency)
  if (order.step === "cancelled" || order.charge === null)
    return <span className="text-muted-foreground">—</span>
  const [text, tone] =
    order.charge === "paid"
      ? ["pagado", "text-success"]
      : // No suma en «Falta cobrar»: la fila dice por qué.
        order.appointment?.state === "no_show" && order.balance.pendingCents === 0
        ? ["no vino", "text-muted-foreground"]
        : order.charge === "on_delivery" && order.balance.confirmedCents === 0
          ? [isServices(store) ? "al atender" : "al recibir", "text-muted-foreground"]
          : order.balance.dueCents > 0
            ? [`falta ${m(order.balance.dueCents)}`, "text-warning"]
            : [`por confirmar ${m(order.balance.pendingCents)}`, "text-warning"]
  return (
    <span className={cn("whitespace-nowrap tabular-nums", stacked && "flex flex-col")}>
      {m(order.totalCents)}
      {stacked ? null : " "}
      <span className={cn(tone, stacked && "text-xs")}>
        {stacked ? "" : "· "}
        {text}
      </span>
    </span>
  )
}

/**
 * La etapa de la fila: la de su cambio o devolución mientras sigue abierto («Cambio por aprobar»),
 * o el paso del pedido.
 */
function Stage({ order }: { order: OrderRow }) {
  const service = order.kind === "service"
  const kase = order.returnCase
  return kase && caseOpen(kase.state) ? (
    <CaseBadge stage={kase.stage} state={kase.state} />
  ) : (
    <StepBadge step={order.step} service={service} />
  )
}

/** Desde qué ancho el pedido cabe al lado de la lista. */
const BESIDE = "(min-width: 1280px)"

const orderLinkId = (id: string) => `order-${id}`

/**
 * El número y la clienta son el enlace del pedido: con Tab se llega, Enter lo abre donde lo abre la
 * fila (al lado, o su página si no cabe) y se puede abrir en otra pestaña.
 */
function OrderLink({ order }: { order: OrderRow }) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  return (
    <Link
      id={orderLinkId(order.id)}
      to="/s/$id/orders/$orderId"
      params={{ id: store.id, orderId: order.id }}
      state={FROM_LIST as object}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        if (!window.matchMedia(BESIDE).matches) return
        event.preventDefault()
        drawer.open(order.id)
      }}
      className="truncate rounded-sm font-semibold underline-offset-4 outline-none hover:underline focus-visible:underline focus-visible:ring-3 focus-visible:ring-ring/40"
    >
      {order.number} · {order.customerName}
    </Link>
  )
}

/** El botón de lo que toca en una fila: abre el cajón del pedido, nunca actúa solo. */
function TaskButton({ order, row }: { order: OrderRow; row?: boolean }) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const today = storeToday(store.timeZone)
  if (!order.toDo) return null
  const task = taskOf(order.toDo, (c) => money(c, store.currency), today)
  const button = (
    <Button
      size={row ? "default" : "sm"}
      className={cn(
        "shrink-0 whitespace-nowrap touch:min-h-11",
        row ? "min-h-11" : "pointer-fine:h-[30px]",
      )}
      aria-label={`${task.button}: ${order.customerName}, ${isServices(store) ? "venta" : "pedido"} ${order.number}`}
      onClick={(event) => {
        event.stopPropagation()
        if (order.toDo) drawer.openItem(order.toDo, task.action ?? undefined)
      }}
    >
      {task.button}
    </Button>
  )
  if (!row) return button
  return (
    <span className="mt-1 flex items-center gap-2 rounded-lg bg-warning-soft/60 px-2 py-1.5 text-xs font-normal">
      <span className="min-w-0 flex-1 leading-snug">{task.text}</span>
      {button}
    </span>
  )
}

export function OrdersPage() {
  const { store } = useStoreContext()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const drawer = useOrderDrawer()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = ordersSearch(raw)
  const view = (search.view as OrderView | undefined) ?? "open"
  // Una tienda de servicios vende horas: la lista se llama «Ventas» y lleva la cita en vez de la entrega.
  const services = isServices(store)
  const noun = salesNoun(services)
  const [adding, setAdding] = useState(false)
  const [booking, setBooking] = useState(false)
  const beside = useMediaQuery(BESIDE)
  useOrderDrawerBeside(beside)
  const query = new URLSearchParams({ view })
  if (services) query.set("kind", "service")
  for (const key of LIST_KEYS)
    if (key !== "view" && search[key]) query.set(key, search[key] as string)
  // Quién atiende: las personas del equipo que atienden (la misma lista de la Agenda).
  const team = useQuery({
    queryKey: ["ventas-quien-atiende", store.id],
    enabled: services,
    staleTime: 300_000,
    queryFn: () =>
      api<{ staff: { userId: string; name: string }[] }>(
        `/api/stores/${store.id}/agenda?day=${storeToday(store.timeZone)}&view=day`,
      ),
  })
  const list = useQuery({
    queryKey: [...ORDERS_KEY(store.id), query.toString()],
    queryFn: () => api<OrderList>(`/api/stores/${store.id}/orders?${query.toString()}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
  // «Volver a Pedidos» desde la página del pedido regresa a la lista como estaba.
  const listKey = query.toString()
  useEffect(() => {
    const { view, ...rest } = Object.fromEntries(new URLSearchParams(listKey))
    const { kind: _kind, ...own } = rest
    lastListSearch = view && view !== "open" ? { view, ...own } : own
  }, [listKey])
  const today = list.data?.today ?? storeToday(store.timeZone)
  const orders = list.data?.orders ?? []
  const toDo = list.data?.toDo ?? []
  const facets = list.data?.facets ?? {}
  const views = list.data?.views
  const setSearch = (patch: Record<string, string | undefined>, replace = false) =>
    void navigate({
      to: ".",
      replace,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        for (const [key, value] of Object.entries(patch))
          if (value === undefined) delete next[key]
          else next[key] = value
        return next
      },
    } as Parameters<typeof navigate>[0])
  const teToca = search.my_turn === "yes" && !raw.order && !raw.topic
  const count = (facet: OrderFacet, value: string) =>
    facets[facet]?.find((o) => o.value === value)?.count
  const options = (facet: OrderFacet, labels: Record<string, string>) =>
    facetOptions(facets[facet], labels)
  const filters: FilterDef[] = [
    ...(services
      ? ([
          {
            key: "staff",
            label: "Quién atiende",
            icon: UserRound,
            type: "select",
            options: (team.data?.staff ?? []).map((p) => ({ value: p.userId, label: p.name })),
          },
        ] satisfies FilterDef[])
      : ([
          {
            key: "day",
            label: "Día",
            icon: CalendarDays,
            type: "select",
            options: options("day", DAY_LABELS),
          },
          {
            key: "courier",
            label: "Repartidor",
            icon: Truck,
            type: "select",
            options: options("courier", REP_LABELS),
          },
        ] satisfies FilterDef[])),
    {
      key: "charge",
      label: "Cobro",
      icon: Banknote,
      type: "select",
      options: options("charge", CHARGE_LABELS),
    },
    {
      key: "channel",
      label: "Canal",
      icon: MessageCircle,
      type: "select",
      options: options("channel", CHANNEL_LABELS),
      placement: "overflow",
    },
    {
      key: "origin",
      label: "Origen",
      icon: Sparkles,
      type: "select",
      options: options("origin", ORIGIN_LABELS),
      placement: "overflow",
    },
  ]
  const columns = useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        id: "foto",
        header: "Foto",
        // En el celular la foto va dentro de la tarjeta (el título), no aparte.
        meta: { view: isMobile ? { tableOnly: true } : { role: "media" } },
        cell: ({ row }) => (
          <Photo storeId={store.id} photoId={row.original.photoId} alt="" className="size-9" />
        ),
      },
      {
        id: "pedido",
        header: services ? "Venta" : "Pedido",
        meta: { view: { role: "title" } },
        cell: ({ row }) => {
          const o = row.original
          // En el celular, la tarjeta entera va en el título: la foto al lado y, debajo, la etapa,
          // el cobro, la entrega y, si algo toca, lo que toca con su botón.
          if (isMobile)
            return (
              <span className="flex min-w-0 items-start gap-3">
                <Photo storeId={store.id} photoId={o.photoId} alt="" className="size-12" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <OrderLink order={o} />
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {lineSummary(o.lines)}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Stage order={o} />
                    <span className="text-sm font-normal">
                      <Charge order={o} />
                    </span>
                  </span>
                  {o.step !== "cancelled" ? (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {services ? appointmentText(o, store.timeZone) : deliveryText(o, today)}
                    </span>
                  ) : null}
                  <TaskButton order={o} row />
                </span>
              </span>
            )
          return (
            <span className="flex min-w-0 flex-col">
              <span className="flex min-w-0 items-center gap-2">
                <OrderLink order={o} />
                {o.test ? <Badge variant="outline">Prueba</Badge> : null}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {lineSummary(o.lines)}
                {o.exchangeOf ? ` · cambio del ${o.exchangeOf}` : ""}
              </span>
            </span>
          )
        },
      },
      {
        id: "estado",
        header: "Estado",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => <Stage order={row.original} />,
      },
      {
        id: "toca",
        header: "Te toca",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => <TaskButton order={row.original} />,
      },
      {
        id: "charge",
        header: "Cobro",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => <Charge order={row.original} stacked />,
      },
      {
        id: "entrega",
        header: services ? "Cita" : "Entrega",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => {
          if (row.original.step === "cancelled" && !services) return "—"
          const [when, who] = services
            ? appointmentParts(row.original, store.timeZone)
            : deliveryParts(row.original, today)
          return (
            <span className="flex min-w-0 flex-col text-sm">
              <span className="truncate">{when}</span>
              {who ? (
                <span className="truncate text-xs text-muted-foreground first-letter:uppercase">
                  {who}
                </span>
              ) : null}
            </span>
          )
        },
      },
    ],
    [isMobile, services, store.id, store.timeZone, today],
  )
  const table = useReactTable({ data: orders, columns, getCoreRowModel: getCoreRowModel() })
  const filtered = LIST_KEYS.some((key) => key !== "view" && search[key])
  // En computadora el pedido se abre al lado, con la lista en su lugar; donde no cabe (celular y
  // tableta) va a su página, que también se abre desde el ⋯ del pedido.
  const open = (id: string) => {
    if (!beside) {
      void navigate({
        to: "/s/$id/orders/$orderId",
        params: { id: store.id, orderId: id },
        state: FROM_LIST as object,
      })
      return
    }
    // Al cerrar el pedido, el foco vuelve a su fila, también si se abrió con el mouse.
    document.getElementById(orderLinkId(id))?.focus({ preventScroll: true })
    drawer.open(id)
  }
  const teTocaButton = toDo.length
    ? {
        label: `Te toca · ${toDo.length}`,
        icon: <UserRound aria-hidden />,
        onClick: () => setSearch({ my_turn: "yes" }),
      }
    : undefined
  const subtitle = views
    ? services
      ? `${views.open} ${views.open === 1 ? "abierta" : "abiertas"}`
      : `${views.open} abiertos · ${count("day", "today") ?? 0} salen hoy`
    : null
  // La política de cambios y devoluciones, para quien la puede cambiar (Ajustes › Vender).
  const policy = sectionById("politica")

  return (
    <>
      <StoreHeader
        title={noun.title}
        subtitle={
          isMobile && teTocaButton ? (
            <span className="flex items-center justify-between gap-3">
              <span>{subtitle}</span>
              <Button className="min-h-11 shrink-0 px-4" onClick={teTocaButton.onClick}>
                {teTocaButton.icon}
                {teTocaButton.label}
              </Button>
            </span>
          ) : (
            subtitle
          )
        }
        primary={{
          label: services ? APPOINTMENT_WORDS.book.name : SELL,
          icon: <Plus aria-hidden />,
          onClick: () => (services ? setBooking(true) : setAdding(true)),
        }}
        secondary={isMobile ? undefined : teTocaButton}
        menu={[
          services
            ? {
                label: "Ir a la Agenda",
                icon: <CalendarDays aria-hidden />,
                onSelect: () => void navigate({ to: "/s/$id/agenda", params: { id: store.id } }),
              }
            : {
                label: "Ir a Entregas",
                icon: <Truck aria-hidden />,
                onSelect: () => void navigate({ to: "/s/$id/dispatch", params: { id: store.id } }),
              },
          ...(seesSection(store, policy)
            ? [
                {
                  label: "Política de cambios y devoluciones",
                  icon: <ScrollText aria-hidden />,
                  onSelect: () => void navigate({ to: `/s/${store.id}${policy.path}` }),
                },
              ]
            : []),
        ]}
      />
      <div className="flex flex-col gap-3">
        <ViewTabs
          label={noun.which}
          value={view}
          onValueChange={(next) => setSearch({ view: next === "open" ? undefined : next })}
          options={viewsOf(services).map((v) => ({ ...v, count: views?.[v.value] }))}
        />
        <FilterBar
          filters={filters}
          sortOptions={[]}
          searchLabel={noun.search}
          searchPlaceholder="Nombre, número o teléfono"
          searchPending={list.isFetching && !list.isPending}
          resetKeys={["day", "courier", "staff", "charge", "channel", "origin", "q"]}
        />
        {list.isPending ? <OrdersSkeleton /> : null}
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : null}
        {list.data && orders.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title={filtered ? noun.noneFiltered : noun.none}
            description={
              filtered
                ? "Quita un filtro o usa «Limpiar» para ver los demás."
                : view === "open"
                  ? services
                    ? "Las citas que agenda Sofi en la conversación aparecerán aquí. Mientras tanto, agenda la cita que te llega por otro lado."
                    : "Los pedidos que arma Sofi en la conversación aparecerán aquí. Mientras tanto, anota la venta que te llega por otro lado."
                  : "Cambia de pestaña para ver los demás."
            }
          />
        ) : null}
        {orders.length > 0 ? (
          <DataTable
            dense
            table={table}
            onRowClick={(o) => open(o.id)}
            isRowActive={(o) => beside && o.id === raw.order}
            // La barra «Actualizando…» solo cuando se ven los resultados de antes de una búsqueda o un
            // filtro. Un refresco en silencio (al volver a la lista o cada minuto) no la muestra: al
            // aparecer y desaparecer arriba corría la lista 49 px y no se volvía donde se estaba.
            isFetching={list.isPlaceholderData}
          />
        ) : null}
      </div>
      {teToca ? (
        <ToDoDrawer
          items={toDo}
          today={today}
          onClose={() => setSearch({ my_turn: undefined }, true)}
          onOpen={(item, action) => drawer.openItem(item, action)}
        />
      ) : null}
      {booking ? (
        <BookDrawer
          open
          onClose={() => setBooking(false)}
          onBooked={(a) => {
            setBooking(false)
            open(a.orderId)
          }}
        />
      ) : null}
      {adding ? (
        <CajaSheet
          use={{
            kind: "order",
            onCreated: (id) => {
              setAdding(false)
              open(id)
            },
          }}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </>
  )
}

const DAY_LABELS: Record<string, string> = {
  today: "Sale hoy",
  tomorrow: "Sale mañana",
  past: "Días pasados",
  later: "Más adelante",
  none: "Sin día",
}
const CHANNEL_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  other: "Otro",
  counter: "En la tienda",
}
const ORIGIN_LABELS: Record<string, string> = {
  campaign: "Campaña de Argos",
  sofi: "Sofi",
  team: "El equipo",
}

/** Cómo se llama la lista según lo que vende la tienda: «Pedidos» o «Ventas». */
export function salesNoun(services: boolean) {
  return services
    ? {
        title: "Ventas",
        which: "Qué ventas ver",
        search: "Buscar en ventas",
        none: "No hay ventas aquí",
        noneFiltered: "No hay ventas con estos filtros",
      }
    : {
        title: "Pedidos",
        which: "Qué pedidos ver",
        search: "Buscar en pedidos",
        none: "No hay pedidos aquí",
        noneFiltered: "No hay pedidos con estos filtros",
      }
}

/** El esqueleto de la lista: la misma tabla, mientras llegan los pedidos. */
function OrdersSkeleton() {
  return <DataTableSkeleton dense columnCount={5} rowCount={8} label="Cargando pedidos" />
}

/**
 * «Te toca · N» de Pedidos: las tarjetas de dos filas (`TaskCard`), una por pedido. Cada una abre
 * el cajón de su pedido; al cerrarlo, se vuelve aquí con la siguiente.
 */
function ToDoDrawer({
  items,
  today,
  onClose,
  onOpen,
}: {
  items: CardToDo[]
  today: string
  onClose: () => void
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      onClose={onClose}
      title={`Te toca · ${items.length}`}
      description="Lo que necesita a una persona. Lo demás avanza solo. Cada tarjeta abre su pedido con lo que toca."
    >
      <ToDoCards items={items} today={today} onOpen={onOpen} />
    </DetailDrawer>
  )
}

/** Las tarjetas de «Te toca» de los pedidos y los reclamos: las mismas en la Bandeja y en Pedidos. */
export function ToDoCards({
  items,
  today,
  onOpen,
  className,
}: {
  items: CardToDo[]
  today: string
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
  className?: string
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  if (items.length === 0)
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-success-soft px-4 py-3 text-sm text-success">
        <Check aria-hidden className="size-4" />
        Nada te espera. Lo demás avanza solo.
      </p>
    )
  return (
    <ul className={cn("grid gap-3", className)}>
      {items.map((item) =>
        item.kind === "topic" ? (
          <TopicCard
            key={`tema-${item.topicId}`}
            item={item}
            task={taskOf(item, m, today)}
            onOpen={onOpen}
          />
        ) : (
          <ToDoCard
            key={`${item.kind}-${item.orderId}-${item.kind === "payment" ? item.paymentId : item.kind === "return_case" ? item.caseId : ""}`}
            item={item}
            task={taskOf(item, m, today)}
            today={today}
            onOpen={onOpen}
          />
        ),
      )}
    </ul>
  )
}

/**
 * Una tarjeta de «Te toca»: arriba el pedido (la foto, la etapa y el cobro, lo que lleva y la
 * entrega), abajo lo que toca con su botón. Pide el pedido, que queda listo para su cajón.
 */
function ToDoCard({
  item,
  task,
  today,
  onOpen,
}: {
  item: OrderToDo
  task: ReturnType<typeof taskOf>
  today: string
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  const { store } = useStoreContext()
  const order = useOrder(item.orderId).data
  const m = (cents: number) => money(cents, store.currency)
  // Un cambio o una devolución dice cómo va su caso; la foto es la de lo que vuelve.
  const kase =
    item.kind === "return_case" ? order?.cases.find((c) => c.id === item.caseId) : undefined
  return (
    <TaskCard
      title={item.customer}
      reference={item.number}
      media={
        <Photo
          storeId={store.id}
          photoId={item.kind === "return_case" ? item.photoId : (order?.lines[0]?.photoId ?? null)}
          alt=""
          className="size-12"
        />
      }
      status={
        kase ? (
          <CaseBadge stage={kase.stage} state={kase.state} />
        ) : order ? (
          <>
            <StepBadge step={order.step} />
            <ChargeText charge={chargeLabel(order, m)} />
          </>
        ) : undefined
      }
      details={order ? [lineSummary(order.lines), deliveryText(order, today)] : []}
      task={task.text}
      actionLabel={task.button}
      label={`${item.customer}, ${isServices(store) ? "venta" : "pedido"} ${item.number}${order ? `: ${STEP[order.step].label}` : ""}`}
      onOpen={() => onOpen(item, task.action ?? undefined)}
    />
  )
}

/**
 * Un reclamo de «Te toca»: la foto del producto de su pedido (si tiene), el motivo y su botón. Abre
 * su cajón, con el pedido si tiene.
 */
function TopicCard({
  item,
  task,
  onOpen,
}: {
  item: TopicToDo
  task: ReturnType<typeof taskOf>
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  const { store } = useStoreContext()
  // Lo que Sofi no supo es una pregunta para responder en su chat, no un reclamo.
  const kind = item.question ? "Pregunta" : item.address ? "Dirección" : "Reclamo"
  const title = item.customer ?? kind
  return (
    <TaskCard
      title={title}
      reference={item.number ?? undefined}
      media={<Photo storeId={store.id} photoId={item.photoId} alt="" className="size-12" />}
      status={<Badge variant="warning">{kind}</Badge>}
      // Lo de una dirección ya va entero en lo que toca: no se repite.
      details={
        item.address
          ? []
          : [item.question ? item.reason.replace(/^Sofi no lo sabe:\s*/, "") : item.reason]
      }
      task={task.text}
      actionLabel={task.button}
      label={`${kind} de ${title}${item.number ? `, ${isServices(store) ? "venta" : "pedido"} ${item.number}` : ""}`}
      onOpen={() => onOpen(item, task.action ?? undefined)}
    />
  )
}

/* ------------------------------------------------------------------- anotar un pedido */

/** La clienta elegida: su ficha (entrega 4). */
export interface ChosenCustomer {
  id: string
  name: string
  phone: string | null
}

/**
 * Un pedido que se abre desde la ficha de la clienta: con ella elegida y, en «Repetir pedido»,
 * lo de su última compra (`number` en adelante), con los precios de hoy.
 */
export interface OrderDraft {
  customer: ChosenCustomer
  number?: string
  channel?: OrderChannel
  lines?: { variantId: string; quantity: number; text: string }[]
  deliveryMethodId?: string | null
  zone?: string | null
  address?: string
  paymentMethodId?: string | null
  /** El chat de la Bandeja desde donde se anota: el pedido queda ligado a él. */
  conversationId?: string
  /**
   * «Anotar este carrito»: el mensaje con el carrito de WhatsApp de donde sale. El servidor lo
   * comprueba y lo deja en la historia del pedido; las líneas traen lo que pidió (`text`).
   */
  cartMessageId?: string
  /** El enlace de la ubicación del chat que irá en este pedido (`locationUse`). */
  location?: string
}

/** La clienta elegida: el pedido usa su ficha. «Cambiar» vuelve a buscarla o a escribirla. */
export function ChosenCustomerRow({
  customer,
  onChange,
}: {
  customer: ChosenCustomer
  onChange: () => void
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <PersonAvatar name={customer.name} className="size-9" decorative />
      <span className="flex min-w-0 flex-1 flex-col text-sm">
        <span className="truncate font-medium">{customer.name}</span>
        <span className="text-xs text-muted-foreground">
          {customer.phone ?? "Sin teléfono"} · el pedido va a su ficha
        </span>
      </span>
      <Button variant="ghost" size="sm" type="button" onClick={onChange}>
        Cambiar
      </Button>
    </div>
  )
}

/**
 * Las clientas que ya están en Clientes y coinciden con lo escrito (tablero 8). Tocar una usa su
 * ficha; si no es ninguna, su ficha se abre al anotar el pedido, en este mismo cajón. Solo
 * sugiere: nunca la elige sola por el nombre o el teléfono.
 */
export function CustomerMatches({
  name,
  phone,
  onChoose,
}: {
  name: string
  phone: string
  onChoose: (customer: ChosenCustomer) => void
}) {
  const { store } = useStoreContext()
  const titleId = useId()
  const digits = phone.replace(/\D/g, "")
  const text = digits.length >= 6 ? digits : name.trim().length >= 2 ? name.trim() : ""
  const [debounced, setDebounced] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(text), 300)
    return () => clearTimeout(timer)
  }, [text])
  const found = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), debounced],
    queryFn: () =>
      api<CustomerList>(
        `/api/stores/${store.id}/customers?buscar=${encodeURIComponent(debounced)}`,
      ),
    enabled: debounced !== "",
    staleTime: 30_000,
  })
  const matches = debounced ? (found.data?.customers ?? []).slice(0, 5) : []
  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      {matches.length > 0 ? (
        <>
          <p id={titleId} className="text-sm font-medium">
            ¿Es una de ellas?
          </p>
          <ul
            aria-labelledby={titleId}
            className="flex flex-col divide-y overflow-hidden rounded-lg border"
          >
            {matches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onChoose({ id: c.id, name: c.name, phone: c.phones[0] ?? null })}
                  className="flex w-full flex-col items-start px-3 py-2 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {/* Por dónde llegó la distingue de otra con el mismo nombre y sin teléfono. */}
                    {[
                      channelsText(c.channels),
                      c.phones[0],
                      c.lastZone,
                      purchasesText(c.purchases, c.lastPurchaseAt, store.timeZone),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <FieldDescription>
            Si no es ninguna, su ficha se abre al anotar el pedido.
          </FieldDescription>
        </>
      ) : debounced && found.data ? (
        <FieldDescription>
          No está en Clientes: su ficha se abre al anotar el pedido.
        </FieldDescription>
      ) : null}
    </div>
  )
}
