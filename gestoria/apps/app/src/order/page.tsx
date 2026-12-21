import { Badge, Button, cn } from "@shared/ui"
import { ErrorState, PageHeader } from "@shared/ui-patterns"
import { Link, useParams, useRouter } from "@tanstack/react-router"
import {
  ArrowLeft,
  Ban,
  Bike,
  CalendarClock,
  Check,
  PencilLine,
  Repeat,
  RotateCcw,
  UserRound,
} from "lucide-react"
import { OrderPageSkeleton } from "../components/skeletons/order"
import { ApiError } from "../lib/api"
import { isServices } from "../lib/appointments"
import { followText, type OrderAction, taskOf } from "../lib/my-turn"
import { serviceSteps } from "../lib/order-steps"
import { CHANNELS, type OrderDetail, storeToday } from "../lib/orders"
import { money } from "../lib/store"
import { cameFromList, ordersListSearch } from "../orders"
import { StepBadge } from "../parts"
import { StoreHeader, useStoreContext } from "../stores"
import { correctionsOf, useOrder, useOrderDrawer } from "./drawer"
import { InvoiceBlock } from "./invoice"
import {
  Balance,
  Cart,
  Customer,
  Delivery,
  FollowUp,
  Links,
  Origin,
  Steps,
  showBalance,
  stamp,
  TestOrderBody,
} from "./parts"
import { CaseBlocks, useFollowCase } from "./return-case"
import { ServiceFacts, ServiceFooter, useServiceOrder } from "./service"

/**
 * La página del pedido (lienzo de Pedidos, tablero 4; decisiones 23, 27 y 28), en
 * `/s/$id/orders/$orderId`: arriba qué pasa ahora («Te toca: …» con su único botón, solo si
 * le toca a quien mira; si no, «Sigue solo: …»), los pasos a lo ancho con quién y cuándo y, en dos
 * columnas, a la izquierda el carrito, el saldo y la entrega; a la derecha, más ancho, el
 * seguimiento siempre a la vista y, debajo, la clienta y de dónde vino. En el celular, una columna:
 * el pedido, el seguimiento y lo demás. Las correcciones a mano van en el ⋯ del encabezado; todo lo
 * que cambia algo se confirma en el cajón «pedido + lo que toca».
 */
export function OrderPage() {
  const { orderId } = useParams({ strict: false }) as { orderId: string }
  const detail = useOrder(orderId)
  const order = detail.data
  if (detail.isPending) return <OrderPageSkeleton />
  if (!order)
    return (
      <div className="flex flex-col gap-4">
        <BackToList />
        <ErrorState
          title={
            detail.error instanceof ApiError && detail.error.status === 404
              ? "Ese pedido ya no está"
              : undefined
          }
          error={detail.error ?? "No se pudo abrir el pedido"}
          onRetry={() => void detail.refetch()}
        />
      </div>
    )
  // Un pedido de prueba («Probar como clienta») no es una venta: lo que lleva, sin pasos ni acciones.
  if (order.test)
    return (
      <div className="flex flex-col gap-4">
        <BackToList />
        <PageHeader inline title={`Prueba ${order.number} · ${order.customerName}`} />
        <TestOrderBody order={order} />
      </div>
    )
  return <OrderView order={order} />
}

/**
 * «Volver a Pedidos», a la lista como estaba (su etapa y sus filtros). Si se llegó desde ella, es un
 * paso atrás: la lista aparece en el mismo lugar, no al principio.
 */
function BackToList() {
  const { store } = useStoreContext()
  const router = useRouter()
  return (
    <Link
      to="/s/$id/orders"
      params={{ id: store.id }}
      search={ordersListSearch()}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        if (!cameFromList(router.state.location.state)) return
        event.preventDefault()
        router.history.back()
      }}
      data-back-link=""
      className="inline-flex min-h-11 w-fit items-center gap-1.5 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:min-h-0"
    >
      <ArrowLeft aria-hidden className="size-4" />
      Volver a {isServices(store) ? "Ventas" : "Pedidos"}
    </Link>
  )
}

const ICONS: Partial<Record<OrderAction, typeof Ban>> = {
  change: PencilLine,
  reschedule: CalendarClock,
  courier: Bike,
  cancel: Ban,
  not_delivered: RotateCcw,
  delivered: Check,
  request_return: Repeat,
}

