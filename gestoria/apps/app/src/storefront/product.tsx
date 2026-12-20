import { cn } from "@shared/ui/lib/utils"
import { type ReactNode, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react"
import { money } from "../lib/store"
import type { DescriptionBlock, DescriptionSpan, Showcase } from "../lib/storefront"

export function VpWhatsAppIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zM8.5 7.3c-.2 0-.5.1-.7.4-.3.3-1 1-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.2 2.4.9 2.9.7 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.2l-.9 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5.3-.5c.1-.2 0-.4 0-.5L9.6 7.7c-.2-.4-.4-.4-.6-.4h-.5z" />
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
