import { cn } from "@shared/ui/lib/utils"
import { internationalText } from "@shared/ui-patterns/src/phone/phone.ts"
import {
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  MapPin,
  Minus,
  Plus,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
} from "lucide-react"
import {
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { money } from "../lib/store"
import {
  type Choice,
  colorSoldOut,
  deliveryFrom,
  initials,
  needsSize,
  openingSummary,
  same,
  type Showcase,
  type ShowcaseDelivery,
  type ShowcaseVariant,
  shownPrice,
  soldOutOf,
  swatch,
  variantOf,
} from "../lib/storefront"
import { ClockBoxes, type FlashView, useFlashLeft } from "./flash"
import { brandStyle } from "./frames"
import { VpSheet, VpSizeGuide, VpWhatsAppIcon } from "./product"
import { VpSlide } from "./slide"
import { SofiOrb } from "./sofi-orb"
import "./shop.css"

/**
 * La tienda en línea (lienzo V18): lo que se elige y Sofi a la izquierda, los productos o el pedido
 * a la derecha, y una sola página que se desplaza. Son las mismas piezas en la web pública, en la
 * vista previa del panel y en «Probar como clienta».
 */

/** «Negra», para empezar una línea con el color como lo guardó la tienda. */
export const upper = (text: string) => text.charAt(0).toLocaleUpperCase("es") + text.slice(1)

/** Un clic normal se atiende aquí; con Ctrl, otra tecla u otro botón, el navegador abre el enlace. */
export function plainClick(event: MouseEvent): boolean {
  if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return false
  event.preventDefault()
  return true
}

/* ---- El armazón ---- */

const LEFT_KEY = "gestoria-shop-left"
const START = 41

/** La división entre las dos columnas: se arrastra, o se mueve con las flechas. */
function ShopSplit() {
  const bar = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ now: START, min: 30, max: 60 })
  const [moving, setMoving] = useState(false)
  /** Lo que eligió: una ventana angosta lo acomoda, y al agrandarla vuelve. */
  const chosen = useRef(START)

  const limits = () => {
    const width = bar.current?.parentElement?.clientWidth || 1440
    const min = Math.max(30, 39500 / width)
    return { min, max: Math.max(min, Math.min(60, 94.3 - 45700 / width)) }
  }
  const put = (value: number, keep = true) => {
    const { min, max } = limits()
    const now = Math.min(max, Math.max(min, value))
    document.documentElement.style.setProperty("--left", `${now}%`)
    setAt({ now, min, max })
    if (!keep) return
    chosen.current = now
    try {
      localStorage.setItem(LEFT_KEY, String(now))
    } catch {
      // Sin almacenamiento, vale mientras la página esté abierta.
    }
  }
  const last = useRef(put)
  last.current = put
  useEffect(() => {
    const saved = document.documentElement.style.getPropertyValue("--left")
    chosen.current = Number.parseFloat(saved) || START
    const fit = () => last.current(chosen.current, false)
    fit()
    window.addEventListener("resize", fit)
    return () => window.removeEventListener("resize", fit)
  }, [])

  const follow = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.parentElement?.getBoundingClientRect()
    if (box) put(((event.clientX - box.left) * 100) / box.width)
  }
  const keys = (event: KeyboardEvent) => {
    const to = {
      ArrowLeft: at.now - 2.5,
      ArrowRight: at.now + 2.5,
      Home: at.min,
      End: at.max,
      Enter: START,
    }[event.key]
    if (to === undefined) return
    event.preventDefault()
    put(to)
  }
  return (
    // biome-ignore lint/a11y/useSemanticElements: un separador que se mueve no es un <hr>
    <div
      ref={bar}
      className={cn("sh-split", moving && "on")}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label="Ancho de las columnas"
      aria-valuenow={Math.round(at.now)}
      aria-valuemin={Math.round(at.min)}
      aria-valuemax={Math.round(at.max)}
      aria-valuetext={`${Math.round(at.now)} % para las opciones y Sofi`}
      title="Arrastra para ajustar. Doble clic para restablecer."
      onPointerDown={(event) => {
        if (event.button) return
        event.preventDefault()
        event.currentTarget.setPointerCapture(event.pointerId)
        event.currentTarget.focus({ preventScroll: true })
        setMoving(true)
      }}
      onPointerMove={(event) => moving && follow(event)}
      onPointerUp={() => setMoving(false)}
      onPointerCancel={() => setMoving(false)}
      onDoubleClick={() => put(START)}
      onKeyDown={keys}
    >
      <span aria-hidden />
    </div>
  )
}

