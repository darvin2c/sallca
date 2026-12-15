import { Badge, Button, cn } from "@shared/ui"
import { useScheduleDraggable } from "@shared/ui-patterns"
import { createContext, type ReactNode, useContext } from "react"
import { boardCharge, type Delivery, itemLine, pickupLine, stepStage } from "./lib/dispatch"
import { taskOf } from "./lib/my-turn"
import { STEP } from "./lib/order-steps"
import { money } from "./lib/store"
import { extraOf, useOrderDrawer } from "./order/drawer"
import { Photo, StepBadge } from "./parts"
import { useStoreContext } from "./stores"

/**
 * Una entrega en Despachos (prototipo r5 de Despachos): arriba quién la lleva y cuándo, el número y
 * la clienta, lo que lleva y lo que pasa; abajo su etapa y, si algo te toca, su único botón. Tocarla o
 * tocar su botón abre el cajón común del pedido con lo que toca; nada se hace en un toque. Se puede
 * levantar para soltarla en otro repartidor o en otro día: soltar no mueve nada, abre «Pasar a…».
 *
 * Es la `TaskCard` de siempre con otra forma (la del prototipo aprobado): el mismo botón estirado
 * sobre toda la tarjeta, el botón de abajo que abre lo mismo, `data-selected` y las props de arrastre.
 */

/** Lo que la pantalla sabe de toda la lista: el pedido abierto, el marcado y adónde va cada uno. */
export interface CardScope {
  openOrder: string | null
  /** La que se tocó en el mapa: marcada en la lista. */
  marked: string | null
  /** Los números de pedido a los que va cada repartidor ahora mismo («Va ahora»). */
  goingNow: Set<string>
  today: string
}

export const CardContext = createContext<CardScope>({
  openOrder: null,
  marked: null,
  goingNow: new Set(),
  today: "",
})

/** «Kevin Ramos», «Sin repartidor», «Recoge en la tienda» o «Por agencia · Olva». */
export function whoOf(d: Pick<Delivery, "courierName" | "deliveryType" | "agency">): string {
  if (d.courierName) return d.courierName
  if (d.deliveryType === "OnSitePickup") return "Recoge en la tienda"
  if (d.deliveryType === "ParcelService")
    return d.agency ? `Por agencia · ${d.agency}` : "Por agencia"
  return "Sin repartidor"
}

/** «Kevin Ramos · 10–13 h»: la línea de arriba de la tarjeta. */
export const contextOf = (d: Delivery) => [whoOf(d), d.slot?.label].filter(Boolean).join(" · ")

/** Lo que le toca a quien mira, abrirla y levantarla: lo de cada tarjeta y cada fila. */
export function useDelivery(d: Delivery, drag = false) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const { today } = useContext(CardContext)
  const m = (cents: number) => money(cents, store.currency)
  const task = d.toDo ? taskOf(d.toDo, m, today) : null
  const lift = useScheduleDraggable({
    id: `${d.id}/${d.day}`,
    title: `${d.customerName}, pedido ${d.number}`,
    from: { date: d.day, resourceId: d.courierId },
    disabled: !drag || !d.movable,
  })
  // Lo que pasa, en una línea: lo que no se entregó en rojo; lo que te toca (menos empacar, que ya
  // lo dice su botón) en ámbar.
  const line: { text: string; tone: "danger" | "warning" } | null =
    d.missed && !d.missed.resolved
      ? {
          text: `No se entregó${d.missed.reason ? `: ${d.missed.reason}` : ""}`,
          tone: "danger",
        }
      : task && d.toDo?.kind !== "pack"
        ? { text: task.text, tone: "warning" }
        : null
  return {
    task,
    line,
    charge: boardCharge(d, m),
    drag: lift,
    open: () => drawer.open(d.id, task?.action ?? undefined, extraOf(d.toDo)),
  }
}

/** Lo que lleva, o lo que recoge si es un recojo. */
const whatOf = (d: Delivery) => (d.pickup ? pickupLine(d) : itemLine(d) || "Sin producto anotado")

/** La etapa en su chip; la parada a la que va su repartidor ahora, «Va ahora». */
function Chip({ d }: { d: Delivery }) {
  const { goingNow } = useContext(CardContext)
  if (d.step === "on_the_way" && goingNow.has(d.number)) return <Badge>Va ahora</Badge>
  return <StepBadge step={d.step} />
}

