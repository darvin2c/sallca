import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  ScrollArea,
} from "@shared/ui"
import { useScheduleDropTarget } from "@shared/ui-patterns"
import { ChevronDown } from "lucide-react"
import { useRef, useState } from "react"
import { StopCard, StopRow, whoOf } from "./dispatch-card"
import { BOARD_HEIGHT, DropHint, FoldSection, STAGE_DOT, useSnapRow } from "./dispatch-columns"
import { Cards } from "./dispatch-stages"
import {
  counted,
  type Delivery,
  type DispatchBoard,
  type StageColumn,
  stageColumns,
  stepStage,
  weekOf,
} from "./lib/dispatch"
import { dayName } from "./lib/orders"

/**
 * «Semana» (prototipo r5 de Despachos): un calendario de siete columnas de 262 px como mínimo, que
 * se desplaza de lado con imán. Hoy va resaltado. Un día con pocas (8 o menos) muestra sus tarjetas
 * en orden; uno lleno, primero «Te toca en entregas» y después las demás etapas, plegables (una
 * abierta a la vez). Los días sin entregas son angostos y el feriado lo dice. Tocar la cabeza de un
 * día abre ese día. Soltar una entrega en otro día abre su cajón con «Cambiar el día» ya lleno: no mueve
 * nada. En el celular, la semana es una lista por día, todos abiertos.
 */
export function WeekBoard({
  data,
  monday,
  wide,
  onDay,
}: {
  data: DispatchBoard
  monday: string
  wide: boolean
  onDay: (day: string) => void
}) {
  const viewport = useRef<HTMLDivElement>(null)
  useSnapRow(viewport, false)
  const byDay = Map.groupBy(data.deliveries, (d) => d.day)
  const days = weekOf(monday).map((day) => ({
    day,
    list: byDay.get(day) ?? [],
    holiday: data.days.find((x) => x.day === day)?.holiday ?? null,
  }))
  if (!wide)
    return (
      <div className="flex flex-col gap-3">
        {days.map((d) => (
          <WeekDayItem key={d.day} {...d} today={data.today} onDay={onDay} />
        ))}
      </div>
    )
  return (
    <ScrollArea horizontal viewportRef={viewport} className={cn("min-w-0", BOARD_HEIGHT)}>
      <div className="flex h-full min-w-full gap-2 pb-3">
        {days.map((d) => (
          <WeekColumn key={d.day} {...d} today={data.today} onDay={onDay} />
        ))}
      </div>
    </ScrollArea>
  )
}

interface DayProps {
  day: string
  list: Delivery[]
  holiday: string | null
  today: string
  onDay: (day: string) => void
}

/** «Lun 14 · hoy»: el día corto con su nombre cercano. */
function dayLabel(day: string, today: string) {
  const near = dayName(day, today)
  const short = new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replaceAll(".", "")
    .replace(",", "")
  const cap = `${short.charAt(0).toUpperCase()}${short.slice(1)}`
  return { cap, near: near === "hoy" || near === "mañana" || near === "ayer" ? near : null }
}

/** La cabeza de un día: su nombre, cuántas, la barra de lo entregado y el feriado. */
function DayHead({ day, list, holiday, today, onDay }: DayProps) {
  const { cap, near } = dayLabel(day, today)
  const done = list.filter((d) => stepStage(d.step) === "done").length
  const n = list.length
  const isToday = day === today
  return (
    <button
      type="button"
      onClick={() => onDay(day)}
      aria-label={`Abrir el día ${cap}${near ? `, ${near}` : ""}: ${holiday ? `feriado, ${holiday}. ` : ""}${counted(n, "entrega", "entregas")}, ${counted(done, "entregada", "entregadas")}`}
      className={cn(
        "flex min-h-14 w-full flex-col items-start gap-1 px-3 py-3 text-left outline-none hover:bg-muted/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        isToday && "bg-primary-soft/60",
      )}
    >
      <span className="text-sm font-semibold">
        <span className={cn(isToday && "text-primary")}>{cap}</span>
        {near ? <span className="font-normal text-muted-foreground"> · {near}</span> : null}
      </span>
      {holiday ? (
        <Badge variant="warning" title={holiday}>
          Feriado
        </Badge>
      ) : null}
      <span className="text-sm text-muted-foreground">
        {n ? `${n} ${n === 1 ? "entrega" : "entregas"}` : "Sin entregas"}
      </span>
      {n ? (
        <span className="flex w-full items-center gap-2">
          <span aria-hidden className="h-1 flex-1 overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-success"
              style={{ width: `${(done / n) * 100}%` }}
            />
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {counted(done, "entregada", "entregadas")}
          </span>
        </span>
      ) : null}
    </button>
  )
}

/** Lo de un día: con pocas, sus tarjetas en orden; lleno, lo que te toca y las etapas plegables. */
function DayBody({ list }: Pick<DayProps, "list">) {
  const columns = stageColumns(list)
  // Una etapa abierta a la vez.
  const [openKey, setOpenKey] = useState<string | null>(null)
  if (!list.length) return null
  if (list.length <= 8) return <Cards deliveries={columns.flatMap((c) => c.deliveries)} drag />
  const [todo, ...rest] = columns
  return (
    <div className="flex flex-col gap-2">
      {todo?.deliveries.length ? (
        <section
          aria-label={`${todo.title}, ${todo.deliveries.length}`}
          className="flex flex-col gap-2"
        >
          <h3 className="px-1 pt-1 text-[12.5px] font-bold">
            {todo.title}{" "}
            <span className="font-medium text-muted-foreground">{todo.deliveries.length}</span>
          </h3>
          <Cards deliveries={todo.deliveries} drag />
        </section>
      ) : null}
      {rest.map((column) => (
        <StageFold
          key={column.key}
          column={column}
          open={openKey === column.key}
          onOpenChange={(next) => setOpenKey(next ? column.key : null)}
        />
      ))}
    </div>
  )
}

