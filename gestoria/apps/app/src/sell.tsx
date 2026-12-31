import {
  Button,
  buttonVariants,
  Checkbox,
  cn,
  Drawer,
  DrawerContent,
  Input,
  Kbd,
  toast,
} from "@shared/ui"
import { EmptyState, ErrorState, PersonAvatar } from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ArrowLeft, Check, PackageSearch, ScanBarcode, ShoppingCart, X } from "lucide-react"
import { createContext, type RefObject, useEffect, useId, useMemo, useRef, useState } from "react"
import { splitPoint, withPoint } from "./address/pin"
import { refreshOrderViews } from "./deliveries"
import { SELL } from "./lib/action-words"
import { ApiError, api } from "./lib/api"
import { CASH_KEY } from "./lib/cash"
import { CUSTOMER_KEY, CUSTOMERS_KEY } from "./lib/customers"
import { HOME_KEY } from "./lib/home"
import {
  type ChangePreview,
  canPick,
  joinLines,
  type OnDeliveryCheck,
  type OrderChannel,
  type OrderDetail,
  type Quote,
  storeToday,
} from "./lib/orders"
import {
  cashOnDoor,
  type DeliveryMethod,
  money,
  moneyInput,
  type PaymentMethod,
  readMoney,
} from "./lib/store"
import { OnDeliveryWarning } from "./order/door"
import { useOrder, useOrderDrawer } from "./order/drawer"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText } from "./order/notice"
import { Row } from "./order/parts"
import { ORDERS_KEY, type OrderDraft } from "./orders"
import {
  AddressChange,
  billsFor,
  type CounterData,
  type CounterMethod,
  type CounterProduct,
  Customer,
  channelWord,
  counterLabel,
  type Line,
  methodRank,
  moneyOrNull,
  NoPickup,
  PendingLine,
  ProductTile,
  ShipFields,
  type ShipState,
  TicketLine,
  type Variant,
  type Who,
} from "./sell-parts"
import { StoreHeader, useStoreContext } from "./stores"

/*
 * La caja (lienzo «Caja: anotar una venta en pocos toques», tableros 3 a 6 y 11): la única forma de
 * armar una venta. A la izquierda las fotos, con las tallas que se abren sobre la misma foto; a la
 * derecha «La venta», en pasos: lo que lleva → cobrar o la entrega → listo.
 *
 * - «Vender» (`SellPage`): «Aquí en la tienda» cobra y entrega en un paso (`POST …/counter/sales`);
 *   «Para enviar» anota el pedido (`POST …/orders`).
 * - La Bandeja, la ficha y Pedidos (`kind: "order"`): el mismo armado para un pedido, con la clienta
 *   y el chat ya puestos si vienen de ahí. Lo del carrito de WhatsApp o de «Repetir» que ya no se
 *   vende queda a la vista para elegirlo: nunca se quita en silencio.
 * - «Cambiar el pedido» (`kind: "change"`): lo que ya lleva, en «La venta»; guarda con
 *   `POST …/orders/:id/change`, sin tocar la clienta ni el medio de pago.
 *
 * La pantalla no calcula precios: el total es del servidor (`…/orders/quote` o `…/change/quote`),
 * con las mismas reglas que Sofi (la rebaja no baja del mínimo del producto).
 */

type Mode = "store" | "ship"
type Step = "ticket" | "pay"

export type CajaUse =
  | { kind: "page" }
  | { kind: "order"; draft?: OrderDraft; onCreated: (orderId: string) => void }
  | { kind: "change"; order: OrderDetail; onCreated: (orderId: string) => void }

/** La venta a medio armar. En «Vender» se guarda en este equipo; en los demás, mientras dure la pestaña. */
interface Draft extends Who {
  mode: Mode
  lines: Line[]
  clientKey: string
  /** Lo que pidió y no se puede vender: queda a la vista hasta elegir otro o descartarlo. */
  pending: string[]
}

const newDraft = (mode: Mode = "store"): Draft => ({
  mode,
  lines: [],
  clientKey: crypto.randomUUID(),
  customer: null,
  name: "",
  phone: "",
  pending: [],
})

const pageKey = (storeId: string) => `gestoria:vender:${storeId}`

function loadPageDraft(storeId: string): Draft {
  try {
    const raw = localStorage.getItem(pageKey(storeId))
    if (raw) {
      const saved = { ...newDraft(), ...(JSON.parse(raw) as Partial<Draft>) }
      return {
        ...saved,
        pending: saved.pending ?? [],
        lines: saved.lines.map((l) => ({
          ...l,
          unitCents: l.unitCents ?? null,
          gift: l.gift ?? false,
        })),
      }
    }
  } catch {
    // Sin almacenamiento (modo privado): la venta vive solo en esta pantalla.
  }
  return newDraft()
}

/**
 * Lo elegido para un pedido fuera de «Vender», por tienda y clienta o carrito: cerrar y volver a abrir no
 * pierde lo elegido. No van al almacenamiento del equipo: no se cruzan con la venta de la caja.
 */
const kept = new Map<string, Draft>()

function keptKey(use: CajaUse, storeId: string): string | null {
  if (use.kind !== "order") return null
  const d = use.draft
  if (!d) return `${storeId}:new`
  if (d.cartMessageId) return `${storeId}:cart:${d.cartMessageId}`
  return `${storeId}:${d.number ? `repeat:${d.number}` : "customer"}:${d.customer.id}:${d.conversationId ?? ""}`
}

function firstDraft(use: CajaUse, storeId: string): Draft {
  if (use.kind === "page") return loadPageDraft(storeId)
  if (use.kind === "change")
    return {
      ...newDraft("ship"),
      // Una línea negociada guarda su precio acordado; la que iba a su precio toma el de hoy. Una
      // variante en dos líneas va sin precio: el servidor conserva el de cada una.
      lines: joinLines(use.order.lines).map((l) => ({
        variantId: l.variantId,
        quantity: l.quantity,
        unitCents: l.gift || l.parts > 1 || l.unitCents >= l.autoUnitCents ? null : l.unitCents,
        gift: l.gift,
      })),
    }
  const key = keptKey(use, storeId)
  const had = key ? kept.get(key) : undefined
  if (had) return had
  const d = use.draft
  // La misma variante en dos líneas (el carrito la repite) es una sola línea de la venta; lo que no
  // está en el catálogo queda por elegir desde el principio.
  const known = (d?.lines ?? []).filter((l) => l.variantId)
  return {
    ...newDraft("ship"),
    customer: d?.customer ?? null,
    pending: (d?.lines ?? []).filter((l) => !l.variantId).map((l) => l.text),
    lines: joinLines(known).map((l) => ({
      variantId: l.variantId,
      quantity: l.quantity,
      unitCents: null,
      gift: false,
      before: l.text,
    })),
  }
}

function firstShip(use: CajaUse, today: string): ShipState {
  const base: ShipState = {
    deliveryId: "",
    zone: "",
    deliveryCost: "",
    address: "",
    pin: null,
    located: false,
    channel: "whatsapp",
    deliverOn: today,
    deliveryCharged: "",
    paysWith: "",
    notes: "",
  }
  if (use.kind === "change") {
    const o = use.order
    return {
      ...base,
      deliveryId: o.deliveryMethodId ?? "",
      zone: o.deliveryZone ?? "",
      deliveryCost: moneyInput(o.deliveryListCents, o.currency),
      deliveryCharged:
        !o.deliveryFreeByPolicy && o.deliveryCents !== o.deliveryListCents
          ? moneyInput(o.deliveryCents, o.currency)
          : "",
      ...writtenOf(o.address),
      deliverOn: o.deliverOn ?? "",
    }
  }
  if (use.kind === "order" && use.draft) {
    const d = use.draft
    // Lo vendido en la tienda no es un canal de pedido: lo repetido así llegó por otro lado.
    const channel: OrderChannel =
      d.channel && d.channel !== "counter" ? d.channel : d.conversationId ? "other" : "whatsapp"
    return {
      ...base,
      deliveryId: d.deliveryMethodId ?? "",
      zone: d.zone ?? "",
      ...writtenOf(d.address),
      channel,
    }
  }
  return base
}

