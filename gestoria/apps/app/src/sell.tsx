import { Badge, Button, buttonVariants, cn, FieldDescription, Input, Kbd, toast } from "@shared/ui"
import { EmptyState, ErrorState, RadioChips } from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import {
  ArrowLeft,
  Check,
  Minus,
  PackageSearch,
  Plus,
  ScanBarcode,
  ShoppingCart,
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
 * «Vender» (lienzo «Caja: anotar una venta en pocos toques», tableros 3 a 6): la caja de una tienda
 * pequeña, donde importa la velocidad. A la izquierda las fotos, con las tallas que se abren sobre
 * la misma foto; a la derecha «La venta», en tres pasos: lo que lleva → cobrar → listo. «Aquí en la
 * tienda»: cobrar es terminar (pagado, entregado y descontado del stock en un paso,
 * `POST …/counter/sales`). «Para enviar»: el pedido de siempre (`POST …/orders`) con lo mínimo. La
 * pantalla no calcula precios: el total es el del servidor (`…/orders/quote`), con las mismas
 * reglas que «Anotar un pedido» y Sofi (la rebaja no baja del mínimo del producto).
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
type Step = "ticket" | "pay"

interface Line {
  variantId: string
  quantity: number
  /** El precio rebajado por unidad; null: el de hoy. */
  unitCents: number | null
  gift: boolean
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
    if (raw) {
      const saved = { ...newDraft(), ...(JSON.parse(raw) as Partial<Draft>) }
      return {
        ...saved,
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

const norm = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim()

/** Lo que se puede vender ahora en la tienda: con stock. Agotado no se vende (se carga una entrada). */
const inStock = (v: Variant) => v.stock > 0
const leftText = (n: number) => (n <= 0 ? "Agotado" : n === 1 ? "queda 1" : `quedan ${n}`)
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
  return <Sell />
}

interface Finished {
  order: OrderDetail
  mode: Mode
  changeCents: number
  methodName: string
  phone: string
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
  const [step, setStep] = useState<Step>("ticket")
  /** En el celular «La venta» se abre encima de las fotos. */
  const [sheet, setSheet] = useState(false)
  const [done, setDone] = useState<Finished | null>(null)
  const searchRef = useRef<HTMLInputElement>(null)

  const lines = draft.lines.filter((l) => byId.has(l.variantId))
  const units = lines.reduce((n, l) => n + l.quantity, 0)
  const ship = draft.mode === "ship"

  /* ---------------------------------------------------------------- cobrar: lo elegido */
  // En la caja, el efectivo primero; después Yape, Plin, la tarjeta y lo demás, como se cobra.
  const storeMethods = [...(counter.data?.methods ?? [])].sort(
    (a, b) => methodRank(a) - methodRank(b),
  )
  const payments = (lists.data?.payments ?? []).filter((m) => m.isActive)
  const deliveries = (lists.data?.deliveries ?? []).filter(
    (d) => d.isActive && d.type !== "OnSitePickup",
  )
  const [methodId, setMethodId] = useState("")
  /** Con cuánto paga, en céntimos; null: justo. */
  const [tender, setTender] = useState<number | null>(null)
  const [otherTender, setOtherTender] = useState<string | null>(null)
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
  const deliveryMethodId = ship ? delivery?.id : (counter.data?.pickupId ?? undefined)

  const body = {
    customerId: draft.customer?.id ?? null,
    customerName: draft.customer ? "" : draft.name,
    customerPhone: draft.customer ? (draft.customer.phone ?? "") : draft.phone,
    lines: lines.map((l) => ({
      variantId: l.variantId,
      quantity: l.quantity,
      unitCents: l.gift ? null : l.unitCents,
      gift: l.gift,
    })),
  }
  const quoteMethod = method?.id ?? choices[0]?.id ?? payments[0]?.id
  const quoteBody =
    lines.length && deliveryMethodId && quoteMethod
      ? {
          ...body,
          channel: ship ? channel : "counter",
          deliveryMethodId,
          paymentMethodId: quoteMethod,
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
  const unitOf = (l: Line, i: number) =>
    l.gift
      ? 0
      : (l.unitCents ?? q?.lines[i]?.unitCents ?? byId.get(l.variantId)?.autoUnitCents ?? 0)
  const q = quoteBody ? quote.data?.quote : undefined
  const estimate = lines.reduce((n, l, i) => n + unitOf(l, i) * l.quantity, 0)
  const total = q?.totalCents ?? estimate
  const quoteProblem =
    quoteBody && quote.data && !quote.data.quote ? Object.values(quote.data.fields)[0] : null

  const cash = method
    ? cashOnDoor({ collection: method.collection, typeCode: method.typeCode as "10" })
    : false
  const tenderedCents =
    otherTender !== null ? readMoney(otherTender, cur) : (tender ?? (total > 0 ? total : null))
  const changeCents = cash && tenderedCents != null ? tenderedCents - total : 0

  /* ---------------------------------------------------------------- armar la venta */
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
    const v = byId.get(variantId)
    if (quantity <= 0) {
      const before = draft.lines
      setDraft((d) => ({ ...d, lines: d.lines.filter((l) => l.variantId !== variantId) }))
      toast(`Quitaste ${v?.productName ?? "el producto"}`, {
        action: { label: "Deshacer", onClick: () => patch({ lines: before }) },
      })
      return
    }
    changeLine(variantId, { quantity: Math.min(quantity, v?.stock ?? 1) })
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
    const own = all.filter(inStock)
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
      if (!inStock(target)) return setNote(`${target.productName} · ${target.variantName}: agotado`)
      setSearch("")
      return add(target.id)
    }
    const exact = found.filter((p) => words.every((w) => norm(p.name).includes(w)))
    const only = exact.length === 1 ? exact[0] : found.length === 1 ? found[0] : undefined
    if (only) {
      setSearch("")
      pick(only)
    } else setNote(found.length ? "Hay varios: toca el que es" : null)
  }

  // El teclado: «/» busca, Ctrl+Enter cobra, Escape cierra lo que se abrió.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const typing =
        event.target instanceof HTMLElement &&
        (event.target.tagName === "INPUT" || event.target.tagName === "TEXTAREA")
      if (event.key === "/" && !typing) {
        event.preventDefault()
        searchRef.current?.focus()
      } else if (event.key === "Escape" && open) {
        setOpen(null)
        searchRef.current?.focus()
      } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && lines.length > 0) {
        event.preventDefault()
        setStep("pay")
        setSheet(true)
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, lines.length])

  /* ---------------------------------------------------------------- guardar */
  function finished(order: OrderDetail, mode: Mode, change: number) {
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
    setAddress("")
    setZone("")
    setDeliveryCost("")
    setSheet(true)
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
    onSuccess: (data) => finished(data.order, "ship", 0),
    onError: (e) =>
      setError({ text: e instanceof Error ? e.message : "No se pudo guardar.", retry: false }),
  })
  const busy = sell.isPending || save.isPending

  if (counter.isError || sellable.isError)
    return (
      <>
        <StoreHeader title="Vender" />
        <ErrorState error={counter.error ?? sellable.error} />
      </>
    )

  const loading = counter.isPending || sellable.isPending
  const noPickup = Boolean(counter.data && !counter.data.pickupId)

  // Con todo cubierto por su saldo a favor no hay nada que recibir.
  const shortCash = cash && total > 0 && (tenderedCents == null || tenderedCents < total)
  const missing = ship
    ? !draft.customer && !draft.name.trim()
      ? "Escribe el nombre de la clienta"
      : !delivery
        ? "Elige cómo le llega"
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
    : ship
      ? `Anotar pedido · ${money(total, cur)}`
      : method?.collection === "proof"
        ? `Ya me llegó ${money(total, cur)} por ${method.name}`
        : cash
          ? `Cobré ${money(total, cur)} y se lo llevó`
          : `Cobré ${money(total, cur)}${method ? ` con ${method.name}` : ""}`

  return (
    <>
      <StoreHeader title="Vender" />
      <div className="grid gap-5 pb-24 lg:grid-cols-[minmax(0,1fr)_26rem] lg:pb-0">
        <section aria-label="Productos" className="flex min-w-0 flex-col gap-3">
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

          <div className="flex flex-col gap-1">
            <label className="flex h-12 items-center gap-2.5 rounded-full border bg-surface-muted px-4 focus-within:ring-3 focus-within:ring-ring/40">
              <ScanBarcode aria-hidden className="size-5 shrink-0 text-muted-foreground" />
              <input
                ref={searchRef}
                // biome-ignore lint/a11y/noAutofocus: en la caja se empieza escaneando o escribiendo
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
                placeholder="Busca o escanea: «zapa», «moca 40», un código"
                aria-label="Buscar o escanear un producto"
                className="min-w-0 flex-1 bg-transparent text-base outline-none"
                enterKeyHint="search"
              />
              <span
                className={cn(
                  "hidden shrink-0 text-xs sm:block",
                  target && inStock(target) ? "font-bold text-primary" : "text-muted-foreground",
                )}
              >
                {target
                  ? inStock(target)
                    ? `Enter: suma ${target.productName.toLowerCase()} ${target.variantName}`
                    : `${target.variantName}: agotado`
                  : "Lector de código: solo escanea"}
              </span>
            </label>
            {note ? (
              <p role="status" className="px-4 text-sm font-medium text-danger">
                {note}
              </p>
            ) : (
              <p className="hidden px-4 text-xs text-muted-foreground md:block">
                <Kbd>/</Kbd> buscar · <Kbd>Enter</Kbd> sumar · <Kbd>Ctrl</Kbd>+<Kbd>Enter</Kbd>{" "}
                cobrar · <Kbd>Esc</Kbd> cerrar
              </p>
            )}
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
            <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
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
            <ul className="grid grid-cols-2 gap-3.5 sm:grid-cols-3 xl:grid-cols-4">
              {found.map((p, index) => (
                <ProductTile
                  key={p.id}
                  product={p}
                  variants={variantsOf.get(p.id) ?? []}
                  column={index % 4}
                  currency={cur}
                  isOpen={open === p.id}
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

        <aside
          aria-label="La venta"
          className={cn(
            "flex-col overflow-hidden bg-surface lg:sticky lg:top-4 lg:flex lg:h-[calc(100dvh-6.5rem)] lg:rounded-2xl lg:border lg:bg-surface-muted/40",
            sheet ? "fixed inset-0 z-40 flex" : "hidden",
          )}
        >
          {done ? (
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
                  <h2 className="text-lg font-bold">La venta</h2>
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
                {!ship ? <Customer draft={draft} patch={patch} required={false} /> : null}
              </div>
              <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-auto px-5 pb-3">
                {lines.length === 0 ? (
                  <p className="rounded-2xl border border-dashed px-4 py-7 text-center text-sm leading-relaxed text-muted-foreground">
                    Toca un producto para sumarlo.
                    <br />
                    Con lector de código, solo escanea.
                  </p>
                ) : (
                  lines.map((l, i) => {
                    const v = byId.get(l.variantId)
                    if (!v) return null
                    return (
                      <TicketLine
                        key={l.variantId}
                        line={l}
                        variant={v}
                        product={products.find((p) => p.id === v.productId)}
                        unitCents={unitOf(l, i)}
                        currency={cur}
                        onQuantity={(n) => setQuantity(l.variantId, n)}
                        onChange={(change) => changeLine(l.variantId, change)}
                      />
                    )
                  })
                )}
              </div>
              <div className="flex flex-col gap-2.5 border-t bg-surface p-5">
                {ship ? (
                  <p className="text-xs text-muted-foreground">
                    Para enviar: en el siguiente paso eliges la clienta, la entrega y cómo paga.
                  </p>
                ) : null}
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
                  aria-keyshortcuts="Control+Enter"
                  onClick={() => setStep("pay")}
                >
                  {ship ? "Siguiente: la entrega" : `Cobrar ${money(total, cur)}`}
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-auto p-5">
              <button
                type="button"
                className="-ml-1 flex min-h-11 items-center gap-1 self-start px-1 text-sm text-muted-foreground hover:text-foreground"
                onClick={() => setStep("ticket")}
              >
                <ArrowLeft aria-hidden className="size-4" /> Volver a la venta
              </button>
              <div>
                <p className="text-sm text-muted-foreground">{ship ? "Para enviar" : "Cobrar"}</p>
                <p className="text-4xl font-extrabold tabular-nums" aria-live="polite">
                  {money(total, cur)}
                </p>
                {q && q.deliveryCents > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    Con el envío: {money(q.deliveryCents, cur)}
                  </p>
                ) : null}
              </div>

              {ship ? (
                <div className="flex flex-col gap-3">
                  <Customer draft={draft} patch={patch} required />
                  <ShipFields
                    deliveries={deliveries}
                    delivery={delivery}
                    onDelivery={(id) => {
                      setDeliveryId(id)
                      setZone("")
                    }}
                    zone={zone}
                    onZone={setZone}
                    deliveryCost={deliveryCost}
                    onDeliveryCost={setDeliveryCost}
                    address={address}
                    onAddress={setAddress}
                    channel={channel}
                    onChannel={setChannel}
                    currency={cur}
                  />
                </div>
              ) : null}

              <div className="flex flex-col gap-2">
                <span className="text-sm font-semibold">¿Cómo paga?</span>
                <div className="grid grid-cols-2 gap-2">
                  {choices.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      aria-pressed={method?.id === m.id}
                      onClick={() => {
                        setMethodId(m.id)
                        setError(null)
                      }}
                      className={cn(
                        "min-h-13 rounded-xl border px-3 text-sm font-bold transition-colors",
                        method?.id === m.id
                          ? "border-primary bg-primary-soft text-primary"
                          : "bg-surface hover:border-primary",
                      )}
                    >
                      {ship ? m.name : counterLabel(m)}
                    </button>
                  ))}
                </div>
              </div>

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
                        otherTender !== null
                          ? "border-primary bg-primary-soft text-primary"
                          : "bg-surface",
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

              {method?.collection === "proof" ? (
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
                  disabled={busy || Boolean(missing) || Boolean(quoteProblem) || quote.isFetching}
                >
                  {finishLabel}
                </Button>
                {missing && !busy ? (
                  <p className="text-center text-xs text-muted-foreground">{missing}</p>
                ) : null}
              </div>
            </div>
          )}
        </aside>
      </div>

      {/* En el celular: abajo, lo que lleva y el total; «Ver» abre la venta y «Cobrar», el pago. */}
      {units > 0 && !sheet ? (
        <div className="fixed inset-x-0 bottom-0 z-30 flex gap-2 border-t bg-surface p-3 lg:hidden">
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
            {ship ? "Siguiente: la entrega" : `Cobrar ${money(total, cur)}`}
          </Button>
        </div>
      ) : null}
    </>
  )
}

/* -------------------------------------------------------------------------- la cuadrícula */

function ProductTile({
  product,
  variants,
  column,
  currency,
  isOpen,
  inCart,
  onPick,
  onAdd,
  onClose,
}: {
  product: CounterProduct
  variants: Variant[]
  column: number
  currency: string
  isOpen: boolean
  inCart: number
  onPick: () => void
  onAdd: (variantId: string) => void
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const stock = variants.reduce((n, v) => n + Math.max(v.stock, 0), 0)
  const prices = variants.map((v) => v.autoUnitCents)
  const low = Math.min(...prices)
  const out = stock === 0
  const promotion = variants.find((v) => v.promotion)?.promotion
  // «blanca · negra · tallas 35–42»: lo que tiene, sin abrir.
  const sub = product.options
    .map((o, i) =>
      i === product.colorOption || o.values.length <= 1
        ? o.values.join(" · ")
        : `${o.name.toLowerCase()} ${o.values[0]}–${o.values.at(-1)}`,
    )
    .join(" · ")
  return (
    <li className="relative">
      <button
        type="button"
        onClick={onPick}
        disabled={out}
        aria-expanded={variants.length > 1 ? isOpen : undefined}
        aria-label={`${product.name}, ${money(low, currency)}${out ? ", agotado" : ""}`}
        className={cn(
          "flex w-full flex-col rounded-2xl border bg-surface p-2 text-left transition-colors",
          "hover:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
          isOpen && "border-primary",
          out && "cursor-not-allowed opacity-60 hover:border-border",
        )}
      >
        <span className="relative block h-36 overflow-hidden rounded-xl bg-surface-muted sm:h-40">
          <Photo storeId={store.id} photoId={product.photoId} alt="" className="size-full" />
          {inCart > 0 ? (
            <Badge className="absolute top-2 right-2 h-7 min-w-7 rounded-full text-sm" aria-hidden>
              {inCart}
            </Badge>
          ) : null}
        </span>
        <span className="flex flex-col gap-0.5 px-1 pt-2.5 pb-1">
          <span className="line-clamp-2 font-semibold">{product.name}</span>
          {sub ? <span className="line-clamp-1 text-xs text-muted-foreground">{sub}</span> : null}
          <span className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="font-bold whitespace-nowrap tabular-nums">
              {new Set(prices).size > 1 ? "desde " : ""}
              {money(low, currency)}
            </span>
            <span
              className={cn(
                "text-xs whitespace-nowrap",
                out ? "font-semibold text-danger" : "text-muted-foreground",
              )}
            >
              {out ? "Agotado" : leftText(stock)}
            </span>
          </span>
          {promotion ? (
            <span className="line-clamp-1 text-xs font-medium text-primary">{promotion}</span>
          ) : null}
        </span>
      </button>
      {isOpen ? (
        <Chooser
          product={product}
          variants={variants}
          side={column < 2 ? "left" : "right"}
          onPick={onAdd}
          onClose={onClose}
        />
      ) : null}
    </li>
  )
}

/**
 * Las tallas, sobre la misma foto (en el celular, abajo, al alcance del pulgar): el color arriba y
 * cada talla un botón grande con lo que queda. Lo agotado se ve tachado y no se toca.
 */
function Chooser({
  product,
  variants,
  side,
  onPick,
  onClose,
}: {
  product: CounterProduct
  variants: Variant[]
  side: "left" | "right"
  onPick: (variantId: string) => void
  onClose: () => void
}) {
  const options = product.options.length
    ? product.options
    : [{ name: "Opción", values: variants.map((v) => v.variantName) }]
  const left = (values: (string | undefined)[]) =>
    variants
      .filter((v) => values.every((value, i) => value === undefined || v.optionValues[i] === value))
      .reduce((n, v) => n + Math.max(v.stock, 0), 0)
  // Todo menos la última opción se elige arriba (color); la última son los botones grandes.
  const [chosen, setChosen] = useState<string[]>(() =>
    options
      .slice(0, -1)
      .map(
        (o, i) =>
          o.values.find((value) => left([...Array(i).fill(undefined), value]) > 0) ??
          o.values[0] ??
          "",
      ),
  )
  const last = options.at(-1)

  function choose(value: string) {
    const values = [...chosen, value]
    const variant = variants.find((v) => values.every((x, i) => v.optionValues[i] === x))
    if (variant) onPick(variant.id)
  }

  return (
    <>
      <button
        type="button"
        aria-label="Cerrar"
        tabIndex={-1}
        className="fixed inset-0 z-40 bg-black/30 lg:hidden"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={`Elige ${options.length > 1 ? "color y talla" : "talla"} de ${product.name}`}
        className={cn(
          "fixed inset-x-0 bottom-0 z-50 flex flex-col gap-3 rounded-t-3xl border bg-surface p-4 shadow-xl",
          "lg:absolute lg:inset-x-auto lg:bottom-auto lg:top-44 lg:w-[23.75rem] lg:rounded-2xl",
          side === "left" ? "lg:-left-1.5" : "lg:-right-1.5",
        )}
      >
        <p className="font-semibold lg:hidden">{product.name}</p>
        {options.slice(0, -1).map((option, i) => (
          <fieldset
            key={option.name}
            className="m-0 flex flex-wrap gap-1.5 border-0 p-0"
            aria-label={option.name}
          >
            {option.values.map((value) => {
              const on = chosen[i] === value
              const none = left([...chosen.slice(0, i), value]) === 0
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setChosen((c) => c.map((x, j) => (j === i ? value : x)))}
                  className={cn(
                    "min-h-11 rounded-full border px-4 text-sm font-semibold",
                    on ? "border-primary bg-primary-soft text-primary" : "bg-surface",
                    none && !on && "text-muted-foreground line-through",
                  )}
                >
                  {value}
                </button>
              )
            })}
          </fieldset>
        ))}
        {last ? (
          <div className="grid grid-cols-4 gap-1.5">
            {last.values.map((value, i) => {
              const values = [...chosen, value]
              const exists = variants.some((v) => values.every((x, j) => v.optionValues[j] === x))
              if (!exists && options.length > 0 && product.options.length) return null
              const n = left(values)
              return (
                <button
                  key={value}
                  type="button"
                  // biome-ignore lint/a11y/noAutofocus: al abrir, la primera talla, para elegir con el teclado
                  autoFocus={i === 0}
                  disabled={n === 0}
                  onClick={() => choose(value)}
                  aria-label={`${product.name} ${chosen.join(" ")} ${last.name.toLowerCase()} ${value}, ${leftText(n).toLowerCase()}`}
                  className={cn(
                    "flex h-13 flex-col items-center justify-center rounded-xl border bg-surface transition-colors",
                    "hover:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    n === 0 &&
                      "cursor-not-allowed bg-surface-muted text-muted-foreground hover:border-border",
                  )}
                >
                  <span className={cn("text-[15px] font-bold", n === 0 && "line-through")}>
                    {value}
                  </span>
                  <span className="text-xs">{leftText(n)}</span>
                </button>
              )
            })}
          </div>
        ) : null}
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 self-end text-sm text-muted-foreground hover:text-foreground"
        >
          Cerrar · Esc
        </button>
      </div>
    </>
  )
}

