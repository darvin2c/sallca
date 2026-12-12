import { Badge, Button, cn, FieldDescription, Input, Kbd, toast } from "@shared/ui"
import { EmptyState, ErrorState, RadioChips } from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  Minus,
  PackageSearch,
  Plus,
  ScanBarcode,
  ShoppingCart,
  Store,
  Trash2,
  X,
} from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { refreshOrderViews } from "./deliveries"
import { ApiError, api } from "./lib/api"
import { CASH_KEY } from "./lib/cash"
import { CUSTOMERS_KEY } from "./lib/customers"
import { HOME_KEY } from "./lib/home"
import {
  CHANNELS,
  type OrderChannel,
  type OrderDetail,
  type Quote,
  type SellableVariant,
} from "./lib/orders"
import { cashOnDoor, type DeliveryMethod, money, type PaymentMethod, readMoney } from "./lib/store"
import { useOrder, useOrderDrawer } from "./order/drawer"
import { type ChosenCustomer, ChosenCustomerRow, CustomerMatches, ORDERS_KEY } from "./orders"
import { Photo } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/*
 * «Vender» (lienzo «Caja: anotar una venta en pocos toques»): la caja de una tienda pequeña, donde
 * importa la velocidad. Una cuadrícula con fotos, la talla como botón, el buscador que también lee
 * el código de barras, y la venta al lado. «Aquí en la tienda»: cobrar es terminar (pagado,
 * entregado y descontado del stock en un paso, `POST …/counter/sales`). «Para enviar»: el pedido de
 * siempre (`POST …/orders`) con lo mínimo. La pantalla no calcula precios: el total es el del
 * servidor (`…/orders/quote`), con las mismas reglas que «Anotar un pedido» y Sofi.
 */

interface CounterProduct {
  id: string
  name: string
  category: string | null
  options: { name: string; values: string[] }[]
  colorOption: number | null
  photoId: string | null
  colorPhotos: Record<string, string>
  sold30: number
}

interface CounterMethod {
  id: string
  name: string
  typeCode: string
  collection: "proof" | "on_delivery" | "link"
  kind: string
  details: string
}

interface CounterData {
  products: CounterProduct[]
  barcodes: { variantId: string; barcode: string }[]
  methods: CounterMethod[]
  pickupId: string | null
}

type Variant = SellableVariant & { productId: string; optionValues: string[] }
type Mode = "store" | "ship"

interface Line {
  variantId: string
  quantity: number
}

/** La venta a medio armar: se guarda en este equipo y vuelve si se recarga o se corta el internet. */
interface Draft {
  mode: Mode
  lines: Line[]
  clientKey: string
  customer: ChosenCustomer | null
  name: string
  phone: string
}

const newDraft = (mode: Mode = "store"): Draft => ({
  mode,
  lines: [],
  clientKey: crypto.randomUUID(),
  customer: null,
  name: "",
  phone: "",
})

const draftKey = (storeId: string) => `gestoria:vender:${storeId}`

function loadDraft(storeId: string): Draft {
  try {
    const raw = localStorage.getItem(draftKey(storeId))
    if (raw) return { ...newDraft(), ...(JSON.parse(raw) as Partial<Draft>) }
  } catch {
    // Sin almacenamiento (modo privado): la venta vive solo en esta pantalla.
  }
  return newDraft()
}

const norm = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

/** Lo que se puede vender ahora en la tienda: con stock. Agotado no se vende (se carga una entrada). */
const inStock = (v: Variant) => v.stock > 0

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
  return <Sell />
}