/**
 * En la Bandeja, «Anotarle un pedido» y «Repetir pedido» abren la caja al lado del chat (lienzo de
 * la caja, tablero 11): la ficha pide abrirla y la Bandeja la pone. Fuera de ella, `null`: la ficha
 * abre la caja encima (`CajaSheet`).
 */
export const OpenCajaContext = createContext<
  ((request: { draft: OrderDraft; onCreated: (orderId: string) => void }) => void) | null
>(null)

/** La dirección guardada, con su punto aparte. */
const writtenOf = (address: string | null | undefined) => {
  const { text, pin } = splitPoint(address ?? "")
  return { address: text, pin }
}

const norm = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()
const BEST = "Lo más vendido"

export function SellPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const can = (p: string) => store.permissions.includes(p)
  if (!can("sales.handle") || !can("deliveries") || !can("payments.confirm"))
    return (
      <>
        <StoreHeader title="Vender" />
        <EmptyState
          icon={ShoppingCart}
          title="Vender es para quien cobra y entrega"
          description="Tu rol en esta tienda no cobra en la tienda."
          actionLabel="Ir a Pedidos"
          onAction={() => void navigate({ to: "/s/$id/orders", params: { id: store.id } })}
        />
      </>
    )
  return <Caja use={{ kind: "page" }} />
}

/** El título de la caja fuera de «Vender». */
function titleOf(use: CajaUse) {
  if (use.kind === "change") return `Cambiar el pedido ${use.order.number}`
  if (use.kind !== "order") return SELL
  const d = use.draft
  if (d?.cartMessageId) return "Anotar su carrito"
  if (d?.number) return `Repetir su pedido ${d.number}`
  return SELL
}

/**
 * La caja encima de la pantalla (la ficha en Clientes, Pedidos y «Cambiar el pedido»): ancha, a la
 * derecha; en el celular, toda la pantalla.
 */
export function CajaSheet({
  use,
  onClose,
}: {
  use: Exclude<CajaUse, { kind: "page" }>
  onClose: () => void
}) {
  const titleId = useId()
  // Escape cierra primero las tallas abiertas, no la caja.
  const choosing = useRef(false)
  return (
    <Drawer
      open
      swipeDirection="right"
      onOpenChange={(next, details) => {
        // Un toque fuera (como «Deshacer» en el aviso) no cierra la caja: se cierra con su botón,
        // Escape o deslizando.
        if (!next && !choosing.current && details.reason !== "outside-press") onClose()
      }}
    >
      <DrawerContent
        aria-labelledby={titleId}
        className="[--drawer-inset:0px] data-[swipe-axis=x]:[--drawer-content-width:100vw] data-[swipe-axis=x]:max-lg:rounded-none lg:[--drawer-inset:--spacing(2)] data-[swipe-axis=x]:lg:[--drawer-content-width:min(76rem,calc(100vw-1rem))]"
      >
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-[inherit] select-text">
          <Caja use={use} titleId={titleId} onClose={onClose} choosing={choosing} />
        </div>
      </DrawerContent>
    </Drawer>
  )
}

interface Finished {
  order: OrderDetail
  mode: Mode
  changeCents: number
  methodName: string
  phone: string
}

type AnyMethod = (CounterMethod | PaymentMethod) & { details?: string }