/** Si lo de la izquierda es más alto que la pantalla, baja con la página hasta su final. */
function useTall(on: boolean) {
  const left = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = left.current
    if (!el || !on) return
    const size = new ResizeObserver(() => el.style.setProperty("--tall", `${el.offsetHeight}px`))
    size.observe(el)
    return () => size.disconnect()
  }, [on])
  return left
}

export type ShopMode = "flow" | "phone" | "web"

export function ShopFrame({
  store,
  mode = "flow",
  first = "lead",
  turn,
  turnLevel: Turn = "h2",
  turnRef,
  turnAside,
  say,
  pick,
  lead,
  more,
  bar,
  dock,
  sheets,
  homeHref,
  onGoHome,
  onWhatsApp,
  orderCount = 0,
  onOpenOrder,
  className,
}: {
  store: Showcase["store"]
  /** `flow`: la web pública, a toda la ventana. `phone` y `web`: las vistas previas del panel. */
  mode?: ShopMode
  /** En el celular, lo que va primero: los productos (`lead`) o lo que se elige (`pick`). */
  first?: "lead" | "pick"
  /** Lo que toca hacer ahora: «¿Qué buscas?», «Elige tu talla»… */
  turn: ReactNode
  turnLevel?: "h1" | "h2" | "p"
  turnRef?: Ref<HTMLHeadingElement>
  turnAside?: ReactNode
  /** Un aviso de lo que acaba de pasar, siempre arriba. */
  say?: ReactNode
  pick?: ReactNode
  lead?: ReactNode
  more?: ReactNode
  /** El celular: la acción que sigue, siempre a la vista. */
  bar?: ReactNode
  /** Las vistas previas llevan aquí la caja de Sofi; en la web es una pieza aparte. */
  dock?: ReactNode
  sheets?: ReactNode
  homeHref?: string
  onGoHome?: () => void
  onWhatsApp?: () => void
  /** Cuántas unidades lleva: el acceso a su pedido desde cualquier página. */
  orderCount?: number
  onOpenOrder?: () => void
  className?: string
}) {
  const flow = mode === "flow"
  const left = useTall(flow)
  const [about, setAbout] = useState(false)
  const whatsapp = store.contact.find((c) => c.id === "whatsapp")
  const brand = (
    <>
      <span className="sh-logo" aria-hidden>
        {store.logo ? <img src={store.logo} alt="" /> : initials(store.name)}
      </span>
      <span>{store.name}</span>
    </>
  )
  return (
    <div className={cn("vv vp sh", mode, className)} style={brandStyle(store.color)}>
      <div className="sh-box">
        <div className="sh-grid" data-first={first}>
          <div className="sh-left" ref={left}>
            <header className="sh-top">
              {homeHref ? (
                <a
                  className="sh-brand"
                  href={homeHref}
                  onClick={(event) => {
                    if (onGoHome && plainClick(event)) onGoHome()
                  }}
                >
                  {brand}
                </a>
              ) : (
                <button type="button" className="sh-brand" onClick={onGoHome}>
                  {brand}
                </button>
              )}
              {/* Con un nombre corto entra también la palabra «WhatsApp» en el celular. */}
              <div
                className="sh-nav"
                data-roomy={(store.name.length <= 16 && !orderCount) || undefined}
              >
                {orderCount > 0 && onOpenOrder ? (
                  <button
                    type="button"
                    className="order"
                    aria-label={`Ver tu pedido, ${unitsText(orderCount)}`}
                    onClick={onOpenOrder}
                  >
                    <ShoppingBag aria-hidden />
                    <b>{orderCount}</b>
                  </button>
                ) : null}
                {whatsapp ? (
                  <a
                    className="wa"
                    href={whatsapp.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    title="Escríbenos por WhatsApp"
                    onClick={(event) => {
                      if (onWhatsApp && plainClick(event)) onWhatsApp()
                    }}
                  >
                    <VpWhatsAppIcon size={20} />
                    <span>WhatsApp</span>
                  </a>
                ) : null}
                <button type="button" className="store" onClick={() => setAbout(true)}>
                  <Store aria-hidden />
                  <span>La tienda</span>
                </button>
              </div>
            </header>
            <div className="sh-turn">
              <Turn ref={turnRef} tabIndex={-1}>
                {turn}
              </Turn>
              {turnAside}
            </div>
            {say ? <div className="sh-say">{say}</div> : null}
            {pick ? <div className="sh-pick">{pick}</div> : null}
          </div>
          {flow ? <ShopSplit /> : <div className="sh-split" aria-hidden />}
          <div className="sh-right">
            {lead ? <div className="sh-lead">{lead}</div> : null}
            {more ? <div className="sh-more">{more}</div> : null}
            <footer className="sh-foot">
              <p>
                {flow && store.returns ? (
                  <>
                    <a href="/returns">Cambios y devoluciones</a>
                    <a href="/warranty">Garantía</a>
                  </>
                ) : null}
                <span>Hecho con gestorIA</span>
              </p>
            </footer>
          </div>
          {bar ? <div className="sh-bar">{bar}</div> : null}
          {dock ?? <div className="sh-tail" aria-hidden />}
        </div>
      </div>
      {about ? (
        <StoreSheet
          store={store}
          links={flow}
          onWhatsApp={onWhatsApp}
          onClose={() => setAbout(false)}
        />
      ) : null}
      {sheets}
    </div>
  )
}

export const unitsText = (count: number) => (count === 1 ? "1 unidad" : `${count} unidades`)

/** Lo que cuesta una forma de entrega, sin saber todavía a dónde va. */
export function deliveryPrice(d: ShowcaseDelivery, currency: string): string {
  const from = deliveryFrom(d)
  if (from === 0) return "Gratis"
  if (from === null) return "Se acuerda por chat"
  return `${d.cost === "by_zone" && d.zones.length > 1 ? "Desde " : ""}${money(from, currency)}`
}

/** «La tienda»: dónde está, cómo entrega, sus cambios y cómo escribirle. */
function StoreSheet({
  store,
  links,
  onWhatsApp,
  onClose,
}: {
  store: Showcase["store"]
  links: boolean
  onWhatsApp?: () => void
  onClose: () => void
}) {
  const fault = store.returns?.lines.find((l) => l.key === "fault" && l.on)
  return (
    <VpSheet title={store.name} onClose={onClose}>
      <div className="sh-about">
        {store.deliveries.map((d) => (
          <Fact
            key={d.id}
            icon={d.type === "OnSitePickup" ? <MapPin aria-hidden /> : <Truck aria-hidden />}
            title={d.name}
          >
            {[
              d.details,
              ...(d.openingHours ?? []).map((hours) => upper(openingSummary(hours))),
              d.eta,
              deliveryPrice(d, store.currency),
              d.freeFromCents ? `Gratis desde ${money(d.freeFromCents, store.currency)}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Fact>
        ))}
        {store.payments.length ? (
          <Fact icon={<CreditCard aria-hidden />} title="Formas de pago">
            {store.payments.join(", ")}
          </Fact>
        ) : null}
        {store.returnHeadline ? (
          <Fact icon={<RotateCcw aria-hidden />} title={store.returnHeadline}>
            {links && store.returns ? (
              <a className="sh-link under" href="/returns">
                Cómo son los cambios y devoluciones
              </a>
            ) : (
              store.returnLine
            )}
          </Fact>
        ) : null}
        {fault ? (
          <Fact
            icon={<ShieldCheck aria-hidden />}
            title={`Garantía${fault.until ? ` de ${fault.until}` : ""}`}
          >
            {links ? (
              <a className="sh-link under" href="/warranty">
                Qué cubre la garantía
              </a>
            ) : null}
          </Fact>
        ) : null}
        {store.contact.length ? (
          <ul className="sh-contact" aria-label={`Escríbele a ${store.name}`}>
            {store.contact.map((link) => (
              <li key={link.id}>
                <a
                  className="sh-link under"
                  href={link.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    if (link.id === "whatsapp" && onWhatsApp && plainClick(event)) onWhatsApp()
                  }}
                >
                  {link.id === "whatsapp"
                    ? `WhatsApp ${internationalText(link.label.replace("WhatsApp ", ""))}`
                    : link.label}
                </a>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </VpSheet>
  )
}

/** Un dato de la tienda o del producto con su ícono: se lee sin abrir nada. */
export function Fact({
  icon,
  title,
  children,
}: {
  icon: ReactNode
  title: string
  children?: ReactNode
}) {
  return (
    <div className="sh-fact">
      {icon}
      <span>
        <b>{title}</b>
        {children ? <small>{children}</small> : null}
      </span>
    </div>
  )
}

/* ---- Sofi ---- */

/** Las preguntas que más se hacen aquí: un toque y Sofi responde. */
export function ShopAsks({
  asks,
  onAsk,
  className,
}: {
  asks: string[]
  onAsk?: (ask: string) => void
  className?: string
}) {
  if (!asks.length) return null
  return (
    <fieldset className={cn("sh-asks", className)} aria-label="Pregúntale a Sofi">
      {asks.map((ask) => (
        <button key={ask} type="button" onClick={() => onAsk?.(ask)}>
          {ask}
        </button>
      ))}
    </fieldset>
  )
}

/** La cara de Sofi en su caja. */
export function SofiFace() {
  return (
    <span className="sh-face" aria-hidden>
      <SofiOrb size={32} />
      <b>Sofi</b>
    </span>
  )
}

/** La caja de Sofi en las vistas previas: se ve igual y, si se puede, abre el chat de la prueba. */
export function PreviewDock({ onChat, asks = [] }: { onChat?: () => void; asks?: string[] }) {
  return (
    <div className="sh-dock">
      <div className="sh-dock-in">
        <div className="sh-dock-col">
          <ShopAsks asks={asks} onAsk={onChat} className="wide" />
          <button type="button" className="sh-ask" onClick={onChat}>
            <SofiFace />
            <span className="idle">Escríbele a Sofi…</span>
            <span className="sh-send off" aria-hidden>
              <ArrowUp />
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}

/* ---- Portada ---- */

interface ShelfPhoto {
  thumbnail?: string
  storefront: string
}

/** Lo que una tarjeta usa del catálogo público (`GET /storefront/:link`). */
export interface ShelfProduct {
  id: string
  slug?: string
  name: string
  priceCents: number
  listCents: number
  from: boolean
  sale: { flash: FlashView | null } | null
  stateText: string | null
  available: boolean
  colors: { value: string; hex: string | null; hex2: string | null; photo: ShelfPhoto | null }[]
  variants: Pick<
    ShowcaseVariant,
    "id" | "color" | "size" | "priceCents" | "listCents" | "available" | "left"
  >[]
  photo: ShelfPhoto | null
}

/**
 * El precio de la tarjeta para un color y una talla: el que tiene la mayoría de las tallas que se
 * pueden pedir. Si no hay uno que mande, «Desde» el menor: nunca se promete el de una sola talla.
 */
function shelfPrice(product: ShelfProduct, color: string | null, size: string | null) {
  const own = product.variants.filter(
    (v) =>
      (color === null || v.color === null || same(v.color, color)) && (!size || same(v.size, size)),
  )
  const sellable = own.filter((v) => v.available)
  const pool = sellable.length ? sellable : own
  if (!pool.length)
    return { priceCents: product.priceCents, listCents: product.listCents, from: product.from }
  const times = new Map<number, number>()
  for (const v of pool) times.set(v.priceCents, (times.get(v.priceCents) ?? 0) + 1)
  const [usual, count] = [...times].sort((a, b) => b[1] - a[1])[0]!
  const priceCents = count * 2 > pool.length ? usual : Math.min(...times.keys())
  const listCents = pool.find((v) => v.priceCents === priceCents)!.listCents
  return { priceCents, listCents, from: count * 2 <= pool.length }
}

/** «−20%»: lo que baja frente al precio de lista; null si no baja. */
export function offText(priceCents: number, listCents: number): string | null {
  const off = listCents > priceCents ? Math.round(((listCents - priceCents) * 100) / listCents) : 0
  return off >= 1 ? `−${off}%` : null
}

function CardClock({ flash }: { flash: FlashView }) {
  const left = useFlashLeft(flash)
  if (left <= 0) return null
  return (
    <span className="sh-tag low">
      Termina en <ClockBoxes endsAt={flash.endsAt} left={left} />
    </span>
  )
}

/** Una foto vertical se muestra entera; las demás llenan su marco. */
const fit = (event: { currentTarget: HTMLImageElement }) => {
  const img = event.currentTarget
  if (img.naturalHeight > img.naturalWidth * 1.15) img.classList.add("tall")
}

/**
 * Un producto en la portada: su foto, sus colores y sus tallas. Tocar un color cambia la foto, el
 * precio y las tallas ahí mismo; tocar una talla abre la ficha con esa talla elegida.
 */
export function ModelCard({
  product,
  currency,
  size = "",
  badge = null,
  eager = false,
  hrefOf,
}: {
  product: ShelfProduct
  currency: string
  /** «Mi talla» elegida en la portada. */
  size?: string
  /** Sin rebaja: «Nuevo», «Preventa», «Agotado»… */
  badge?: string | null
  eager?: boolean
  /** Sin esto la tarjeta solo se mira (vista previa de «Tu marca»). */
  hrefOf?: (choice: Choice) => string
}) {
  const sells = (color: string) =>
    product.variants.some(
      (v) =>
        v.available && (v.color === null || same(v.color, color)) && (!size || same(v.size, size)),
    )
  const opening =
    product.colors.find((c) => c.photo && sells(c.value)) ??
    product.colors.find((c) => sells(c.value)) ??
    product.colors[0]
  const [chosen, setChosen] = useState<string | null>(null)
  const color = product.colors.find((c) => c.value === chosen) ?? opening ?? null
  const several = product.colors.length > 1
  // Si la tienda no marcó de qué color es cada foto, los colores van como muestras.
  const thumbs = product.colors.some((c) => c.photo)
  const photo = color && thumbs ? color.photo : product.photo
  const price = shelfPrice(product, color?.value ?? null, size || null)
  const off = offText(price.priceCents, price.listCents)
  const mine = product.variants.filter(
    (v) => v.size && (!color || v.color === null || same(v.color, color.value)),
  )
  const sizes = [...new Map(mine.map((v) => [v.size!, v])).values()]
  const asked = size ? mine.find((v) => same(v.size, size)) : undefined
  const left = asked?.left ?? null
  const href = hrefOf?.({
    color: several ? (color?.value ?? null) : null,
    size: asked?.size ?? null,
  })
  const body = (
    <>
      <span className="sh-photo">
        {photo ? (
          <img
            key={photo.storefront}
            src={photo.storefront}
            alt={[product.name, several ? color?.value : null].filter(Boolean).join(" ")}
            width={800}
            height={800}
            loading={eager ? "eager" : "lazy"}
            fetchPriority={eager ? "high" : undefined}
            onLoad={fit}
          />
        ) : color && several ? (
          <span>Aún sin foto en {color.value}</span>
        ) : (
          <ShoppingBag className="size-12 opacity-30" aria-hidden />
        )}
        {!product.available ? (
          <span className="sh-tag">Agotado</span>
        ) : off ? (
          <span className="sh-tag">{off}</span>
        ) : badge ? (
          <span className="sh-tag">{badge}</span>
        ) : null}
        {product.available && product.sale?.flash ? <CardClock flash={product.sale.flash} /> : null}
      </span>
      <span className="sh-body">
        <span className="sh-name">{product.name}</span>
        <span className="sh-price">
          {price.from ? <small>Desde </small> : null}
          {money(price.priceCents, currency)}
          {off ? <s>{money(price.listCents, currency)}</s> : null}
        </span>
      </span>
    </>
  )
  return (
    <article
      className="sh-model"
      style={several ? ({ "--c": product.colors.length } as React.CSSProperties) : undefined}
    >
      {href ? <a href={href}>{body}</a> : <div>{body}</div>}
      {several ? (
        <VpSlide label={`Colores de ${product.name}`} kind="tones" active={color?.value}>
          {product.colors.map((c) => {
            const on = c.value === color?.value
            return (
              <button
                key={c.value}
                type="button"
                className="sh-tone"
                data-on={on || undefined}
                aria-pressed={on}
                aria-label={`Ver en ${c.value}`}
                title={upper(c.value)}
                onClick={() => setChosen(c.value)}
              >
                {thumbs && c.photo ? (
                  <img src={c.photo.thumbnail ?? c.photo.storefront} alt="" loading="lazy" />
                ) : (
                  <span className="sh-dot" style={{ background: swatch(c.hex, c.hex2) }} />
                )}
              </button>
            )
          })}
        </VpSlide>
      ) : null}
      {asked ? (
        <p className="sh-some">
          Talla {asked.size} ·{" "}
          {!asked.available
            ? "agotada en este color"
            : left
              ? left === 1
                ? "queda 1"
                : `quedan ${left}`
              : "disponible"}
        </p>
      ) : sizes.length === 1 ? (
        <p className="sh-some">Solo talla {sizes[0]!.size}</p>
      ) : sizes.length && product.available ? (
        <VpSlide label={`Tallas de ${product.name}`} kind="sizes" active={color?.value}>
          {sizes.map((v) =>
            v.available && hrefOf ? (
              <a
                key={v.id}
                className="sh-size"
                href={hrefOf({ color: several ? (color?.value ?? null) : null, size: v.size })}
                aria-label={`${product.name}${several && color ? ` ${color.value}` : ""}, talla ${v.size}`}
              >
                {v.size}
              </a>
            ) : (
              <span key={v.id} className={cn("sh-size", !v.available && "off")}>
                {v.size}
                {v.available ? null : <span className="sr-only"> agotada</span>}
              </span>
            ),
          )}
        </VpSlide>
      ) : null}
    </article>
  )
}

/* ---- Lo que se elige de un producto ---- */

export type QuantityLimit = (variant: ShowcaseVariant) => number

const num = (n: number | null) => (n === null ? null : String(n).replace(".", ","))

export function focusSizes(box: HTMLElement) {
  box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true })
  box.scrollIntoView({
    block: "center",
    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
  })
}

/** La cantidad, con su botón de menos y de más. */
export function Counter({
  quantity,
  max = 20,
  onQuantity,
}: {
  quantity: number
  max?: number
  onQuantity: (value: number) => void
}) {
  return (
    <fieldset className="sh-counter" aria-label="Cantidad">
      <button
        type="button"
        disabled={quantity <= 1}
        aria-label="Quitar uno"
        onClick={() => onQuantity(Math.max(1, quantity - 1))}
      >
        <Minus aria-hidden />
      </button>
      <b aria-live="polite">{quantity}</b>
      <button
        type="button"
        disabled={quantity >= max}
        aria-label="Agregar uno"
        onClick={() => onQuantity(Math.min(max, quantity + 1))}
      >
        <Plus aria-hidden />
      </button>
    </fieldset>
  )
}

/** Color, talla y cantidad: las mismas opciones en la ficha y al cambiar algo del pedido. */
export function ShopOptions({
  page,
  choice,
  quantity,
  onChoose,
  onQuantity,
  onEdit,
  limit,
  onChat,
  sizesRef,
}: {
  page: Showcase
  choice: Choice
  quantity: number
  onChoose: (choice: Choice) => void
  onQuantity: (next: number) => void
  onEdit?: () => void
  limit?: QuantityLimit
  onChat?: () => void
  sizesRef?: Ref<HTMLDivElement>
}) {
  const group = useId()
  const [guide, setGuide] = useState(false)
  const [adjusted, setAdjusted] = useState(false)
  const { product, store } = page
  const maxFor = (v: ShowcaseVariant | null) =>
    v?.available ? (limit?.(v) ?? v.left ?? undefined) : undefined
  const choose = (next: Choice) => {
    const left = maxFor(variantOf(page, next))
    const reduce = left != null && left > 0 && quantity > left
    onEdit?.()
    onChoose(next)
    if (reduce) onQuantity(left)
    setAdjusted(reduce)
  }
  const m = (cents: number) => money(cents, store.currency)
  const chosen = variantOf(page, choice)
  const max = maxFor(chosen)
  const soldOut = soldOutOf(page, choice)
  const label = product.columnLabel ?? "Talla"
  const priceOf = (color: string) => shownPrice(page, { color, size: choice.size })?.priceCents ?? 0
  const prices = product.colors.map((c) => priceOf(c.value))
  const apart = new Set(prices).size > 1
  // Con una sola medida por talla (el largo de la plantilla) se lee en el mismo botón.
  const { sizeGuide, fit: fits } = product.sections
  const measure = sizeGuide?.rows.length === 1 ? sizeGuide.rows[0]! : null
  const measureOf = (size: string) => {
    const at = sizeGuide?.sizes.indexOf(size) ?? -1
    const value = measure && at >= 0 ? num(measure.values[at] ?? null) : null
    return value && measure?.unit ? `${value} ${measure.unit}` : value
  }
  // La talla que cuesta distinto se dice antes de tocarla.
  const ofColor = product.variants.filter(
    (v) =>
      v.size &&
      v.available &&
      (choice.color === null || v.color === null || same(v.color, choice.color)),
  )
  const usual = shownPrice(page, { ...choice, size: null })?.priceCents
  const different = choice.size ? [] : ofColor.filter((v) => v.priceCents !== usual).slice(0, 3)

  return (
    <div className="sh-options">
      {product.colors.length > 1 ? (
        <VpSlide label={product.rowLabel} kind="models" role="radiogroup" active={choice.color}>
          {product.colors.map((c, i) => {
            const on = c.value === choice.color
            const out = colorSoldOut(page, c.value)
            const photo = page.media.photos.find(
              (p) =>
                p.chosenFor?.some((x) => same(x, c.value)) || (p.color && same(p.color, c.value)),
            )
            return (
              <label
                key={c.value}
                className={cn("sh-color", out && "off")}
                data-on={on || undefined}
              >
                <input
                  type="radio"
                  name={group}
                  value={c.value}
                  aria-label={`${c.value}${out ? ", agotado" : ""}`}
                  checked={on}
                  onChange={() => choose({ ...choice, color: c.value })}
                />
                {photo ? (
                  <img src={photo.thumbnail} alt="" />
                ) : (
                  <span className="blank">
                    <span className="sh-dot" style={{ background: swatch(c.hex, c.hex2) }} />
                  </span>
                )}
                <span aria-hidden>
                  {upper(c.value)}
                  {out ? <small>Agotado</small> : apart ? <small>{m(prices[i]!)}</small> : null}
                </span>
              </label>
            )
          })}
        </VpSlide>
      ) : null}

      {needsSize(page) ? (
        <div>
          <p className="sh-what-size">
            <b>
              {label}
              {measure ? ` y ${measure.label.toLocaleLowerCase("es")}` : ""}
            </b>
            {sizeGuide && !measure ? (
              <button type="button" className="sh-link under" onClick={() => setGuide(true)}>
                Guía de tallas
              </button>
            ) : fits ? (
              <span>{fits}</span>
            ) : onChat ? (
              <button type="button" className="sh-link under" onClick={onChat}>
                ¿No sabes cuál?
              </button>
            ) : null}
          </p>
          {sizeGuide && !measure && fits ? <p className="sh-plain">{fits}</p> : null}
          <VpSlide label={label} kind="sizes" active={choice.size} rowRef={sizesRef}>
            {product.sizes.map((size) => {
              const out = !variantOf(page, { color: choice.color, size })?.available
              const on = choice.size === size
              const length = measureOf(size)
              return (
                <button
                  key={size}
                  type="button"
                  disabled={out}
                  className={cn("sh-size", out && "off")}
                  data-on={on || undefined}
                  aria-pressed={on}
                  aria-label={`${label} ${size}${length ? `, ${length}` : ""}${out ? ", agotada" : ""}`}
                  onClick={() => choose({ ...choice, size })}
                >
                  {size}
                  {length ? <small>{length}</small> : null}
                </button>
              )
            })}
          </VpSlide>
          {soldOut && !chosen ? (
            <p className="sh-plain">{soldOut.label}.</p>
          ) : different.length ? (
            <p className="sh-note">
              {different.map((v) => `${label} ${v.size} a ${m(v.priceCents)}`).join(" · ")}
            </p>
          ) : null}
        </div>
      ) : null}

      {soldOut ? null : max === 0 ? (
        <p className="sh-plain" role="status">
          Ya tienes en tu pedido todo lo que queda de esta opción.
        </p>
      ) : (
        <div className="sh-count">
          <b>
            {chosen?.left
              ? max !== undefined && max < chosen.left
                ? `Puedes agregar ${max} más`
                : chosen.left === 1
                  ? "Queda 1"
                  : `Quedan ${chosen.left}`
              : "Cantidad"}
          </b>
          {max === 1 ? null : (
            <Counter
              quantity={quantity}
              max={max}
              onQuantity={(next) => {
                onEdit?.()
                setAdjusted(false)
                onQuantity(next)
              }}
            />
          )}
        </div>
      )}
      {adjusted && max !== 0 ? (
        <p className="sh-plain" role="status">
          Ajustamos la cantidad a {quantity} por disponibilidad.
        </p>
      ) : null}

      {guide && sizeGuide ? (
        <VpSheet title="Guía de tallas" onClose={() => setGuide(false)}>
          <VpSizeGuide guide={sizeGuide} chosen={choice.size} columnLabel={label} />
        </VpSheet>
      ) : null}
    </div>
  )
}

/** «‹ Volver», con el mismo lugar y la misma forma en toda la tienda. */
export function BackLink({
  href,
  onBack,
  children = "Volver",
}: {
  href?: string
  onBack?: () => void
  children?: ReactNode
}) {
  const inner = (
    <>
      <ChevronLeft aria-hidden />
      {children}
    </>
  )
  return href ? (
    <a
      className="sh-back"
      href={href}
      onClick={(event) => {
        if (onBack && plainClick(event)) onBack()
      }}
    >
      {inner}
    </a>
  ) : (
    <button type="button" className="sh-back" onClick={onBack}>
      {inner}
    </button>
  )
}

/** Lo que ya lleva, para seguir donde lo dejó. */
export function ResumeOrder({
  label = "Volver al pedido",
  count,
  totalText,
  onOpen,
}: {
  label?: string
  count: number
  totalText: string | null
  onOpen: () => void
}) {
  return (
    <button type="button" className="sh-resume" onClick={onOpen}>
      <ShoppingBag aria-hidden />
      <span>
        {label} · {unitsText(count)}
      </span>
      {totalText ? <span>{totalText}</span> : null}
      <ChevronRight aria-hidden />
    </button>
  )
}