/* ------------------------------------------------------------------------------ la venta */

function TicketLine({
  line,
  variant,
  product,
  unitCents,
  currency,
  onQuantity,
  onChange,
}: {
  line: Line
  variant: Variant
  product: CounterProduct | undefined
  unitCents: number
  currency: string
  onQuantity: (quantity: number) => void
  onChange: (change: Partial<Line>) => void
}) {
  const { store } = useStoreContext()
  const [editing, setEditing] = useState(false)
  const auto = variant.autoUnitCents
  const floor = variant.floorUnitCents
  const color = product?.colorOption != null ? variant.optionValues[product.colorOption] : undefined
  const photo = (color && product?.colorPhotos[color]) || product?.photoId || null
  const negotiable = floor < auto
  const offers = negotiable ? [...new Set([auto, Math.round((auto + floor) / 20) * 10, floor])] : []
  const rebated = !line.gift && unitCents < auto
  return (
    <div
      className={cn(
        "flex flex-col gap-2 rounded-2xl border bg-surface p-2.5",
        editing && "border-primary",
      )}
    >
      <div className="flex items-center gap-2.5">
        <Photo storeId={store.id} photoId={photo} alt="" className="size-12 shrink-0 rounded-xl" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold">{variant.productName}</span>
          <span className="text-xs text-muted-foreground">
            {variant.variantName === "Única" ? "única" : variant.variantName}
          </span>
        </span>
        <button
          type="button"
          onClick={() => negotiable && !line.gift && setEditing(!editing)}
          aria-label={`Precio de ${variant.productName}: ${money(unitCents, currency)}${negotiable ? ". Toca para rebajar" : ""}`}
          className="flex min-h-11 flex-col items-end justify-center text-right"
        >
          <span className="font-bold tabular-nums">
            {line.gift ? "Regalo" : money(unitCents * line.quantity, currency)}
          </span>
          <span className={cn("text-xs", rebated ? "text-primary" : "text-muted-foreground")}>
            {line.gift
              ? "sale del margen"
              : rebated
                ? `rebajado de ${money(auto, currency)}`
                : line.quantity > 1
                  ? `${line.quantity} × ${money(unitCents, currency)}`
                  : negotiable
                    ? "toca para rebajar"
                    : ""}
          </span>
        </button>
      </div>
      <div className="flex items-center gap-2">
        <div className="flex items-center overflow-hidden rounded-full border">
          <button
            type="button"
            className="flex size-11 items-center justify-center hover:bg-surface-muted"
            aria-label={`Uno menos de ${variant.productName}`}
            onClick={() => onQuantity(line.quantity - 1)}
          >
            <Minus aria-hidden className="size-4" />
          </button>
          <span className="w-8 text-center font-bold tabular-nums" aria-live="polite">
            {line.quantity}
          </span>
          <button
            type="button"
            className="flex size-11 items-center justify-center hover:bg-surface-muted disabled:opacity-40"
            aria-label={`Uno más de ${variant.productName}`}
            disabled={line.quantity >= variant.stock}
            onClick={() => onQuantity(line.quantity + 1)}
          >
            <Plus aria-hidden className="size-4" />
          </button>
        </div>
        <span className="flex-1" />
        <button
          type="button"
          className="min-h-11 text-xs text-muted-foreground hover:text-foreground"
          onClick={() => {
            onChange({ gift: !line.gift, unitCents: null })
            setEditing(false)
          }}
        >
          {line.gift ? "Ya no es regalo" : "De regalo"}
        </button>
      </div>
      {editing ? (
        <div className="flex flex-col gap-1.5 rounded-xl bg-surface-muted p-2.5">
          <span className="text-xs text-muted-foreground">
            Precio acordado por unidad. Se rebaja hasta {money(floor, currency)}.
          </span>
          <div className="flex flex-wrap gap-1.5">
            {offers.map((cents) => (
              <button
                key={cents}
                type="button"
                aria-pressed={unitCents === cents}
                onClick={() => {
                  onChange({ unitCents: cents === auto ? null : cents })
                  setEditing(false)
                }}
                className={cn(
                  "min-h-11 rounded-full border px-4 text-sm font-semibold",
                  unitCents === cents
                    ? "border-primary bg-primary-soft text-primary"
                    : "bg-surface",
                )}
              >
                {money(cents, currency)}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  )
}

function NoPickup({ canSettings }: { canSettings: boolean }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-warning-soft p-3 text-sm text-warning">
      <p>Para cobrar en la tienda, enciende «Recojo en la tienda» en Configuración › Entregas.</p>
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
  )
}

const SHIP_CHANNELS: OrderChannel[] = ["whatsapp", "instagram", "messenger", "other"]

function ShipFields({
  deliveries,
  delivery,
  onDelivery,
  zone,
  onZone,
  deliveryCost,
  onDeliveryCost,
  address,
  onAddress,
  channel,
  onChannel,
  currency,
}: {
  deliveries: DeliveryMethod[]
  delivery: DeliveryMethod | undefined
  onDelivery: (id: string) => void
  zone: string
  onZone: (zone: string) => void
  deliveryCost: string
  onDeliveryCost: (cost: string) => void
  address: string
  onAddress: (address: string) => void
  channel: OrderChannel
  onChannel: (channel: OrderChannel) => void
  currency: string
}) {
  if (deliveries.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No tienes formas de envío encendidas. Agrégalas en Configuración › Entregas.
      </p>
    )
  return (
    <>
      <RadioChips
        aria-label="¿Cómo le llega?"
        value={delivery?.id ?? null}
        onChange={onDelivery}
        options={deliveries.map((d) => ({ value: d.id, label: d.name }))}
      />
      {delivery?.cost === "by_zone" ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">Zona</span>
          <RadioChips
            aria-label="Zona"
            value={zone || null}
            onChange={onZone}
            options={delivery.zones.map((z) => ({
              value: z.name,
              label: `${z.name} · ${money(z.priceCents, currency)}`,
            }))}
          />
        </div>
      ) : null}
      {delivery?.cost === "negotiated" ? (
        <Input
          value={deliveryCost}
          onChange={(e) => onDeliveryCost(e.target.value)}
          inputMode="decimal"
          aria-label="Cuánto cuesta el envío"
          placeholder="Cuánto cuesta el envío"
        />
      ) : null}
      <div className="flex flex-col gap-1.5 text-sm font-semibold">
        Dirección
        <Input
          aria-label="Dirección"
          value={address}
          onChange={(e) => onAddress(e.target.value)}
          placeholder="Calle, número y referencia"
          maxLength={300}
          className="font-normal"
        />
        <FieldDescription className="font-normal">
          Si la dejas vacía, el pedido queda «Falta la dirección».
        </FieldDescription>
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">Te escribió por</span>
        <RadioChips
          aria-label="Te escribió por"
          value={channel}
          onChange={onChannel}
          options={SHIP_CHANNELS.map((c) => ({
            value: c,
            label: CHANNELS[c].replace(/ \(.*\)$/, ""),
          }))}
        />
      </div>
    </>
  )
}

/** En la caja el efectivo se cobra ahí mismo: «Efectivo», no «al recibir». */
function counterLabel(m: { name: string; collection: string; typeCode: string }) {
  return m.collection === "on_delivery" && m.typeCode === "10" ? "Efectivo" : m.name
}

function methodRank(m: CounterMethod) {
  return ["cash", "wallet", "pos", "transfer"].indexOf(m.kind) + 1 || 9
}

/** Con cuánto suele pagar: exacto y los billetes que alcanzan. */
function billsFor(total: number): number[] {
  if (total <= 0) return []
  const up = [1000, 5000, 10000, 20000]
    .map((s) => Math.ceil(total / s) * s)
    .filter((c) => c > total)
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
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex w-full items-center gap-2.5 rounded-2xl border border-dashed bg-surface px-3 py-2.5 text-left hover:border-primary"
      >
        <span
          aria-hidden
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-surface-muted text-muted-foreground"
        >
          <Plus className="size-4" />
        </span>
        <span className="flex flex-col">
          <span className="font-semibold">¿Su nombre o celular?</span>
          <span className="text-xs text-muted-foreground">
            Opcional: así la reconoces cuando vuelva
          </span>
        </span>
      </button>
    )
  return (
    <div className="flex flex-col gap-2">
      {required ? <span className="text-sm font-semibold">Clienta</span> : null}
      <Input
        value={draft.name}
        onChange={(e) => patch({ name: e.target.value })}
        aria-label={required ? "Nombre de la clienta" : "Nombre de la clienta (opcional)"}
        placeholder={required ? "Nombre" : "Nombre (opcional)"}
        maxLength={120}
      />
      <Input
        value={draft.phone}
        onChange={(e) => patch({ phone: e.target.value })}
        aria-label="Celular"
        placeholder="Celular"
        inputMode="tel"
        maxLength={30}
      />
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
        Nueva venta
      </Button>
    </div>
  )
}