function OrderView({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const can = (p: string) => store.permissions.includes(p)
  const drawer = useOrderDrawer()
  const cur = order.currency
  const today = storeToday(store.timeZone)
  const task = order.toDo ? taskOf(order.toDo, (c) => money(c, cur), today) : null
  // Una venta de servicio: la cita en lugar de la entrega, y su Te toca (Llegó, Atendida).
  const svc = useServiceOrder(order)
  const svcTask = task ? null : svc.task
  const shown = task ?? svcTask
  const followed = svc.service ? svc.follow : null
  // El caso del pedido, para decir su paso siguiente cuando no le toca nada a quien mira.
  const followCase = useFollowCase(order)
  const corrections = correctionsOf(order, can, store.timeZone)
  const { balance } = order
  const left = (
    <>
      {svc.service ? null : <CaseBlocks order={order} />}
      <Cart order={order} />
      {showBalance(order) ? (
        <Balance
          order={order}
          onUndo={(payment) => drawer.open(order.id, "undo", { payment })}
          onWaive={(charge) => drawer.open(order.id, "waive", { charge })}
          onRefund={() => drawer.open(order.id, "money_refund")}
        />
      ) : null}
      <InvoiceBlock order={order} onIssue={() => drawer.open(order.id, "invoice")} />
      {svc.service ? (
        <section aria-label="Cita" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <h3 className="font-heading text-base font-semibold">Cita</h3>
          <ServiceFacts order={order} appointment={svc.appointment} />
          <div className="flex flex-wrap gap-2 [&>*]:min-h-11">
            <ServiceFooter svc={svc} />
          </div>
        </section>
      ) : (
        <Delivery order={order} />
      )}
    </>
  )
  const extras = (
    <>
      <Customer order={order} />
      <Origin order={order} />
    </>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BackToList />
      <div className="flex min-w-0 flex-col gap-1.5">
        <StoreHeader
          inline
          title={`${svc.service ? "Venta" : "Pedido"} ${order.number} · ${order.customerName}`}
          menu={[
            ...svc.menu.map((item) => ({ ...item, icon: <Ban aria-hidden /> })),
            ...corrections.map((c) => {
              const Icon = ICONS[c.action] ?? PencilLine
              return {
                label: c.label,
                icon: <Icon aria-hidden />,
                onSelect: () => drawer.open(order.id, c.action),
              }
            }),
          ]}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
          <span>
            {CHANNELS[order.channel].replace(/ \(.*\)$/, "")} ·{" "}
            {stamp(order.createdAt, store.timeZone)}
          </span>
          <StepBadge step={order.step} service={svc.service} />
          {order.test ? <Badge variant="outline">Prueba</Badge> : null}
          {order.origin.kind === "campaign" ? <Badge variant="secondary">Campaña</Badge> : null}
          {order.step === "cancelled" ? null : balance.paid ? (
            <Badge variant="success">Pagado</Badge>
          ) : balance.dueCents > 0 && (order.step !== "to_pay" || balance.confirmedCents > 0) ? (
            <Badge variant="warning">Falta cobrar {money(balance.dueCents, cur)}</Badge>
          ) : null}
          <span className="font-semibold text-foreground tabular-nums">
            {money(order.totalCents, cur)}
          </span>
        </div>
      </div>
      {/* Lo que pasa ahora: el botón principal solo cuando le toca a quien mira. */}
      <div
        role="status"
        className={cn(
          "flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-center",
          shown ? "bg-warning-soft" : "bg-success-soft/60",
        )}
      >
        <span className="flex min-w-0 flex-1 items-start gap-2.5">
          {shown ? (
            <UserRound aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          ) : (
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
          )}
          <span>
            <b>{shown ? "Te toca" : (followed ?? followText(order, followCase)).label}: </b>
            {shown ? shown.text : (followed ?? followText(order, followCase)).text}
          </span>
        </span>
        {task ? (
          <Button
            className="min-h-11 shrink-0 self-start sm:min-h-10 sm:self-auto"
            onClick={() => order.toDo && drawer.openItem(order.toDo, task.action ?? undefined)}
          >
            {task.button}
          </Button>
        ) : svcTask ? (
          <Button
            className="min-h-11 shrink-0 self-start sm:min-h-10 sm:self-auto"
            onClick={() => {
              if (svcTask.action === "confirm") drawer.open(order.id, "confirm")
              else if (svc.appointment) svc.actions.open(svcTask.action, svc.appointment)
            }}
          >
            {svcTask.button}
          </Button>
        ) : null}
      </div>
      {svc.service ? <ServiceSteps order={order} /> : <Steps order={order} />}
      {svc.service ? null : <Links order={order} />}
      {svc.actions.sheet}
      {/* A la derecha, el seguimiento y lo demás, con más ancho; en el celular, después del pedido. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4">{left}</div>
        <div className="flex min-w-0 flex-col gap-4">
          <FollowUp order={order} />
          {extras}
        </div>
      </div>
    </div>
  )
}

/** Los pasos de una venta de servicio, a lo ancho: Por cobrar · Pago por confirmar · Pagada · Atendida. */
function ServiceSteps({ order }: { order: OrderDetail }) {
  return (
    <ol aria-label="Pasos de la venta" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {serviceSteps(order.step).map((item) => (
        <li
          key={item.step}
          aria-current={item.status === "current" ? "step" : undefined}
          className={cn(
            "rounded-xl border px-3 py-2 text-sm",
            item.status === "current" && "border-primary/40 bg-primary-soft/60 font-semibold",
            item.status === "done" && "bg-card",
            (item.status === "todo" || item.status === "skipped") && "text-muted-foreground",
          )}
        >
          {item.status === "done" ? "✓ " : ""}
          {item.label}
          <span className="sr-only">
            {item.status === "done" ? ": hecho" : item.status === "current" ? ": ahora" : ": falta"}
          </span>
        </li>
      ))}
    </ol>
  )
}
