import { cn } from "@shared/ui/lib/utils"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { type ReactNode, type Ref, useEffect, useRef } from "react"
import "./shop.css"

const glide = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth"

/** Deja una opción entera a la vista, sin mover la página. */
function bringIn(row: HTMLElement, item: Element | null, behavior: ScrollBehavior) {
  if (!item) return
  const r = row.getBoundingClientRect()
  const b = item.getBoundingClientRect()
  if (b.left < r.left + 8 || b.right > r.right - 8)
    row.scrollTo({
      left: row.scrollLeft + b.left - r.left - (r.width - b.width) / 2,
      behavior,
    })
}

/**
 * Una sola fila de opciones (tallas, colores, modelos) a tamaño cómodo: lo que no entra se corre
 * con el dedo, la rueda o las flechas. Sin JavaScript también se corre: el borde que se desvanece y
 * las flechas del mouse solo avisan que hay más.
 */
export function VpSlide({
  label,
  kind,
  role = "group",
  active,
  className,
  rowRef,
  children,
}: {
  label: string
  /** Qué lleva: cambia el ancho de cada opción. */
  kind: "sizes" | "tones" | "models" | "chips"
  role?: "group" | "radiogroup"
  /** La opción elegida: al cambiar, queda a la vista. */
  active?: string | null
  className?: string
  rowRef?: Ref<HTMLDivElement>
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const own = useRef<HTMLDivElement>(null)
  const seen = useRef(false)

  const edges = useRef(() => {
    const row = own.current
    if (!row) return
    const rest = row.scrollWidth - row.clientWidth - row.scrollLeft
    box.current?.toggleAttribute("data-less", row.scrollLeft > 3)
    box.current?.toggleAttribute("data-more", rest > 3)
  })
  useEffect(() => {
    const row = own.current
    if (!row) return
    const check = edges.current
    const size = new ResizeObserver(check)
    size.observe(row)
    row.addEventListener("scroll", check, { passive: true })
    return () => {
      size.disconnect()
      row.removeEventListener("scroll", check)
    }
  }, [])
  // Cambian las opciones (otro color, otro filtro): se vuelve a mirar si queda algo al costado.
  useEffect(() => edges.current())

  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar lo elegido
  useEffect(() => {
    const row = own.current
    if (!row) return
    bringIn(row, row.querySelector("[data-on]"), seen.current ? glide() : "instant")
    seen.current = true
  }, [active])

  const go = (way: -1 | 1) => {
    const row = own.current
    row?.scrollBy({ left: way * row.clientWidth * 0.7, behavior: glide() })
  }
  return (
    <div ref={box} className={cn("sh-slide", className)} data-kind={kind}>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: solo acomoda la vista; su papel llega en `role` */}
      {/* biome-ignore lint/a11y/useAriaPropsSupportedByRole: su papel llega en `role` */}
      <div
        ref={(el) => {
          own.current = el
          if (typeof rowRef === "function") rowRef(el)
          else if (rowRef) rowRef.current = el
        }}
        className="sh-row"
        role={role}
        aria-label={label}
        onFocus={(e) => {
          // Con el teclado la opción se ve entera; al tocar, nada se mueve bajo el dedo.
          if (e.target.matches(":focus-visible")) bringIn(e.currentTarget, e.target, "instant")
        }}
      >
        {children}
      </div>
      <button
        type="button"
        className="sh-go"
        data-go="-1"
        tabIndex={-1}
        aria-hidden
        onClick={() => go(-1)}
      >
        <ChevronLeft aria-hidden />
      </button>
      <button
        type="button"
        className="sh-go"
        data-go="1"
        tabIndex={-1}
        aria-hidden
        onClick={() => go(1)}
      >
        <ChevronRight aria-hidden />
      </button>
    </div>
  )
}
