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
import { useState } from "react"
import { NothingHere, StopCard, StopRow, whoOf } from "./dispatch-card"
import { BOARD_HEIGHT } from "./dispatch-columns"
import { Cards, Elsewhere } from "./dispatch-stages"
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
 * «Semana» (prototipo r5 de Despachos): un calendario de siete columnas. Hoy va resaltado con su
 * cifra y su barra; en hoy van primero «Te toca en entregas» y después las demás etapas, plegables.
 * Los días sin entregas son angostos y el feriado lo dice. Tocar la cabeza de un día abre ese día.
 * Soltar una entrega en otro día abre su cajón con «Pasar a…» ya lleno: no mueve nada. En el
 * celular, la semana es una lista por día.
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
    <ScrollArea horizontal className={cn("min-w-0", BOARD_HEIGHT)}>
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

/** Lo de un día: en hoy, lo que te toca y las etapas plegables; otro día, sus tarjetas en orden. */
function DayBody({ day, list, today }: Pick<DayProps, "day" | "list" | "today">) {
  const columns = stageColumns(list)
  // Una etapa abierta a la vez.
  const [openKey, setOpenKey] = useState<string | null>(null)
  if (!list.length) return null
  if (day !== today) return <Cards deliveries={columns.flatMap((c) => c.deliveries)} drag />
  const [todo, ...rest] = columns
  return (
    <div className="flex flex-col gap-2">
      {todo?.deliveries.length ? (
        <section
          aria-label={`${todo.title}, ${todo.deliveries.length}`}
          className="flex flex-col gap-2"
        >
          <h3 className="px-1 text-sm font-semibold">
            {todo.title}{" "}
            <span className="font-normal text-muted-foreground">{todo.deliveries.length}</span>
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
    <Collapsible open={open} onOpenChange={onOpenChange} className="flex flex-col gap-2">
      <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 rounded-lg border bg-card px-3 text-left text-sm outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring">
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 shrink-0 transition-transform motion-reduce:transition-none",
            !open && "-rotate-90",
          )}
        />
        <b className="font-semibold tabular-nums">{column.deliveries.length}</b>
        {column.title}
      </CollapsibleTrigger>
      <CollapsibleContent className="flex flex-col gap-2">
        <Elsewhere column={column} />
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
      </CollapsibleContent>
    </Collapsible>
  )
}

/** Un día del calendario: su columna; sin entregas, angosta. Soltar aquí lo pasa a este día. */
function WeekColumn(props: DayProps) {
  const { day, list, holiday, today } = props
  const drop = useScheduleDropTarget(day < today ? null : { date: day })
  const empty = list.length === 0
  return (
    <section
      {...drop.props}
      aria-label={`${dayLabel(day, today).cap}, ${list.length}`}
      className={cn(
        "flex h-full flex-col overflow-hidden rounded-2xl border bg-muted/30 transition-[background-color,outline-color] duration-150 motion-reduce:transition-none",
        empty ? "w-[110px] shrink-0" : "min-w-52 flex-1 basis-0",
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
      {empty ? null : (
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            <DayBody day={day} list={list} today={today} />
          </div>
        </ScrollArea>
      )}
    </section>
  )
}

/** En el celular: un día de la lista; hoy abierto, los demás plegados, con «Ver este día». */
function WeekDayItem(props: DayProps) {
  const { day, list, today, onDay } = props
  const [open, setOpen] = useState(day === today)
  const drop = useScheduleDropTarget(day < today ? null : { date: day })
  const { cap, near } = dayLabel(day, today)
  const done = list.filter((d) => stepStage(d.step) === "done").length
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
            {list.length
              ? `${counted(list.length, "entrega", "entregas")} · ${counted(done, "entregada", "entregadas")}`
              : "Sin entregas"}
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
        {list.length ? (
          <DayBody day={day} list={list} today={today} />
        ) : (
          <NothingHere>Sin entregas este día.</NothingHere>
        )}
        <Button variant="outline" className="h-11" onClick={() => onDay(day)}>
          Ver este día
        </Button>
      </CollapsibleContent>
    </Collapsible>
  )
}
