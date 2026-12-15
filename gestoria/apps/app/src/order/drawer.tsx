import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useIsMobile,
} from "@shared/ui"
import { DetailDrawer, ErrorState, LoadingState, SubmitButton } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import {
  Banknote,
  Bike,
  CalendarClock,
  type Clock3,
  MapPin,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Truck,
} from "lucide-react"
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { createPortal } from "react-dom"
import { api } from "../lib/api"
import type { CardToDo } from "../lib/home"
import { followText, ORDER_ACTIONS, type OrderAction, taskOf } from "../lib/my-turn"
import { STEP } from "../lib/order-steps"
import { dayName, isBack, NOT_SHIPPED, type OrderDetail, storeToday } from "../lib/orders"
import { caseOpen } from "../lib/return-cases"
import { money } from "../lib/store"
import { AddressText, Photo, StepBadge } from "../parts"
import { useStoreContext } from "../stores"
import { ActionPanel } from "./actions"
import { DoorBlock, PickupBlock } from "./door"
import { InvoiceBlock } from "./invoice"
import { Balance, Cart, Customer, Origin, showBalance, stamp, TestOrderBody } from "./parts"
import { CaseBlocks, CaseFollowOf, useFollowCase } from "./return-case"
import { TaxOrder } from "./tax"
import { TopicPanel, useTopic } from "./topic"

/**
 * El cajón «pedido + lo que toca» (lienzo de Pedidos, decisiones 12, 13 y 30): UNO para toda la
 * app. Lo abren la lista y su «Te toca · N», la página del pedido y su ⋯, Inicio y Despachos.
 * Ningún botón actúa en un toque: cada uno abre este cajón y aquí se confirma, con el pedido a la
 * vista. Cada acción llama a la operación de siempre del pedido (`apps/api/src/pedidos.ts`, la
 * misma de Despachos y de Sofi): el cajón no repite reglas ni recalcula el saldo.
 *
 * - Se abre desde cualquier pantalla de la tienda con `useOrderDrawer().open(id, acción?)`, que
 *   lo deja en la dirección (`?order=…&action=…`): «Atrás» lo cierra y al cerrarlo se vuelve a
 *   lo que había debajo (la lista de «Te toca», con la siguiente). Ir a otra pantalla lo cierra.
 * - En escritorio, dos columnas (`DetailSplit`): a la izquierda el pedido; a la derecha lo que
 *   toca, con su imagen grande y sus botones. En el celular, primero la acción y los botones
 *   fijos abajo (el pie del cajón).
 * - Una acción nueva se suma en `ORDER_ACTIONS` (`lib/my-turn.ts`), en `ActionPanel`
 *   (`acciones.tsx`) y, si es una corrección a mano, en `correctionsOf`.
 * - Un cambio o una devolución va con su caso (`?case=`), y un reclamo con su tema (`?topic=`); un
 *   reclamo sin pedido abre el cajón solo con el tema.
 */

const KEYS = [
  "order",
  "action",
  "payment",
  "next",
  "case",
  "topic",
  "charge",
  "destination",
] as const

export interface OrderDrawerSearch {
  order?: string
  action?: OrderAction
  payment?: string
  /** Lo que se vuelve a abrir al terminar (confirmar un pago desde «Entregado»). */
  next?: OrderAction
  /** El cambio o la devolución de la acción (aprobar, decidir, «Ya llegó», revisar, devolver). */
  case?: string
  /** El reclamo. */
  topic?: string
  /** El cargo del viaje que se perdona (el de su renglón en el saldo). */
  charge?: string
  /**
   * Adónde se soltó la entrega en Despachos: «Pasar a…» ya lleno (`día~franja~repartidor`, lo que
   * no se dice queda como está; `parseDestination`).
   */
  destination?: string
  /** «Kevin no viene hoy»: el repartidor cuyo reparto propone gestorIA (`order/not-coming.tsx`). */
  not_coming?: string
  /** Al llegar desde «Lo que falta» del menú, muestra el paso en la cabecera (`SetupStepHint`). */
  setup?: string
  /** Tras crear la tienda, Inicio muestra el saludo de bienvenida y la dirección de la vitrina. */
  created?: number
}

/** Adónde se soltó una entrega: el día, la franja («sin»: sin franja) y el repartidor («sin»). */
export interface Destination {
  day?: string
  slot?: { start: number; end: number } | null
  courierId?: string | null
}

/**
 * `día~franja~repartidor`, como va en la dirección, de donde se soltó (`ScheduleDropTarget`: la
 * franja como «840-1080»; null es «sin»; lo que no dice queda como está).
 */
export function destinationText(to: {
  date?: string
  slot?: string | null
  resourceId?: string | null
}): string {
  const said = (value: string | null | undefined) => (value === undefined ? "" : (value ?? "sin"))
  return `${to.date ?? ""}~${said(to.slot)}~${said(to.resourceId)}`
}

export function parseDestination(text: string | undefined): Destination | undefined {
  if (!text) return undefined
  const [day = "", slot = "", courier = ""] = text.split("~")
  const [start, end] = slot.split("-").map(Number)
  return {
    ...(/^\d{4}-\d{2}-\d{2}$/.test(day) ? { day } : {}),
    ...(slot === "sin"
      ? { slot: null }
      : start !== undefined && end !== undefined && !Number.isNaN(start) && !Number.isNaN(end)
        ? { slot: { start, end } }
        : {}),
    ...(courier === "sin" ? { courierId: null } : courier ? { courierId: courier } : {}),
  }
}