function Sell() {
  const { store } = useStoreContext()
  const cur = store.currency
  const queryClient = useQueryClient()
  const drawer = useOrderDrawer()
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

  const [draft, setDraft] = useState<Draft>(() => loadDraft(store.id))
  useEffect(() => {
    try {
      localStorage.setItem(draftKey(store.id), JSON.stringify(draft))
    } catch {
      // Sin almacenamiento: no pasa nada, solo no vuelve al recargar.
    }
  }, [draft, store.id])
  const patch = (change: Partial<Draft>) => setDraft((d) => ({ ...d, ...change }))

  const variants = sellable.data?.variants ?? []
  const byId = useMemo(() => new Map(variants.map((v) => [v.id, v])), [variants])
  const products = counter.data?.products ?? []
  const variantsOf = useMemo(() => Map.groupBy(variants, (v) => v.productId), [variants])
  // Lo que se ve: con alguna variante en la lista de lo que se vende, lo más vendido primero.
  const shown = useMemo(
    () =>
      products
        .filter((p) => variantsOf.has(p.id))
        .sort((a, b) => b.sold30 - a.sold30 || a.name.localeCompare(b.name)),
    [products, variantsOf],
  )
  const barcodeOf = useMemo(
    () => new Map((counter.data?.barcodes ?? []).map((b) => [b.barcode, b.variantId])),
    [counter.data],
  )

  const [search, setSearch] = useState("")
  /** Lo que el buscador responde a un Enter que no agregó nada («agotado», «hay varios»). */
  const [note, setNote] = useState<string | null>(null)
  const [choosing, setChoosing] = useState<CounterProduct | null>(null)
  const [paying, setPaying] = useState(false)
  const [done, setDone] = useState<{ order: OrderDetail; mode: Mode; changeCents: number } | null>(
    null,
  )
  const searchRef = useRef<HTMLInputElement>(null)
  const ticketRef = useRef<HTMLElement>(null)
  // En el celular la venta queda bajo las fotos: la barra lleva a ella y se va cuando ya se ve.
  const [ticketSeen, setTicketSeen] = useState(false)
  useEffect(() => {
    const node = ticketRef.current
    if (!node) return
    const watch = new IntersectionObserver((entries) =>
      setTicketSeen(entries.some((entry) => entry.isIntersecting)),
    )
    watch.observe(node)
    return () => watch.disconnect()
  }, [])

  const lines = draft.lines.filter((l) => byId.has(l.variantId))
  const units = lines.reduce((n, l) => n + l.quantity, 0)

  function add(variantId: string) {
    const v = byId.get(variantId)
    if (!v || !inStock(v)) return
    setDraft((d) => {
      const had = d.lines.find((l) => l.variantId === variantId)
      const quantity = Math.min((had?.quantity ?? 0) + 1, v.stock)
      return {
        ...d,
        lines: had
          ? d.lines.map((l) => (l.variantId === variantId ? { ...l, quantity } : l))
          : [...d.lines, { variantId, quantity }],
      }
    })
    setChoosing(null)
    setPaying(false)
  }

  function setQuantity(variantId: string, quantity: number) {
    const v = byId.get(variantId)
    setDraft((d) => ({
      ...d,
      lines:
        quantity <= 0
          ? d.lines.filter((l) => l.variantId !== variantId)
          : d.lines.map((l) =>
              l.variantId === variantId ? { ...l, quantity: Math.min(quantity, v?.stock ?? 1) } : l,
            ),
    }))
    setPaying(false)
  }

  function pick(product: CounterProduct) {
    const own = (variantsOf.get(product.id) ?? []).filter(inStock)
    if ((variantsOf.get(product.id) ?? []).length === 1 && own[0]) return add(own[0].id)
    if (own.length === 0) return
    setChoosing(product)
  }

  // El buscador: el código de barras del lector, «moca 40» (producto y talla) o el nombre.
  const words = norm(search).split(/\s+/).filter(Boolean)
  const found = words.length
    ? shown.filter((p) => {
        const text = norm(
          `${p.name} ${p.category ?? ""} ${(variantsOf.get(p.id) ?? []).map((v) => v.sku).join(" ")}`,
        )
        return (
          // «moca 40»: la última palabra puede ser la talla.
          words.every((w) => text.includes(w)) ||
          (words.length > 1 && words.slice(0, -1).every((w) => text.includes(w)))
        )
      })
    : shown
  function onSearchEnter() {
    const text = search.trim()
    if (!text) return
    const scanned = barcodeOf.get(text.replace(/\s+/g, ""))
    if (scanned) {
      setSearch("")
      return add(scanned)
    }
    const last = words.at(-1) ?? ""
    const rest = words.slice(0, -1)
    if (rest.length > 0) {
      const hits = shown.filter((p) => rest.every((w) => norm(p.name).includes(w)))
      const sized = hits.flatMap((p) =>
        (variantsOf.get(p.id) ?? []).filter((v) => v.optionValues.some((o) => norm(o) === last)),
      )
      if (sized.length === 1 && sized[0]) {
        const [v] = sized
        // Agotada: se dice, no se agrega (el stock se corrige con una entrada en Catálogo).
        if (!inStock(v)) return setNote(`${v.productName} · ${v.variantName}: agotado`)
        setSearch("")
        return add(v.id)
      }
    }
    const exact = found.filter((p) => words.every((w) => norm(p.name).includes(w)))
    const only = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined
    if (only) {
      setSearch("")
      pick(only)
    } else setNote(found.length ? "Hay varios: toca el que es" : null)
  }

  // El teclado: «/» busca, Ctrl+Enter cobra, Escape cierra lo que se eligió.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA")
      if (event.key === "/" && !typing) {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === "Escape" && choosing) {
        setChoosing(null)
        searchRef.current?.focus()
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && lines.length > 0) {
        event.preventDefault()
        setPaying(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [choosing, lines.length])

  if (counter.isError || sellable.isError)
    return (
      <>
        <StoreHeader title="Vender" />
        <ErrorState error={counter.error ?? sellable.error} />
      </>
    )

  const loading = counter.isPending || sellable.isPending
  const noPickup = counter.data && !counter.data.pickupId

  function finished(order: OrderDetail, mode: Mode, changeCents: number) {
    setDone({ order, mode, changeCents })
    setDraft(newDraft(mode))
    setPaying(false)
    void Promise.all([
      refreshOrderViews(queryClient, store.id, [order.id]),
      queryClient.invalidateQueries({ queryKey: ["para-vender", store.id] }),
      queryClient.invalidateQueries({ queryKey: ["caja-vender", store.id] }),
      queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CASH_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY(store.id) }),
    ])
  }

  return (
    <>
      <StoreHeader
        title="Vender"
        subtitle="Toca la foto, elige la talla y cobra. También para anotar lo que se envía."
      />
      <div className="grid gap-4 pb-24 lg:grid-cols-[minmax(0,1fr)_24rem] lg:pb-0">
        <section aria-label="Productos" className="flex min-w-0 flex-col gap-3">
          <div className="relative">
            <ScanBarcode
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              ref={searchRef}
              autoFocus
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setNote(null)
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  onSearchEnter()
                } else if (e.key === "Escape") setSearch("")
              }}
              placeholder="Busca o escanea: «moca 40» y Enter"
              aria-label="Buscar o escanear un producto"
              className="h-12 pl-9 text-base"
              enterKeyHint="search"
            />
          </div>
          {note ? (
            <p role="status" className="text-sm font-medium text-danger">
              {note}
            </p>
          ) : null}
          <p className="hidden text-xs text-muted-foreground md:block">
            <Kbd>/</Kbd> buscar · <Kbd>Enter</Kbd> agregar · <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd> cobrar
            · <Kbd>Esc</Kbd> cerrar
          </p>

          {choosing ? (
            <Chooser
              product={choosing}
              variants={variantsOf.get(choosing.id) ?? []}
              onPick={add}
              onClose={() => {
                setChoosing(null)
                searchRef.current?.focus()
              }}
            />
          ) : null}

          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {Array.from({ length: 8 }, (_, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: marcadores de carga sin identidad
                <div key={i} className="aspect-[3/4] animate-pulse rounded-xl bg-surface-muted" />
              ))}
            </div>
          ) : shown.length === 0 ? (
            <EmptyState
              icon={PackageSearch}
              title="Todavía no hay productos para vender"
              description="Agrega tus productos en Catálogo y aparecen aquí con su foto."
            />
          ) : found.length === 0 ? (
            <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
              No hay «{search.trim()}». Prueba con otra palabra o escanea el código.
            </p>
          ) : (
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
              {found.map((p) => (
                <ProductCard
                  key={p.id}
                  product={p}
                  variants={variantsOf.get(p.id) ?? []}
                  currency={cur}
                  inCart={lines
                    .filter((l) => byId.get(l.variantId)?.productId === p.id)
                    .reduce((n, l) => n + l.quantity, 0)}
                  onPick={() => pick(p)}
                />
              ))}
            </ul>
          )}
        </section>

        <aside
          ref={ticketRef}
          aria-label="La venta"
          className="flex flex-col gap-3 self-start rounded-xl border bg-surface p-4 lg:sticky lg:top-4"
        >
          {done ? (
            <Done
              done={done}
              methods={lists.data?.payments ?? []}
              onNext={() => {
                setDone(null)
                searchRef.current?.focus()
              }}
              onOpen={() => drawer.open(done.order.id)}
              onUndo={() => drawer.open(done.order.id, "undo_sale")}
            />
          ) : (
            <Ticket
              draft={draft}
              lines={lines}
              byId={byId}
              counter={counter.data}
              payments={(lists.data?.payments ?? []).filter((m) => m.isActive)}
              deliveries={(lists.data?.deliveries ?? []).filter(
                (d) => d.isActive && d.type !== "OnSitePickup",
              )}
              noPickup={Boolean(noPickup)}
              canSettings={store.permissions.includes("settings")}
              paying={paying}
              setPaying={setPaying}
              patch={patch}
              setQuantity={setQuantity}
              onDone={finished}
            />
          )}
        </aside>
      </div>

      {/* En el celular: la venta queda abajo de las fotos; esta barra lleva a ella. */}
      {!done && units > 0 && !ticketSeen ? (
        <div className="fixed inset-x-0 bottom-0 z-20 border-t bg-surface p-3 lg:hidden">
          <Button
            className="h-12 w-full text-base"
            onClick={() => ticketRef.current?.scrollIntoView({ behavior: "smooth" })}
          >
            <ShoppingCart aria-hidden /> Ver la venta · {units}{" "}
            {units === 1 ? "producto" : "productos"}
          </Button>
        </div>
      ) : null}
    </>
  )
}