export function Caja({
  use,
  titleId,
  onClose,
  closeLabel = "Cerrar",
  choosing,
}: {
  use: CajaUse
  /** Fuera de «Vender»: el id del título, para nombrar el cajón o la región. */
  titleId?: string
  onClose?: () => void
  closeLabel?: string
  choosing?: RefObject<boolean>
}) {
  const { store } = useStoreContext()
  const cur = store.currency
  const queryClient = useQueryClient()
  const drawer = useOrderDrawer()
  const page = use.kind === "page"
  const editing = use.kind === "change" ? use.order : null
  const orderDraft = use.kind === "order" ? use.draft : undefined
  const ownTitleId = useId()
  const headingId = titleId ?? ownTitleId

  const counter = useQuery({
    queryKey: ["caja-vender", store.id],
    queryFn: () => api<CounterData>(`/api/stores/${store.id}/counter`),
  })
  const sellable = useQuery({
    queryKey: ["para-vender", store.id],
    queryFn: () => api<{ variants: Variant[] }>(`/api/stores/${store.id}/orders/sellable`),
  })
  const lists = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{ payments: PaymentMethod[]; deliveries: DeliveryMethod[] }>(
        `/api/stores/${store.id}/payments-and-delivery`,
      ),
  })

  const [draft, setDraft] = useState<Draft>(() => firstDraft(use, store.id))
  const storageKey = keptKey(use, store.id)
  useEffect(() => {
    if (page) {
      try {
        localStorage.setItem(pageKey(store.id), JSON.stringify(draft))
      } catch {
        // Sin almacenamiento: no pasa nada, solo no vuelve al recargar.
      }
    } else if (storageKey) kept.set(storageKey, draft)
  }, [draft, store.id, page, storageKey])
  const patch = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))

  const variants = sellable.data?.variants ?? []
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants])
  // Al cambiar: lo que ya lleva sigue en la venta aunque hoy no se venda.
  const ownVariants = useMemo(
    () =>
      new Map(
        (editing?.lines ?? []).map((l) => [
          l.variantId,
          {
            id: l.variantId,
            productId: "",
            optionValues: [],
            productName: l.productName,
            variantName: l.variantName,
            sku: l.sku,
            stock: 0,
            listUnitCents: l.listUnitCents,
            autoUnitCents: l.autoUnitCents,
            floorUnitCents: l.floorUnitCents,
            promotion: null,
            sellsWithoutStock: false,
            status: null,
          } satisfies Variant,
        ]),
      ),
    [editing],
  )
  const variantOf = (id: string) => byId.get(id) ?? ownVariants.get(id)
  const products = counter.data?.products ?? []
  const variantsOf = useMemo(() => Map.groupBy(variants, (v) => v.productId), [variants])
  const shown = useMemo(
    () =>
      products
        .filter((p) => variantsOf.has(p.id))
        .sort((a, b) => b.sold30 - a.sold30 || a.name.localeCompare(b.name)),
    [products, variantsOf],
  )
  const categories = useMemo(
    () =>
      [...new Set(shown.map((p) => p.category).filter((c): c is string => Boolean(c)))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [shown],
  )
  const barcodeOf = useMemo(
    () => new Map((counter.data?.barcodes ?? []).map((b) => [b.barcode, b.variantId])),
    [counter.data],
  )

  const [search, setSearch] = useState("")
  /** Lo que el buscador responde a un Enter que no agregó nada («agotado», «hay varios»). */
  const [note, setNote] = useState<string | null>(null)
  const [category, setCategory] = useState(BEST)
  const [open, setOpen] = useState<string | null>(null)
  // Mandó otra ubicación y falta decidir: se abre donde se decide, en la entrega.
  const deciding = Boolean(editing?.addressChange)
  const [step, setStep] = useState<Step>(deciding ? "pay" : "ticket")
  /** En el celular «La venta» se abre encima de las fotos. */
  const [sheet, setSheet] = useState(deciding)
  const [done, setDone] = useState<Finished | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (choosing) choosing.current = open !== null
  }, [open, choosing])

  const ship = draft.mode === "ship"
  const lines = draft.lines.filter((l) => variantOf(l.variantId))
  const units = lines.reduce((n, l) => n + l.quantity, 0)

  // Lo que se puede sumar: en la tienda, lo que hay; para un pedido, también lo que se vende sin
  // stock (por encargo, preventa); al cambiar, todo (se guarda y no sale hasta que entre).
  const canAdd = (v: Variant) => (!ship ? v.stock > 0 : editing ? true : canPick(v))
  const maxOf = (v: Variant) =>
    !ship ? v.stock : editing || v.sellsWithoutStock ? 99 : Math.max(v.stock, 1)

  // «Repetir» y el carrito: lo que ya no se vende, se agotó o no está, queda por elegir (a la vista).
  // Corre también con un borrador guardado: lo que dejó de venderse entre una vez y otra se ve.
  const resolved = useRef(use.kind !== "order")
  useEffect(() => {
    if (resolved.current || !sellable.data) return
    resolved.current = true
    setDraft((d) => {
      const ok = (l: Line) => {
        const v = byId.get(l.variantId)
        return Boolean(v && canPick(v))
      }
      const gone = d.lines.filter((l) => !ok(l))
      if (!gone.length) return d
      return {
        ...d,
        lines: d.lines.filter(ok),
        pending: [...d.pending, ...gone.map((l) => l.before ?? "un producto")],
      }
    })
  }, [sellable.data, byId])

  /* ---------------------------------------------------------------- cobrar y la entrega */
  // En la caja, el efectivo primero; después Yape, Plin, la tarjeta y lo demás, como se cobra.
  const storeMethods = [...(counter.data?.methods ?? [])].sort(
    (a, b) => methodRank(a) - methodRank(b),
  )
  const payments = (lists.data?.payments ?? []).filter((m) => m.isActive)
  // Fuera de «Vender», «Recojo en la tienda» es una forma de entrega más (lo recoge después). Por
  // agencia nunca se paga al recibir: a un pedido que se paga al recibir no se le ofrece.
  const deliveries = (lists.data?.deliveries ?? []).filter(
    (d) =>
      d.isActive &&
      (!page || d.type !== "OnSitePickup") &&
      !(editing?.paymentCollection === "on_delivery" && d.type === "ParcelService"),
  )
  const [methodId, setMethodId] = useState(orderDraft?.paymentMethodId ?? "")
  /** Con cuánto paga, en céntimos; null: justo. */
  const [tender, setTender] = useState<number | null>(null)
  const [otherTender, setOtherTender] = useState<string | null>(null)
  const [operation, setOperation] = useState("")
  const [shipState, setShipState] = useState<ShipState>(() =>
    firstShip(use, storeToday(store.timeZone)),
  )
  const setShip = (change: Partial<ShipState>) => setShipState((s) => ({ ...s, ...change }))
  const [notify, setNotify] = useState(true)
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null)

  const delivery = ship
    ? (deliveries.find((d) => d.id === shipState.deliveryId) ??
      // Con una sola, esa; nunca en lugar de una que ya estaba elegida y se apagó.
      (deliveries.length === 1 && !shipState.deliveryId ? deliveries[0] : undefined))
    : undefined
  const offMethod = (m: AnyMethod) =>
    ship && m.collection === "on_delivery" && delivery?.type === "ParcelService"
  const choices: AnyMethod[] = ship ? payments : storeMethods
  const cashFirst = storeMethods.find((m) => m.collection === "on_delivery" && m.typeCode === "10")
  const method: AnyMethod | undefined =
    choices.find((m) => m.id === methodId && !offMethod(m)) ??
    (ship ? undefined : (cashFirst ?? storeMethods[0]))
  const deliveryMethodId = ship ? delivery?.id : (counter.data?.pickupId ?? undefined)

  const who = {
    customerId: draft.customer?.id ?? null,
    customerName: draft.customer ? "" : draft.name,
    customerPhone: draft.customer ? (draft.customer.phone ?? "") : draft.phone,
  }
  const linesBody = lines.map((l) => ({
    variantId: l.variantId,
    quantity: l.quantity,
    unitCents: l.gift ? null : l.unitCents,
    gift: l.gift,
  }))
  const zoneOut = delivery?.cost === "by_zone" ? shipState.zone || null : null
  const listOut =
    delivery?.cost === "negotiated" ? (readMoney(shipState.deliveryCost, cur) ?? null) : null
  const charged = moneyOrNull(shipState.deliveryCharged, cur)
  const cashAtDoor = ship && cashOnDoor(method as PaymentMethod | undefined)
  const paysWith = cashAtDoor ? moneyOrNull(shipState.paysWith, cur) : null
  const quoteMethod = method?.id ?? choices.find((m) => !offMethod(m))?.id ?? payments[0]?.id

  // Lo que se manda: vender en la tienda, anotar el pedido o cambiarlo.
  const shipBody = {
    ...who,
    channel: shipState.channel,
    address:
      delivery?.type === "OnSitePickup"
        ? ""
        : withPoint(
            shipState.address,
            delivery?.type === "DeliveryModeOwnFleet" ? shipState.pin : null,
          ),
    notes: shipState.notes,
    lines: linesBody,
    deliveryMethodId,
    zone: zoneOut,
    deliveryListCents: listOut,
    deliveryCents: charged ?? null,
    paymentMethodId: method?.id ?? quoteMethod,
    deliverOn: shipState.deliverOn || null,
    // Anotado desde un chat o su carrito de WhatsApp: queda ligado a ellos.
    conversationId: orderDraft?.conversationId ?? null,
    cartMessageId: orderDraft?.cartMessageId ?? null,
    locationShown: shipState.located,
  }
  const changeBody = {
    lines: linesBody,
    deliveryMethodId,
    zone: zoneOut,
    deliveryListCents: listOut,
    deliveryCents: charged ?? null,
    address: shipBody.address,
    deliverOn: shipBody.deliverOn,
    notify,
  }
  const quoteBody =
    !lines.length || !deliveryMethodId || (!editing && !quoteMethod)
      ? null
      : editing
        ? changeBody
        : ship
          ? shipBody
          : {
              ...who,
              lines: linesBody,
              channel: "counter",
              deliveryMethodId,
              paymentMethodId: quoteMethod,
              zone: null,
              deliveryListCents: null,
            }
  const quoteKey = JSON.stringify(quoteBody)
  const [debounced, setDebounced] = useState(quoteKey)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(quoteKey), 250)
    return () => clearTimeout(timer)
  }, [quoteKey])
  const quote = useQuery({
    queryKey: ["calcular", store.id, debounced],
    queryFn: () =>
      api<{ quote: Quote | null; fields: Record<string, string>; onDelivery?: OnDeliveryCheck }>(
        `/api/stores/${store.id}/orders/quote`,
        { method: "POST", body: JSON.parse(debounced) },
      ),
    enabled: !editing && quoteBody !== null && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })
  // Al cambiar: cómo quedaría, con la misma operación que al guardar (no guarda nada).
  const preview = useQuery({
    queryKey: ["change", store.id, editing?.id, debounced],
    queryFn: () =>
      api<ChangePreview>(`/api/stores/${store.id}/orders/${editing?.id}/change/quote`, {
        method: "POST",
        body: JSON.parse(debounced),
      }),
    enabled: Boolean(editing) && quoteBody !== null && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })
  const q = quoteBody && !editing ? quote.data?.quote : undefined
  const change = quoteBody && editing ? preview.data : undefined
  // Al cambiar, el precio de cada línea es el del servidor: lo ya vendido va al precio de la venta.
  // Mientras se calcula otra cantidad, la vista previa anterior no sirve para el total de la línea.
  const priceOf = (l: Line) =>
    change?.lines?.find((p) => p.variantId === l.variantId && p.quantity === l.quantity) ?? null
  const unitOf = (l: Line, i: number) => {
    if (l.gift) return 0
    const changed = priceOf(l)
    if (changed?.parts.length)
      return changed.parts.reduce((n, p) => n + p.unitCents * p.quantity, 0) / l.quantity
    return l.unitCents ?? q?.lines[i]?.unitCents ?? variantOf(l.variantId)?.autoUnitCents ?? 0
  }
  const estimate = lines.reduce((n, l, i) => n + unitOf(l, i) * l.quantity, 0)
  const total = (editing ? change?.totalCents : q?.totalCents) ?? estimate
  const fields = (editing ? change?.fields : quote.data?.fields) ?? {}
  const quoteProblem =
    quoteBody && (editing ? change && change.totalCents === null : quote.data && !quote.data.quote)
      ? (Object.values(fields)[0] ?? "Revisa la venta: algo no se pudo calcular.")
      : null
  const onDoor = ship && !editing ? quote.data?.onDelivery : undefined
  const calculating = editing ? preview.isFetching : quote.isFetching

  const cash =
    !ship && method ? cashOnDoor(method as Pick<PaymentMethod, "collection" | "typeCode">) : false
  const tenderedCents =
    otherTender !== null ? readMoney(otherTender, cur) : (tender ?? (total > 0 ? total : null))
  const changeCents = cash && tenderedCents != null ? tenderedCents - total : 0

  /* ---------------------------------------------------------------- armar la venta */
  function add(variantId: string) {
    const v = byId.get(variantId)
    if (!v) return
    // Con el lector no se mira la pantalla: lo que no se suma se dice.
    const label = `${v.productName} · ${v.variantName}`
    if (!canAdd(v)) return setNote(`${label}: agotado`)
    const had = draft.lines.find((l) => l.variantId === variantId)
    if (had && had.quantity >= maxOf(v))
      return setNote(`${label}: ya llevas ${had.quantity} y no quedan más`)
    setNote(null)
    setDraft((d) => {
      const had = d.lines.find((l) => l.variantId === variantId)
      const quantity = Math.min((had?.quantity ?? 0) + 1, maxOf(v))
      return {
        ...d,
        lines: had
          ? d.lines.map((l) => (l.variantId === variantId ? { ...l, quantity } : l))
          : [...d.lines, { variantId, quantity, unitCents: null, gift: false }],
      }
    })
    setOpen(null)
    setStep("ticket")
    setDone(null)
  }

  function changeLine(variantId: string, change: Partial<Line>) {
    setDraft((d) => ({
      ...d,
      lines: d.lines.map((l) => (l.variantId === variantId ? { ...l, ...change } : l)),
    }))
  }

  function setQuantity(variantId: string, quantity: number) {
    const v = variantOf(variantId)
    if (quantity <= 0) {
      const before = draft.lines
      setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.variantId !== variantId) }))
      toast(`Quitaste ${v?.productName ?? "el producto"}`, {
        action: { label: "Deshacer", onClick: () => patch({ lines: before }) },
      })
      return
    }
    changeLine(variantId, { quantity: Math.min(quantity, v ? maxOf(v) : 1) })
  }

  function clearAll() {
    const before = draft.lines
    patch({ lines: [] })
    setStep("ticket")
    toast("Vaciaste la venta", {
      action: { label: "Deshacer", onClick: () => patch({ lines: before }) },
    })
  }

  function pick(product: CounterProduct) {
    const all = variantsOf.get(product.id) ?? []
    const own = all.filter(canAdd)
    if (all.length === 1 && own[0]) return add(own[0].id)
    if (own.length === 0) return
    setOpen(open === product.id ? null : product.id)
  }

  // El buscador: el código de barras del lector, «moca 40» (producto y talla) o el nombre.
  const words = norm(search).split(/\s+/).filter(Boolean)
  const inCategory =
    category === BEST || words.length ? shown : shown.filter((p) => p.category === category)
  const found = words.length
    ? inCategory.filter((p) => {
        const text = norm(
          `${p.name} ${p.category ?? ""} ${(variantsOf.get(p.id) ?? []).map((v) => v.sku).join(" ")}`,
        )
        return (
          words.every((w) => text.includes(w)) ||
          (words.length > 1 && words.slice(0, -1).every((w) => text.includes(w)))
        )
      })
    : inCategory
  // «moca 40»: lo que Enter va a sumar, para decirlo antes.
  const sized = (() => {
    if (words.length < 2) return []
    const last = words.at(-1) ?? ""
    const rest = words.slice(0, -1)
    return shown
      .filter((p) => rest.every((w) => norm(p.name).includes(w)))
      .flatMap((p) =>
        (variantsOf.get(p.id) ?? []).filter((v) => v.optionValues.some((o) => norm(o) === last)),
      )
  })()
  const target = sized.length === 1 ? sized[0] : undefined

  function onSearchEnter() {
    const text = search.trim()
    if (!text) return
    const scanned = barcodeOf.get(text.replace(/\s+/g, ""))
    if (scanned) {
      setSearch("")
      return add(scanned)
    }
    if (target) {
      // Agotada: se dice, no se agrega (el stock se corrige con una entrada en Catálogo).
      if (!canAdd(target)) {
        searchRef.current?.select()
        return setNote(`${target.productName} · ${target.variantName}: agotado`)
      }
      setSearch("")
      return add(target.id)
    }
    const exact = found.filter((p) => words.every((w) => norm(p.name).includes(w)))
    const only = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined
    if (only) {
      setSearch("")
      pick(only)
      return
    }
    // No sumó nada: lo escrito queda marcado, así se ve qué falló y la siguiente lectura del lector
    // lo reemplaza en vez de pegarse detrás.
    searchRef.current?.select()
    if (/^\d{6,}$/.test(text.replace(/\s+/g, "")))
      setNote(`El código ${text} no está en tu catálogo: búscalo por su nombre`)
    else setNote(found.length ? "Hay varios: toca el que es" : null)
  }

  // El teclado. En «Vender»: «/» busca, Ctrl+Enter cobra. En todas: Escape cierra las tallas.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA")
      if (event.key === "Escape" && open) {
        setOpen(null)
        if (page) searchRef.current?.focus()
      } else if (!page) return
      else if (event.key === "/" && !typing) {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && lines.length > 0) {
        event.preventDefault()
        setStep("pay")
        setSheet(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, lines.length, page])

  /* ---------------------------------------------------------------- guardar */
  async function refresh(orderId: string) {
    await Promise.all([
      refreshOrderViews(queryClient, store.id, [orderId]),
      queryClient.invalidateQueries({ queryKey: ["pedido", store.id, orderId] }),
      queryClient.invalidateQueries({ queryKey: ["para-vender", store.id] }),
      queryClient.invalidateQueries({ queryKey: ["caja-vender", store.id] }),
      queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CASH_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CUSTOMER_KEY(store.id) }),
    ])
  }

  function finished(order: OrderDetail, mode: Mode, change: number) {
    queryClient.setQueryData(["pedido", store.id, order.id], order)
    void refresh(order.id)
    if (!page) {
      // Fuera de «Vender» se vuelve adonde se estaba, con el pedido abierto.
      if (storageKey) kept.delete(storageKey)
      toast.success(
        editing
          ? `Pedido ${order.number} cambiado`
          : mode === "store"
            ? `Venta ${order.number} lista`
            : `Pedido ${order.number} anotado`,
      )
      use.onCreated(order.id)
      return
    }
    setDone({
      order,
      mode,
      changeCents: change,
      methodName: method ? (mode === "store" ? counterLabel(method) : method.name) : "",
      phone: draft.customer?.phone ?? draft.phone,
    })
    setDraft(newDraft(mode))
    setStep("ticket")
    setTender(null)
    setOtherTender(null)
    setOperation("")
    setShipState(firstShip(use, storeToday(store.timeZone)))
    setSheet(true)
  }

  const sell = useMutation({
    mutationFn: () =>
      api<{ order: OrderDetail }>(`/api/stores/${store.id}/counter/sales`, {
        method: "POST",
        body: {
          ...who,
          lines: linesBody,
          clientKey: draft.clientKey,
          paymentMethodId: method?.id,
          tenderedCents: cash && total > 0 ? tenderedCents : null,
          operation: method?.collection === "proof" ? operation : "",
        },
      }),
    onSuccess: (data) => finished(data.order, "store", Math.max(changeCents, 0)),
    onError: (e) => {
      // Ya se había cobrado con otro carrito: lo de ahora es otra venta, con su propia clave.
      if (e instanceof ApiError && e.code === "SALE_ALREADY_CHARGED") {
        patch({ clientKey: crypto.randomUUID() })
        setError({ text: e.message, retry: false })
      } else setError({ text: e instanceof Error ? e.message : "No se pudo cobrar.", retry: true })
    },
  })
  const save = useMutation({
    mutationFn: () =>
      editing
        ? api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${editing.id}/change`, {
            method: "POST",
            body: changeBody,
          })
        : api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders`, {
            method: "POST",
            body: { ...shipBody, paysWithCents: paysWith ?? null },
          }),
    onSuccess: (data) => finished(data.order, "ship", 0),
    onError: (e) =>
      setError({ text: e instanceof Error ? e.message : "No se pudo guardar.", retry: false }),
  })
  const busy = sell.isPending || save.isPending

  const loading = counter.isPending || sellable.isPending
  const noPickup = Boolean(counter.data && !counter.data.pickupId)

  // Con todo cubierto por su saldo a favor no hay nada que recibir.
  const shortCash = cash && total > 0 && (tenderedCents == null || tenderedCents < total)
  const missing = ship
    ? !editing && !draft.customer && !draft.name.trim()
      ? "Escribe el nombre de la clienta"
      : !delivery
        ? "Elige cómo le llega"
        : delivery.cost === "by_zone" && !shipState.zone
          ? "Elige la zona"
          : delivery.cost === "negotiated" && listOut === null
            ? "Escribe cuánto cuesta el envío"
            : charged === undefined
              ? "Revisa lo que paga de envío: escribe un monto, como 10"
              : !editing && !method
                ? "Elige cómo paga"
                : paysWith === undefined
                  ? "Revisa con cuánto paga: escribe un monto, como 300"
                  : editing && change && change.totalCents !== null && !change.changes.length
                    ? "Todavía no cambiaste nada"
                    : null
    : noPickup
      ? "Enciende «Recojo en la tienda»"
      : !method
        ? "Elige cómo paga"
        : shortCash
          ? "Con eso no alcanza: elige con cuánto paga"
          : null

  function submit() {
    if (busy || missing || quoteProblem) return
    setError(null)
    if (ship) save.mutate()
    else sell.mutate()
  }

  function setMode(mode: Mode) {
    patch({ mode })
    setMethodId("")
    setStep("ticket")
    setError(null)
    setDone(null)
  }

  const finishLabel = busy
    ? "Guardando…"
    : editing
      ? "Guardar cambios"
      : ship
        ? `${SELL} · ${money(total, cur)}`
        : method?.collection === "proof"
          ? `Ya me llegó ${money(total, cur)} por ${method.name}`
          : cash
            ? `Cobré ${money(total, cur)} y se lo llevó`
            : `Cobré ${money(total, cur)}${method ? ` con ${method.name}` : ""}`
  const nextLabel = ship ? "Siguiente: la entrega" : `Cobrar ${money(total, cur)}`
  const fromChat = Boolean(orderDraft?.conversationId)
  const fromCart = Boolean(orderDraft?.cartMessageId)
  const title = titleOf(use)

  if (counter.isError || sellable.isError)
    return page ? (
      <>
        <StoreHeader title="Vender" />
        <ErrorState error={counter.error ?? sellable.error} />
      </>
    ) : (
      <div className="flex h-full flex-col gap-3 p-5">
        <h2 id={headingId} className="text-lg font-bold">
          {title}
        </h2>
        <ErrorState error={counter.error ?? sellable.error} />
        <Button variant="outline" className="self-start" onClick={onClose}>
          {closeLabel}
        </Button>
      </div>
    )

  /* ---------------------------------------------------------------- las fotos */
  const columns = page ? 4 : 3
  const products_ = (
    <section aria-label="Productos" className="flex min-w-0 flex-col gap-3">
      {page ? (
        <div
          role="radiogroup"
          aria-label="Dónde se entrega"
          className="flex w-fit rounded-full bg-surface-muted p-1"
        >
          {(
            [
              ["store", "Aquí en la tienda"],
              ["ship", "Para enviar"],
            ] as const
          ).map(([value, label]) => (
            // biome-ignore lint/a11y/useSemanticElements: interruptor de dos, como en el lienzo
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={draft.mode === value}
              onClick={() => setMode(value)}
              className={cn(
                "min-h-11 rounded-full px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                draft.mode === value
                  ? "bg-surface text-primary shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {label}
            </button>
          ))}
        </div>
      ) : null}

      <div className="flex flex-col gap-1">
        <label className="flex h-12 items-center gap-2.5 rounded-full border bg-surface-muted px-4 focus-within:ring-3 focus-within:ring-ring/40">
          <ScanBarcode aria-hidden className="size-5 shrink-0 text-muted-foreground" />
          <input
            ref={searchRef}
            // biome-ignore lint/a11y/noAutofocus: en la caja se empieza escaneando o escribiendo
            autoFocus={page}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value)
              setNote(null)
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault()
                onSearchEnter()
              } else if (e.key === "Escape" && search) {
                e.stopPropagation()
                setSearch("")
              }
            }}
            placeholder="Busca o escanea: «zapa», «moca 40», un código"
            aria-label="Buscar o escanear un producto"
            className="min-w-0 flex-1 bg-transparent text-base outline-none"
            enterKeyHint="search"
          />
          <span
            className={cn(
              "hidden shrink-0 text-xs sm:block",
              // Al lado del chat no hay ancho para la pista: solo dice lo que suma Enter.
              !page && !target && "sm:hidden",
              target && canAdd(target) ? "font-bold text-primary" : "text-muted-foreground",
            )}
          >
            {target
              ? canAdd(target)
                ? `Enter: suma ${target.productName.toLowerCase()} ${target.variantName}`
                : `${target.variantName}: agotado`
              : "Lector de código: solo escanea"}
          </span>
        </label>
        {note ? (
          <p role="status" className="px-4 text-sm font-medium text-danger">
            {note}
          </p>
        ) : page ? (
          <p className="hidden px-4 text-xs text-muted-foreground md:block">
            <Kbd>/</Kbd> buscar · <Kbd>Enter</Kbd> sumar · <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd> cobrar ·{" "}
            <Kbd>Esc</Kbd> cerrar
          </p>
        ) : null}
      </div>

      {categories.length > 0 && !words.length ? (
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]">
          {[BEST, ...categories].map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={cn(
                "min-h-11 shrink-0 rounded-full border px-4 text-sm font-semibold transition-colors",
                category === c
                  ? "border-primary bg-primary-soft text-primary"
                  : "bg-surface hover:border-primary",
              )}
            >
              {c}
            </button>
          ))}
        </div>
      ) : null}

      {loading ? (
        <div
          className={cn(
            "grid grid-cols-2 gap-3.5 sm:grid-cols-3",
            columns === 4 && "xl:grid-cols-4",
          )}
        >
          {Array.from({ length: 8 }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: marcadores de carga sin identidad
            <div key={i} className="h-60 animate-pulse rounded-2xl bg-surface-muted" />
          ))}
        </div>
      ) : shown.length === 0 ? (
        <EmptyState
          icon={PackageSearch}
          title="Todavía no hay productos para vender"
          description="Agrega tus productos en Catálogo y aparecen aquí con su foto."
        />
      ) : found.length === 0 ? (
        <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No hay «{search.trim()}». Prueba otro nombre o el código.
        </p>
      ) : (
        <ul
          className={cn(
            "grid grid-cols-2 gap-3.5 sm:grid-cols-3",
            columns === 4 && "xl:grid-cols-4",
          )}
        >
          {found.map((p, index) => (
            <ProductTile
              key={p.id}
              product={p}
              variants={variantsOf.get(p.id) ?? []}
              right={index % columns >= Math.ceil(columns / 2)}
              currency={cur}
              isOpen={open === p.id}
              canAdd={canAdd}
              inCart={lines
                .filter((l) => byId.get(l.variantId)?.productId === p.id)
                .reduce((n, l) => n + l.quantity, 0)}
              onPick={() => pick(p)}
              onAdd={add}
              onClose={() => {
                setOpen(null)
                searchRef.current?.focus()
              }}
            />
          ))}
        </ul>
      )}
    </section>
  )

  /* ---------------------------------------------------------------- la venta */
  // De la ficha o del chat la clienta ya viene puesta y no se cambia aquí.
  const customerShown = Boolean(orderDraft?.customer && draft.customer)
  const ticket = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-2.5 p-5 pb-3">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            className="-ml-2 flex min-h-11 items-center gap-1 px-2 text-sm text-muted-foreground lg:hidden"
            onClick={() => setSheet(false)}
          >
            <ArrowLeft aria-hidden className="size-4" /> Seguir eligiendo
          </button>
          <h3 className="text-lg font-bold">La venta</h3>
          {lines.length ? (
            <button
              type="button"
              className="min-h-11 text-sm text-muted-foreground hover:text-foreground"
              onClick={clearAll}
            >
              Vaciar
            </button>
          ) : (
            <span />
          )}
        </div>
        {editing ? (
          <p className="text-sm text-muted-foreground">
            {editing.customerName} · paga con {editing.paymentName}
          </p>
        ) : customerShown && draft.customer ? (
          <div className="flex items-center gap-2.5 rounded-2xl border bg-surface px-3 py-2">
            <PersonAvatar name={draft.customer.name} className="size-8" decorative />
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">{draft.customer.name}</span>
              <span className="text-xs text-muted-foreground">
                {fromChat
                  ? `Del chat · por ${channelWord(shipState.channel)}`
                  : (draft.customer.phone ?? "Va a su ficha")}
              </span>
            </span>
          </div>
        ) : !ship ? (
          <Customer who={draft} patch={patch} required={false} />
        ) : !page ? (
          <Customer who={draft} patch={patch} required />
        ) : null}
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto px-5 pb-3">
        {draft.pending.map((text, i) => (
          <PendingLine
            // biome-ignore lint/suspicious/noArrayIndexKey: textos que pueden repetirse
            key={`${text}-${i}`}
            text={text}
            fromCart={fromCart}
            onDismiss={() => patch({ pending: draft.pending.filter((_, j) => j !== i) })}
          />
        ))}
        {lines.length === 0 ? (
          <p className="rounded-2xl border border-dashed px-4 py-7 text-center text-sm leading-relaxed text-muted-foreground">
            Toca un producto para sumarlo.
            <br />
            Con lector de código, solo escanea.
          </p>
        ) : (
          lines.map((l, i) => {
            const v = variantOf(l.variantId)
            if (!v) return null
            return (
              <TicketLine
                key={l.variantId}
                line={l}
                variant={v}
                product={products.find((p) => p.id === v.productId)}
                unitCents={unitOf(l, i)}
                soldUnitCents={editing ? (priceOf(l)?.soldUnitCents ?? null) : null}
                parts={editing ? priceOf(l)?.parts : undefined}
                currency={cur}
                max={maxOf(v)}
                onQuantity={(n) => setQuantity(l.variantId, n)}
                onChange={(c) => changeLine(l.variantId, c)}
              />
            )
          })
        )}
      </div>
      <div className="flex flex-col gap-2.5 border-t bg-surface p-5">
        {!ship && noPickup ? (
          <NoPickup canSettings={store.permissions.includes("settings")} />
        ) : null}
        <div className="flex items-baseline justify-between">
          <span className="text-sm text-muted-foreground">
            {units ? `${units} ${units === 1 ? "producto" : "productos"}` : "Sin productos"}
          </span>
          <span className="text-2xl font-bold tabular-nums" aria-live="polite">
            {money(total, cur)}
          </span>
        </div>
        <Button
          className="h-14 rounded-full text-base font-bold"
          disabled={lines.length === 0 || (!ship && noPickup)}
          aria-keyshortcuts={page ? "Control+Enter" : undefined}
          onClick={() => setStep("pay")}
        >
          {nextLabel}
        </Button>
      </div>
    </div>
  )

  const payStep = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
      <button
        type="button"
        className="-ml-1 flex min-h-11 items-center gap-1 self-start px-1 text-sm text-muted-foreground hover:text-foreground"
        onClick={() => setStep("ticket")}
      >
        <ArrowLeft aria-hidden className="size-4" /> Volver a la venta
      </button>
      <div>
        <p className="text-sm text-muted-foreground">
          {editing ? "Total nuevo" : ship ? "Para enviar" : "Cobrar"}
        </p>
        <p className="text-4xl font-extrabold tabular-nums" aria-live="polite">
          {money(total, cur)}
        </p>
        {q && ship ? (
          <p className="text-xs text-muted-foreground">
            Productos {money(q.subtotalCents, cur)} · envío{" "}
            {q.deliveryCents === 0 ? "gratis" : money(q.deliveryCents, cur)}
            {q.deliveryListCents > q.deliveryCents
              ? ` (cuesta ${money(q.deliveryListCents, cur)})`
              : ""}
          </p>
        ) : null}
        {q && q.marginUsedCents > 0 ? (
          <p className="text-xs text-muted-foreground">
            Cedes {money(q.marginUsedCents, cur)} de {money(q.marginCents, cur)} de margen
            {q.discountCents ? `: ${money(q.discountCents, cur)} de descuento` : ""}
            {q.giftCents ? `, ${money(q.giftCents, cur)} en regalo` : ""}. El precio acordado vale
            24 horas.
          </p>
        ) : null}
      </div>

      {editing ? (
        <ChangeSummary
          order={editing}
          change={change}
          calculating={calculating}
          notify={notify}
          onNotify={setNotify}
        />
      ) : null}

      {ship ? (
        <div className="flex flex-col gap-3">
          {page ? <Customer who={draft} patch={patch} required /> : null}
          {editing ? (
            <AddressChange
              order={editing}
              state={shipState}
              set={setShip}
              onKept={() => {
                // Sin nada más cambiado, ya terminó; si no, sigue con lo suyo.
                if (!change?.changes.length) onClose?.()
              }}
            />
          ) : null}
          <ShipFields
            deliveries={deliveries}
            delivery={delivery}
            state={shipState}
            set={(c) => {
              setShip(c)
              // Por agencia no se paga al recibir: lo elegido así se vuelve a elegir.
              const next = deliveries.find((d) => d.id === c.deliveryId)
              if (next?.type === "ParcelService" && method?.collection === "on_delivery")
                setMethodId("")
            }}
            currency={cur}
            fixedChannel={fromChat}
            location={orderDraft?.location}
            editing={Boolean(editing)}
            quotedDeliveryCents={q ? q.deliveryCents : null}
            cashAtDoor={cashAtDoor}
          />
        </div>
      ) : null}

      {editing ? null : (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">¿Cómo paga?</span>
          <div className="grid grid-cols-2 gap-2">
            {choices.map((m) => {
              const off = offMethod(m)
              return (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={method?.id === m.id}
                  disabled={off}
                  onClick={() => {
                    setMethodId(m.id)
                    setError(null)
                  }}
                  className={cn(
                    "flex min-h-13 flex-col items-center justify-center rounded-xl border px-3 text-sm font-bold transition-colors",
                    method?.id === m.id
                      ? "border-primary bg-primary-soft text-primary"
                      : "bg-surface hover:border-primary",
                    off && "cursor-not-allowed opacity-50 hover:border-border",
                  )}
                >
                  {ship ? m.name : counterLabel(m)}
                  {off ? (
                    <span className="text-xs font-normal">por agencia se paga antes</span>
                  ) : null}
                </button>
              )
            })}
          </div>
          {method?.collection === "on_delivery" && onDoor ? (
            onDoor.ok ? (
              <p className="text-xs text-muted-foreground">
                {onDoor.advanceCents > 0
                  ? `Adelanta ${money(onDoor.advanceCents, cur)} en línea y el resto se cobra en la puerta.`
                  : "Se cobra en la puerta: el pedido queda listo para salir."}
              </p>
            ) : onDoor.code === "agencia" ? (
              <p className="text-sm text-danger">{onDoor.rule} Elige otro medio de pago.</p>
            ) : (
              <OnDeliveryWarning rule={onDoor.rule} />
            )
          ) : null}
        </div>
      )}

      {!ship && cash && total > 0 ? (
        <div className="flex flex-col gap-2">
          <span className="text-sm font-semibold">¿Con cuánto paga?</span>
          <div className="flex flex-wrap gap-2">
            {billsFor(total).map((cents) => {
              const on = otherTender === null && (tender ?? total) === cents
              return (
                <button
                  key={cents}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setTender(cents)
                    setOtherTender(null)
                  }}
                  className={cn(
                    "min-h-11 rounded-full border px-4 text-sm font-semibold",
                    on ? "border-primary bg-primary-soft text-primary" : "bg-surface",
                  )}
                >
                  {cents === total ? "Exacto" : money(cents, cur)}
                </button>
              )
            })}
            <button
              type="button"
              aria-pressed={otherTender !== null}
              onClick={() => setOtherTender("")}
              className={cn(
                "min-h-11 rounded-full border px-4 text-sm font-semibold",
                otherTender !== null ? "border-primary bg-primary-soft text-primary" : "bg-surface",
              )}
            >
              Otro
            </button>
          </div>
          {otherTender !== null ? (
            <Input
              autoFocus
              value={otherTender}
              onChange={(e) => setOtherTender(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  submit()
                }
              }}
              inputMode="decimal"
              aria-label="Con cuánto paga"
              placeholder="Con cuánto paga"
              className="h-12 text-lg"
            />
          ) : null}
          <div className="flex items-baseline justify-between rounded-xl bg-success-soft px-4 py-3 text-success">
            <span className="font-semibold">Su vuelto</span>
            <span className="text-2xl font-bold tabular-nums" aria-live="polite">
              {changeCents >= 0 ? money(changeCents, cur) : "—"}
            </span>
          </div>
        </div>
      ) : null}

      {method?.collection === "proof" && !editing ? (
        <div className="flex flex-col gap-2 rounded-xl bg-surface-muted p-4 text-sm leading-relaxed">
          {ship ? (
            method.details ? (
              <p className="whitespace-pre-line">Para pagar: {method.details}</p>
            ) : null
          ) : (
            <>
              <p>
                Mira que el {method.name} llegó al celular de la tienda.
                {method.details ? ` ${method.details}` : ""}
              </p>
              <Input
                value={operation}
                onChange={(e) => setOperation(e.target.value)}
                aria-label="N.º de operación (opcional)"
                placeholder="N.º de operación (opcional)"
                maxLength={60}
                className="bg-surface"
              />
              <p className="text-xs text-muted-foreground">
                Lo confirmas tú con el botón: queda a tu nombre.
              </p>
            </>
          )}
        </div>
      ) : null}

      {quoteProblem && !missing ? (
        <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">
          {quoteProblem}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="rounded-xl bg-danger-soft p-3 text-sm text-danger">
          {error.text}
          {error.retry
            ? " La venta sigue aquí, no se cobró dos veces: toca otra vez para reintentar."
            : ""}
        </p>
      ) : null}

      <span className="flex-1" />
      <div className="flex flex-col gap-1.5">
        <Button
          className="h-14 rounded-full text-base font-bold"
          onClick={submit}
          aria-busy={busy}
          disabled={busy || Boolean(missing) || Boolean(quoteProblem) || calculating}
        >
          {finishLabel}
        </Button>
        {missing && !busy ? (
          <p className="text-center text-xs text-muted-foreground">{missing}</p>
        ) : null}
      </div>
    </div>
  )

  const venta = done ? (
    <Done
      done={done}
      methods={lists.data?.payments ?? []}
      onNext={() => {
        setDone(null)
        setSheet(false)
        searchRef.current?.focus()
      }}
      onOpen={() => drawer.open(done.order.id)}
      onUndo={() => drawer.open(done.order.id, "undo_sale")}
    />
  ) : step === "ticket" ? (
    ticket
  ) : (
    payStep
  )

  // En el celular: abajo, lo que lleva y el total; «Ver» abre la venta y el otro, el paso siguiente.
  const bottomBar =
    units > 0 && !sheet ? (
      <div
        data-sale-footer=""
        className="fixed inset-x-0 bottom-0 z-[55] flex gap-2 border-t bg-surface p-3 lg:hidden"
      >
        <Button
          variant="outline"
          className="h-12 rounded-full px-5 text-base"
          onClick={() => {
            setStep("ticket")
            setSheet(true)
          }}
        >
          <ShoppingCart aria-hidden /> Ver {units}
        </Button>
        <Button
          className="h-12 flex-1 rounded-full text-base font-bold"
          disabled={!ship && noPickup}
          onClick={() => {
            setStep("pay")
            setSheet(true)
          }}
        >
          {nextLabel}
        </Button>
      </div>
    ) : null

  if (page)
    return (
      <>
        <StoreHeader title="Vender" />
        <div className="grid gap-5 pb-24 lg:grid-cols-[minmax(0,1fr)_26rem] lg:pb-0">
          {products_}
          <aside
            aria-label="La venta"
            className={cn(
              "flex-col overflow-hidden bg-surface lg:sticky lg:top-4 lg:flex lg:h-[calc(100dvh-6.5rem)] lg:rounded-2xl lg:border lg:bg-surface-muted/40",
              sheet ? "fixed inset-0 z-[60] flex" : "hidden",
            )}
          >
            {venta}
          </aside>
        </div>
        {bottomBar}
      </>
    )

  return (
    // Dentro del cajón el nombre lo lleva el cajón; al lado del chat, la sección.
    <section
      aria-labelledby={titleId ? undefined : headingId}
      className="flex h-full min-h-0 flex-col bg-background"
    >
      <header className="flex min-h-14 items-center gap-2 border-b px-4 py-2">
        <h2 id={headingId} className="min-w-0 flex-1 truncate text-lg font-bold">
          {title}
        </h2>
        <Button variant="ghost" className="min-h-11 gap-1.5" onClick={onClose}>
          {closeLabel === "Cerrar" ? <X aria-hidden /> : <ArrowLeft aria-hidden />}
          {closeLabel}
        </Button>
      </header>
      <div className="flex min-h-0 flex-1">
        <div className="min-w-0 flex-1 overflow-auto p-4 pb-24 lg:pb-4">{products_}</div>
        <aside
          aria-label="La venta"
          className={cn(
            "flex-col overflow-hidden bg-surface lg:flex lg:w-[22rem] lg:shrink-0 lg:border-l lg:bg-surface-muted/40",
            sheet ? "flex max-lg:fixed max-lg:inset-0 max-lg:z-[60]" : "hidden",
          )}
        >
          {venta}
        </aside>
      </div>
      {bottomBar}
    </section>
  )
}