/** Lo que el cajón lee de la dirección (`validateSearch` de la tienda). */
export function orderDrawerSearch(search: Record<string, unknown>): OrderDrawerSearch {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const action = text(search.action)
  return {
    ...(text(search.order) ? { order: text(search.order) } : {}),
    ...(action && ORDER_ACTIONS.includes(action as OrderAction)
      ? { action: action as OrderAction }
      : {}),
    ...(text(search.payment) ? { payment: text(search.payment) } : {}),
    ...(ORDER_ACTIONS.includes(text(search.next) as OrderAction)
      ? { next: text(search.next) as OrderAction }
      : {}),
    ...(text(search.case) ? { case: text(search.case) } : {}),
    ...(text(search.topic) ? { topic: text(search.topic) } : {}),
    ...(text(search.charge) ? { charge: text(search.charge) } : {}),
    ...(text(search.destination) ? { destination: text(search.destination) } : {}),
    ...(text(search.not_coming) ? { not_coming: text(search.not_coming) } : {}),
    ...(text(search.setup) ? { setup: text(search.setup) } : {}),
    ...(String(search.created) === "1" ? { created: 1 } : {}),
  }
}

type Extra = Pick<
  OrderDrawerSearch,
  "payment" | "next" | "case" | "topic" | "charge" | "destination"
>

/** Lo que una línea de «Te toca» abre además de su pedido: su pago, su caso o su reclamo. */
export function extraOf(item: CardToDo | null): Extra {
  if (item?.kind === "payment") return { payment: item.paymentId }
  if (item?.kind === "return_case") return { case: item.caseId }
  if (item?.kind === "topic") return { topic: item.topicId }
  return {}
}

/**
 * En «El día» de Despachos, en una ventana ancha, el cajón va en la columna lateral y el día pasa a
 * una columna (decisión 15 del lienzo de Despachos); en las demás pantallas, encima. La pantalla lo
 * pide mientras está montada (`useOrderDrawerBeside`), sin pisar a otra.
 */
const beside = {
  on: 0,
  listeners: new Set<() => void>(),
  set(delta: number) {
    this.on += delta
    for (const listener of this.listeners) listener()
  },
}

export function useOrderDrawerBeside(on: boolean) {
  useEffect(() => {
    if (!on) return
    beside.set(1)
    return () => beside.set(-1)
  }, [on])
}

function useBeside(): boolean {
  return useSyncExternalStore(
    (listener) => {
      beside.listeners.add(listener)
      return () => beside.listeners.delete(listener)
    },
    () => beside.on > 0,
    () => false,
  )
}

/**
 * El día de Despachos en escritorio pone el cajón pegado a su lista, como una extensión de ella, y
 * el mapa o los repartidores se corren a la derecha (propuesta UX de Despachos, entrega 1): la
 * pantalla monta su propio `OrderDrawerHost inPage` dentro de su columna, y el del armazón se calla
 * mientras tanto. Lo demás del cajón (la dirección, «Atrás», las acciones) es el mismo.
 */
const inPage = {
  on: 0,
  listeners: new Set<() => void>(),
  set(delta: number) {
    this.on += delta
    for (const listener of this.listeners) listener()
  },
}

export function useOrderDrawerInPage(on: boolean) {
  useEffect(() => {
    if (!on) return
    inPage.set(1)
    return () => inPage.set(-1)
  }, [on])
}

function useInPage(): boolean {
  return useSyncExternalStore(
    (listener) => {
      inPage.listeners.add(listener)
      return () => inPage.listeners.delete(listener)
    },
    () => inPage.on > 0,
    () => false,
  )
}

/** Si el cajón lo abrió esta pantalla (agregó un paso al historial): al cerrar, se vuelve atrás. */
let openedHere = false

/**
 * Abrir y cerrar el cajón desde cualquier pantalla de la tienda. Abrir agrega un paso al
 * historial (así «Atrás» lo cierra); cambiar de acción, abrir otro con uno abierto o cerrarlo, no.
 */
export function useOrderDrawer() {
  const navigate = useNavigate()
  const router = useRouter()
  const go = (patch: OrderDrawerSearch, replace: boolean) =>
    void navigate({
      to: ".",
      replace,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        for (const key of KEYS) delete next[key]
        return { ...next, ...patch }
      },
    } as Parameters<typeof navigate>[0])
  const open = (orderId: string, action?: OrderAction, extra: Extra = {}) => {
    // Con uno ya abierto (otra tarjeta del día, soltar otra vez), se cambia en su lugar: «Cerrar»
    // no vuelve a los que se miraron antes.
    const already =
      typeof (router.state.location.search as Record<string, unknown>).order === "string"
    if (!already) openedHere = true
    go({ order: orderId, ...(action ? { action: action } : {}), ...extra }, already)
  }
  return {
    open,
    /**
     * Lo que abre una línea de «Te toca»: su pedido con lo que toca (su pago, su caso o su
     * reclamo); un reclamo sin pedido, solo con el tema.
     */
    openItem: (item: CardToDo, action: OrderAction | undefined) => {
      if (item.orderId) open(item.orderId, action, extraOf(item))
      else if (item.kind === "topic") {
        openedHere = true
        go({ topic: item.topicId }, false)
      }
    },
    /** Quita el pedido y lo que pedía de la dirección, sin otro paso en el historial (cambiar de chat). */
    reset: () => go({}, true),
    /** Otra acción del mismo pedido (del ⋯, «Deshacer» un pago): sin otro paso en el historial. */
    switchTo: (orderId: string, action: OrderAction | undefined, extra: Extra = {}) =>
      go({ order: orderId, ...(action ? { action: action } : {}), ...extra }, true),
    /** «Kevin no viene hoy»: cierra el cajón y abre lo que propone gestorIA, en su lugar. */
    noShow: (courierId: string) => {
      openedHere = false
      go({ not_coming: courierId }, true)
    },
    /**
     * Cerrar: si se abrió aquí, «Atrás» (el paso que agregó abrirlo), así el historial no se llena
     * de pasos repetidos; si se llegó con la dirección, se quita de ella.
     */
    close: () => {
      if (openedHere) {
        openedHere = false
        router.history.back()
      } else go({}, true)
    },
  }
}

export const ORDER_KEY = (storeId: string, orderId: string) => ["pedido", storeId, orderId]

