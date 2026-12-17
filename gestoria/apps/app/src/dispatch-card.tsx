import { Badge, Button, cn } from "@shared/ui"
import { useScheduleDraggable } from "@shared/ui-patterns"
import { createContext, type ReactNode, useContext, useEffect, useSyncExternalStore } from "react"
import { boardCharge, type Delivery, itemLine, pickupLine, stepStage } from "./lib/dispatch"
import { taskOf } from "./lib/my-turn"
import { STEP } from "./lib/order-steps"
import { money } from "./lib/store"
import { extraOf, useOrderDrawer } from "./order/drawer"
import { Photo, StepBadge } from "./parts"
import { useStoreContext } from "./stores"

/**
 * Una entrega en Despachos (prototipo r5 de Despachos): arriba quién la lleva y cuándo, el número y
 * la clienta en una línea, lo que pasa (o, si nada pasa, lo que lleva); abajo su etapa y, si algo te
 * toca, su único botón. Tocarla abre el cajón común del pedido; su botón, con lo que toca. Nada se
 * hace en un toque. Se puede levantar para soltarla en otro repartidor o en otro día: soltar no
 * mueve nada, abre «Cambiar el día».
 *
 * Es la `TaskCard` de siempre con otra forma (la del prototipo aprobado): el mismo botón estirado
 * sobre toda la tarjeta, el botón de abajo, `data-selected` y las props de arrastre.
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

/**
 * La entrega que se está arrastrando, para la pista «Soltar para pasar a…» de cada destino (el
 * arrastre común solo dice qué está encima, no qué se lleva). Una por pantalla.
 */
let dragged: Delivery | null = null
const draggedListeners = new Set<() => void>()
function setDragged(next: Delivery | null) {
  if (dragged === next) return
  dragged = next
  for (const listener of draggedListeners) listener()
}
const subscribeDragged = (listener: () => void) => {
  draggedListeners.add(listener)
  return () => draggedListeners.delete(listener)
}
export const useDragged = () =>
  useSyncExternalStore(
    subscribeDragged,
    () => dragged,
    () => null,
  )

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
    // Lo que sigue al puntero: la tarjeta en corto (quién y cuándo, la clienta y su etapa).
    ghost: () => (
      <span className="flex flex-col gap-1 p-1">
        <span className="truncate text-xs text-muted-foreground">{contextOf(d)}</span>
        <span className="truncate font-semibold">
          {d.number} · {d.customerName}
        </span>
        <span className="flex">
          <StepBadge step={d.step} />
        </span>
      </span>
    ),
  })
  const dragging = lift["data-dragging"] === "true"
  useEffect(() => {
    if (!dragging) return
    setDragged(d)
    return () => setDragged(null)
  }, [dragging, d])
  // Lo que pasa, en una línea: lo que no se entregó en rojo mientras siga así (vuelve o está en la
  // tienda); si ya volvió y se prepara otra vez, lo de antes va en gris y manda lo que toca ahora.
  // Lo que te toca (menos empacar, que ya lo dice su botón) va en ámbar.
  const stillMissed = d.step === "returning" || d.step === "at_store" || d.step === "not_delivered"
  const reason = d.missed?.reason ? `: ${d.missed.reason}` : ""
  const missed = d.missed && !d.missed.resolved
  const line: { text: string; tone: "danger" | "warning" | "muted" } | null =
    missed && stillMissed
      ? { text: `No se entregó${reason}`, tone: "danger" }
      : task && d.toDo?.kind !== "pack"
        ? { text: task.text, tone: "warning" }
        : missed
          ? { text: `Antes no se entregó${reason}`, tone: "muted" }
          : null
  return {
    task,
    line,
    charge: boardCharge(d, m),
    drag: lift,
    // Tocar la tarjeta abre el pedido con su «Te toca»; su botón abre lo que toca, como en el lienzo.
    open: () => drawer.open(d.id),
    act: () => drawer.open(d.id, task?.action ?? undefined, extraOf(d.toDo)),
  }
}