/** Al cambiar: el total nuevo frente al de antes, lo cobrado y lo que falta o sobra. */
function ChangeSummary({
  order,
  change,
  calculating,
  notify,
  onNotify,
}: {
  order: OrderDetail
  change: ChangePreview | undefined
  calculating: boolean
  notify: boolean
  onNotify: (on: boolean) => void
}) {
  const cur = order.currency
  const notifyId = useId()
  const balance = change?.balance
  if (!change || change.totalCents === null || !balance)
    return calculating ? <p className="text-sm text-muted-foreground">Calculando…</p> : null
  const moved = change.totalCents !== order.totalCents
  return (
    <section
      aria-live="polite"
      className="flex flex-col gap-1 rounded-xl bg-surface-muted px-4 py-3"
    >
      {moved ? <Row label="Antes">{money(order.totalCents, cur)}</Row> : null}
      {balance.confirmedCents > 0 ? (
        <Row label="Cobrado">{money(balance.confirmedCents, cur)}</Row>
      ) : null}
      {balance.pendingCents > 0 ? (
        <Row label="Por confirmar">{money(balance.pendingCents, cur)}</Row>
      ) : null}
      {balance.dueCents > 0 && balance.confirmedCents + balance.pendingCents > 0 ? (
        <Row label="Falta cobrar" strong>
          {money(balance.dueCents, cur)}
        </Row>
      ) : null}
      {balance.overCents > 0 ? (
        <p className="text-xs text-warning">
          Sobra {money(balance.overCents, cur)} de lo pagado: queda anotado para revisar si se
          devuelve.
        </p>
      ) : null}
      {change.stockPending ? (
        <p className="text-xs text-warning">
          No alcanza el stock de lo nuevo: se guarda igual y no sale hasta que entre.
        </p>
      ) : null}
      {change.changes.length ? (
        <p className="text-xs text-muted-foreground">
          Queda en su historia: {change.changes.join(" · ")}.
        </p>
      ) : (
        <p className="text-xs text-muted-foreground">Todavía no cambiaste nada.</p>
      )}
      {change.onDeliveryWarning ? <OnDeliveryWarning rule={change.onDeliveryWarning} /> : null}
      {moved ? (
        <div className="mt-2 flex flex-col gap-2 rounded-xl border bg-card p-3">
          <div className="flex items-start gap-2 text-sm">
            <Checkbox
              id={notifyId}
              className="mt-0.5"
              checked={notify}
              onCheckedChange={(on) => onNotify(on === true)}
            />
            <label htmlFor={notifyId} className="flex flex-col">
              <span className="font-medium">{NOTICE_LABEL}</span>
              <span className="text-xs text-muted-foreground">{NOTICE_HELP}</span>
            </label>
          </div>
          <NoticeText on={notify} text={change.notice} />
        </div>
      ) : null}
    </section>
  )
}