/** El pedido, con su paso, su camino, lo que falta y lo que le toca a quien lo mira. */
export function useOrder(orderId: string, options: { enabled?: boolean } = {}) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ORDER_KEY(store.id, orderId),
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${orderId}`)).order,
    enabled: options.enabled ?? true,
  })
}

/**
 * El cajón de la tienda: lo monta el armazón una vez y se abre con la dirección. `inPage`: el que
 * monta una pantalla en su propia columna (`useOrderDrawerInPage`); mientras esté, el del armazón
 * no se abre.
 */
export function OrderDrawerHost({ inPage: here = false }: { inPage?: boolean }) {
  const search = orderDrawerSearch(useSearch({ strict: false }) as Record<string, unknown>)
  const pageHasIt = useInPage()
  // En la página de un pedido, «?action=…» basta: es el de la página.
  const { orderId: page } = useParams({ strict: false }) as { orderId?: string }
  const drawer = useOrderDrawer()
  const docked = useBeside()
  const orderId = search.order ?? (search.action ? page : undefined)
  if (pageHasIt !== here) return null
  if (!orderId)
    return search.topic ? (
      <TopicDrawer key={search.topic} topicId={search.topic} onClose={drawer.close} />
    ) : null
  return (
    <OrderDrawer
      // El cajón decide al abrirse si va al lado o encima: si la pantalla lo pide después (al
      // cargar Despachos con un pedido abierto, o al pasar de la semana al día), se abre de nuevo.
      key={`${orderId}-${docked ? "lado" : "encima"}`}
      orderId={orderId}
      action={search.action}
      paymentId={search.payment}
      caseId={search.case}
      topicId={search.topic}
      chargeId={search.charge}
      next={search.next}
      destination={parseDestination(search.destination)}
      beside={docked}
      narrow={here}
      onClose={drawer.close}
    />
  )
}

/** Sale hoy (o ya debía salir) y todavía no salió: lo de hoy de su repartidor. */
function leavesToday(order: OrderDetail, today: string): boolean {
  if (!NOT_SHIPPED.includes(order.state)) return false
  return order.deliverOn === null ? order.state === "to_ship" : order.deliverOn <= today
}

/* ------------------------------------------------------------------ las correcciones */

export interface Correction {
  action: OrderAction
  label: string
}

/**
 * Las correcciones a mano (decisión 27), según el paso del pedido y lo que puede quien mira: van en
 * el ⋯ de la página y del cajón, y cada una abre su acción en el cajón. El servidor las vuelve a
 * comprobar al confirmar.
 */
export function correctionsOf(
  order: OrderDetail,
  can: (permission: string) => boolean,
  /** La hora de la tienda: «Deshacer la venta» es solo del mismo día. */
  timeZone?: string,
) {
  const out: Correction[] = []
  const add = (action: OrderAction, label: string, when: boolean) => {
    if (when) out.push({ action, label })
  }
  const notShipped = NOT_SHIPPED.includes(order.state)
  const going = order.state === "to_ship" || order.state === "on_the_way"
  const pickup = order.deliveryType === "OnSitePickup"
  const parcel = order.deliveryType === "ParcelService"
  const deliveries = can("deliveries")
  const exchange = order.exchangeOf !== null
  // Lo vendido hoy en la caja «Vender» (se cobró y se lo llevó en un paso): se deshace entero, con
  // su motivo. Lo de otro día va por Cambios y devoluciones.
  add(
    "undo_sale",
    "Deshacer la venta",
    order.channel === "counter" &&
      order.state === "delivered" &&
      timeZone !== undefined &&
      storeToday(timeZone, new Date(order.createdAt)) === storeToday(timeZone) &&
      can("payments.confirm"),
  )
  add("change", "Cambiar el pedido", notShipped && !exchange && can("sales.handle"))
  // Entregado no se corrige: se pide un cambio o una devolución, con la política de la tienda.
  add(
    "request_return",
    "Pedir un cambio o devolución",
    order.state === "delivered" &&
      !exchange &&
      !order.test &&
      order.returnable.length > 0 &&
      can("sales.handle"),
  )
  add("reschedule", "Pasar a…", notShipped && deliveries)
  add(
    "courier",
    order.courierName ? "Cambiar repartidor" : "Elegir repartidor",
    going && !pickup && !parcel && deliveries,
  )
  add("pack", "Empacar", order.state === "to_ship" && !order.packedAt && deliveries)
  add(
    "shipped",
    parcel ? `Anotar el N.º de ${order.agency ?? "la agencia"}` : "Salió",
    order.state === "to_ship" && !pickup && deliveries,
  )
  add("shipping", "Agencia y N.º de envío", order.state === "on_the_way" && parcel && deliveries)
  add(
    "delivered",
    order.balance.dueCents > 0 ? "Cobrar y entregar" : "Marcar entregado",
    going && deliveries,
  )
  add("not_delivered", "No se entregó", order.state === "on_the_way" && deliveries)
  add("notify", "Avisarle desde tu WhatsApp", going && deliveries)
  add("link", "Copiar enlace del pedido", order.state === "to_pay" && order.linkConnected)
  add(
    "proof",
    order.payments.length > 0 ? "Anotar otro pago" : "Anotar una captura",
    order.state !== "cancelled" &&
      order.state !== "delivered" &&
      order.balance.dueCents > 0 &&
      can("sales.handle"),
  )
  // La factura de la clienta (lienzo de pasarelas, tablero 14): pedirla si la tienda la da y, con la
  // pendiente, corregirla o volver a boleta.
  const invoicing = !order.test && order.state !== "cancelled" && can("sales.handle")
  add("invoice_request", "Pide factura", invoicing && order.issuesInvoices && !order.invoice)
  add("invoice_request", "Corregir la factura", invoicing && order.invoice?.status === "pending")
  add("invoice_drop", "Volver a boleta", invoicing && order.invoice?.status === "pending")
  // Un pedido con dinero devuelto ya no se anula; uno con un pago, solo quien confirma pagos.
  add(
    "cancel",
    "Anular…",
    !["delivered", "cancelled"].includes(order.state) &&
      order.refunds.length === 0 &&
      (!order.moneyIn || can("payments.confirm")),
  )
  // Culqi no dijo si el pago con tarjeta entró: quien confirma pagos dice lo que vio en CulqiPanel.
  add(
    "settle_card",
    "Revisé el pago con tarjeta",
    order.cardInDoubt !== null && can("payments.confirm"),
  )
  return out
}

/* ------------------------------------------------------------------------ el cajón */

interface DrawerContext {
  /** Null: un reclamo sin pedido. */
  orderId: string | null
  /** Donde van los botones de la acción: el pie fijo (celular) o bajo la acción (escritorio). */
  buttons: HTMLElement | null
  /** Volver a lo que toca; null si la acción abierta ya es lo que toca. */
  back: (() => void) | null
  /** Pasar a otra acción del mismo pedido. */
  go: (action: OrderAction, extra?: Extra) => void
  /** Hecho: se cierra el cajón y se vuelve a donde estaba (o a lo que seguía, `luego`). */
  done: () => void
  /** Se cambió de acción dentro del cajón: la nueva lleva el foco a su título. */
  switched: boolean
  setDirty: (dirty: boolean) => void
}

const Drawer = createContext<DrawerContext | null>(null)

/** Lo que una acción sabe del cajón que la muestra. */
export function useInDrawer(): DrawerContext {
  const context = useContext(Drawer)
  if (!context) throw new Error("Esta acción va dentro del cajón del pedido")
  return context
}

/** Los botones de una acción, en el lugar fijo del cajón. */
export function ActionButtons({ children }: { children: ReactNode }) {
  const { buttons } = useInDrawer()
  const row = (
    <div className="flex w-full flex-wrap gap-2 [&>*]:min-h-10 [&>*]:min-w-0 [&>*]:flex-1 touch:[&>*]:min-h-11">
      {children}
    </div>
  )
  return buttons ? createPortal(row, buttons) : null
}

export interface ActionFormProps {
  title: string
  description?: ReactNode
  children?: ReactNode
  onSubmit: (event: FormEvent) => void
  isSubmitting?: boolean
  isDirty?: boolean
  error?: string | null
  submitLabel: string
  submitDisabled?: boolean
  isLoading?: boolean
  /** Una acción más entre «Volver» y la principal («No coincide»). */
  secondaryAction?: { label: string; onClick: () => void; disabled?: boolean }
  /** Lleva el foco a su título al aparecer (al pasar de «Confirmar» a «No coincide»). */
  focusTitle?: boolean
  /** Los botones van dentro del formulario (los pone quien lo usa), no en el pie del cajón. */
  inlineButtons?: boolean
  /** Lo que pasa los props de `FormDrawer` también los acepta (no se usan aquí). */
  open?: boolean
  dock?: boolean
  cancelLabel?: string
  onClose?: () => void
}

/**
 * Un formulario de acción dentro del cajón (`useAppForm` con `useFormSurface`, o `useFormSubmit`):
 * su título, sus campos y, abajo, «Volver» (si se llegó desde el ⋯), la secundaria y la principal,
 * en el lugar fijo del cajón. Lo escrito cuenta como cambio: cerrar con algo escrito pregunta.
 */
export function ActionForm({
  title,
  description,
  children,
  onSubmit,
  isSubmitting = false,
  isDirty = false,
  error,
  submitLabel,
  submitDisabled,
  isLoading,
  secondaryAction,
  focusTitle = false,
  inlineButtons = false,
}: ActionFormProps) {
  const drawer = useInDrawer()
  const heading = useRef<HTMLHeadingElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al aparecer.
  useEffect(() => {
    if (drawer.switched || focusTitle) heading.current?.focus()
  }, [])
  // Los botones van en el lugar fijo del cajón, fuera del `<form>`: la principal lo envía.
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    drawer.setDirty(isDirty && !isSubmitting)
  }, [drawer.setDirty, isDirty, isSubmitting])
  useEffect(() => () => drawer.setDirty(false), [drawer.setDirty])
  return (
    <form ref={form} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <div className="flex flex-col gap-0.5">
        <h3
          ref={heading}
          tabIndex={-1}
          className="font-heading text-base font-semibold outline-none"
        >
          {title}
        </h3>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {isLoading ? <LoadingState message="Cargando…" /> : children}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {inlineButtons ? null : (
        <ActionButtons>
          {drawer.back ? (
            <Button type="button" variant="outline" onClick={drawer.back}>
              Volver
            </Button>
          ) : null}
          {secondaryAction ? (
            <Button
              type="button"
              variant="outline"
              disabled={secondaryAction.disabled}
              onClick={secondaryAction.onClick}
            >
              {secondaryAction.label}
            </Button>
          ) : null}
          <SubmitButton
            onClick={() => form.current?.requestSubmit()}
            pending={isSubmitting}
            disabled={submitDisabled || isLoading}
            className="basis-40 grow-[2]"
          >
            {submitLabel}
          </SubmitButton>
        </ActionButtons>
      )}
    </form>
  )
}

/** El ⋯ de las correcciones del pedido (y «Kevin no viene hoy», y su página). */
function CorrectionsMenu({
  order,
  corrections,
  onPick,
  onNoShow,
}: {
  order: OrderDetail
  corrections: Correction[]
  onPick: (action: OrderAction) => void
  /** «Kevin no viene hoy»: el repartidor de esta entrega de hoy no vino (decisión 20). */
  onNoShow?: () => void
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-11 shrink-0"
            aria-label={`Más: corregir el pedido ${order.number}`}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        {corrections.map((c) => (
          <DropdownMenuItem key={c.action} className="min-h-11" onClick={() => onPick(c.action)}>
            {c.label}
          </DropdownMenuItem>
        ))}
        {onNoShow && order.courierName ? (
          <DropdownMenuItem className="min-h-11" onClick={onNoShow}>
            {order.courierName} no viene hoy
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem
          className="min-h-11"
          onClick={() =>
            void navigate({
              to: "/s/$id/orders/$orderId",
              params: { id: store.id, orderId: order.id },
            })
          }
        >
          Ver la página del pedido
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * «Te toca»: la caja de lo que espera a quien mira, con su único botón («Pasar a…», «Ver y
 * confirmar»…); sin nada que hacer, «Sigue solo». Al tocar el botón, la acción se abre aquí mismo
 * (`children`) y se confirma. Es la misma en el cajón de Despachos y en la Bandeja.
 */
function TeToca({
  order,
  label,
  person,
  text,
  button,
  onOpen,
  menu,
  children,
}: {
  order: OrderDetail
  label: string
  person: boolean
  text: string
  /** El botón de la caja; null: no hay nada que abrir. */
  button: string | null
  onOpen: () => void
  menu: ReactNode
  /** La acción abierta: ocupa el lugar de la caja. */
  children?: ReactNode
}) {
  return (
    <section aria-label={label} className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{label}</h3>
        {menu}
      </div>
      {children ? (
        <div
          className={cn(
            "rounded-2xl border p-4",
            person ? "border-primary/40 bg-primary-soft/30" : "bg-muted/60",
          )}
        >
          {children}
        </div>
      ) : (
        <div
          className={cn(
            "flex flex-col gap-3 rounded-2xl border p-4",
            person ? "border-primary/40 bg-primary-soft/30" : "bg-muted/60",
          )}
        >
          <div className="flex flex-col gap-1">
            <p className="font-semibold">{STEP[order.step].label}</p>
            <p className="text-sm text-muted-foreground">{text}</p>
          </div>
          {button ? (
            <Button className="min-h-11 w-full" onClick={onOpen}>
              {button}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  )
}

/** Foto, «0049 · Valeria Núñez», lo que lleva y la etapa: el encabezado del pedido. */
function PanelHeader({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const first = order.lines[0]
  const more = order.lines.length - 1
  return (
    <header className="flex items-start gap-3">
      <Photo
        storeId={store.id}
        photoId={first?.photoId ?? null}
        alt=""
        className="size-16 shrink-0 rounded-xl"
      />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <h3 className="font-heading text-lg leading-tight font-semibold">
          {order.number} · {order.customerName}
        </h3>
        {first ? (
          <p className="text-sm text-muted-foreground">
            {first.productName}
            {first.variantName === "Única" ? "" : ` · ${first.variantName}`}
            {more > 0 ? ` · +${more}` : ""}
          </p>
        ) : null}
        <StepBadge step={order.step} />
      </div>
    </header>
  )
}

/** Una fila de datos: su nombre a un lado y lo que dice al otro. */
function Fact({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Clock3
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-start gap-x-2 text-sm">
      <span className="flex items-center gap-2 py-0.5 text-muted-foreground">
        <Icon aria-hidden className="size-4 shrink-0" />
        {label}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-0.5">{children}</div>
    </div>
  )
}

/** Entrega, Cómo sale, Dirección y Cobro: lo que se necesita para decidir, del servidor. */
function PanelFacts({ order, onMove }: { order: OrderDetail; onMove: (() => void) | null }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const parcel = order.deliveryType === "ParcelService"
  const pickup = order.deliveryType === "OnSitePickup"
  const handed =
    order.state === "delivered" ? order.path.find((p) => p.step === "delivered")?.done : null
  const day = order.deliverOn
    ? dayName(order.deliverOn, today).replace(/^./, (c) => c.toUpperCase())
    : null
  const m = (cents: number) => money(cents, order.currency)
  const due = order.balance.dueCents
  return (
    <div className="flex flex-col gap-3">
      <Fact icon={CalendarClock} label="Entrega">
        <b className="font-semibold">
          {handed
            ? `Entregado · ${stamp(handed.at, store.timeZone)}`
            : day
              ? `${day}${order.slot ? `, ${order.slot.label}` : ""}`
              : "Sin día todavía"}
        </b>
        {order.deliveryZone ? (
          <span className="text-muted-foreground">{order.deliveryZone}</span>
        ) : null}
      </Fact>
      <Fact icon={Bike} label="Cómo sale">
        <span className="flex flex-wrap items-center gap-x-3">
          <b className="font-semibold">
            {parcel
              ? [order.agency ?? "Por agencia", order.tracking ? `N.º ${order.tracking}` : null]
                  .filter(Boolean)
                  .join(" · ")
              : pickup
                ? "Lo recoge en la tienda"
                : (handed ? `Lo entregó ${handed.name}` : order.courierName) ||
                  "Sin repartidor todavía"}
          </b>
          {onMove ? (
            <Button variant="link" className="h-auto min-h-11 p-0 touch:min-h-11" onClick={onMove}>
              Pasar a…
            </Button>
          ) : null}
        </span>
      </Fact>
      {pickup ? null : (
        <Fact icon={MapPin} label="Dirección">
          {order.address ? (
            <span className="font-semibold">
              <AddressText address={order.address} />
            </span>
          ) : order.state !== "delivered" && order.state !== "cancelled" ? (
            <span className="font-semibold text-warning-foreground">Falta la dirección</span>
          ) : null}
        </Fact>
      )}
      {order.state === "cancelled" ? null : (
        <Fact icon={Banknote} label="Cobro">
          <b className="font-semibold">
            {order.balance.paid
              ? `Pagado ${m(order.totalCents)}`
              : due > 0
                ? order.paymentCollection === "on_delivery" && order.balance.confirmedCents === 0
                  ? `${m(due)} en la puerta`
                  : `Falta ${m(due)}`
                : m(order.totalCents)}
          </b>
        </Fact>
      )}
    </div>
  )
}

/** «Cómo va»: los pasos del pedido, en vertical, con las mismas etiquetas de etapa que Despachos. */
function ComoVa({ order }: { order: OrderDetail }) {
  const items: { step: OrderDetail["step"]; status: "done" | "current" | "pending" }[] =
    order.path.map((item) => ({
      step: item.step,
      status: item.status === "done" ? "done" : item.status === "current" ? "current" : "pending",
    }))
  // Las salidas (no se entregó, vuelve a la tienda, anulado) son el paso de ahora, al final.
  if (!items.some((item) => item.step === order.step))
    items.push({ step: order.step, status: "current" })
  return (
    <section aria-label="Cómo va" className="flex flex-col gap-2 border-t pt-4">
      <h3 className="text-sm font-semibold">Cómo va</h3>
      <ol className="flex flex-col">
        {items.map((item, index) => (
          <li
            key={item.step}
            aria-current={item.status === "current" ? "step" : undefined}
            className="relative flex items-center gap-3 py-1.5 text-sm"
          >
            {index < items.length - 1 ? (
              <span aria-hidden className="absolute top-5 left-[0.4rem] h-full w-px bg-border" />
            ) : null}
            <span
              aria-hidden
              className={cn(
                "z-10 size-[0.9rem] shrink-0 rounded-full border-2",
                item.status === "done" && "border-success bg-success",
                item.status === "current" && "border-primary bg-primary",
                item.status === "pending" && "border-muted-foreground/40 bg-background",
              )}
            />
            <span
              className={cn(
                item.status === "current" && "font-semibold text-primary",
                item.status === "pending" && "text-muted-foreground",
              )}
            >
              {STEP[item.step].label}
              <span className="sr-only">
                {item.status === "done"
                  ? ": hecho"
                  : item.status === "current"
                    ? ": ahora"
                    : ": falta"}
              </span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

export interface OrderPanelProps {
  orderId: string
  action?: OrderAction
  paymentId?: string
  caseId?: string
  topicId?: string
  chargeId?: string
  next?: OrderAction
  /** Soltada en Despachos: «Pasar a…» ya lleno con adónde se soltó. */
  destination?: Destination
  /** Terminado (o cerrado): el cajón se cierra; la Bandeja deja la acción y sigue en el pedido. */
  onClose: () => void
  /** En la Bandeja: sin «Escribirle» (ya está en el chat), con «Ver en Despachos» y siempre «Volver». */
  inChat?: boolean
}

/**
 * El pedido con lo que toca, UNA sola pieza (decisión del rediseño de Entregas): el cajón de
 * Despachos y el costado de la Bandeja la usan igual. Devuelve sus partes: el cuerpo (encabezado,
 * «Te toca», datos de la entrega, «Cómo va» y lo demás del pedido) y el pie (los botones de la acción,
 * «Escribirle» o «Ver en Despachos» y «Cambiar el pedido»); quien la monta pone el marco.
 */
export function useOrderPanel({
  orderId,
  action: asked,
  paymentId,
  caseId: askedCase,
  topicId,
  chargeId,
  next,
  destination,
  onClose,
  inChat = false,
}: OrderPanelProps) {
  const { store } = useStoreContext()
  const can = (p: string) => store.permissions.includes(p)
  const detail = useOrder(orderId)
  const drawer = useOrderDrawer()
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  // Lo que se abrió primero: al cambiar de acción, la nueva lleva el foco a su título.
  const opened = `${asked ?? ""}-${paymentId ?? ""}-${askedCase ?? ""}-${topicId ?? ""}`
  const first = useRef(opened)
  const order = detail.data
  const m = (cents: number) => money(cents, order?.currency ?? store.currency)
  const task = order?.toDo ? taskOf(order.toDo, m, storeToday(store.timeZone)) : null
  // El reclamo que toca se decide al abrir: al terminarlo, el cajón sigue en eso aunque el pedido
  // ya no tenga nada que hacer, y dice cómo quedó.
  const openedWith = useRef<{ topic?: string } | null>(null)
  if (order && openedWith.current === null)
    openedWith.current = { topic: order.toDo?.kind === "topic" ? order.toDo.topicId : undefined }
  // Lo que se hace lo pide la dirección o el botón de «Te toca»: sin nada pedido, se ve la caja.
  const action = asked
  const topic = topicId ?? openedWith.current?.topic
  // El caso del pedido, para decir su paso siguiente cuando no le toca nada a quien mira.
  const followCase = useFollowCase(order)
  // El caso de la acción: el de la dirección, el de lo que toca o el que sigue abierto.
  const caseId =
    askedCase ??
    (order?.toDo?.kind === "return_case" ? order.toDo.caseId : undefined) ??
    order?.cases.find((c) => caseOpen(c.state))?.id
  const corrections = order ? correctionsOf(order, can, store.timeZone) : []
  const context: DrawerContext = {
    orderId,
    buttons,
    // Volver a la caja de «Te toca»; null si la acción abierta es lo que toca y ya se vino de ahí.
    back:
      action && (inChat || action !== task?.action)
        ? () => drawer.switchTo(orderId, undefined)
        : null,
    go: (next, extra) => drawer.switchTo(orderId, next, extra),
    done: next ? () => drawer.switchTo(orderId, next) : onClose,
    switched: first.current !== opened,
    setDirty,
  }
  const delivered = order?.state === "delivered"
  const returned = delivered ? order?.cases[0] : undefined
  const following = caseId ?? order?.cases[0]?.id
  // Lo que le toca a quien mira se dice siempre, aunque se haya abierto otra acción (del ⋯). Al
  // soltar una entrega, lo que toca es pasarla a donde se soltó.
  const dropped = Boolean(destination) && action === "reschedule"
  const person = Boolean(task) || dropped
  const follow = order ? followText(order, followCase) : null
  void returned

  let body: ReactNode = null
  if (detail.isError)
    body = <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  else if (!order) body = <LoadingState message="Cargando pedido" />
  else if (order.test) body = <TestOrderBody order={order} />
  else {
    const canMove = corrections.some((c) => c.action === "reschedule")
    body = (
      <div className="flex flex-col gap-5">
        <PanelHeader order={order} />
        <TeToca
          order={order}
          label={person ? "Te toca" : (follow?.label ?? "Sigue solo")}
          person={person}
          text={task ? task.text : (follow?.text ?? "")}
          button={task?.action ? task.button : null}
          onOpen={() =>
            task?.action
              ? drawer.switchTo(orderId, task.action, order.toDo ? extraOf(order.toDo) : {})
              : undefined
          }
          menu={
            <CorrectionsMenu
              order={order}
              corrections={corrections}
              onPick={(next) => drawer.switchTo(orderId, next)}
              onNoShow={
                can("deliveries") &&
                order.courierId &&
                leavesToday(order, storeToday(store.timeZone))
                  ? () => drawer.noShow(order.courierId as string)
                  : undefined
              }
            />
          }
        >
          {action ? (
            <>
              {/* Lo que vuelve a la tienda dice primero qué pasó, antes de elegir su día. */}
              {action === "reschedule" && isBack(order) ? <DoorBlock order={order} /> : null}
              <ActionInView key={`${action}-${destination ? JSON.stringify(destination) : ""}`}>
                <ActionPanel
                  // Soltarla otra vez en otro lado vuelve a llenar «Pasar a…» con lo nuevo.
                  key={`${action}-${paymentId ?? ""}-${caseId ?? ""}-${topic ?? ""}-${action === "reschedule" && destination ? JSON.stringify(destination) : ""}`}
                  order={order}
                  action={action}
                  paymentId={paymentId}
                  caseId={caseId}
                  topicId={topic}
                  chargeId={chargeId}
                  destination={action === "reschedule" ? destination : undefined}
                />
              </ActionInView>
            </>
          ) : following && !task ? (
            <CaseFollowOf caseId={following} order={order} />
          ) : undefined}
        </TeToca>
        {/* Lo de la puerta (el pago al recibir, o qué pasó si no se entregó), con lo que toca. */}
        {!action || action === "pack" ? (
          <>
            <PickupBlock order={order} />
            <DoorBlock order={order} />
          </>
        ) : null}
        <PanelFacts
          order={order}
          onMove={
            canMove && action !== "reschedule" ? () => drawer.switchTo(orderId, "reschedule") : null
          }
        />
        <ComoVa order={order} />
        <OrderSide order={order} />
      </div>
    )
  }

  const footer =
    order && !order.test ? (
      <div className="flex w-full flex-col gap-2">
        {/* Los botones de la acción abierta (confirmar, guardar), fijos al pie. */}
        <div ref={setButtons} className="w-full empty:hidden" />
        <div className="flex flex-wrap gap-2 [&>*]:min-h-11 [&>*]:flex-1">
          {inChat ? <OpenDispatch order={order} /> : <OpenChat order={order} />}
          {corrections.some((c) => c.action === "change") ? (
            <Button variant="outline" onClick={() => drawer.switchTo(orderId, "change")}>
              <Pencil aria-hidden />
              Cambiar el pedido
            </Button>
          ) : null}
        </div>
      </div>
    ) : (
      <div ref={setButtons} className="w-full empty:hidden" />
    )

  return {
    order,
    detail,
    dirty,
    body: <Drawer.Provider value={context}>{body}</Drawer.Provider>,
    footer,
  }
}

/** El pedido en el cajón: encima de la pantalla, o al lado en el día de Despachos. */
/**
 * Al abrir una acción, el cajón baja hasta su formulario y pone el foco en su primer campo: con el
 * motivo arriba, el formulario quedaba bajo el pliegue sin ninguna señal. Sin animación si la persona
 * prefiere movimiento reducido. Envuelve al `ActionPanel`; con otra acción se vuelve a montar.
 */
/** La caja que se desplaza alrededor (la del `ScrollArea` del cajón), no la página. */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let at = el.parentElement; at && at !== document.body; at = at.parentElement) {
    const { overflowY } = getComputedStyle(at)
    if ((overflowY === "auto" || overflowY === "scroll") && at.scrollHeight > at.clientHeight)
      return at
  }
  return null
}

function ActionInView({ children }: { children: ReactNode }) {
  const mark = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Un rato después: el formulario ya está dibujado y el cajón terminó de abrir (y de poner su
    // foco). Solo se desplaza el cajón, no la página.
    // Si la persona ya tocó o escribió algo (abrió una lista, por ejemplo), no se le mueve nada ni se
    // le quita el foco: eso le cerraría lo que abrió.
    let touched = false
    const touch = () => {
      touched = true
    }
    for (const kind of ["pointerdown", "keydown"] as const)
      document.addEventListener(kind, touch, { capture: true, once: true })
    const timer = window.setTimeout(() => {
      const form = mark.current
      if (!form || touched || form.contains(document.activeElement)) return
      const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      const box = scrollerOf(form)
      if (box) {
        const seen = box.getBoundingClientRect()
        const at = form.getBoundingClientRect()
        // Solo si el formulario empieza fuera de lo que se ve del cajón.
        if (at.top < seen.top || at.top > seen.bottom - 80)
          box.scrollTo({
            top: at.top - seen.top + box.scrollTop - 16,
            behavior: still ? "auto" : "smooth",
          })
      }
      const field = form.querySelector<HTMLElement>(
        "input:not([type=hidden]):not([disabled]), select, textarea, [role=radio], [role=combobox], button[aria-pressed]",
      )
      const target = field ?? form.querySelector<HTMLElement>("h2, h3, legend")
      if (target && !field) target.tabIndex = -1
      target?.focus({ preventScroll: true })
    }, 300)
    return () => {
      window.clearTimeout(timer)
      for (const kind of ["pointerdown", "keydown"] as const)
        document.removeEventListener(kind, touch, { capture: true })
    }
  }, [])
  return (
    <div ref={mark} className="scroll-mt-4">
      {children}
    </div>
  )
}

export function OrderDrawer({
  beside = false,
  narrow = false,
  ...props
}: OrderPanelProps & {
  /** En la columna lateral (el día de Despachos, en una ventana ancha); si no, encima. */
  beside?: boolean
  /**
   * Pegado a la lista del día de Despachos en escritorio grande: abre angosto (se ensancha
   * arrastrando su borde) para que al centro sigan cabiendo «Repartidores» o el mapa.
   */
  narrow?: boolean
}) {
  const isMobile = useIsMobile()
  const panel = useOrderPanel(props)
  return (
    <DetailDrawer
      open
      // Lo que se confirma aquí se decide antes de seguir: cajón encima de la pantalla, salvo en el
      // día de Despachos, donde va al lado para seguir viendo lo que viene.
      dock={beside}
      size={narrow ? "md" : "lg"}
      title={panel.order ? `Pedido ${panel.order.number}` : "Pedido"}
      isLoading={panel.detail.isPending}
      isDirty={panel.dirty}
      onClose={props.onClose}
      // En el celular, a pantalla completa y con «Volver»: nada queda debajo de la barra de abajo.
      closeLabel={isMobile ? "Volver" : undefined}
      className={isMobile ? "data-[swipe-axis=y]:[--drawer-content-height:100dvh]" : undefined}
      footer={panel.footer}
    >
      {panel.body}
    </DetailDrawer>
  )
}

/**
 * Lo demás del pedido, debajo de «Cómo va»: su cambio o devolución (si tiene), el carrito, el saldo,
 * la factura y la clienta.
 */
function OrderSide({ order }: { order: OrderDetail }) {
  const drawer = useInDrawer()
  return (
    <div className="flex flex-col gap-4 border-t pt-4">
      <CaseBlocks order={order} />
      <Cart order={order} />
      {showBalance(order) ? (
        <Balance
          order={order}
          onUndo={(payment) => drawer.go("undo", { payment })}
          onWaive={(charge) => drawer.go("waive", { charge })}
          onRefund={() => drawer.go("money_refund")}
        />
      ) : null}
      <InvoiceBlock order={order} onIssue={() => drawer.go("invoice")} />
      <TaxOrder order={order} />
      <Customer order={order} />
      <Origin order={order} />
    </div>
  )
}

/**
 * «Ver en Despachos»: el pedido marcado en su día. Solo en la Bandeja y a quien reparte
 * (`deliveries`), con un pedido que todavía no se anuló.
 */
function OpenDispatch({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  if (!store.permissions.includes("deliveries") || order.state === "cancelled") return null
  return (
    <Button
      variant="outline"
      onClick={() =>
        void navigate({
          to: "/s/$id/dispatch",
          params: { id: store.id },
          search: { ...(order.deliverOn ? { day: order.deliverOn } : {}), order: order.id },
        } as unknown as Parameters<typeof navigate>[0])
      }
    >
      <Truck aria-hidden />
      Ver en Despachos
    </Button>
  )
}

/** De qué pantalla se sale a la Bandeja, para que ella diga «Volver a Despachos». */
const FROM: [RegExp, string][] = [
  [/\/dispatch$/, "dispatch"],
  [/\/orders(\/[^/]+)?$/, "orders"],
  [/\/customers(\/[^/]+)?$/, "customers"],
  [/\/cash$/, "cash"],
  [/\/s\/[^/]+\/?$/, "home"],
]

/**
 * «Abrir el chat»: la conversación de la Bandeja donde se vendió, con el pedido a la vista en su
 * ficha. La Bandeja es el centro: desde ahí se hace casi todo lo del pedido. Sale con un paso en
 * el historial, así «Volver» (o «Atrás») deja la pantalla como estaba, con este cajón abierto. Solo
 * si el pedido tiene chat y quien mira atiende chats (`sales.handle`, que la Bandeja también pide);
 * en la Bandeja misma no hace falta.
 */
function OpenChat({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const router = useRouter()
  const path = router.state.location.pathname
  const chat = order.chatId
  if (!chat || !store.permissions.includes("sales.handle") || path.endsWith("/inbox")) return null
  const from = FROM.find(([pattern]) => pattern.test(path))?.[1]
  // La dirección de donde sale (vista, día, filtros y este pedido abierto), para que la Bandeja
  // vuelva exactamente ahí: «Volver a Despachos · Repartidores, hoy».
  const back = router.state.location.searchStr.replace(/^\?/, "")
  return (
    <Button
      variant="outline"
      onClick={() =>
        void navigate({
          to: "/s/$id/inbox",
          params: { id: store.id },
          search: { chat, ...(from ? { from } : {}), ...(from && back ? { back } : {}) },
        })
      }
    >
      <MessageCircle aria-hidden />
      Escribirle
    </Button>
  )
}

/**
 * Un reclamo sin pedido (lo anotó Sofi en una conversación sin compra): el mismo cajón, solo con el
 * tema, su historia y «Cerrar el tema».
 */
function TopicDrawer({ topicId, onClose }: { topicId: string; onClose: () => void }) {
  const isMobile = useIsMobile()
  const topic = useTopic(topicId).data
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const context: DrawerContext = {
    orderId: null,
    buttons,
    back: null,
    go: () => {},
    done: onClose,
    switched: false,
    setDirty,
  }
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      title={topic?.customer ? `Reclamo · ${topic.customer}` : "Reclamo"}
      description={topic ? topic.reason : undefined}
      isDirty={dirty}
      onClose={onClose}
      footer={isMobile && !topic?.closed ? <div ref={setButtons} className="w-full" /> : undefined}
    >
      <Drawer.Provider value={context}>
        <div className="flex flex-col gap-4">
          <TopicPanel topicId={topicId} />
          {isMobile ? null : (
            <div
              ref={setButtons}
              className="sticky bottom-0 z-10 border-t bg-card py-3 empty:hidden"
            />
          )}
        </div>
      </Drawer.Provider>
    </DetailDrawer>
  )
}
