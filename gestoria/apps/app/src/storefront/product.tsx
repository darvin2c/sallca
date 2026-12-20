// Solo la lectura del teléfono: la web pública no carga el resto de las piezas comunes.

import { cn } from "@shared/ui/lib/utils"
import { internationalText } from "@shared/ui-patterns/src/phone/phone.ts"
import { Check, Play, ShoppingBag } from "lucide-react"
import {
  type MouseEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { money } from "../lib/store"
import {
  benefitsOf,
  bubble,
  buyingLines,
  type Choice,
  clock,
  colorSoldOut,
  type DescriptionBlock,
  type DescriptionSpan,
  initials,
  mediaFor,
  needsSize,
  photoColorNotice,
  promotionFor,
  type Showcase,
  type ShowcaseVariant,
  shownPrice,
  soldOutOf,
  storeFooterInfo,
  storeFreeFrom,
  storeTagline,
  swatch,
  tierFor,
  tint,
  variantOf,
} from "../lib/storefront"
import { FlashNote } from "./flash"
import { FormattedText } from "./formatted"
import { brandStyle, type SofiMood } from "./frames"
import { CustomerReturns } from "./returns"
import { SofiOrb } from "./sofi-orb"

export function VpWhatsAppIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zM8.5 7.3c-.2 0-.5.1-.7.4-.3.3-1 1-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.2 2.4.9 2.9.7 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.2l-.9 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5.3-.5c.1-.2 0-.4 0-.5L9.6 7.7c-.2-.4-.4-.4-.6-.4h-.5z" />
    </svg>
  )
}

export function VpCartIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2 3h3l2.6 12.4a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.6L21 7H6" />
    </svg>
  )
}

export function VpSearchIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  )
}

export const spansOf = (list: DescriptionSpan[]) =>
  list.map((span, i) => {
    const Tag = span.bold ? "b" : "span"
    // biome-ignore lint/suspicious/noArrayIndexKey: los tramos no cambian de lugar
    return <Tag key={i}>{span.italic ? <em>{span.text}</em> : span.text}</Tag>
  })

/**
 * La descripción con su negrita, cursiva y lista. Llega en bloques de texto (`description.ts` del
 * servidor): React los pinta como texto, así que nada de lo escrito se ejecuta como HTML.
 */