export function StopCard({
  d,
  context,
  drag = false,
}: {
  d: Delivery
  /** La línea de arriba: «Kevin Ramos · 10–13 h» o «Parada 7 · 9–13 h». */
  context?: string
  /** Se puede levantar (en «Repartidores» y en la semana). */
  drag?: boolean
}) {
  const { store } = useStoreContext()
  const scope = useContext(CardContext)
  const { task, line, charge, drag: lift, open } = useDelivery(d, drag)
  const selected = scope.openOrder === d.id || scope.marked === d.id
  const top = context ?? contextOf(d)
  return (
    <li
      {...lift}
      data-delivery={d.id}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "relative flex list-none flex-col gap-2 rounded-xl border bg-card p-3 touch-manipulation select-none [-webkit-touch-callout:none]",
        "transition-[border-color,opacity,transform] duration-150 motion-reduce:transition-none",
        "hover:border-primary has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-ring",
        "data-[dragging=true]:opacity-30 motion-safe:data-[lifting=true]:scale-[0.98]",
        selected && "border-primary ring-1 ring-primary",
      )}
    >
      <button
        type="button"
        data-card-open=""
        aria-current={selected ? "true" : undefined}
        aria-label={`Abrir: ${d.customerName}, pedido ${d.number}. ${STEP[d.step].label}${line ? `. ${line.text}` : ""}${charge ? `. ${charge.text}` : ""}. ${top}`}
        onClick={open}
        className="flex min-w-0 flex-col gap-0.5 pr-10 text-left outline-none after:absolute after:inset-0 after:content-['']"
      >
        <span className="truncate text-xs text-muted-foreground">{top}</span>
        <span className="line-clamp-2 pt-1 font-semibold break-words">
          {d.number} · {d.customerName}
        </span>
        <span className="truncate text-sm text-muted-foreground">{whatOf(d)}</span>
        {line ? (
          <span
            className={cn(
              "line-clamp-2 text-sm",
              line.tone === "danger" ? "text-destructive" : "text-warning",
            )}
          >
            {line.text}
          </span>
        ) : null}
      </button>
      <Photo
        storeId={store.id}
        photoId={d.photoId}
        alt=""
        className={cn(
          "pointer-events-none absolute top-3 right-3 size-8 rounded-md",
          stepStage(d.step) === "done" && "opacity-60",
        )}
      />
      <div className="flex min-h-8 flex-wrap items-center justify-between gap-2">
        <Chip d={d} />
        {task ? (
          // Encima del botón estirado: abre lo mismo que la tarjeta.
          <Button
            size="sm"
            className="relative z-10 max-w-full min-w-0 truncate rounded-full touch:h-11"
            aria-label={`${task.button}: ${d.customerName}`}
            onClick={open}
          >
            {task.button}
          </Button>
        ) : null}
      </div>
    </li>
  )
}

/**
 * Una entrega en una línea: la del panel «Pedidos» del mapa y la de lo entregado. La foto, el número
 * y la clienta, lo que pasa y, a la derecha, su botón si algo te toca o su etapa.
 */
export function StopRow({
  d,
  sub,
  dense = false,
}: {
  d: Delivery
  /** La línea gris de abajo: «9–13 h · Kevin Ramos». */
  sub?: string
  /** Lo entregado: sin foto grande ni chip. */
  dense?: boolean
}) {
  const { store } = useStoreContext()
  const scope = useContext(CardContext)
  const { task, line, open } = useDelivery(d)
  const selected = scope.openOrder === d.id || scope.marked === d.id
  const below = sub ?? [d.slot?.label, whoOf(d)].filter(Boolean).join(" · ")
  return (
    <li
      data-delivery={d.id}
      data-selected={selected ? "true" : undefined}
      className={cn(
        "relative flex list-none items-center gap-3 rounded-lg px-2 py-2",
        "hover:bg-muted/50 has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-ring",
        selected && "bg-primary-soft ring-1 ring-primary",
      )}
    >
      <Photo
        storeId={store.id}
        photoId={d.photoId}
        alt=""
        className={cn("shrink-0 rounded-md", dense ? "size-8" : "size-10")}
      />
      <button
        type="button"
        data-card-open=""
        aria-current={selected ? "true" : undefined}
        aria-label={`Abrir: ${d.customerName}, pedido ${d.number}. ${STEP[d.step].label}${line ? `. ${line.text}` : ""}. ${below}`}
        onClick={open}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left outline-none after:absolute after:inset-0 after:content-['']"
      >
        <span className="truncate text-sm font-semibold">
          {d.number} · {d.customerName}
        </span>
        {line ? (
          <span
            className={cn(
              "truncate text-xs",
              line.tone === "danger" ? "text-destructive" : "text-warning",
            )}
          >
            {line.text}
          </span>
        ) : null}
        <span className="truncate text-xs text-muted-foreground">{below}</span>
      </button>
      {task ? (
        <Button
          size="sm"
          className="relative z-10 shrink-0 rounded-full touch:h-11"
          aria-label={`${task.button}: ${d.customerName}`}
          onClick={open}
        >
          {task.button}
        </Button>
      ) : dense ? null : (
        <span className="shrink-0">
          <Chip d={d} />
        </span>
      )}
    </li>
  )
}

/** «Nada aquí»: una columna o una sección sin entregas. */
export function NothingHere({ children = "Nada aquí" }: { children?: ReactNode }) {
  return <p className="px-1 py-2 text-sm text-muted-foreground">{children}</p>
}