/** «› 13 Por empacar»: una etapa de hoy, plegada hasta que se toca. */
function StageFold({
  column,
  open,
  onOpenChange,
}: {
  column: StageColumn
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  if (!column.deliveries.length) return null
  return (
    <FoldSection
      open={open}
      onOpenChange={onOpenChange}
      count={column.deliveries.length}
      title={column.title}
      dot={STAGE_DOT[column.key] ?? "bg-muted-foreground"}
    >
      {column.key === "done" ? (
        <ul className="flex flex-col divide-y">
          {column.deliveries.map((d) => (
            <StopRow key={`${d.id}/${d.day}`} d={d} sub={whoOf(d)} dense />
          ))}
        </ul>
      ) : (
        <ul className="flex flex-col gap-2">
          {column.deliveries.map((d) => (
            <StopCard key={`${d.id}/${d.day}`} d={d} drag />
          ))}
        </ul>
      )}
    </FoldSection>
  )
}

/** Un día del calendario: su columna; sin entregas, angosta. Soltar aquí lo pasa a este día. */
function WeekColumn(props: DayProps) {
  const { day, list, holiday, today } = props
  const target = day < today ? null : { date: day }
  const drop = useScheduleDropTarget(target)
  const empty = list.length === 0
  const name = dayLabel(day, today).cap
  return (
    <section
      {...drop.props}
      aria-label={`${name}, ${list.length}`}
      className={cn(
        "relative flex h-full snap-start flex-col overflow-hidden rounded-2xl border bg-muted/30 transition-[background-color,outline-color,width] duration-150 motion-reduce:transition-none",
        empty
          ? cn("shrink-0", drop.active ? "w-[210px]" : "w-[84px]")
          : "min-w-[240px] flex-1 basis-0",
        day === today && "border-primary/50",
        holiday &&
          "bg-[repeating-linear-gradient(135deg,transparent_0_8px,var(--color-muted)_8px_10px)]",
        drop.active && "outline-2 outline-border outline-dashed",
        drop.over && "bg-primary-soft outline-primary outline-solid",
      )}
    >
      <div className="border-b">
        <DayHead {...props} />
      </div>
      {empty ? (
        drop.over && target ? (
          <DropHint target={target} name={name} inline />
        ) : null
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col">
          {drop.over && target ? <DropHint target={target} name={name} /> : null}
          <ScrollArea className="min-h-0 flex-1">
            <div className="p-2">
              <DayBody list={list} />
            </div>
          </ScrollArea>
        </div>
      )}
    </section>
  )
}

/**
 * En el celular: un día de la lista, todos abiertos (se pliegan tocando su cabeza), con «Abrir este día». Un día sin entregas es una línea punteada.
 */
function WeekDayItem(props: DayProps) {
  const { day, list, today, onDay } = props
  const [open, setOpen] = useState(true)
  const drop = useScheduleDropTarget(day < today ? null : { date: day })
  const { cap, near } = dayLabel(day, today)
  const done = list.filter((d) => stepStage(d.step) === "done").length
  if (!list.length)
    return (
      <div
        {...drop.props}
        className={cn(
          "flex min-h-12 items-center gap-2.5 rounded-2xl border border-dashed px-3.5 text-sm",
          props.holiday && "border-warning/60",
          drop.over && "bg-primary-soft",
        )}
      >
        <span className="font-semibold">{cap}</span>
        {near ? <span className="text-muted-foreground">· {near}</span> : null}
        {props.holiday ? (
          <Badge variant="warning" title={props.holiday}>
            Feriado
          </Badge>
        ) : null}
        <span className="ml-auto text-muted-foreground">Sin entregas</span>
      </div>
    )
  return (
    <Collapsible
      open={open}
      onOpenChange={setOpen}
      {...drop.props}
      className={cn(
        "flex flex-col overflow-hidden rounded-2xl border",
        day === today && "border-primary/50",
        drop.over && "bg-primary-soft",
      )}
    >
      <CollapsibleTrigger
        className={cn(
          "flex min-h-14 w-full items-center gap-3 px-3 py-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          day === today && "bg-primary-soft/60",
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="text-sm font-semibold">
            <span className={cn(day === today && "text-primary")}>{cap}</span>
            {near ? <span className="font-normal text-muted-foreground"> · {near}</span> : null}
            {props.holiday ? <span className="font-normal text-warning"> · Feriado</span> : null}
          </span>
          <span className="text-sm text-muted-foreground">
            {counted(list.length, "entrega", "entregas")} ·{" "}
            {counted(done, "entregada", "entregadas")}
          </span>
          <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-muted">
            <span
              className="block h-full rounded-full bg-success"
              style={{ width: `${(done / list.length) * 100}%` }}
            />
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "size-5 shrink-0 transition-transform motion-reduce:transition-none",
            open && "rotate-180",
          )}
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2 p-2">
        <DayBody list={list} />
        <Button variant="secondary" className="h-11 text-primary" onClick={() => onDay(day)}>
          Abrir este día
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}
