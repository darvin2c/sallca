import { Badge, Button, cn, FieldDescription, Input, toast } from "@shared/ui"
import { DatePickerButton, RadioChips, submitErrorMessage } from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { ChevronDown, MapPin, Minus, Plus } from "lucide-react"
import { useEffect, useMemo, useRef, useState } from "react"
import { AddressInput, AddressWords, storePlaces } from "./address/app-field"
import { useAddress, useCanMap } from "./address/field"
import { landed, type Pin, tellsPlace, type Written } from "./address/pin"
import { PinMap } from "./address/pin-map"
import { refreshOrderViews } from "./deliveries"
import { api } from "./lib/api"
import {
  CHANNELS,
  type OrderChannel,
  type OrderDetail,
  type SellableVariant,
  stockWord,
} from "./lib/orders"
import { type DeliveryMethod, money, moneyInput, readMoney } from "./lib/store"
import { type ChosenCustomer, ChosenCustomerRow, CustomerMatches } from "./orders"
import { Photo } from "./parts"
import { useStoreContext } from "./stores"

/*
 * Las piezas de la caja (`sell.tsx`): la foto con sus tallas encima, cada línea de «La venta», la
 * clienta y la entrega. Las usan «Vender» y el mismo armado en la Bandeja, la ficha, Pedidos y
 * «Cambiar el pedido»: una sola forma de armar una venta.
 */

export interface CounterProduct {
  id: string
  name: string
  category: string | null
  options: { name: string; values: string[] }[]
  colorOption: number | null
  photoId: string | null
  colorPhotos: Record<string, string>
  sold30: number
}

export interface CounterMethod {
  id: string
  name: string
  typeCode: string
  collection: "proof" | "on_delivery" | "link"
  kind: string
  details: string
}

export interface CounterData {
  products: CounterProduct[]
  barcodes: { variantId: string; barcode: string }[]
  methods: CounterMethod[]
  pickupId: string | null
}

export type Variant = SellableVariant & { productId: string; optionValues: string[] }

export interface Line {
  variantId: string
  quantity: number
  /** El precio rebajado por unidad; null: el de hoy. */
  unitCents: number | null
  gift: boolean
  /** Lo que pidió en su carrito o llevó la vez anterior: si no se puede vender, queda por elegir. */
  before?: string
}

export const leftText = (n: number) => (n <= 0 ? "Agotado" : n === 1 ? "queda 1" : `quedan ${n}`)

/** Lo que dice una talla: lo que queda, o si se vende sin stock (por encargo, preventa). */
function stockText(v: Variant | undefined, n: number, canAdd: boolean) {
  if (n > 0 || !v) return leftText(n)
  if (v.sellsWithoutStock) return stockWord(v)
  return canAdd ? "sin stock" : "Agotado"
}

/** Un monto escrito o vacío: vacío es null; mal escrito, undefined. */
export function moneyOrNull(text: string, currency: string): number | null | undefined {
  if (text.trim() === "") return null
  return readMoney(text, currency) ?? undefined
}

/* -------------------------------------------------------------------------- la cuadrícula */

export function ProductTile({
  product,
  variants,
  right,
  currency,
  isOpen,
  inCart,
  canAdd,
  onPick,
  onAdd,
  onClose,
}: {
  product: CounterProduct
  variants: Variant[]
  /** En las columnas de la derecha las tallas se abren hacia la izquierda. */
  right: boolean
  currency: string
  isOpen: boolean
  inCart: number
  /** Si esa variante se puede sumar ahora (con stock; por encargo o al cambiar, sin él). */
  canAdd: (v: Variant) => boolean
  onPick: () => void
  onAdd: (variantId: string) => void
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const stock = variants.reduce((n, v) => n + Math.max(v.stock, 0), 0)
  const prices = variants.map((v) => v.autoUnitCents)
  const low = Math.min(...prices)
  const out = !variants.some(canAdd)
  const withoutStock = stock === 0 ? variants.find((v) => v.sellsWithoutStock) : undefined
  const promotion = variants.find((v) => v.promotion)?.promotion
  // «blanca · negra · talla 35–42»: lo que tiene, sin abrir.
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
          <span className="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-2">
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
              {out ? "Agotado" : withoutStock ? stockWord(withoutStock) : leftText(stock)}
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
          side={right ? "right" : "left"}
          canAdd={canAdd}
          onPick={onAdd}
          onClose={onClose}
        />
      ) : null}
    </li>
  )
}