/* -------------------------------------------------------------------------- la cuadrícula */

function ProductCard({
  product,
  variants,
  currency,
  inCart,
  onPick,
}: {
  product: CounterProduct
  variants: Variant[]
  currency: string
  inCart: number
  onPick: () => void
}) {
  const { store } = useStoreContext()
  const stock = variants.reduce((n, v) => n + Math.max(v.stock, 0), 0)
  const prices = variants.map((v) => v.autoUnitCents)
  const low = Math.min(...prices)
  const out = stock === 0
  return (
    <li>
      <button
        type="button"
        onClick={onPick}
        disabled={out}
        aria-label={`${product.name}, ${money(low, currency)}${out ? ", agotado" : ""}`}
        className={cn(
          "flex w-full flex-col overflow-hidden rounded-xl border bg-surface text-left transition-colors",
          "hover:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
          out && "cursor-not-allowed opacity-60 hover:border-border",
        )}
      >
        <span className="relative block aspect-square bg-surface-muted">
          <Photo storeId={store.id} photoId={product.photoId} alt="" className="size-full" />
          {inCart > 0 ? (
            <Badge className="absolute top-2 right-2" aria-hidden>
              {inCart}
            </Badge>
          ) : null}
        </span>
        <span className="flex flex-col gap-0.5 p-2.5">
          <span className="line-clamp-2 text-sm font-medium">{product.name}</span>
          <span className="flex items-baseline justify-between gap-2 text-sm">
            <span className="font-semibold tabular-nums">
              {new Set(prices).size > 1 ? "desde " : ""}
              {money(low, currency)}
            </span>
            <span
              className={cn("text-xs", out ? "font-medium text-danger" : "text-muted-foreground")}
            >
              {out ? "Agotado" : `quedan ${stock}`}
            </span>
          </span>
        </span>
      </button>
    </li>
  )
}