/* ---------------------------------------------------------------------------- terminado */

function Done({
  done,
  methods,
  onNext,
  onOpen,
  onUndo,
}: {
  done: Finished
  methods: PaymentMethod[]
  onNext: () => void
  onOpen: () => void
  onUndo: () => void
}) {
  const { mode, changeCents } = done
  // La misma venta, al día: si se deshizo desde el cajón, aquí se ve.
  const order = useOrder(done.order.id).data ?? done.order
  const undone = order.state === "cancelled"
  const [copied, setCopied] = useState(false)
  const cur = order.currency
  const method = methods.find((m) => m.id === order.paymentMethodId)
  const methodName = done.methodName || method?.name || ""
  const summary = [
    `Pedido ${order.number}`,
    ...order.lines.map(
      (l) =>
        `${l.quantity} × ${l.productName}${l.variantName === "Única" ? "" : ` ${l.variantName}`}`,
    ),
    `Total: ${money(order.totalCents, cur)}`,
    method?.details ? `Para pagar: ${method.details}` : null,
  ]
    .filter(Boolean)
    .join("\n")
  const digits = done.phone.replace(/\D/g, "")
  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-3.5 overflow-auto px-5 py-7"
      aria-live="polite"
    >
      <span
        aria-hidden
        className={cn(
          "flex size-14 items-center justify-center rounded-full",
          undone ? "bg-danger-soft text-danger" : "bg-success-soft text-success",
        )}
      >
        <Check className="size-7" />
      </span>
      <p className="text-2xl font-extrabold">
        {undone
          ? `Venta ${order.number} deshecha`
          : mode === "store"
            ? `Venta ${order.number} lista`
            : `Pedido ${order.number} anotado`}
      </p>
      {undone ? (
        <p className="leading-relaxed text-muted-foreground">
          Lo vendido volvió al stock y quedó anotado lo que le devolviste. Desde mañana, los cambios
          van por Cambios y devoluciones.
        </p>
      ) : mode === "store" ? (
        <>
          <p className="leading-relaxed text-muted-foreground">
            {money(order.totalCents, cur)} con {methodName}. Salió del stock y quedó en Pedidos como
            entregada.
          </p>
          {changeCents > 0 ? (
            <div className="flex items-baseline justify-between rounded-xl bg-success-soft px-4 py-3 text-success">
              <span className="font-semibold">Su vuelto</span>
              <span className="text-2xl font-bold tabular-nums">{money(changeCents, cur)}</span>
            </div>
          ) : null}
          <button
            type="button"
            onClick={onUndo}
            className="min-h-11 self-start font-semibold text-danger hover:underline"
          >
            Me equivoqué: deshacer la venta
          </button>
        </>
      ) : (
        <>
          <p className="leading-relaxed text-muted-foreground">
            {method?.collection === "proof" && method.details
              ? `Por pagar: ${money(order.totalCents, cur)}. Díselo: ${method.details}`
              : `Paga con ${methodName} · ${money(order.totalCents, cur)}.`}
          </p>
          {!order.address ? (
            <p className="rounded-xl bg-warning-soft p-3 text-sm text-warning">
              Falta la dirección: pídesela. Queda marcado en el pedido.
            </p>
          ) : null}
          <div className="flex flex-col gap-2">
            {digits.length >= 8 ? (
              <a
                href={`https://wa.me/${digits}?text=${encodeURIComponent(summary)}`}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  buttonVariants({ variant: "secondary" }),
                  "h-12 rounded-full font-bold",
                )}
              >
                Mandarle el resumen por tu WhatsApp
              </a>
            ) : null}
            <Button
              variant="outline"
              className="h-12 rounded-full"
              onClick={() =>
                void navigator.clipboard
                  .writeText(summary)
                  .then(() => setCopied(true))
                  .catch(() => toast.error("No se pudo copiar: selecciona el texto del pedido"))
              }
            >
              {copied ? "Copiado: pégalo en el chat" : "Copiar el resumen"}
            </Button>
          </div>
        </>
      )}
      <button
        type="button"
        onClick={onOpen}
        className="min-h-11 self-start text-sm font-semibold text-primary hover:underline"
      >
        Ver {mode === "store" ? "la venta" : "el pedido"}
      </button>
      <span className="flex-1" />
      <Button className="h-14 rounded-full text-base font-bold" autoFocus onClick={onNext}>
        Vender otra
      </Button>
    </div>
  )
}