export function VpDescription({ blocks }: { blocks: DescriptionBlock[] }) {
  return (
    <div className="vp-muted desc">
      {blocks.map((block, i) =>
        block.type === "paragraph" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <p key={i} style={{ whiteSpace: "pre-line" }}>
            {spansOf(block.spans)}
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <ul key={i}>
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
              <li key={j}>{spansOf(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/**
 * La misma descripción para el panel (vista previa de «Nuevo producto»), fuera de la vitrina: sin
 * las clases `vp`, con las de Tailwind.
 */
export function Description({
  blocks,
  className,
  style,
}: {
  blocks: DescriptionBlock[]
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)} style={style}>
      {blocks.map((block, i) =>
        block.type === "paragraph" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <p key={i} style={{ whiteSpace: "pre-line" }}>
            {spansOf(block.spans)}
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <ul key={i} style={{ listStyle: "disc", paddingLeft: 20 }}>
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
              <li key={j}>{spansOf(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/** «Guía de tallas»: una tabla de verdad, que no se sale de la pantalla, con la talla elegida. */
export function VpSizeGuide({
  guide,
  chosen,
  columnLabel,
}: {
  guide: NonNullable<Showcase["product"]["sections"]["sizeGuide"]>
  chosen: string | null
  columnLabel: string
}) {
  const num = (n: number | null, unit: string | null) =>
    n === null ? "—" : `${String(n).replace(".", ",")}${unit ? ` ${unit}` : ""}`
  return (
    <div className="vp-guia">
      {/* Una fila por talla: con muchas tallas crece hacia abajo y nunca se corta de lado. */}
      <table>
        <thead>
          <tr>
            <th scope="col">{columnLabel}</th>
            {guide.rows.map((row) => (
              <th key={row.label} scope="col">
                {row.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {guide.sizes.map((size, i) => (
            <tr key={size} className={cn(size === chosen && "on")}>
              <th scope="row">{size}</th>
              {guide.rows.map((row) => (
                <td key={row.label}>{num(row.values[i] ?? null, row.unit)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function VpSofiBubble({
  children,
  mood = "attentive",
  hop = false,
}: {
  children: ReactNode
  mood?: SofiMood
  /** Salta una vez al aparecer (cuando tiene algo bueno que contar). */
  hop?: boolean
}) {
  return (
    <div className={hop ? "globo hop1" : "globo"}>
      <SofiOrb size={46} mood={mood} />
      <div className="bub">
        <small>Sofi</small>
        {children}
      </div>
    </div>
  )
}

/**
 * Lo que se dice del envío gratis: «te faltan» (o «es gratis») solo con un lugar elegido que
 * cuenta; antes de elegirlo, «gratis desde» sin prometerlo (la tienda decide qué zonas cuentan).
 */
export type FreeNote =
  | { kind: "missing"; missingCents: number; ratio: number }
  | { kind: "from"; fromCents: number }

export function VpFreeBar({ currency, note }: { currency: string; note: FreeNote }) {
  if (note.kind === "from")
    return (
      <div className="gratis">
        <span>
          <b>Envío gratis</b> desde {money(note.fromCents, currency)} según tu zona
        </span>
      </div>
    )
  if (note.missingCents <= 0) return <div className="gratis ok">✓ Tu envío es gratis</div>
  return (
    <div className="gratis">
      <span>
        Te faltan <b>{money(note.missingCents, currency)}</b> para el <b>envío gratis</b>
      </span>
      <i aria-hidden="true">
        <b style={{ width: `${Math.max(4, Math.min(100, Math.round(note.ratio * 100)))}%` }} />
      </i>
    </div>
  )
}

export function VpSheet({
  title,
  onClose: close,
  busy = false,
  children,
}: {
  title: string
  onClose: () => void
  busy?: boolean
  children: ReactNode
}) {
  const onClose = () => {
    if (!busy) close()
  }
  const overlay = useRef<HTMLDialogElement>(null)
  // El diálogo nativo mantiene el foco dentro. La vista previa sigue dentro de su celular.
  useLayoutEffect(() => {
    const el = overlay.current
    if (!el) return
    const before = document.activeElement
    if (el.closest(".flow") && el.showModal) el.showModal()
    else el.open = true
    el.querySelector<HTMLButtonElement>(".vp-x")?.focus({ preventScroll: true })
    return () => {
      el.close?.()
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])
  return (
    <dialog
      ref={overlay}
      className="vp-scrim"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault()
          event.stopPropagation()
          onClose()
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="vp-sheet">
        <div className="cab">
          <h2>{title}</h2>
          <button
            type="button"
            className="vp-x"
            aria-label="Cerrar"
            disabled={busy}
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {children}
      </div>
    </dialog>
  )
}

export interface VpHeaderProps {
  store: Showcase["store"]
  subtitle?: string
  longSubtitle?: boolean
  categories?: string[]
  activeCategory?: string | null
  homeActive?: boolean
  homeHref?: string
  onGoHome?: () => void
  categoryHref?: (category: string) => string
  onSelectCategory?: (category: string) => void
  searchQuery?: string
  checkout?: boolean
  onSearch?: (query: string) => void
  sofiContext?: string
  sofiMood?: SofiMood
  onChat?: () => void
  cartCount?: number
  cartTotalCents?: number | null
  onOpenCart?: () => void
}

export function VpHeader({
  store,
  subtitle,
  longSubtitle,
  categories = [],
  activeCategory,
  homeActive,
  homeHref,
  onGoHome,
  categoryHref,
  onSelectCategory,
  searchQuery,
  checkout = false,
  onSearch,
  sofiContext = "Te ayudo a elegir",
  sofiMood = "attentive",
  onChat,
  cartCount = 0,
  cartTotalCents = null,
  onOpenCart,
}: VpHeaderProps) {
  const sub = subtitle ?? storeTagline(store)
  const handleHome = (e: MouseEvent) => {
    if (!onGoHome) return
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    onGoHome()
  }
  const brandInner = (
    <>
      <span className="vp-logo" aria-hidden="true">
        {store.logo ? <img src={store.logo} alt="" /> : initials(store.name)}
      </span>
      <span>
        <b className="disp">{store.name}</b>
        {sub ? <small className={cn("hd-sub2", longSubtitle && "larga")}>{sub}</small> : null}
      </span>
    </>
  )
  return (
    <header className="vp-hd">
      {homeHref ? (
        <a href={homeHref} className="marca" onClick={handleHome}>
          {brandInner}
        </a>
      ) : (
        <button type="button" className="marca" onClick={onGoHome}>
          {brandInner}
        </button>
      )}
      {categories.length > 0 ? (
        <nav className="vp-nav" aria-label="Categorías">
          {homeHref ? (
            <a
              href={homeHref}
              className={cn(homeActive && !activeCategory && "on")}
              onClick={handleHome}
            >
              Inicio
            </a>
          ) : (
            <button
              type="button"
              className={cn(homeActive && !activeCategory && "on")}
              onClick={onGoHome}
            >
              Inicio
            </button>
          )}
          {categories.slice(0, 6).map((c) => {
            const on =
              Boolean(activeCategory) &&
              activeCategory!.localeCompare(c, "es", { sensitivity: "base" }) === 0
            if (categoryHref) {
              return (
                <a
                  key={c}
                  href={categoryHref(c)}
                  className={cn(on && "on")}
                  onClick={(e) => {
                    if (!onSelectCategory) return
                    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                    e.preventDefault()
                    onSelectCategory(c)
                  }}
                >
                  {c}
                </a>
              )
            }
            return (
              <button
                key={c}
                type="button"
                className={cn(on && "on")}
                onClick={() => onSelectCategory?.(c)}
              >
                {c}
              </button>
            )
          })}
        </nav>
      ) : null}
      {!checkout && (onSearch || homeHref) ? (
        <search className="busca">
          <form
            action={homeHref ?? "/"}
            method="get"
            onSubmit={
              onSearch
                ? (e) => {
                    e.preventDefault()
                    e.currentTarget.querySelector("input")?.blur()
                  }
                : undefined
            }
          >
            <button type="submit" aria-label="Buscar">
              <VpSearchIcon />
            </button>
            <input
              type="search"
              name="q"
              value={searchQuery}
              maxLength={80}
              placeholder="Buscar…"
              aria-label="Buscar en la tienda"
              autoComplete="off"
              enterKeyHint="search"
              onChange={(e) => onSearch?.(e.target.value)}
            />
          </form>
        </search>
      ) : (
        <span className="solo" style={{ flex: 1 }} />
      )}
      {onChat ? (
        <button type="button" className="sofi-cab salta" onClick={onChat}>
          <SofiOrb size={36} mood={sofiMood} />
          <span>
            <b>
              <span className="sr-only">Pregúntale a </span>Sofi
            </b>
            <small>{sofiContext}</small>
          </span>
        </button>
      ) : null}
      {!checkout ? (
        <button type="button" className="carrito" onClick={onOpenCart}>
          <VpCartIcon />
          {cartCount > 0 ? (
            <>
              <span className="sr-only">Ver carrito, </span>
              <i key={cartCount}>{cartCount}</i>
              <span className="sr-only">{cartCount === 1 ? " producto" : " productos"}</span>
              {cartTotalCents != null ? (
                <span className="c-t">{money(cartTotalCents, store.currency)}</span>
              ) : null}
            </>
          ) : (
            <>
              <span aria-hidden className="c-t">
                Ver carrito
              </span>
              <span className="sr-only">Ver carrito</span>
            </>
          )}
        </button>
      ) : null}
    </header>
  )
}

export function VpFooter({
  store,
  onWhatsApp,
  policyLinks = Boolean(onWhatsApp),
}: {
  store: Showcase["store"]
  onWhatsApp?: () => void
  /** Enlaces a «Cambios y devoluciones» y «Garantía»: solo donde esas páginas existen (la tienda en línea). */
  policyLinks?: boolean
}) {
  const whatsappLink = store.contact.find((c) => c.id === "whatsapp")
  return (
    <footer className="pie-t">
      {onWhatsApp ? (
        <button type="button" className="wsp" onClick={onWhatsApp}>
          <VpWhatsAppIcon />
          Escríbenos por WhatsApp
        </button>
      ) : whatsappLink ? (
        <a className="wsp" href={whatsappLink.href} target="_blank" rel="noopener noreferrer">
          <VpWhatsAppIcon />
          Escríbenos por WhatsApp
        </a>
      ) : null}
      {policyLinks && store.returns ? (
        <span className="font-semibold">
          <a href="/returns" className="underline">
            Cambios y devoluciones
          </a>
          {" · "}
          <a href="/warranty" className="underline">
            Garantía
          </a>
        </span>
      ) : null}
      <span>{storeFooterInfo(store)}</span>
      <span>Hecho con gestorIA</span>
    </footer>
  )
}

const REDUCED = "(prefers-reduced-motion: reduce)"
const watchMotion = (changed: () => void) => {
  const media = window.matchMedia(REDUCED)
  media.addEventListener("change", changed)
  return () => media.removeEventListener("change", changed)
}
const useStill = () =>
  useSyncExternalStore(
    watchMotion,
    () => window.matchMedia(REDUCED).matches,
    () => true,
  )

export function Clip({
  src,
  poster,
  controls,
}: {
  src: string
  poster: string
  controls?: boolean
}) {
  const still = useStill()
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!still) video.current?.play()?.catch(() => {})
  }, [still])
  return (
    <video
      ref={video}
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay={!still}
      controls={controls || still}
      aria-label="Video del producto"
    />
  )
}
