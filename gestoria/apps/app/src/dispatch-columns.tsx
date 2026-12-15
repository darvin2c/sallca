import { Button, cn, ScrollArea } from "@shared/ui"
import { type ScheduleDropTarget, useScheduleDropTarget } from "@shared/ui-patterns"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Children, type ReactNode, useEffect, useId, useRef, useState } from "react"

/**
 * Las columnas de Despachos («Etapas», «Repartidores» y la semana): en una ventana ancha, una al
 * lado de la otra con su ancho fijo y la fila se desplaza de lado, sin apretarse, cuando el pedido
 * abierto les quita espacio; cada columna baja por su cuenta. En el celular, una a la vez, con «‹ 1
 * de 5 ›» arriba y deslizando. Todo desplazamiento es el `ScrollArea` común.
 */

/** El alto que les queda a las columnas en una ventana ancha: la pantalla menos lo de arriba. */
export const BOARD_HEIGHT = "h-[calc(100svh-var(--notice-strip-h,0px)-14.5rem)] min-h-[26rem]"

export function BoardColumn({
  title,
  count,
  head,
  below,
  drop = null,
  fill,
  className,
  bodyClassName,
  children,
}: {
  /** El nombre de la columna; con `head`, lo que lee el lector. */
  title: string
  count?: number
  /** Una cabeza propia (el repartidor con su estado); si no, el título y el número. */
  head?: ReactNode
  /** Una línea bajo la cabeza («Y 1 más en Te toca: …»). */
  below?: ReactNode
  /** Soltar aquí (otra persona u otro día) abre «Pasar a…» ya lleno. */
  drop?: ScheduleDropTarget | null
  /** Ocupa el alto que le dan y baja por dentro (ventana ancha); si no, crece con lo suyo. */
  fill: boolean
  className?: string
  bodyClassName?: string
  children: ReactNode
}) {
  const heading = useId()
  const target = useScheduleDropTarget(drop)
  const body = <div className={cn("flex flex-col gap-2 p-2", bodyClassName)}>{children}</div>
  return (
    <section
      {...target.props}
      aria-labelledby={heading}
      className={cn(
        "flex min-w-0 shrink-0 flex-col rounded-2xl border bg-muted/30 transition-[background-color,outline-color] duration-150 motion-reduce:transition-none",
        fill && "h-full",
        target.active && "outline-2 outline-border outline-dashed",
        target.over && "bg-primary-soft outline-primary outline-solid",
        className,
      )}
    >
      <div className="flex flex-col gap-1 border-b px-3 py-3">
        {head ?? (
          <h2 id={heading} className="flex items-baseline gap-2 text-sm font-semibold">
            {title}
            {count !== undefined ? (
              <span className="font-normal text-muted-foreground tabular-nums">{count}</span>
            ) : null}
          </h2>
        )}
        {head ? (
          <span id={heading} className="sr-only">
            {title}
          </span>
        ) : null}
        {below}
      </div>
      {fill ? <ScrollArea className="min-h-0 flex-1">{body}</ScrollArea> : body}
    </section>
  )
}

/**
 * La fila de columnas. `labels`: el nombre de cada una, para «‹ Kevin Ramos · 2 de 5 ›» en el
 * celular.
 */
export function ColumnsFrame({
  wide,
  labels,
  fit = false,
  children,
}: {
  wide: boolean
  labels: string[]
  /**
   * Las columnas se reparten el ancho (cada una `flex-1`, con su mínimo): caben todas desde 1440
   * px y solo con el pedido abierto la fila se desplaza. Sin `fit`, cada una con su ancho fijo.
   */
  fit?: boolean
  children: ReactNode
}) {
  if (wide)
    return (
      <ScrollArea horizontal className={cn("min-w-0", BOARD_HEIGHT)}>
        <div className={cn("flex h-full gap-3 pb-3", fit ? "w-full min-w-[68rem]" : "w-max")}>
          {children}
        </div>
      </ScrollArea>
    )
  return <ColumnPager labels={labels}>{children}</ColumnPager>
}

/** En el celular: una columna a la vez, con la de al lado asomando, flechas y «‹ 1 de 5 ›». */
function ColumnPager({ labels, children }: { labels: string[]; children: ReactNode }) {
  const viewport = useRef<HTMLDivElement>(null)
  const [index, setIndex] = useState(0)
  const items = Children.toArray(children)
  const count = items.length
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    // El `ScrollArea` común no recibe clases para su parte que se desplaza: el imán va aquí.
    el.style.scrollSnapType = "x mandatory"
    const onScroll = () => {
      const pages = [...el.querySelectorAll<HTMLElement>("[data-page]")]
      const left = el.scrollLeft
      let best = 0
      pages.forEach((page, i) => {
        if (Math.abs(page.offsetLeft - left) < Math.abs((pages[best]?.offsetLeft ?? 0) - left))
          best = i
      })
      setIndex(best)
    }
    el.addEventListener("scroll", onScroll, { passive: true })
    return () => el.removeEventListener("scroll", onScroll)
  }, [])
  const go = (next: number) => {
    const el = viewport.current
    const page = el?.querySelectorAll<HTMLElement>("[data-page]")[next]
    if (!el || !page) return
    el.scrollTo({
      left: page.offsetLeft,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    })
  }
  const at = Math.min(index, Math.max(0, count - 1))
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Columna anterior"
          disabled={at === 0}
          onClick={() => go(at - 1)}
        >
          <ChevronLeft aria-hidden />
        </Button>
        <p className="min-w-0 flex-1 truncate text-center text-sm" aria-live="polite">
          {/* El nombre ya está en la columna: aquí solo «1 de 5» (el lector oye también el nombre). */}
          <span className="sr-only">{labels[at]}, </span>
          <span className="text-muted-foreground tabular-nums">
            {at + 1} de {count}
          </span>
        </p>
        <Button
          variant="ghost"
          size="icon"
          className="size-11"
          aria-label="Columna siguiente"
          disabled={at >= count - 1}
          onClick={() => go(at + 1)}
        >
          <ChevronRight aria-hidden />
        </Button>
      </div>
      <ScrollArea horizontal viewportRef={viewport} className="-mx-4 min-w-0">
        <div className="flex w-max gap-3 px-4 pb-3">
          {items.map((item, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: las columnas son fijas: su lugar es lo que son.
              key={i}
              data-page=""
              className="w-[calc(100vw-3rem)] max-w-md shrink-0 snap-start scroll-ml-4 [&>section]:w-full"
            >
              {item}
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}