const TONE_TEXT = {
  danger: "text-destructive",
  warning: "text-warning",
  muted: "text-muted-foreground",
} as const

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
  const { task, line, charge, drag: lift, open, act } = useDelivery(d, drag)
  const selected = scope.openOrder === d.id || scope.marked === d.id
  const top = context ?? contextOf(d)
  return (
    <li
      {...lift}
      data-delivery={d.id}
      data-selected={selected ? "true" : undefined}
      className={cn(
        // El alto fijo del prototipo (148 px) en una ventana ancha: las columnas se leen parejas; en
        // el celular y con el dedo, crece con lo suyo.
        "relative flex shrink-0 list-none flex-col gap-1 rounded-xl border bg-card p-3 touch-manipulation select-none [-webkit-touch-callout:none] md:h-[148px] touch:h-auto",
        "transition-[border-color,opacity,transform] duration-150 motion-reduce:transition-none",
        "hover:border-primary has-[[data-card-open]:focus-visible]:ring-2 has-[[data-card-open]:focus-visible]:ring-ring",
        "data-[dragging=true]:border-dashed data-[dragging=true]:opacity-35 motion-safe:data-[lifting=true]:scale-[0.98]",
        selected && "border-primary bg-primary-soft/40 ring-1 ring-primary",
      )}
    >
      <button
        type="button"
        data-card-open=""
        aria-current={selected ? "true" : undefined}
        aria-label={`Abrir: ${d.customerName}, pedido ${d.number}. ${STEP[d.step].label}${line ? `. ${line.text}` : ""}${charge ? `. ${charge.text}` : ""}. ${top}`}
        onClick={open}
        className="flex min-w-0 flex-col gap-1 text-left outline-none after:absolute after:inset-0 after:content-['']"
      >
        <span className="flex h-7 items-start pt-0.5 pr-9 text-xs text-muted-foreground">
          <span className="truncate">{top}</span>
        </span>
        <span className="truncate text-sm leading-5 font-semibold">
          {d.number} · {d.customerName}
        </span>
        {/* Lo que pasa si algo pasa (en su color); si no, lo que lleva. Hasta dos líneas. */}
        <span
          className={cn(
            "line-clamp-2 min-h-9 text-[13px] leading-[18px]",
            line ? TONE_TEXT[line.tone] : "text-muted-foreground",
          )}
        >
          {line ? line.text : whatOf(d)}
        </span>
      </button>
      <Photo
        storeId={store.id}
        photoId={d.photoId}
        alt=""
        className={cn(
          "pointer-events-none absolute top-3 right-3 size-7 rounded-md",
          stepStage(d.step) === "done" && "opacity-60",
        )}
      />
      {/* Primero el botón (a la derecha, en `flex-row-reverse`) y luego la etapa: si la etapa no cabe
          junto al botón, baja a una segunda línea que el alto fijo recorta. El botón nunca se corta
          ni la etapa sale truncada; la etapa también la dicen el nombre accesible y el cajón. */}
      <div
        className={cn(
          "mt-auto flex h-7 min-w-0 flex-wrap content-start items-center justify-between gap-x-2 overflow-hidden touch:h-11",
          task && "flex-row-reverse",
        )}
      >
        {task ? (
          // Encima del botón estirado: abre lo que toca.
          <Button
            size="sm"
            className="relative z-10 h-7 shrink-0 rounded-full px-3 text-[13px] touch:h-11"
            aria-label={`${task.button}: ${d.customerName}`}
            onClick={act}
          >
            {task.button}
          </Button>
        ) : null}
        <span className="flex h-7 max-w-full min-w-0 items-center touch:h-11 [&>*]:block [&>*]:max-w-full [&>*]:min-w-0 [&>*]:truncate">
          <Chip d={d} />
        </span>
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
  const { task, line, open, act } = useDelivery(d)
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
          <span className={cn("truncate text-xs", TONE_TEXT[line.tone])}>{line.text}</span>
        ) : null}
        <span className="truncate text-xs text-muted-foreground">{below}</span>
      </button>
      {task ? (
        <Button
          size="sm"
          className="relative z-10 shrink-0 rounded-full touch:h-11"
          aria-label={`${task.button}: ${d.customerName}`}
          onClick={act}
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