/**
 * Las tallas, sobre la misma foto (en el celular, abajo, al alcance del pulgar): el color arriba y
 * cada talla un botón grande con lo que queda. Lo que no se puede sumar se ve tachado y no se toca.
 */
function Chooser({
  product,
  variants,
  side,
  canAdd,
  onPick,
  onClose,
}: {
  product: CounterProduct
  variants: Variant[]
  side: "left" | "right"
  canAdd: (v: Variant) => boolean
  onPick: (variantId: string) => void
  onClose: () => void
}) {
  const options = product.options.length
    ? product.options
    : [{ name: "Opción", values: variants.map((v) => v.variantName) }]
  const matching = (values: (string | undefined)[]) =>
    variants.filter((v) =>
      values.every((value, i) => value === undefined || v.optionValues[i] === value),
    )
  const left = (values: (string | undefined)[]) =>
    matching(values).reduce((n, v) => n + Math.max(v.stock, 0), 0)
  const addable = (values: (string | undefined)[]) => matching(values).some(canAdd)
  // Todo menos la última opción se elige arriba (color); la última son los botones grandes.
  const [chosen, setChosen] = useState<string[]>(() =>
    options
      .slice(0, -1)
      .map(
        (o, i) =>
          o.values.find((value) => addable([...Array(i).fill(undefined), value])) ??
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
        className="fixed inset-0 z-[65] bg-black/30 lg:hidden"
        onClick={onClose}
      />
      <div
        role="dialog"
        aria-label={`Elige ${options.length > 1 ? "color y talla" : "talla"} de ${product.name}`}
        className={cn(
          "fixed inset-x-0 bottom-0 z-[70] flex flex-col gap-3 rounded-t-3xl border bg-surface p-4 shadow-xl",
          "lg:absolute lg:inset-x-auto lg:bottom-auto lg:top-44 lg:z-30 lg:w-[23.75rem] lg:rounded-2xl",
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
              const none = !addable([...chosen.slice(0, i), value])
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
              const variant = variants.find((v) => values.every((x, j) => v.optionValues[j] === x))
              if (!variant && product.options.length) return null
              const n = left(values)
              const ok = addable(values)
              const text = stockText(variant, n, ok)
              return (
                <button
                  key={value}
                  type="button"
                  // biome-ignore lint/a11y/noAutofocus: al abrir, la primera talla, para elegir con el teclado
                  autoFocus={i === 0}
                  disabled={!ok}
                  onClick={() => choose(value)}
                  aria-label={`${product.name} ${chosen.join(" ")} ${last.name.toLowerCase()} ${value}, ${text.toLowerCase()}`}
                  className={cn(
                    "flex h-13 flex-col items-center justify-center rounded-xl border bg-surface transition-colors",
                    "hover:border-primary focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    !ok &&
                      "cursor-not-allowed bg-surface-muted text-muted-foreground hover:border-border",
                  )}
                >
                  <span className={cn("text-[15px] font-bold", !ok && "line-through")}>
                    {value}
                  </span>
                  <span className="text-xs">{text}</span>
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

export function TicketLine({
  line,
  variant,
  product,
  unitCents,
  soldUnitCents = null,
  parts,
  currency,
  max,
  onQuantity,
  onChange,
}: {
  line: Line
  variant: Variant
  product: CounterProduct | undefined
  unitCents: number
  /**
   * Al cambiar un pedido: el precio por unidad con que se vendió. Lo ya vendido lo conserva; si hoy
   * cuesta más, la línea ofrece cobrar el de hoy.
   */
  soldUnitCents?: number | null
  /** Al cambiar un pedido: cuántas unidades van a cada precio, si van a más de uno. */
  parts?: { quantity: number; unitCents: number }[]
  currency: string
  /** Lo más que se puede llevar: el stock en la tienda; sin tope si se vende sin stock. */
  max: number
  onQuantity: (quantity: number) => void
  onChange: (change: Partial<Line>) => void
}) {
  const { store } = useStoreContext()
  const [editing, setEditing] = useState(false)
  const [typed, setTyped] = useState("")
  const auto = variant.autoUnitCents
  const floor = variant.floorUnitCents
  const color = product?.colorOption != null ? variant.optionValues[product.colorOption] : undefined
  const photo = (color && product?.colorPhotos[color]) || product?.photoId || null
  const negotiable = floor < auto
  const offers = negotiable ? [...new Set([auto, Math.round((auto + floor) / 20) * 10, floor])] : []
  // Vendido más barato que hoy (una oferta que ya terminó): conserva su precio, o se cobra el de hoy.
  const cheaperSold = !line.gift && soldUnitCents !== null && soldUnitCents < auto
  const atToday = cheaperSold && line.unitCents !== null && line.unitCents > soldUnitCents
  const atSale = cheaperSold && !atToday
  const split = (parts?.length ?? 0) > 1
  const rebated = !line.gift && !atSale && !split && unitCents < auto
  const typedCents = moneyOrNull(typed, currency)
  const typedProblem =
    typed.trim() === ""
      ? null
      : typedCents == null
        ? "Escribe un monto válido, como 95"
        : typedCents < floor
          ? `Lo más bajo es ${money(floor, currency)}`
          : null
  function applyTyped() {
    if (typedCents == null || typedProblem) return
    onChange({
      unitCents: typedCents >= auto ? (cheaperSold ? auto : null) : typedCents,
    })
    setTyped("")
    setEditing(false)
  }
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
            {variant.stock <= 0 && variant.sellsWithoutStock ? ` · ${stockWord(variant)}` : ""}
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
              : split
                ? (parts ?? [])
                    .map((p) => `${p.quantity} × ${money(p.unitCents, currency)}`)
                    .join(" + ")
                : atSale
                  ? "precio de la venta"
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
            disabled={line.quantity >= max}
            onClick={() => onQuantity(line.quantity + 1)}
          >
            <Plus aria-hidden className="size-4" />
          </button>
        </div>
        <span className="flex-1" />
        {cheaperSold ? (
          <button
            type="button"
            className="min-h-11 text-xs font-medium text-primary hover:underline"
            onClick={() => onChange({ unitCents: atSale ? auto : soldUnitCents })}
          >
            {atSale
              ? `Cobrar ${money(auto, currency)}, el de hoy`
              : `Volver a ${money(soldUnitCents ?? auto, currency)}, el de la venta`}
          </button>
        ) : null}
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
        <div className="flex flex-col gap-2 rounded-xl bg-surface-muted p-2.5">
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
                  onChange({ unitCents: cents === auto && !cheaperSold ? null : cents })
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
          <div className="flex gap-1.5">
            <Input
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  applyTyped()
                }
              }}
              inputMode="decimal"
              aria-label={`Otro precio para ${variant.productName}`}
              aria-invalid={typedProblem ? true : undefined}
              placeholder={`Otro precio, como ${moneyInput(unitCents, currency)}`}
              className="h-11 bg-surface"
            />
            <Button
              variant="outline"
              className="h-11 shrink-0"
              disabled={typedCents == null || Boolean(typedProblem)}
              onClick={applyTyped}
            >
              Usar
            </Button>
          </div>
          {typedProblem ? <p className="text-xs text-danger">{typedProblem}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

/** Lo que pidió (su carrito, o lo que llevó la vez anterior) y no se puede vender: queda a la vista. */
export function PendingLine({
  text,
  fromCart,
  onDismiss,
}: {
  text: string
  fromCart: boolean
  onDismiss: () => void
}) {
  return (
    <div className="flex items-start gap-2 rounded-2xl border border-dashed border-warning bg-warning-soft p-3 text-sm">
      <p className="flex-1 leading-relaxed">
        <b className="font-semibold">
          {fromCart ? "Pidió" : "La vez anterior llevó"} {text}.
        </b>{" "}
        {fromCart
          ? "No está en tu catálogo, ya no se vende o se agotó: toca el que es en las fotos."
          : "Ya no está a la venta o se agotó: toca otro en las fotos."}
      </p>
      <button
        type="button"
        onClick={onDismiss}
        className="min-h-11 shrink-0 px-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
      >
        Ya está
      </button>
    </div>
  )
}

export function NoPickup({ canSettings }: { canSettings: boolean }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-warning-soft p-3 text-sm text-warning">
      <p>
        Para cobrar en la tienda, enciende «Recojo en la tienda» en Ajustes › Formas de entrega.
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
          Ir a Formas de entrega
        </Button>
      ) : (
        <p>Pídeselo a quien maneja la tienda.</p>
      )}
    </div>
  )
}

/* ---------------------------------------------------------------------------- la entrega */

const SHIP_CHANNELS: OrderChannel[] = ["whatsapp", "instagram", "messenger", "other"]
export const channelWord = (c: OrderChannel) => CHANNELS[c].replace(/ \(.*\)$/, "")

export interface ShipState {
  deliveryId: string
  zone: string
  deliveryCost: string
  address: string
  /** El punto de esa dirección, si se sabe. */
  pin: Pin | null
  /** Ya se puso aquí la ubicación que mandó por el chat. */
  located: boolean
  channel: OrderChannel
  deliverOn: string
  deliveryCharged: string
  paysWith: string
  notes: string
}

/** Lo que cambia en la entrega con una dirección: su punto dice la zona de esa forma de entrega. */
function placed({ text, pin }: Written, state: ShipState, deliveryId: string): Partial<ShipState> {
  const zone = pin !== state.pin && tellsPlace(pin) ? pin.zones[deliveryId] : undefined
  return {
    address: text,
    pin,
    ...(zone === undefined || zone === state.zone ? {} : { zone: zone ?? "", deliveryCharged: "" }),
  }
}

/**
 * Mandó por el chat una ubicación de otra zona (ADR 0266): el envío prometido no cambia solo, así que
 * aquí se decide si el pedido va ahí o se queda como está.
 */
export function AddressChange({
  order,
  state,
  set,
  onKept,
}: {
  order: OrderDetail
  state: ShipState
  set: (change: Partial<ShipState>) => void
  onKept: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [used, setUsed] = useState(false)
  const asked = order.addressChange
  const use = useMutation({
    mutationFn: async (link: string) => {
      const { place, message } = await storePlaces(store.id).at({ link })
      if (!place) throw new Error(message ?? "No pudimos abrir esa ubicación.")
      return place
    },
    onSuccess: (place) => {
      setUsed(true)
      // Lo escrito es de la otra dirección: queda la calle de esta y se completa el número.
      set(placed(landed(place, "gps", { text: "", pin: null }), state, state.deliveryId))
    },
  })
  const keep = useMutation({
    mutationFn: (topicId: string) =>
      api(`/api/stores/${store.id}/topics/${topicId}/close`, {
        method: "POST",
        body: { resolution: "Se dejó la dirección como estaba." },
      }),
    onSuccess: () => {
      void refreshOrderViews(queryClient, store.id, [order.id])
      void queryClient.invalidateQueries({ queryKey: ["inbox-thread", store.id] })
      toast.success("La dirección se queda como está.")
      onKept()
    },
  })
  if (!asked || used) return null
  const error = use.error ?? keep.error
  const busy = use.isPending || keep.isPending
  return (
    <section
      aria-label="Mandó otra ubicación"
      className="flex flex-col gap-2.5 rounded-2xl border p-3.5 text-sm"
    >
      <p className="flex gap-2">
        <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
        <span>
          <b className="font-semibold">Mandó otra ubicación.</b> {asked.text}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button className="min-h-11" disabled={busy} onClick={() => use.mutate(asked.link)}>
          Usar esa ubicación
        </Button>
        <Button
          variant="outline"
          className="min-h-11"
          disabled={busy}
          onClick={() => keep.mutate(asked.topicId)}
        >
          Dejar la dirección como está
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-danger">
          {submitErrorMessage(error)}
        </p>
      ) : null}
    </section>
  )
}

/**
 * La dirección de la clienta (ADR 0266): se elige de la lista o se pega su link, y su punto pone la
 * zona. El mapa y el punto son para el reparto propio (también si se escribe antes de elegirlo); por
 * agencia solo se escribe.
 */
function ShipAddress({
  delivery,
  own,
  onlyFleet,
  location,
  state,
  set,
}: {
  delivery: DeliveryMethod | undefined
  own: boolean
  /** El reparto propio, si hay uno solo. */
  onlyFleet?: string
  location?: string
  state: ShipState
  set: (change: Partial<ShipState>) => void
}) {
  const { store } = useStoreContext()
  const places = useMemo(() => storePlaces(store.id), [store.id])
  const [broken, setBroken] = useState(false)
  const canMap = useCanMap() && !broken
  const field = useAddress({
    api: places,
    written: { text: state.address, pin: state.pin },
    onChange: (next) => set(placed(next, state, delivery?.id ?? "")),
    where: "sale",
    canMap,
    searches: own,
  })
  // Lo que mandó por el chat es lo de este pedido: se ve aquí, con su zona, antes de guardarlo.
  const now = useRef(state)
  now.current = state
  // Mandó su ubicación para que se lo lleven: con un solo reparto propio, ya sale elegido.
  const deliveryId = delivery?.id ?? onlyFleet ?? ""
  // biome-ignore lint/correctness/useExhaustiveDependencies: `set` cambia en cada dibujo; se pide una vez por ubicación
  useEffect(() => {
    if (!location || !own || now.current.located) return
    let alive = true
    const before = now.current.address
    places.at({ link: location }).then(
      ({ place }) => {
        if (!alive || !place || now.current.address !== before) return
        const written = landed(place, "gps", { text: "", pin: null })
        // Donde ese reparto no llega, cómo se le lleva lo elige quien vende.
        const reaches = place.zones[deliveryId] !== null
        set({
          ...placed(written, now.current, deliveryId),
          deliveryId: reaches ? deliveryId : now.current.deliveryId,
          located: true,
        })
      },
      // Sin respuesta, la pone el servidor al guardar.
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [location, own, places, deliveryId])
  const pin = own ? state.pin : null
  const away =
    delivery && tellsPlace(pin) && pin.zones[delivery.id] === null
      ? `${pin.district?.name ?? "Ese lugar"} no está en las zonas de «${delivery.name}». Elige una zona u otra forma de entrega.`
      : null
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-semibold">Dirección</span>
      <AddressInput
        address={field}
        value={state.address}
        aria-label="Dirección"
        placeholder="Calle, número y referencia"
        maxLength={300}
      />
      {field.problem ? (
        <p role="alert" className="text-danger">
          {field.problem}
        </p>
      ) : null}
      {pin ? (
        <>
          {canMap ? (
            <PinMap
              pin={pin}
              onMove={field.move}
              onUnavailable={() => setBroken(true)}
              className="h-[190px] rounded-2xl border outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ) : null}
          <p aria-live="polite">
            <AddressWords address={field} away={away} />
          </p>
        </>
      ) : null}
      <FieldDescription>
        {own ? "También puedes pegar su link de Google Maps. " : ""}Si la dejas vacía, el pedido
        queda «Falta la dirección».
      </FieldDescription>
    </div>
  )
}

export function ShipFields({
  deliveries,
  delivery,
  state,
  set,
  currency,
  /** Del chat: por dónde llegó ya se sabe y no se pregunta. */
  fixedChannel,
  location,
  editing,
  quotedDeliveryCents,
  cashAtDoor,
}: {
  deliveries: DeliveryMethod[]
  delivery: DeliveryMethod | undefined
  state: ShipState
  set: (change: Partial<ShipState>) => void
  currency: string
  fixedChannel: boolean
  /** La ubicación que mandó por el chat para este pedido. */
  location?: string
  editing: boolean
  quotedDeliveryCents: number | null
  cashAtDoor: boolean
}) {
  const [more, setMore] = useState(Boolean(state.notes || state.deliveryCharged || state.paysWith))
  if (deliveries.length === 0)
    return (
      <p className="text-sm text-muted-foreground">
        No tienes formas de entrega encendidas. Agrégalas en Ajustes › Formas de entrega.
      </p>
    )
  const fleets = deliveries.filter((d) => d.type === "DeliveryModeOwnFleet")
  const discount = delivery && (delivery.cost === "fixed" || delivery.cost === "by_zone")
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">¿Cómo le llega?</span>
        <RadioChips
          aria-label="¿Cómo le llega?"
          value={delivery?.id ?? null}
          onChange={(deliveryId) =>
            set({
              deliveryId,
              zone: (tellsPlace(state.pin) && state.pin.zones[deliveryId]) || "",
              deliveryCharged: "",
            })
          }
          options={deliveries.map((d) => ({ value: d.id, label: d.name }))}
        />
      </div>
      {delivery?.cost === "by_zone" ? (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">Zona</span>
          <RadioChips
            aria-label="Zona"
            value={state.zone || null}
            onChange={(zone) => set({ zone, deliveryCharged: "" })}
            options={delivery.zones.map((z) => ({
              value: z.name,
              label: `${z.name} · ${money(z.priceCents, currency)}`,
            }))}
          />
        </div>
      ) : null}
      {delivery?.cost === "negotiated" ? (
        <div className="flex flex-col gap-1.5 text-sm font-semibold">
          Cuánto cuesta el envío
          <Input
            value={state.deliveryCost}
            onChange={(e) => set({ deliveryCost: e.target.value })}
            inputMode="decimal"
            aria-label="Cuánto cuesta el envío"
            placeholder="Se acuerda con la clienta"
            className="font-normal"
          />
        </div>
      ) : null}
      {delivery?.type !== "OnSitePickup" ? (
        <ShipAddress
          delivery={delivery}
          own={(delivery ? [delivery] : deliveries).some((d) => d.type === "DeliveryModeOwnFleet")}
          onlyFleet={fleets.length === 1 ? fleets[0]!.id : undefined}
          location={location}
          state={state}
          set={set}
        />
      ) : null}
      {editing || fixedChannel ? null : (
        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-semibold">Te escribió por</span>
          <RadioChips
            aria-label="Te escribió por"
            value={state.channel}
            onChange={(channel) => set({ channel })}
            options={SHIP_CHANNELS.map((c) => ({ value: c, label: channelWord(c) }))}
          />
        </div>
      )}
      <div className="flex flex-col gap-3 rounded-2xl border bg-surface p-3">
        <button
          type="button"
          aria-expanded={more}
          onClick={() => setMore(!more)}
          className="flex min-h-11 items-center justify-between gap-2 text-left text-sm font-semibold"
        >
          <span className="flex flex-col">
            Más opciones
            <span className="text-xs font-normal text-muted-foreground">
              Día de entrega
              {discount ? ", rebaja del envío" : ""}
              {cashAtDoor ? ", con cuánto paga" : ""}
              {editing ? "" : " y nota"}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn("size-4 transition-transform", more && "rotate-180")}
          />
        </button>
        {more ? (
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5 text-sm font-semibold">
              Día de entrega
              <DatePickerButton
                value={state.deliverOn}
                onChange={(deliverOn) => set({ deliverOn })}
                emptyLabel="Sin día"
                aria-label="Día de entrega"
                className="w-full font-normal"
              />
            </div>
            {discount ? (
              <div className="flex flex-col gap-1.5 text-sm font-semibold">
                Lo que paga de envío
                <Input
                  value={state.deliveryCharged}
                  onChange={(e) => set({ deliveryCharged: e.target.value })}
                  inputMode="decimal"
                  aria-label="Lo que paga de envío"
                  placeholder={
                    quotedDeliveryCents != null ? moneyInput(quotedDeliveryCents, currency) : ""
                  }
                  className="font-normal"
                />
                <FieldDescription className="font-normal">
                  {delivery.maxDiscountCents
                    ? `Vacío: lo que corresponde. Se rebaja hasta ${money(delivery.maxDiscountCents, currency)}, del margen.`
                    : "Vacío: lo que corresponde. Este envío no se rebaja."}
                </FieldDescription>
              </div>
            ) : null}
            {cashAtDoor ? (
              <div className="flex flex-col gap-1.5 text-sm font-semibold">
                ¿Con cuánto paga?
                <Input
                  value={state.paysWith}
                  onChange={(e) => set({ paysWith: e.target.value })}
                  inputMode="decimal"
                  aria-label="¿Con cuánto paga?"
                  placeholder="Opcional, como 300"
                  className="font-normal"
                />
                <FieldDescription className="font-normal">
                  Si lo dice, quien lo entrega lleva el vuelto.
                </FieldDescription>
              </div>
            ) : null}
            {editing ? null : (
              <div className="flex flex-col gap-1.5 text-sm font-semibold">
                Nota
                <Input
                  value={state.notes}
                  onChange={(e) => set({ notes: e.target.value })}
                  aria-label="Nota"
                  placeholder="Opcional"
                  maxLength={500}
                  className="font-normal"
                />
              </div>
            )}
          </div>
        ) : null}
      </div>
    </>
  )
}

/* --------------------------------------------------------------------------- cómo paga */

/** En la caja el efectivo se cobra ahí mismo: «Efectivo», no «al recibir». */
export function counterLabel(m: { name: string; collection: string; typeCode: string }) {
  return m.collection === "on_delivery" && m.typeCode === "10" ? "Efectivo" : m.name
}

export function methodRank(m: CounterMethod) {
  return ["cash", "wallet", "pos", "transfer"].indexOf(m.kind) + 1 || 9
}

/** Con cuánto suele pagar: exacto y los billetes que alcanzan. */
export function billsFor(total: number): number[] {
  if (total <= 0) return []
  const up = [1000, 5000, 10000, 20000]
    .map((s) => Math.ceil(total / s) * s)
    .filter((c) => c > total)
  return [total, ...[...new Set(up)].sort((a, b) => a - b)].slice(0, 4)
}

/* ------------------------------------------------------------------------------ la clienta */

export interface Who {
  customer: ChosenCustomer | null
  name: string
  phone: string
}

/**
 * La clienta: opcional en la tienda («Venta en tienda» sin nombre), pero siempre se sugiere pedirla;
 * obligatoria para enviar. Si ya está en Clientes, se elige su ficha.
 */
export function Customer({
  who,
  patch,
  required,
}: {
  who: Who
  patch: (change: Partial<Who>) => void
  required: boolean
}) {
  const [open, setOpen] = useState(required || Boolean(who.name || who.phone))
  if (who.customer)
    return <ChosenCustomerRow customer={who.customer} onChange={() => patch({ customer: null })} />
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
        value={who.name}
        onChange={(e) => patch({ name: e.target.value })}
        aria-label={required ? "Nombre de la clienta" : "Nombre de la clienta (opcional)"}
        placeholder={required ? "Nombre" : "Nombre (opcional)"}
        maxLength={120}
      />
      <Input
        value={who.phone}
        onChange={(e) => patch({ phone: e.target.value })}
        aria-label="Celular"
        placeholder="Celular"
        inputMode="tel"
        maxLength={30}
      />
      <CustomerMatches
        name={who.name}
        phone={who.phone}
        onChoose={(customer) =>
          // Si su ficha no tiene teléfono, el pedido lleva el que se escribió.
          // Lo escrito se guarda: «Cambiar» vuelve a mostrarlo.
          patch({
            customer: { ...customer, phone: customer.phone ?? (who.phone.trim() || null) },
          })
        }
      />
    </div>
  )
}
