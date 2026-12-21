import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  ScrollArea,
} from "@shared/ui"
import { type ScheduleDropTarget, useScheduleDropTarget } from "@shared/ui-patterns"
import { ArrowLeftRight, ChevronLeft, ChevronRight, TriangleAlert } from "lucide-react"
import {
  Children,
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import { useCourierPlaces } from "./deliveries"
import { CardContext, useDragged } from "./dispatch-card"
import { dayName } from "./lib/orders"

/**
 * Las columnas de Despachos («Etapas», «Repartidores» y la semana), como el prototipo aprobado: en
 * una ventana ancha, una al lado de la otra con su ancho (Etapas 248 px que crecen, Repartidores
 * 292 px, cada día 262 px) y la fila se desplaza de lado con imán, sin apretarse. Con el pedido
 * abierto al lado caben tres enteras y se avanza de a una: ninguna queda cortada. Cada columna baja
 * por su cuenta. En el celular, una a la vez, con «‹ 1 de 5 ›» arriba y deslizando. Todo
 * desplazamiento es el `ScrollArea` común.
 */

/**
 * El alto que les queda a las columnas en una ventana ancha: la pantalla menos lo de arriba (lo mide
 * `fillHeight`: a 1024 px la barra pasa a dos filas) y el margen de abajo de la página.
 */
// `--bottom-nav-h`: lo que ocupa la barra de abajo del celular (chat-style.css), para que el tablero no la pase.
export const BOARD_HEIGHT = "h-[calc(100svh-var(--fill-top,11.75rem)-1.5rem-var(--bottom-nav-h,0px))] min-h-[26rem]"

/**
 * Con el pedido abierto al lado: cada columna, un tercio de lo que se ve (`100cqw` es el ancho del
 * que se desplaza, ver `useSnapRow`), menos los dos espacios entre ellas.
 */
// Un tercio de lo que queda, pero nunca menos de 15rem: con el pedido ancho al lado se ven menos
// columnas enteras (y se pasa de lado), no columnas ilegibles.
export const THIRD = "w-[max(15rem,calc((100cqw-1.5rem)/3))] min-w-0 shrink-0 grow-0 basis-auto"

/**
 * El imán de la fila: el `ScrollArea` común no recibe clases para la parte que se desplaza, así que
 * va aquí. Con el pedido al lado, obligatorio (de a una columna); sin él, cercano.
 */
export function useSnapRow(viewport: RefObject<HTMLDivElement | null>, split: boolean) {
  useEffect(() => {
    const el = viewport.current
    if (!el) return
    el.style.scrollSnapType = split ? "x mandatory" : "x proximity"
    el.style.containerType = "inline-size"
  }, [viewport, split])
}

/** El pedido está abierto al lado: cada columna, un tercio (`THIRD`). */
const SplitContext = createContext(false)

export function BoardColumn({
  title,
  count,
  head,
  below,
  drop = null,
  dropName,
  fill,
  className,
  headClassName,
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
  /** Soltar aquí (otra persona u otro día) abre «Cambiar el día» ya lleno. */
  drop?: ScheduleDropTarget | null
  /** Cómo se nombra este destino en la pista de soltar: «Kevin Ramos», «sin repartidor». */
  dropName?: string
  /** Ocupa el alto que le dan y baja por dentro (ventana ancha); si no, crece con lo suyo. */
  fill: boolean
  className?: string
  headClassName?: string
  bodyClassName?: string
  children: ReactNode
}) {
  const heading = useId()
  const split = useContext(SplitContext)
  const target = useScheduleDropTarget(drop)
  const body = <div className={cn("flex flex-col gap-2 p-2", bodyClassName)}>{children}</div>
  return (
    <section
      {...target.props}
      aria-labelledby={heading}
      className={cn(
        "relative flex min-w-0 shrink-0 snap-start flex-col rounded-2xl border bg-muted/30 transition-[background-color,outline-color] duration-150 motion-reduce:transition-none",
        fill && "h-full",
        target.active && "outline-2 outline-border outline-dashed",
        target.over && "bg-primary-soft outline-primary outline-solid",
        className,
        split && fill && THIRD,
      )}
    >
      <div
        className={cn(
          "flex min-h-12 flex-col justify-center gap-1 border-b px-4 py-2",
          headClassName,
        )}
      >
        {head ?? (
          <h2 id={heading} className="flex items-baseline gap-2 text-sm font-bold">
            {title}
            {count !== undefined ? (
              <span className="font-semibold text-muted-foreground tabular-nums">{count}</span>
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
      <div className={cn("relative flex min-h-0 flex-col", fill && "flex-1")}>
        {target.over && drop ? <DropHint target={drop} name={dropName ?? title} /> : null}
        {fill ? <ScrollArea className="min-h-0 flex-1">{body}</ScrollArea> : body}
      </div>
    </section>
  )
}

/**
 * «Soltar para pasar a Kevin Ramos · Hoy · 10–13 h», con lo que avisa el servidor de ese día y esa
 * franja (`/dispatch/availability`, lo mismo que dice «Cambiar el día» antes de confirmar): no viene, su
 * cupo ya está lleno o es feriado. Avisa, no prohíbe: al soltar se abre el pedido para confirmar.
 */
export function DropHint({
  target,
  name,
  inline = false,
}: {
  target: ScheduleDropTarget
  name: string
  /** Dentro de una nota angosta (quien está libre, un día sin entregas): en su lugar, no encima. */
  inline?: boolean
}) {
  const d = useDragged()
  const { today } = useContext(CardContext)
  const day = target.date ?? d?.day ?? null
  const places = useCourierPlaces(d?.id ?? "", d ? day : null, d?.slot ?? null)
  if (!d || !day) return null
  const near = dayName(day, today)
  const dayWord = near === "hoy" || near === "mañana" ? near : near.replace(/ \S+$/, "")
  const courierId = target.resourceId === undefined ? d.courierId : target.resourceId
  const place = courierId ? places.data?.couriers.find((c) => c.id === courierId) : undefined
  const courierName = courierId ? (place?.name ?? d.courierName ?? name) : "Sin repartidor"
  const first = courierName.split(" ")[0]
  const warnings: string[] = []
  if (place?.absent) warnings.push(`${courierName} no viene ${dayWord}`)
  if (place && !place.absent && place.full && d.slot)
    warnings.push(
      `${first} ya tiene ${place.load}${place.perSlot ? ` de ${place.perSlot}` : ""} en ${d.slot.label}`,
    )
  if (places.data?.holiday) warnings.push(`El ${dayWord} es feriado: ${places.data.holiday}`)
  const toDay = target.date !== undefined && target.resourceId === undefined
  const titleText = toDay
    ? `Soltar para pasar ${near === "hoy" || near === "mañana" ? `a ${near}` : `al ${dayWord}`}`
    : `Soltar para pasar a ${name}`
  const sub = toDay
    ? [courierName, d.slot?.label].filter(Boolean).join(" · ")
    : [`${dayWord.charAt(0).toUpperCase()}${dayWord.slice(1)}`, d.slot?.label]
        .filter(Boolean)
        .join(" · ")
  return (
    <div
      aria-live="polite"
      className={cn(
        "pointer-events-none z-10 flex flex-col gap-1 rounded-xl border border-primary bg-primary-soft px-3 py-2.5 text-xs leading-snug text-muted-foreground",
        inline ? "m-2" : "absolute inset-x-2 top-2 shadow-lg",
      )}
    >
      <b className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
        <ArrowLeftRight aria-hidden className="size-4 shrink-0" />
        {titleText}
      </b>
      <span>{sub}. Al soltar se abre el pedido para que lo confirmes.</span>
      {warnings.map((w) => (
        <span key={w} className="flex items-start gap-1.5 text-warning">
          <TriangleAlert aria-hidden className="mt-px size-3.5 shrink-0" />
          {w}. Puedes soltarlo igual.
        </span>
      ))}
    </div>
  )
}

/**
 * La fila de columnas. `labels`: el nombre de cada una, para «‹ 2 de 5 ›» en el
 * celular. `split`: el pedido está abierto al lado (escritorio grande): tres columnas enteras.
 */
export function ColumnsFrame({
  wide,
  labels,
  split = false,
  children,
}: {
  wide: boolean
  labels: string[]
  split?: boolean
  children: ReactNode
}) {
  const viewport = useRef<HTMLDivElement>(null)
  useSnapRow(viewport, split)
  if (wide)
    return (
      <ScrollArea horizontal viewportRef={viewport} className={cn("min-w-0", BOARD_HEIGHT)}>
        <div className="flex h-full w-full gap-3 pb-3">
          <SplitContext.Provider value={split}>{children}</SplitContext.Provider>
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
        <p
          className="flex min-w-0 flex-1 items-baseline justify-center gap-2 text-sm text-muted-foreground"
          aria-live="polite"
        >
          {/* El nombre ya está en la cabeza de la columna, justo debajo: aquí solo lo lee el lector. */}
          <span className="sr-only">{labels[at]}, </span>
          <span className="shrink-0 tabular-nums">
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
      <ScrollArea horizontal viewportRef={viewport} className="-mx-3.5 min-w-0 sm:-mx-5">
        <div className="flex w-max gap-2 px-3.5 pb-3 sm:px-5">
          {items.map((item, i) => (
            <div
              // biome-ignore lint/suspicious/noArrayIndexKey: las columnas son fijas: su lugar es lo que son.
              key={i}
              data-page=""
              className="w-[calc(100vw-3.5rem)] max-w-md shrink-0 snap-start scroll-ml-4 [&>section]:w-full"
            >
              {item}
            </div>
          ))}
        </div>
      </ScrollArea>
    </div>
  )
}

/** El color de cada etapa del día, el mismo en la barra, el mapa y los plegados. */
export const STAGE_DOT: Record<string, string> = {
  todo: "bg-warning",
  pack: "bg-primary",
  ready: "bg-primary/50",
  out: "bg-primary/80",
  done: "bg-success",
}

/**
 * Una sección plegable: «› ■ 13 Por empacar» (el `acc` del lienzo: chevrón, punto de color, cifra y
 * nombre). Es el mismo plegable de «Entregadas» de cada repartidor en «Repartidores»; `note` va
 * debajo del encabezado aunque esté plegada.
 */
export function FoldSection({
  open,
  onOpenChange,
  count,
  title,
  dot,
  note,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  count: number
  title: string
  /** El color de su etapa: `bg-success`, `bg-primary`. */
  dot: string
  note?: ReactNode
  children: ReactNode
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} className="border-t">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronRight
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none",
            open && "rotate-90 text-foreground",
          )}
        />
        <span aria-hidden className={cn("size-2 shrink-0 rounded-sm", dot)} />
        <b className="font-bold tabular-nums">{count}</b>
        <span className="font-semibold">{title}</span>
      </CollapsibleTrigger>
      {note ? <div className="pb-1.5 pl-7">{note}</div> : null}
      <CollapsibleContent className="pb-2">{children}</CollapsibleContent>
    </Collapsible>
  )
}
