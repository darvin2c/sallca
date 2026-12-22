import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useIsMobile,
} from "@shared/ui"
import {
  DetailDrawer,
  DetailPanel,
  ErrorState,
  LoadingState,
  SubmitButton,
  useDockDecision,
} from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import {
  Banknote,
  Bike,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  type Clock3,
  ExternalLink,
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
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { createPortal } from "react-dom"
import { QuickMove } from "../deliveries"
import { actionName } from "../lib/action-words"
import { api } from "../lib/api"
import type { CardToDo } from "../lib/home"
import { followText, ORDER_ACTIONS, type OrderAction, taskOf } from "../lib/my-turn"
import { STEP } from "../lib/order-steps"
import { dayName, NOT_SHIPPED, type OrderDetail, storeToday } from "../lib/orders"
import { caseOpen } from "../lib/return-cases"
import { money } from "../lib/store"
import { AddressText, Photo, StepBadge } from "../parts"
import { useStoreContext } from "../stores"
import {
  FloatingActionSlot,
  FloatingActionSlotProvider,
  PAIR_FITS,
  useActionSlot,
  useActionSlotFloating,
  useMediaQuery,
  useNarrow,
} from "./action-slot"
import { ActionPanel } from "./actions"
import { type Correction, correctionsOf, menuCorrectionsOf } from "./corrections"
import { DoorBlock, PickupBlock } from "./door"
import { InvoiceBlock } from "./invoice"
import { Balance, Cart, Customer, Origin, showBalance, stamp, TestOrderBody } from "./parts"
import { CaseBlocks, CaseFollowOf, useFollowCase } from "./return-case"
import { CitaSteps, ServiceFooter, ServiceSection, useServiceOrder } from "./service"
import { TaxOrder } from "./tax"
import { TopicPanel, useTopic } from "./topic"

/**
 * El cajón «pedido + lo que toca» (lienzo de Pedidos, decisiones 12, 13 y 30): UNO para toda la
 * app. Lo abren la lista y su «Te toca · N», la página del pedido y su ⋯, Inicio y Entregas.
 * Ningún botón actúa en un toque: cada uno abre este cajón y aquí se confirma, con el pedido a la
 * vista. Cada acción llama a la operación de siempre del pedido (`apps/api/src/pedidos.ts`, la
 * misma de Entregas y de Sofi): el cajón no repite reglas ni recalcula el saldo.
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
   * Adónde se soltó la entrega en Entregas: «Cambiar el día» ya lleno (`día~franja~repartidor`, lo que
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
 * En Pedidos y en «El día» de Entregas, en una ventana ancha, el cajón va en la columna lateral y la
 * lista sigue a la vista; en las demás pantallas, encima. La pantalla lo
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
  // Antes de pintar: con `?order=` en la dirección, el pedido sale directo al lado, sin parpadeo.
  useLayoutEffect(() => {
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
 * El día de Entregas en escritorio pone el cajón pegado a su lista, como una extensión de ella, y
 * el mapa o los repartidores se corren a la derecha (propuesta UX de Entregas, entrega 1): la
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

/** Dónde quedó la pantalla en cada paso del historial, para reponerla al volver con «Atrás». */
const places = new Map<string, number>()

/** Lo que hace quien ya se desliza por su cuenta: desde ahí no se le mueve la pantalla. */
const OWN_SCROLL = ["wheel", "touchstart", "pointerdown", "keydown"] as const

/**
 * Pone la ventana en ese lugar. Si la lista se está cargando otra vez (la app la guarda cinco
 * minutos) todavía no llega hasta ahí: se espera a que crezca.
 */
function scrollToPlace(top: number) {
  const arrived = () => {
    window.scrollTo({ top })
    return window.scrollY >= top - 1
  }
  if (arrived()) return () => {}
  const observer = new ResizeObserver(() => {
    if (arrived()) stop()
  })
  const limit = setTimeout(() => stop(), 10_000)
  const stop = () => {
    observer.disconnect()
    clearTimeout(limit)
    for (const own of OWN_SCROLL) window.removeEventListener(own, stop)
  }
  for (const own of OWN_SCROLL) window.addEventListener(own, stop, { passive: true })
  observer.observe(document.body)
  return stop
}

/**
 * Abrir, cambiar o cerrar el pedido (también con «Atrás») no mueve la pantalla de abajo: el
 * enrutador la sube al principio en cada cambio de la dirección, y la lista perdería su lugar.
 * Volver a una pantalla anterior (de la página de un pedido a la lista) la repone donde quedó. No
 * se usa `scrollRestoration` del enrutador: repone también lo que se desliza por dentro (el chat
 * de la Bandeja, las columnas de Entregas), que ya decide cada pantalla.
 */
function useKeepPlace() {
  const router = useRouter()
  useEffect(() => {
    let place: number | null = null
    let stop = () => {}
    // Cada paso del historial tiene su clave; avanzar estrena una, volver repite la de antes.
    const stepOf = (location: { state: unknown }) =>
      (location.state as { __TSR_key?: string }).__TSR_key ?? ""
    const shown = (search: unknown) => {
      const { order, topic, action } = search as Record<string, unknown>
      return [order, topic, action].join("~")
    }
    const before = router.subscribe("onBeforeLoad", ({ pathChanged, fromLocation, toLocation }) => {
      const drawerOnly =
        !pathChanged && fromLocation && shown(fromLocation.search) !== shown(toLocation.search)
      stop()
      // Se sale a otra pantalla con el cajón abierto: cerrar otro después ya no es «Atrás».
      if (pathChanged) openedHere = false
      if (fromLocation) places.set(stepOf(fromLocation), window.scrollY)
      // Volver a cargar la misma pantalla no la mueve.
      const same = fromLocation && stepOf(fromLocation) === stepOf(toLocation)
      if (drawerOnly) place = window.scrollY
      else place = same ? null : (places.get(stepOf(toLocation)) ?? null)
    })
    const after = router.subscribe("onRendered", () => {
      if (place !== null) stop = scrollToPlace(place)
      place = null
    })
    return () => {
      stop()
      before()
      after()
    }
  }, [router])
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
      // Lo que Sofi no supo se responde en su chat, en la Bandeja.
      if (item.kind === "topic" && item.question)
        void navigate({
          to: "/s/$id/inbox",
          params: (previous: Record<string, string>) => previous,
          search: { chat: item.conversationId },
        } as unknown as Parameters<typeof navigate>[0])
      else if (item.orderId) open(item.orderId, action, extraOf(item))
      else if (item.kind === "topic") {
        openedHere = true
        go({ topic: item.topicId }, false)
      }
    },
    /** Un reclamo (de un pedido o no): la misma ventana que abre su «Te toca». */
    openTopic: (topicId: string, orderId: string | null | undefined) => {
      if (orderId) open(orderId, "topic", { topic: topicId })
      else {
        openedHere = true
        go({ topic: topicId }, false)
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
  useKeepPlace()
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
      // cargar Entregas con un pedido abierto, o al pasar de la semana al día), se abre de nuevo.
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

// Qué se puede corregir en cada estado, y qué va en el ⋯: en `./corrections`.
export { type Correction, correctionsOf }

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
  /**
   * Hecho: se vuelve a donde se estaba. Con el pedido ya abierto, al pedido, como en la Bandeja y
   * en su página; si la acción se abrió directo desde una lista, se cierra (o a lo que seguía, `next`).
   */
  done: () => void
  /** Se cambió de acción dentro del cajón: la nueva lleva el foco a su título. */
  switched: boolean
  setDirty: (dirty: boolean) => void
  /**
   * La acción va en su propio cajón (`ActionSheet`): el formulario le pasa su título y su
   * explicación, y sus botones van al pie de ese cajón.
   */
  setHead?: (head: { title: string; description?: string }) => void
}

const Drawer = createContext<DrawerContext | null>(null)

/** Lo que una acción sabe del cajón que la muestra. */
export function useInDrawer(): DrawerContext {
  const context = useContext(Drawer)
  if (!context) throw new Error("Esta acción va dentro del cajón del pedido")
  return context
}

/** Los botones de una acción, en el lugar fijo del cajón. Un texto largo pasa a dos líneas: no se corta. */
export function ActionButtons({ children }: { children: ReactNode }) {
  const { buttons } = useInDrawer()
  const row = (
    <div className="flex w-full flex-wrap gap-2 [&>*]:h-auto [&>*]:min-h-10 [&>*]:min-w-0 [&>*]:flex-1 [&>*]:py-1.5 [&>*]:leading-tight [&>*]:whitespace-normal touch:[&>*]:min-h-11">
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
  // En su propio cajón, el título y la explicación van arriba, en la cabecera de ese cajón.
  const sheet = drawer.setHead
  const plain = typeof description === "string" ? description : undefined
  useEffect(() => {
    sheet?.({ title, description: plain })
  }, [sheet, title, plain])
  return (
    <form ref={form} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      {sheet ? (
        description && !plain ? (
          <div className="text-sm text-muted-foreground">{description}</div>
        ) : null
      ) : (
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
      )}
      {isLoading ? <LoadingState message="Cargando…" /> : children}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      {inlineButtons ? null : (
        <ActionButtons>
          {/* En su propia caja, la × de la cabecera ya cierra sin hacer nada: no hay otro «Cancelar». */}
          {drawer.back && !sheet ? (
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
  extra = [],
}: {
  order: OrderDetail
  corrections: Correction[]
  /** Lo de una venta de servicio: «Cancelar cita» y «No vino». */
  extra?: { label: string; onSelect: () => void }[]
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
        {extra.map((item) => (
          <DropdownMenuItem key={item.label} className="min-h-11" onClick={item.onSelect}>
            {item.label}
          </DropdownMenuItem>
        ))}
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
 * «Te toca»: la caja de lo que espera a quien mira, con su único botón («Cambiar el día», «Ver y
 * confirmar»…); sin nada que hacer, «Sigue solo». Al tocar el botón, la acción se abre aquí mismo
 * (`children`) y se confirma. Es la misma en el cajón de Entregas y en la Bandeja.
 */
function TeToca({
  ref,
  label,
  person,
  text,
  button,
  onOpen,
  menu,
  children,
}: {
  /** Recibe el foco al terminar una acción. */
  ref?: Ref<HTMLElement>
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
    // Una sola tarjeta, como en el lienzo de la Bandeja: «Te toca» arriba, lo que toca y su botón.
    <section
      ref={ref}
      tabIndex={-1}
      aria-label={label}
      className={cn(
        "flex flex-col gap-3 rounded-2xl border p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
        person ? "border-primary/25 bg-primary-soft/60" : "bg-card",
      )}
    >
      <div className="-my-1 flex items-center justify-between gap-2">
        <h3
          className={cn(
            "text-xs font-bold tracking-wide uppercase",
            person ? "text-primary" : "text-muted-foreground",
          )}
        >
          {label}
        </h3>
        {menu}
      </div>
      {children ?? (
        <>
          <p className="text-sm">{text}</p>
          {button ? (
            <Button className="min-h-11 w-full" onClick={onOpen}>
              {button}
            </Button>
          ) : null}
        </>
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
        {/* El número ya va en el título del cajón («Pedido CR-0049»): aquí, la clienta. */}
        <h3 className="font-heading text-lg leading-tight font-semibold">{order.customerName}</h3>
        {first ? (
          <p className="text-sm text-muted-foreground">
            {first.productName}
            {first.variantName === "Única" ? "" : ` · ${first.variantName}`}
            {more > 0 ? ` · +${more}` : ""}
          </p>
        ) : null}
        <StepBadge step={order.step} service={order.service === true} />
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
              {actionName("reschedule")}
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

/** «Cómo va»: los pasos del pedido, en una barra, con las mismas etiquetas de etapa que Entregas. */
function ComoVa({ order }: { order: OrderDetail }) {
  const items: { step: OrderDetail["step"]; status: "done" | "current" | "pending" }[] =
    order.path.map((item) => ({
      step: item.step,
      status: item.status === "done" ? "done" : item.status === "current" ? "current" : "pending",
    }))
  // Las salidas (no se entregó, vuelve a la tienda, anulado) son el paso de ahora, al final.
  // Lo de antes queda hecho y lo que faltaba no se pinta: un solo «ahora», como en el lienzo.
  if (!items.some((item) => item.step === order.step)) {
    const exit = items.findIndex((item) => item.status !== "done")
    // Lo que se intentó (salió, iba en camino) quedó hecho; una anulación no lo da por hecho.
    if (exit >= 0 && order.step !== "cancelled") items[exit] = { ...items[exit], status: "done" }
    items.splice(exit >= 0 ? (order.step === "cancelled" ? exit : exit + 1) : items.length)
    items.push({ step: order.step, status: "current" })
  }
  // A lo ancho, en las cinco partes del lienzo de la Bandeja: Pide, Paga, Empacar, Sale y
  // Entregado. Cada paso del servidor (`order.path`) cae en su parte; un pedido contra entrega paga
  // al final, y una salida (no se entregó, anulado) se dice aparte, como su paso de ahora.
  const phases = PHASES.filter(
    (phase) => phase.id === "pide" || items.some((i) => phaseOf(i.step) === phase.id),
  )
  const exit = items.find((item) => item.status === "current" && !phaseOf(item.step))
  const nowItem = items.find((item) => item.status === "current")
  const nowPhase = nowItem ? phaseOf(nowItem.step) : null
  const states = phases.map((phase) => {
    if (phase.id === "pide") return "done" as const
    const mine = items.filter((item) => phaseOf(item.step) === phase.id)
    if (mine.some((item) => item.status === "current")) return "current" as const
    if (mine.length && mine.every((item) => item.status === "done")) return "done" as const
    return "pending" as const
  })
  const at = Math.max(
    states.lastIndexOf("current"),
    exit || !nowPhase ? states.lastIndexOf("done") : -1,
  )
  const label = exit ? STEP[exit.step].label : nowItem ? STEP[nowItem.step].label : null
  const finished = !exit && !nowItem && states.every((state) => state === "done")
  const pickup = order.deliveryType === "OnSitePickup"
  const nameOf = (phase: (typeof PHASES)[number]) =>
    phase.id === "sale" && pickup ? "Recojo" : phase.name
  return (
    <section aria-label="Cómo va" className="flex flex-col gap-2 rounded-2xl border bg-card p-3.5">
      {/* Lo que pasa ahora, en palabras: el paso del servidor; terminado, que ya se entregó. */}
      <h3 className="text-sm font-semibold">
        {finished
          ? `Listo: ${STEP[order.step].label.toLowerCase()}`
          : `Ahora: ${label ?? nameOf(phases[at] ?? PHASES[0])}`}
        <span className="font-normal text-muted-foreground">
          {" "}
          · paso {at + 1} de {phases.length}
        </span>
      </h3>
      <ol
        className="grid gap-1"
        style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))` }}
      >
        {phases.map((phase, index) => (
          <li
            key={phase.id}
            aria-current={states[index] === "current" ? "step" : undefined}
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span
              aria-hidden
              className={cn(
                "h-1.5 rounded-full",
                states[index] === "done" && "bg-primary",
                states[index] === "current" && "bg-primary/50",
                states[index] === "pending" && "bg-muted",
              )}
            />
            <span
              className={cn(
                "truncate text-xs",
                states[index] === "current"
                  ? "font-semibold text-foreground"
                  : "text-muted-foreground",
              )}
            >
              {states[index] === "done" ? "✓ " : ""}
              {nameOf(phase)}
              <span className="sr-only">
                {states[index] === "done"
                  ? ": hecho"
                  : states[index] === "current"
                    ? ": ahora"
                    : ": falta"}
              </span>
            </span>
          </li>
        ))}
      </ol>
      {exit ? (
        <Badge variant={STEP[exit.step].tone} className="self-start">
          {STEP[exit.step].label}
        </Badge>
      ) : null}
    </section>
  )
}

/** Las cinco partes de un pedido en la Bandeja (su lienzo), y en cuál cae cada paso del servidor. */
// Todos con la misma forma (lo que pasa con el pedido), para leerse de corrido: Pedido, Pago,
// Empaque, Envío (o Recojo, si lo recoge en la tienda) y Entrega.
const PHASES = [
  { id: "pide", name: "Pedido" },
  { id: "paga", name: "Pago" },
  { id: "empacar", name: "Empaque" },
  { id: "sale", name: "Envío" },
  { id: "entregado", name: "Entrega" },
] as const

function phaseOf(step: OrderDetail["step"]): (typeof PHASES)[number]["id"] | null {
  switch (step) {
    case "to_pay":
    case "to_confirm":
      return "paga"
    case "paid":
    case "preparing":
      return "empacar"
    case "to_ship":
    case "on_the_way":
    case "to_pick_up":
      return "sale"
    case "delivered":
    case "picked_up":
      return "entregado"
    default:
      return null
  }
}

export interface OrderPanelProps {
  orderId: string
  action?: OrderAction
  paymentId?: string
  caseId?: string
  topicId?: string
  chargeId?: string
  next?: OrderAction
  /** Soltada en Entregas: «Cambiar el día» ya lleno con adónde se soltó. */
  destination?: Destination
  /** Terminado (o cerrado): el cajón se cierra; la Bandeja deja la acción y sigue en el pedido. */
  onClose: () => void
  /** En la Bandeja: sin «Escribirle» (ya está en el chat), con «Ver en Entregas» y siempre «Volver». */
  inChat?: boolean
}

/**
 * El pedido con lo que toca, UNA sola pieza (decisión del rediseño de Entregas): el cajón de
 * Entregas y el costado de la Bandeja la usan igual. Devuelve sus partes: el cuerpo (encabezado,
 * «Te toca», datos de la entrega, «Cómo va» y lo demás del pedido) y el pie (los botones de la acción,
 * «Escribirle» o «Ver en Entregas» y «Cambiar el pedido»); quien la monta pone el marco.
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
  const [dirty, setDirty] = useState(false)
  // «Cambiar el día»: «Otro día u horario…» cambia las opciones cortas por el formulario entero.
  const [moreMove, setMoreMove] = useState(false)
  // En el celular, con una acción abierta, se ve primero la acción; «Ver el pedido» trae el pedido.
  const [orderFront, setOrderFront] = useState(false)
  // En escritorio, con la acción al lado: cerrar el pedido deja la acción sola.
  const [orderShut, setOrderShut] = useState(false)
  const isMobile = useIsMobile()
  const pageSlot = useActionSlot()
  const floatingSlot = useActionSlotFloating()
  const beside = Boolean(pageSlot) && !floatingSlot && !isMobile
  // Otra acción (o ninguna): las dos cajas vuelven a verse.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se reinicia al cambiar de acción.
  useEffect(() => {
    setOrderFront(false)
    setOrderShut(false)
  }, [asked])
  // Lo que se abrió primero: al cambiar de acción, la nueva lleva el foco a su título.
  const opened = `${asked ?? ""}-${paymentId ?? ""}-${askedCase ?? ""}-${topicId ?? ""}`
  const first = useRef(opened)
  // El pedido ya estuvo abierto sin ninguna acción: al terminar una, se vuelve a él.
  const orderWasOpen = useRef(false)
  const { orderId: page } = useParams({ strict: false }) as { orderId?: string }
  if (!asked) orderWasOpen.current = true
  // Terminada la acción, su botón ya no está: el foco queda en lo que sigue del pedido.
  const landing = useRef(false)
  const nowBox = useRef<HTMLElement>(null)
  useEffect(() => {
    if (asked || !landing.current) return
    landing.current = false
    nowBox.current?.focus({ preventScroll: true })
  }, [asked])
  const order = detail.data
  const m = (cents: number) => money(cents, order?.currency ?? store.currency)
  const task = order?.toDo ? taskOf(order.toDo, m, storeToday(store.timeZone)) : null
  // Una venta de servicio: la cita en lugar de la entrega (`order/service.tsx`).
  const svc = useServiceOrder(order)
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
  // Los botones de cada acción van al pie de su propio cajón (`ActionSheet`), no al del pedido.
  const context: DrawerContext = {
    orderId,
    buttons: null,
    // Volver a la caja de «Te toca»; null si la acción abierta es lo que toca y ya se vino de ahí.
    back:
      action && (inChat || action !== task?.action)
        ? () => drawer.switchTo(orderId, undefined)
        : null,
    go: (next, extra) => drawer.switchTo(orderId, next, extra),
    done: () => {
      if (next) return drawer.switchTo(orderId, next)
      // En su página el pedido ya está detrás; y si se cerró su caja a propósito, no se abre otra vez.
      if (!orderWasOpen.current || page === orderId || (beside && orderShut)) return onClose()
      landing.current = true
      drawer.switchTo(orderId, undefined)
    },
    switched: first.current !== opened,
    setDirty,
  }
  const delivered = order?.state === "delivered"
  const returned = delivered ? order?.cases[0] : undefined
  const following = caseId ?? order?.cases[0]?.id
  // Lo que le toca a quien mira se dice siempre, aunque se haya abierto otra acción (del ⋯). Al
  // soltar una entrega, lo que toca es pasarla a donde se soltó.
  const dropped = Boolean(destination) && action === "reschedule"
  const svcTask = task ? null : svc.task
  const person = Boolean(task) || Boolean(svcTask) || dropped
  const follow = svc.service ? svc.follow : order ? followText(order, followCase) : null
  void returned

  let body: ReactNode = null
  if (detail.isError)
    body = <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  else if (!order) body = <LoadingState message="Cargando pedido" />
  else if (order.test) body = <TestOrderBody order={order} />
  else {
    body = (
      <div className="flex flex-col gap-5">
        {/* Los pasos, arriba (lienzo de la Bandeja): en qué va el pedido antes de lo que toca. */}
        {!svc.service ? (
          <ComoVa order={order} />
        ) : svc.appointment ? (
          <CitaSteps appointment={svc.appointment} />
        ) : null}
        {/* Con su acción abierta en la caja de al lado, «Te toca» no se repite aquí. */}
        {action ? null : (
          <TeToca
            ref={nowBox}
            label={person ? "Te toca" : (follow?.label ?? "Sigue solo")}
            person={person}
            text={task ? task.text : svcTask ? svcTask.text : (follow?.text ?? "")}
            // Con esa acción ya abierta en su caja, el botón no se repite.
            button={
              task?.action && task.action !== action ? task.button : svcTask ? svcTask.button : null
            }
            onOpen={() => {
              setOrderFront(false)
              if (task?.action)
                drawer.switchTo(orderId, task.action, order.toDo ? extraOf(order.toDo) : {})
              else if (svcTask?.action === "confirm") drawer.switchTo(orderId, "confirm")
              else if (svcTask && svc.appointment) svc.actions.open(svcTask.action, svc.appointment)
            }}
            menu={
              <CorrectionsMenu
                order={order}
                extra={svc.menu}
                corrections={menuCorrectionsOf(corrections, task?.action)}
                onPick={(next) => {
                  setOrderFront(false)
                  drawer.switchTo(orderId, next)
                }}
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
            {!action && following && !task ? (
              <CaseFollowOf caseId={following} order={order} />
            ) : undefined}
          </TeToca>
        )}
        {/* «Pedido», en su tarjeta como en el lienzo de la Bandeja: en qué paso va, lo que lleva
            y cuánto es, cuándo y cómo llega; lo demás, plegado debajo. */}
        {svc.service ? (
          <ServiceSection order={order} svc={svc} />
        ) : (
          <section
            aria-label="Pedido"
            className="flex flex-col gap-3 rounded-2xl border bg-card p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-heading text-base font-semibold">Pedido {order.number}</h3>
              <StepBadge step={order.step} />
            </div>
            <Cart order={order} bare />
            <div className="border-t pt-3">
              <PanelFacts
                order={order}
                // «Cambiar el día» se abre desde «Te toca» o su ⋯: aquí no se repite.
                onMove={null}
              />
            </div>
          </section>
        )}
        <OrderSide order={order} />
        {svc.actions.sheet}
      </div>
    )
  }

  // La acción abierta: su propia caja, aparte de la del pedido (al lado en Entregas, encima en lo
  // demás). «Cambiar el día» también: primero las opciones cortas y, con «Elegir otro día», el
  // formulario entero en la misma caja.
  const quick = action === "reschedule" && !moreMove
  const sheet =
    order && !order.test && action ? (
      <ActionSheet
        key={action}
        title={
          action === "topic"
            ? order.customerName
              ? `Reclamo de ${order.customerName.split(" ")[0]}`
              : "Reclamo"
            : actionName(action)
        }
        order={order}
        context={context}
        isDirty={dirty}
        // Las opciones de «Cambiar el día» llevan sus botones dentro: sin pie vacío.
        bare={quick}
        orderShown={isMobile ? orderFront : beside ? !orderShut : true}
        onShowOrder={() => (isMobile ? setOrderFront(true) : setOrderShut(false))}
        onClose={() => {
          setMoreMove(false)
          // Con el pedido ya cerrado, cerrar la acción cierra todo; si no, se vuelve al pedido.
          if (beside && orderShut) onClose()
          else drawer.switchTo(orderId, undefined)
        }}
      >
        {quick ? (
          <QuickMove
            key={destination ? JSON.stringify(destination) : "elegir"}
            order={order}
            destination={destination}
            onMore={() => setMoreMove(true)}
          />
        ) : (
          <ActionPanel
            key={`${action}-${paymentId ?? ""}-${caseId ?? ""}-${topic ?? ""}`}
            order={order}
            action={action}
            paymentId={paymentId}
            caseId={caseId}
            topicId={topic}
            chargeId={chargeId}
          />
        )}
      </ActionSheet>
    ) : null

  const footer =
    order && !order.test ? (
      <div className="flex w-full flex-wrap gap-2 [&>*]:min-h-11 [&>*]:flex-1">
        {svc.service ? (
          <ServiceFooter svc={svc}>{inChat ? null : <OpenChat order={order} />}</ServiceFooter>
        ) : inChat ? (
          <OpenDispatch order={order} />
        ) : (
          <OpenChat order={order} />
        )}
        {corrections.some((c) => c.action === "change") ? (
          <Button variant="outline" onClick={() => drawer.switchTo(orderId, "change")}>
            <Pencil aria-hidden />
            {actionName("change")}
          </Button>
        ) : null}
      </div>
    ) : undefined

  return {
    order,
    detail,
    dirty,
    body: <Drawer.Provider value={context}>{body}</Drawer.Provider>,
    footer,
    sheet,
    /** Si la caja del pedido se ve: con una acción, en el celular va una a la vez. */
    orderOpen: !sheet || (isMobile ? orderFront : !(beside && orderShut)),
    /** Cerrar la caja del pedido: con la acción al lado, la acción se queda; si no, se cierra todo. */
    closeOrder: (close: () => void) => {
      if (sheet && beside) setOrderShut(true)
      // En el celular, cerrar el pedido vuelve a la acción, que sigue abierta.
      else if (sheet && isMobile && orderFront) setOrderFront(false)
      else close()
    },
  }
}

/** El título del cajón de una acción que no es un formulario (las demás lo dicen ellas). */

/**
 * La acción del pedido en su propia caja, aparte de la del pedido, cada una con su cierre:
 * - En Entregas, en escritorio (`ActionSlot`): una caja al lado, a la izquierda del pedido
 *   (`DetailPanel`, la misma pieza del detalle al lado). Cerrar el pedido deja la acción; cerrar la
 *   acción vuelve al pedido.
 * - En lo demás y en el celular: el cajón de siempre encima (`DetailDrawer`). En el celular se ve
 *   primero la acción, con «Ver el pedido» arriba para ir al pedido.
 * El formulario le da su título (`setHead`) y sus botones van al pie de la caja.
 */
function ActionSheet({
  title,
  order,
  context,
  isDirty,
  bare = false,
  orderShown,
  onShowOrder,
  onClose,
  children,
}: {
  title: string
  order: OrderDetail
  context: DrawerContext
  isDirty: boolean
  /** Sin pie: lo que va dentro trae sus propios botones. */
  bare?: boolean
  /** Si la caja del pedido está a la vista (si no, la acción ofrece «Ver el pedido»). */
  orderShown: boolean
  onShowOrder: () => void
  onClose: () => void
  children: ReactNode
}) {
  const isMobile = useNarrow()
  const slot = useActionSlot()
  const floating = useActionSlotFloating()
  const [head, setHead] = useState<{ title: string; description?: string } | null>(null)
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const inner = useMemo<DrawerContext>(
    () => ({ ...context, buttons, back: onClose, setHead }),
    [context, buttons, onClose],
  )
  const footer = bare ? undefined : <div ref={setButtons} className="w-full empty:hidden" />
  const toOrder = orderShown ? null : (
    <button
      type="button"
      onClick={onShowOrder}
      className="-mt-1 mb-4 flex min-h-11 w-full items-center gap-3 rounded-xl border bg-background px-3 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40"
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">
          {order.service ? "Venta" : "Pedido"} {order.number} · {order.customerName}
        </span>
        <span className="text-xs text-muted-foreground">
          {order.service ? "Ver la venta" : "Ver el pedido"}
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
  // Al lado (en la página o pegada al pedido que va encima), lo de adentro vive en un nodo propio
  // que se pasa de un lugar al otro: al cambiar de lugar no se vuelve a armar ni pierde lo escrito.
  // En su cajón va dentro del cajón, para que un cajón que abra (Cambiar el pedido) sea su hijo.
  const [host] = useState(() => {
    const el = document.createElement("div")
    el.className = "contents"
    return el
  })
  const mount = useCallback(
    (el: HTMLDivElement | null) => {
      if (el && host.parentElement !== el) el.append(host)
    },
    [host],
  )
  const inside = (
    <Drawer.Provider value={inner}>
      {toOrder}
      {children}
    </Drawer.Provider>
  )
  const content = createPortal(inside, host)
  const body = <div ref={mount} className="contents" />
  if (slot && !isMobile)
    return (
      <>
        {content}
        {createPortal(
          <aside
            aria-label={head?.title ?? title}
            // Escape en la acción vuelve al pedido: cierra solo esta caja, no el cajón del pedido.
            onKeyDownCapture={(event) => {
              if (event.key !== "Escape") return
              event.stopPropagation()
              event.nativeEvent.stopImmediatePropagation()
              onClose()
            }}
            className={cn(
              "flex h-full w-[28rem] shrink-0",
              // Pegada al cajón del pedido: la misma cara del cajón (`DrawerContent`).
              floating &&
                "overflow-hidden rounded-4xl border border-popover bg-popover text-sm text-popover-foreground shadow-xl dark:border-border",
            )}
          >
            <DetailPanel
              title={head?.title ?? title}
              description={head?.description}
              onClose={onClose}
              isDirty={isDirty}
              footer={footer}
              className="w-full rounded-none bg-transparent"
            >
              {body}
            </DetailPanel>
          </aside>,
          slot,
        )}
      </>
    )
  return (
    <DetailDrawer
      // En el celular, «Ver el pedido» abre el pedido encima: la acción sigue abierta debajo y no
      // pierde lo escrito.
      open
      dock={false}
      size="lg"
      onClose={onClose}
      isDirty={isDirty}
      title={head?.title ?? title}
      description={head?.description}
      footer={footer}
    >
      {inside}
    </DetailDrawer>
  )
}

/** El pedido en el cajón: encima de la pantalla, o al lado en el día de Entregas. */
export function OrderDrawer({
  beside = false,
  narrow = false,
  ...props
}: OrderPanelProps & {
  /** En la columna lateral (el día de Entregas, en una ventana ancha); si no, encima. */
  beside?: boolean
  /**
   * Pegado a la lista del día de Entregas en escritorio grande: abre angosto (se ensancha
   * arrastrando su borde) para que al centro sigan cabiendo «Repartidores» o el mapa.
   */
  narrow?: boolean
}) {
  const isMobile = useNarrow()
  // ¿Va al lado en la página (la fila de Entregas) o encima? Se decide al abrir, igual que el cajón.
  const docked =
    useDockDecision(true, { bounds: { initial: 384, min: 320 }, disabled: !beside }) !== null
  const fits = useMediaQuery(PAIR_FITS)
  const panelProps = { ...props, beside, narrow }
  // Encima de la pantalla y con espacio: la acción en su cajón, a la izquierda del pedido.
  const floating = !docked && !isMobile && fits
  return (
    <FloatingActionSlotProvider active={floating}>
      <OrderDrawerBody {...panelProps} floating={floating} />
    </FloatingActionSlotProvider>
  )
}

function OrderDrawerBody({
  beside = false,
  narrow: _narrow = false,
  floating = false,
  ...props
}: OrderPanelProps & { beside?: boolean; narrow?: boolean; floating?: boolean }) {
  const isMobile = useIsMobile()
  const panel = useOrderPanel(props)
  // Sin lugar al lado ni espacio (una ventana angosta): la acción va en su cajón aparte, primero, y
  // el pedido detrás con «Ver el pedido» (como en el celular).
  return (
    <>
      <DetailDrawer
        open={panel.orderOpen}
        // Lo que se confirma aquí se decide antes de seguir: cajón encima de la pantalla, salvo en el
        // día de Entregas, donde va al lado para seguir viendo lo que viene.
        dock={beside}
        // Con su acción al lado, el mismo ancho que en Etapas y el Mapa.
        size={beside || (floating && panel.sheet) ? "md" : "lg"}
        title={
          panel.order
            ? `${panel.order.service ? "Venta" : "Pedido"} ${panel.order.number}`
            : "Pedido"
        }
        isLoading={panel.detail.isPending}
        isDirty={panel.dirty}
        onClose={() => panel.closeOrder(props.onClose)}
        // En el celular, a pantalla completa y con «Volver»: nada queda debajo de la barra de abajo.
        closeLabel={isMobile ? "Volver" : undefined}
        className={isMobile ? "data-[swipe-axis=y]:[--drawer-content-height:100dvh]" : undefined}
        footer={panel.footer}
      >
        {panel.body}
        {floating ? <FloatingActionSlot /> : null}
        {/* Pegada al pedido, la acción es hija de su cajón: un cajón que abra (Cambiar el pedido)
            no queda fuera, y el del pedido no lo vuelve inerte al dibujarse otra vez. */}
        {floating ? panel.sheet : null}
      </DetailDrawer>
      {floating ? null : panel.sheet}
    </>
  )
}

/**
 * Lo demás del pedido, debajo de «Cómo va», plegado en «Más del pedido» como en el lienzo (el panel
 * dice lo de la entrega; esto se abre si se necesita): su cambio o devolución, el carrito, el saldo,
 * la factura y la clienta, y «Abrir en Pedidos» con la página entera.
 */
function OrderSide({ order }: { order: OrderDetail }) {
  const drawer = useInDrawer()
  const { store } = useStoreContext()
  return (
    <Collapsible className="border-t pt-2">
      <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between gap-2 text-sm font-medium">
        {order.service
          ? "Más de la venta: pagos, factura y clienta"
          : "Más del pedido: cobro en la puerta, pagos, factura y clienta"}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="flex flex-col gap-4 pt-2">
          {/* Lo de la puerta: el pago al recibir, o lo que pasó si no se entregó. */}
          {order.service ? null : <PickupBlock order={order} />}
          {order.service ? null : <DoorBlock order={order} />}
          {order.service ? null : <CaseBlocks order={order} />}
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
          <Link
            to="/s/$id/orders/$orderId"
            params={{ id: store.id, orderId: order.id }}
            className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            {order.service ? "Abrir en Ventas" : "Abrir en Pedidos"}
            <ExternalLink aria-hidden className="size-4" />
          </Link>
        </div>
      </CollapsibleContent>
    </Collapsible>
  )
}

/**
 * «Ver en Entregas»: el pedido marcado en su día. Solo en la Bandeja y a quien reparte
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
      Ver en Entregas
    </Button>
  )
}

/** De qué pantalla se sale a la Bandeja, para que ella diga «Volver a Entregas». */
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
  // vuelva exactamente ahí: «Volver a Entregas · Repartidores, hoy».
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
  const _isMobile = useIsMobile()
  const topic = useTopic(topicId).data
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  // El título lo da el formulario (`setHead`), una sola vez: la cabecera no repite el suyo.
  const [head, setHead] = useState<{ title: string; description?: string } | null>(null)
  const context: DrawerContext = {
    orderId: null,
    buttons,
    back: null,
    go: () => {},
    done: onClose,
    switched: false,
    setDirty,
    setHead,
  }
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      title={
        head?.title ?? (topic?.customer ? `Reclamo de ${topic.customer.split(" ")[0]}` : "Reclamo")
      }
      description={head?.description}
      isDirty={dirty}
      onClose={onClose}
      footer={topic?.closed ? undefined : <div ref={setButtons} className="w-full empty:hidden" />}
    >
      <Drawer.Provider value={context}>
        <TopicPanel topicId={topicId} />
      </Drawer.Provider>
    </DetailDrawer>
  )
}