/**
 * Elegir la talla (y el color): cada valor es un botón; lo que no tiene stock dice «Agotado» y no se
 * elige. Al completar las opciones, se suma a la venta.
 */
function Chooser({
  product,
  variants,
  onPick,
  onClose,
}: {
  product: CounterProduct
  variants: Variant[]
  onPick: (variantId: string) => void
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const options = product.options.length
    ? product.options
    : [{ name: "Opción", values: variants.map((v) => v.variantName) }]
  const [picks, setPicks] = useState<string[]>([])
  const step = picks.length
  const option = options[step]
  const matches = (values: string[]) =>
    variants.filter((v) => values.every((value, i) => v.optionValues[i] === value))
  const color = product.colorOption != null ? picks[product.colorOption] : undefined
  const photo = (color && product.colorPhotos[color]) || product.photoId

  function choose(value: string) {
    const next = [...picks, value]
    if (next.length === options.length) {
      const [variant] = matches(next)
      if (variant) onPick(variant.id)
      return
    }
    setPicks(next)
  }

  return (
    <fieldset
      aria-label={`Elegir ${product.name}`}
      className="m-0 flex min-w-0 gap-3 rounded-xl border-2 border-primary bg-surface p-3"
    >
      <Photo storeId={store.id} photoId={photo} alt="" className="size-20 shrink-0 rounded-lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="flex items-start justify-between gap-2">
          <p className="text-sm font-medium">
            {product.name}
            {picks.length ? (
              <span className="text-muted-foreground"> · {picks.join(" · ")}</span>
            ) : null}
          </p>
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label="Cerrar"
            onClick={onClose}
          >
            <X aria-hidden />
          </Button>
        </div>
        {option ? (
          <>
            <p className="text-xs text-muted-foreground">{option.name}</p>
            <div className="flex flex-wrap gap-2">
              {option.values.map((value, i) => {
                const left = matches([...picks, value]).reduce(
                  (n, v) => n + Math.max(v.stock, 0),
                  0,
                )
                const exists = matches([...picks, value]).length > 0
                if (!exists) return null
                return (
                  <Button
                    key={value}
                    variant="outline"
                    autoFocus={i === 0}
                    disabled={left === 0}
                    onClick={() => choose(value)}
                    className="h-11 min-w-11 flex-col gap-0 px-3"
                    aria-label={`${value}${left === 0 ? ", agotado" : `, quedan ${left}`}`}
                  >
                    <span className="text-sm font-semibold">{value}</span>
                    {left === 0 ? <span className="text-[11px] text-danger">Agotado</span> : null}
                  </Button>
                )
              })}
            </div>
          </>
        ) : null}
        {picks.length ? (
          <Button variant="link" className="h-11 self-start px-0" onClick={() => setPicks([])}>
            Volver a elegir
          </Button>
        ) : null}
      </div>
    </fieldset>
  )
}

/* ------------------------------------------------------------------------------ la venta */

const SHIP_CHANNELS: OrderChannel[] = ["whatsapp", "instagram", "messenger", "other"]

function Ticket({
  draft,
  lines,
  byId,
  counter,
  payments,
  deliveries,
  noPickup,
  canSettings,
  paying,
  setPaying,
  patch,
  setQuantity,
  onDone,
}: {
  draft: Draft
  lines: Line[]
  byId: Map<string, Variant>
  counter: CounterData | undefined
  payments: PaymentMethod[]
  deliveries: DeliveryMethod[]
  noPickup: boolean
  canSettings: boolean
  paying: boolean
  setPaying: (on: boolean) => void
  patch: (change: Partial<Draft>) => void
  setQuantity: (variantId: string, quantity: number) => void
  onDone: (order: OrderDetail, mode: Mode, changeCents: number) => void
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const cur = store.currency
  const ship = draft.mode === "ship"
  const storeMethods = counter?.methods ?? []

  // Cómo paga y cómo se entrega: lo último elegido, o lo más común.
  const [methodId, setMethodId] = useState("")
  const [tendered, setTendered] = useState("")
  const [operation, setOperation] = useState("")
  const [channel, setChannel] = useState<OrderChannel>("whatsapp")
  const [deliveryId, setDeliveryId] = useState("")
  const [zone, setZone] = useState("")
  const [deliveryCost, setDeliveryCost] = useState("")
  const [address, setAddress] = useState("")
  const [error, setError] = useState<{ text: string; retry: boolean } | null>(null)

  const choices = ship ? payments : storeMethods
  const cashFirst = storeMethods.find((m) => m.collection === "on_delivery" && m.typeCode === "10")
  const method =
    choices.find((m) => m.id === methodId) ?? (ship ? undefined : (cashFirst ?? storeMethods[0]))
  const delivery = ship
    ? (deliveries.find((d) => d.id === deliveryId) ??
      (deliveries.length === 1 ? deliveries[0] : undefined))
    : undefined
  const deliveryMethodId = ship ? delivery?.id : (counter?.pickupId ?? undefined)

  const body = {
    customerId: draft.customer?.id ?? null,
    customerName: draft.customer ? "" : draft.name,
    customerPhone: draft.customer ? (draft.customer.phone ?? "") : draft.phone,
    lines: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })),
  }
  const quoteBody =
    lines.length && deliveryMethodId && (method?.id ?? choices[0]?.id)
      ? {
          ...body,
          channel: ship ? channel : "counter",
          deliveryMethodId,
          paymentMethodId: method?.id ?? choices[0]?.id,
          zone: delivery?.cost === "by_zone" ? zone || null : null,
          deliveryListCents: delivery?.cost === "negotiated" ? readMoney(deliveryCost, cur) : null,
        }
      : null
  const quoteKey = JSON.stringify(quoteBody)
  const [debounced, setDebounced] = useState(quoteKey)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(quoteKey), 250)
    return () => clearTimeout(timer)
  }, [quoteKey])
  const quote = useQuery({
    queryKey: ["calcular", store.id, debounced],
    queryFn: () =>
      api<{ quote: Quote | null; fields: Record<string, string> }>(
        `/api/stores/${store.id}/orders/quote`,
        { method: "POST", body: JSON.parse(debounced) },
      ),
    enabled: quoteBody !== null && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })
  const estimate = lines.reduce(
    (n, l) => n + (byId.get(l.variantId)?.autoUnitCents ?? 0) * l.quantity,
    0,
  )
  const q = quote.data?.quote
  const total = q?.totalCents ?? estimate
  const quoteProblem = quote.data && !q ? Object.values(quote.data.fields)[0] : null

  const cash = method
    ? cashOnDoor({ collection: method.collection, typeCode: method.typeCode as "10" })
    : false
  const tenderedCents = readMoney(tendered, cur)
  const changeCents = cash && tenderedCents != null ? tenderedCents - total : 0

  const sell = useMutation({
    mutationFn: () =>
      api<{ order: OrderDetail }>(`/api/stores/${store.id}/counter/sales`, {
        method: "POST",
        body: {
          ...body,
          clientKey: draft.clientKey,
          paymentMethodId: method?.id,
          tenderedCents: cash && total > 0 ? tenderedCents : null,
          operation: method?.collection === "proof" ? operation : "",
        },
      }),
    onSuccess: (data) => {
      setTendered("")
      setOperation("")
      onDone(data.order, "store", Math.max(changeCents, 0))
    },
    onError: (e) => {
      // Ya se había cobrado con otro carrito: lo de ahora es otra venta, con su propia clave.
      if (e instanceof ApiError && e.code === "SALE_ALREADY_CHARGED") {
        patch({ clientKey: crypto.randomUUID() })
        setError({ text: e.message, retry: false })
      } else
        setError({
          text: e instanceof Error ? e.message : "No se pudo cobrar.",
          retry: true,
        })
    },
  })
  const save = useMutation({
    mutationFn: () =>
      api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders`, {
        method: "POST",
        body: {
          ...body,
          channel,
          address,
          deliveryMethodId: delivery?.id,
          zone: delivery?.cost === "by_zone" ? zone || null : null,
          deliveryListCents: delivery?.cost === "negotiated" ? readMoney(deliveryCost, cur) : null,
          paymentMethodId: method?.id,
        },
      }),
    onSuccess: (data) => {
      setAddress("")
      setZone("")
      setDeliveryCost("")
      onDone(data.order, "ship", 0)
    },
    onError: (e) =>
      setError({ text: e instanceof Error ? e.message : "No se pudo guardar.", retry: false }),
  })
  const busy = sell.isPending || save.isPending

  // Con todo cubierto por su saldo a favor no hay nada que recibir.
  const shortCash = cash && total > 0 && (tenderedCents == null || tenderedCents < total)
  const missing = ship
    ? !draft.customer && !draft.name.trim()
      ? "Escribe el nombre de la clienta"
      : !delivery
        ? "Elige cómo se envía"
        : delivery.cost === "by_zone" && !zone
          ? "Elige la zona"
          : !method
            ? "Elige cómo paga"
            : null
    : noPickup
      ? "Enciende «Recojo en la tienda»"
      : !method
        ? "Elige cómo paga"
        : shortCash
          ? "Escribe con cuánto paga"
          : null

  function submit() {
    if (busy || missing || quoteProblem) return
    setError(null)
    if (ship) save.mutate()
    else sell.mutate()
  }

  return (
    <>
      <RadioChips
        aria-label="Dónde se entrega"
        value={draft.mode}
        onChange={(mode) => {
          patch({ mode })
          setMethodId("")
          setPaying(false)
          setError(null)
        }}
        options={[
          { value: "store", label: "Aquí en la tienda" },
          { value: "ship", label: "Para enviar" },
        ]}
      />

      {lines.length === 0 ? (
        <p className="flex flex-col items-center gap-2 rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
          <Store aria-hidden className="size-5" />
          Toca una foto o escanea un código para empezar.
        </p>
      ) : (
        <ul className="flex flex-col divide-y" aria-label="Lo que lleva">
          {lines.map((l, i) => {
            const v = byId.get(l.variantId)
            if (!v) return null
            const unit = q?.lines[i]?.unitCents ?? v.autoUnitCents
            return (
              <li key={l.variantId} className="flex items-center gap-2 py-2">
                <span className="flex min-w-0 flex-1 flex-col text-sm">
                  <span className="truncate font-medium">{v.productName}</span>
                  <span className="text-xs text-muted-foreground">
                    {v.variantName === "Única" ? "" : `${v.variantName} · `}
                    {money(unit, cur)}
                  </span>
                </span>
                <span className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-11 md:size-9"
                    aria-label={l.quantity === 1 ? `Quitar ${v.productName}` : "Uno menos"}
                    onClick={() => setQuantity(l.variantId, l.quantity - 1)}
                  >
                    {l.quantity === 1 ? <Trash2 aria-hidden /> : <Minus aria-hidden />}
                  </Button>
                  <span
                    className="w-6 text-center text-sm font-semibold tabular-nums"
                    aria-live="polite"
                  >
                    {l.quantity}
                  </span>
                  <Button
                    variant="outline"
                    size="icon"
                    className="size-11 md:size-9"
                    aria-label="Uno más"
                    disabled={l.quantity >= v.stock}
                    onClick={() => setQuantity(l.variantId, l.quantity + 1)}
                  >
                    <Plus aria-hidden />
                  </Button>
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <Customer draft={draft} patch={patch} required={ship} />

      {ship && lines.length > 0 ? (
        <div className="flex flex-col gap-3">
          <RadioChips
            aria-label="Por dónde llegó"
            value={channel}
            onChange={setChannel}
            options={SHIP_CHANNELS.map((c) => ({
              value: c,
              label: CHANNELS[c].replace(/ \(.*\)$/, ""),
            }))}
          />
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No tienes formas de envío encendidas. Agrégalas en Configuración › Entregas.
            </p>
          ) : (
            <RadioChips
              aria-label="Cómo se envía"
              value={delivery?.id ?? null}
              onChange={(id) => {
                setDeliveryId(id)
                setZone("")
              }}
              options={deliveries.map((d) => ({ value: d.id, label: d.name }))}
            />
          )}
          {delivery?.cost === "by_zone" ? (
            <RadioChips
              aria-label="Zona"
              value={zone || null}
              onChange={setZone}
              options={delivery.zones.map((z) => ({
                value: z.name,
                label: `${z.name} · ${money(z.priceCents, cur)}`,
              }))}
            />
          ) : null}
          {delivery?.cost === "negotiated" ? (
            <Input
              value={deliveryCost}
              onChange={(e) => setDeliveryCost(e.target.value)}
              inputMode="decimal"
              aria-label="Cuánto cuesta el envío"
              placeholder="Cuánto cuesta el envío"
            />
          ) : null}
          <div className="flex flex-col gap-1">
            <Input
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              aria-label="Dirección"
              placeholder="Dirección y referencia"
              maxLength={300}
            />
            {!address.trim() ? (
              <FieldDescription>
                Si todavía no la tienes, se guarda con «Falta la dirección».
              </FieldDescription>
            ) : null}
          </div>
        </div>
      ) : null}

      {lines.length > 0 ? (
        <div className="flex items-baseline justify-between border-t pt-3">
          <span className="text-sm text-muted-foreground">
            Total{q && q.deliveryCents > 0 ? ` (envío ${money(q.deliveryCents, cur)})` : ""}
          </span>
          <span className="text-2xl font-semibold tabular-nums" aria-live="polite">
            {money(total, cur)}
          </span>
        </div>
      ) : null}

      {quoteProblem && !missing ? (
        <p role="alert" className="text-sm text-danger">
          {quoteProblem}
        </p>
      ) : null}

      {!ship && noPickup ? (
        <div className="flex flex-col gap-2 rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
          <p>
            Para cobrar en la tienda, enciende «Recojo en la tienda» en Configuración › Entregas.
          </p>
          {canSettings ? (
            <Button
              size="sm"
              variant="outline"
              className="self-start"
              onClick={() =>
                void navigate({ to: "/s/$id/settings/delivery", params: { id: store.id } })
              }
            >
              Ir a Entregas
            </Button>
          ) : (
            <p>Pídeselo a quien maneja la tienda.</p>
          )}
        </div>
      ) : null}

      {lines.length > 0 && (paying || ship) ? (
        <div className="flex flex-col gap-3">
          <RadioChips
            aria-label="Cómo paga"
            value={method?.id ?? null}
            onChange={(id) => {
              setMethodId(id)
              setError(null)
            }}
            options={choices.map((m) => ({ value: m.id, label: m.name }))}
          />
          {!ship && cash ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium" aria-hidden>
                Con cuánto paga
              </span>
              <Input
                autoFocus
                value={tendered}
                onChange={(e) => setTendered(e.target.value)}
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
              <div className="flex flex-wrap gap-2">
                {billsFor(total, cur).map((cents) => (
                  <Button
                    key={cents}
                    variant="outline"
                    size="sm"
                    className="h-11 md:h-8"
                    onClick={() => setTendered(String(cents / 100))}
                  >
                    {cents === total ? "Justo" : money(cents, cur)}
                  </Button>
                ))}
              </div>
              {tenderedCents != null && tenderedCents >= total ? (
                <p className="text-lg font-semibold" aria-live="polite">
                  Vuelto: {money(tenderedCents - total, cur)}
                </p>
              ) : null}
            </div>
          ) : null}
          {method?.collection === "proof" ? (
            <div className="flex flex-col gap-2 text-sm">
              {method.details ? (
                <p className="rounded-lg bg-surface-muted p-3 whitespace-pre-line">
                  {method.details}
                </p>
              ) : null}
              {!ship ? (
                <Input
                  value={operation}
                  onChange={(e) => setOperation(e.target.value)}
                  aria-label="N.º de operación (opcional)"
                  placeholder="N.º de operación (opcional)"
                  maxLength={60}
                />
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="rounded-lg bg-danger-soft p-3 text-sm text-danger">
          {error.text}
          {error.retry
            ? " Tu venta sigue aquí: vuelve a tocar el botón, no se cobra dos veces."
            : ""}
        </p>
      ) : null}

      {lines.length > 0 ? (
        !ship && !paying ? (
          <Button className="h-12 text-base" onClick={() => setPaying(true)} disabled={noPickup}>
            Cobrar {money(total, cur)}
          </Button>
        ) : (
          <>
            <Button
              className="h-12 text-base"
              onClick={submit}
              disabled={busy || Boolean(missing) || Boolean(quoteProblem) || quote.isFetching}
            >
              {busy
                ? "Guardando…"
                : ship
                  ? "Guardar el pedido"
                  : method?.collection === "proof"
                    ? `Ya me llegó ${money(total, cur)}`
                    : `Cobrar ${money(total, cur)}`}
            </Button>
            {missing && !busy ? (
              <p className="text-center text-xs text-muted-foreground">{missing}</p>
            ) : null}
          </>
        )
      ) : null}
    </>
  )
}

/** Con cuánto suele pagar: justo y los billetes que alcanzan. */
function billsFor(total: number, currency: string): number[] {
  if (total <= 0) return []
  const unit = currency === "PEN" || currency === "USD" ? 100 : 100
  const steps = [10, 20, 50, 100, 200].map((b) => b * unit)
  const up = steps.map((s) => Math.ceil(total / s) * s).filter((c) => c > total)
  return [total, ...[...new Set(up)].sort((a, b) => a - b)].slice(0, 4)
}

/**
 * La clienta: opcional en la tienda («Venta en tienda» sin nombre), pero siempre se sugiere pedirla;
 * obligatoria para enviar. Si ya está en Clientes, se elige su ficha.
 */
function Customer({
  draft,
  patch,
  required,
}: {
  draft: Draft
  patch: (change: Partial<Draft>) => void
  required: boolean
}) {
  const [open, setOpen] = useState(required || Boolean(draft.name || draft.phone))
  if (draft.customer)
    return (
      <ChosenCustomerRow
        customer={draft.customer}
        onChange={() => patch({ customer: null, name: "", phone: "" })}
      />
    )
  if (!open && !required)
    return (
      <Button variant="outline" className="justify-start" onClick={() => setOpen(true)}>
        <Plus aria-hidden /> Nombre y teléfono (opcional)
      </Button>
    )
  return (
    <div className="flex flex-col gap-2">
      <Input
        value={draft.name}
        onChange={(e) => patch({ name: e.target.value })}
        aria-label={required ? "Nombre de la clienta" : "Nombre de la clienta (opcional)"}
        placeholder={required ? "Nombre de la clienta" : "Nombre (opcional)"}
        maxLength={120}
      />
      <Input
        value={draft.phone}
        onChange={(e) => patch({ phone: e.target.value })}
        aria-label="Teléfono"
        placeholder="Teléfono"
        inputMode="tel"
        maxLength={30}
      />
      {!required ? (
        <FieldDescription>Con su nombre y teléfono, la próxima vez la reconoces.</FieldDescription>
      ) : null}
      <CustomerMatches
        name={draft.name}
        phone={draft.phone}
        onChoose={(customer) => patch({ customer, name: "", phone: "" })}
      />
    </div>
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
  done: { order: OrderDetail; mode: Mode; changeCents: number }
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
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <p className="text-lg font-semibold">
        {undone
          ? `Venta ${order.number} deshecha`
          : mode === "store"
            ? `Venta ${order.number} lista`
            : `Pedido ${order.number} guardado`}
      </p>
      {undone ? (
        <p className="text-sm text-muted-foreground">
          Lo vendido volvió al stock y quedó anotado lo que le devolviste.
        </p>
      ) : mode === "store" ? (
        <p className="text-sm text-muted-foreground">
          Pagado y entregado: ya salió del stock.
          {changeCents > 0 ? (
            <span className="mt-1 block text-2xl font-semibold text-foreground">
              Vuelto: {money(changeCents, cur)}
            </span>
          ) : null}
        </p>
      ) : (
        <>
          {!order.address ? (
            <p className="rounded-lg bg-warning-soft p-3 text-sm text-warning-soft-foreground">
              Falta la dirección: pídesela. Queda marcado en el pedido.
            </p>
          ) : null}
          {method?.details ? (
            <p className="rounded-lg bg-surface-muted p-3 text-sm whitespace-pre-line">
              Para pagar: {method.details}
            </p>
          ) : null}
          <Button
            variant="outline"
            onClick={() =>
              void navigator.clipboard
                .writeText(summary)
                .then(() => setCopied(true))
                .catch(() => toast.error("No se pudo copiar: selecciona el texto del pedido"))
            }
          >
            {copied ? "Copiado: pégalo en el chat" : "Copiar el resumen"}
          </Button>
        </>
      )}
      <Button className="h-12 text-base" autoFocus onClick={onNext}>
        Nueva venta
      </Button>
      <div className="flex flex-wrap justify-between gap-2">
        <Button variant="link" size="sm" className="px-0" onClick={onOpen}>
          Ver {mode === "store" ? "la venta" : "el pedido"}
        </Button>
        {mode === "store" && !undone ? (
          <Button variant="link" size="sm" className="px-0 text-danger" onClick={onUndo}>
            Me equivoqué: deshacer la venta
          </Button>
        ) : null}
      </div>
    </div>
  )
}
