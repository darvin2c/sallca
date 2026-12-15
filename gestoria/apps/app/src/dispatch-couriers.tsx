import {
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@shared/ui"
import { PersonAvatar, type ScheduleDropTarget } from "@shared/ui-patterns"
import { ChevronRight, MoreHorizontal, Package } from "lucide-react"
import { type ReactNode, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { ReceiveCashDrawer } from "./cash"
import { NothingHere, StopCard, StopRow } from "./dispatch-card"
import { BoardColumn, ColumnsFrame } from "./dispatch-columns"
import type { CashBox } from "./lib/cash"
import { whatsappLink } from "./lib/customers"
import {
  type BoardCourier,
  type CourierColumn,
  courierBoard,
  type Delivery,
  type DispatchBoard,
  stepStage,
} from "./lib/dispatch"
import { dayName } from "./lib/orders"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { NoShowInline } from "./order/not-coming"
import { useStoreContext } from "./stores"

/**
 * «Repartidores» (prototipo r5 de Despachos): una columna de ancho fijo por persona, con «Sin
 * repartidor» primero. Arriba, quién es, dónde va ahora (de su app: «Va donde Rocío Vega» o «Sin
 * ubicación desde las 10:40 · Escribirle») y cuánto lleva entregado; abajo sus paradas en el orden
 * de su ruta, con lo entregado plegado. Quien está libre ese día es una nota angosta. Soltar una
 * entrega en otra persona abre «Pasar a…» ya lleno: no mueve nada.
 */

/** Hace cuánto se le vio, en la hora de la tienda. */
function clock(timeZone: string) {
  return (at: string) =>
    new Intl.DateTimeFormat("es-PE", { timeZone, hour: "numeric", minute: "2-digit" }).format(
      new Date(at),
    )
}

/** Sin noticias de su app por más de 3 minutos: se dice. */
const STALE_MS = 180_000

export interface LiveState {
  /** «Va donde Rocío Vega», «Todavía no sale», «Ya entregó todo» o «6 entregas». */
  main: string
  /** «Sin ubicación desde las 10:40» (ámbar) o «Se le vio hace 2 min» (verde). */
  signal: { text: string; tone: "warning" | "success" } | null
  /** Su WhatsApp, para «Escribirle» cuando no se sabe de él. */
  write: string | null
}

/**
 * Lo que se sabe de un repartidor ahora: de su app (`couriers-live`) solo hoy, que es cuando la
 * comparte; otro día, lo que lleva.
 */
export function liveStateOf(
  column: Pick<CourierColumn, "deliveries" | "done">,
  row: LiveCourier | undefined,
  today: boolean,
  timeZone: string,
  country: string | null,
  now = Date.now(),
): LiveState {
  const n = column.deliveries.length
  const pending = n - column.done
  const time = clock(timeZone)
  if (!today) return { main: n === 1 ? "1 entrega" : `${n} entregas`, signal: null, write: null }
  if (!row)
    return {
      main: n === 0 ? "Sin entregas" : pending === 0 ? "Ya entregó todo" : "Todavía no sale",
      signal: null,
      write: null,
    }
  const write = row.phone ? whatsappLink([row.phone], country) : null
  const main = row.stops[0] ? `Va donde ${row.stops[0].name}` : "En la calle"
  if (row.pausedAt)
    return {
      main,
      signal: { text: `En pausa desde las ${time(row.pausedAt)}`, tone: "warning" },
      write,
    }
  if (!row.recordedAt)
    return { main, signal: { text: "No comparte su ubicación", tone: "warning" }, write }
  const ago = now - Date.parse(row.recordedAt)
  if (ago > STALE_MS)
    return {
      main,
      signal: { text: `Sin ubicación desde las ${time(row.recordedAt)}`, tone: "warning" },
      write,
    }
  const min = Math.max(0, Math.round(ago / 60_000))
  return {
    main,
    signal: {
      text: min < 1 ? "Se le vio hace un momento" : `Se le vio hace ${min} min`,
      tone: "success",
    },
    write: null,
  }
}

/** «6/12» con su barra: cuánto lleva entregado de lo suyo. */
export function DoneBar({ done, total }: { done: number; total: number }) {
  return (
    <span className="flex w-16 shrink-0 flex-col items-end gap-1">
      <span className="text-sm font-semibold tabular-nums" aria-hidden>
        {done}/{total}
      </span>
      <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full bg-success"
          style={{ width: `${total ? (done / total) * 100 : 0}%` }}
        />
      </span>
      <span className="sr-only">
        {done} de {total} {total === 1 ? "entregada" : "entregadas"}
      </span>
    </span>
  )
}

/** La línea de señal con «Escribirle» si no se sabe de él. */
export function SignalLine({ state }: { state: LiveState }) {
  if (!state.signal) return null
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-xs",
        state.signal.tone === "warning" ? "text-warning" : "text-success",
      )}
    >
      {state.signal.tone === "success" ? (
        <span aria-hidden className="size-1.5 rounded-full bg-success" />
      ) : null}
      <span>
        {state.signal.text}
        {state.write ? (
          <>
            {" · "}
            <a
              href={state.write}
              target="_blank"
              rel="noreferrer"
              className="font-medium underline underline-offset-2"
            >
              Escribirle
            </a>
          </>
        ) : null}
      </span>
    </p>
  )
}

/** «1 vuelve a la tienda»: lo que trae de vuelta. */
export const backCount = (list: Delivery[]) => list.filter((d) => d.step === "returning").length

export function CouriersBoard({
  data,
  day,
  live,
  wide,
}: {
  data: DispatchBoard
  day: string
  live: LiveCourier[]
  wide: boolean
}) {
  const drawer = useOrderDrawer()
  const today = day === data.today
  // «Kevin no viene hoy»: la propuesta se abre sobre su columna; si ya se anotó, el cajón de siempre
  // para verlo o deshacerlo.
  const [noShowFor, setNoShowFor] = useState<string | null>(null)
  const board = courierBoard(data.deliveries, data.couriers, day)
  const past = day < data.today
  const drop = (resourceId: string | null) => (past ? null : { date: day, resourceId })
  const { none } = board
  const notNeeded = none.pickup.length + none.agency.length
  const agencies = [...new Set(none.agency.map((d) => d.agency).filter(Boolean))]
  const labels = [
    "Sin repartidor",
    ...board.columns.map((c) => c.courier.name),
    ...board.free.map((c) => c.name),
    ...board.away.map((c) => c.name),
  ]
  return (
    <ColumnsFrame wide={wide} labels={labels}>
      <BoardColumn
        title="Sin repartidor"
        fill={wide}
        drop={drop(null)}
        className="w-[18rem]"
        head={
          <div className="flex items-start gap-2.5">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted">
              <Package aria-hidden className="size-4 text-muted-foreground" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="text-sm font-semibold">Sin repartidor</span>
              <span className="text-xs text-muted-foreground">
                {notNeeded
                  ? `${notNeeded} no lo necesitan`
                  : "Suelta aquí para quitarle el repartidor"}
              </span>
            </span>
            <span className="text-sm font-semibold tabular-nums">{none.count}</span>
          </div>
        }
        below={
          none.home.length ? (
            <p className="text-xs text-warning">{none.home.length} a domicilio sin asignar</p>
          ) : null
        }
      >
        {none.count === 0 ? <NothingHere>Todo tiene quién lo lleve.</NothingHere> : null}
        <Group title="A domicilio" list={none.home} />
        <Group title="La recogen en la tienda" list={none.pickup} />
        <Group
          title="Por agencia"
          extra={agencies.length ? agencies.join(" y ") : undefined}
          list={none.agency}
        />
      </BoardColumn>
      {board.columns.map((column) => (
        <CourierLine
          key={column.courier.id}
          column={column}
          row={today ? live.find((r) => r.id === column.courier.id) : undefined}
          today={today}
          wide={wide}
          drop={drop(column.courier.id)}
          close={today ? data.toReceive?.find((g) => g.courierId === column.courier.id) : null}
          day={day}
          onNoShow={() =>
            column.absent ? drawer.noShow(column.courier.id) : setNoShowFor(column.courier.id)
          }
          noShow={
            today && noShowFor === column.courier.id ? (
              <NoShowInline courierId={column.courier.id} onClose={() => setNoShowFor(null)} />
            ) : null
          }
        />
      ))}
      {board.free.map((c) => (
        <BoardColumn
          key={c.id}
          title={c.name}
          fill={wide}
          drop={drop(c.id)}
          className="w-36"
          head={
            <div className="flex flex-col gap-1.5">
              <PersonAvatar name={c.name} className="size-8" />
              <span className="text-sm font-semibold">{c.name}</span>
            </div>
          }
        >
          <p className="px-1 text-xs text-muted-foreground">
            {today ? "Está libre todo el día." : `Está libre ${dayName(day, data.today)}.`}
            {past ? null : " Suelta aquí una entrega para pasársela."}
          </p>
        </BoardColumn>
      ))}
      {board.away.map((c) => (
        <BoardColumn
          key={c.id}
          title={c.name}
          fill={wide}
          className="w-36"
          head={
            <div className="flex flex-col gap-1.5">
              <PersonAvatar name={c.name} className="size-8" />
              <span className="text-sm font-semibold">{c.name}</span>
            </div>
          }
        >
          <p className="px-1 text-xs text-muted-foreground">No viene {dayName(day, data.today)}.</p>
          {today ? (
            <Button
              variant="link"
              className="h-11 justify-start px-1"
              onClick={() => drawer.noShow(c.id)}
            >
              Ver o deshacer
            </Button>
          ) : null}
        </BoardColumn>
      ))}
    </ColumnsFrame>
  )
}

/** Un grupo de «Sin repartidor»: «A domicilio 1», «Por agencia 1 · Olva y Shalom». */
function Group({ title, extra, list }: { title: string; extra?: string; list: Delivery[] }) {
  if (!list.length) return null
  return (
    <div className="flex flex-col gap-2">
      <h3 className="px-1 pt-1 text-xs font-semibold">
        {title} <span className="font-normal text-muted-foreground">{list.length}</span>
        {extra ? <span className="font-normal text-muted-foreground"> · {extra}</span> : null}
      </h3>
      <ul className="flex flex-col gap-2">
        {list.map((d) => (
          <StopCard key={`${d.id}/${d.day}`} d={d} drag />
        ))}
      </ul>
    </div>
  )
}

/** La columna de un repartidor: su cabeza en vivo, lo entregado plegado y sus paradas. */
function CourierLine({
  column,
  row,
  today,
  wide,
  drop,
  close,
  day,
  onNoShow,
  noShow,
}: {
  column: CourierColumn
  row: LiveCourier | undefined
  today: boolean
  wide: boolean
  drop: ScheduleDropTarget | null
  close: CashBox["toReceive"][number] | null | undefined
  day: string
  onNoShow: () => void
  /** La propuesta de «no viene hoy», arriba de sus paradas mientras se decide. */
  noShow: ReactNode
}) {
  const { store } = useStoreContext()
  const c = column.courier
  const state = liveStateOf(column, row, today, store.timeZone, store.country)
  const back = backCount(column.deliveries)
  // La parada es su lugar en la ruta (el orden del servidor); lo entregado sin nada que hacer se
  // pliega arriba.
  const stops = column.deliveries.map((d, i) => ({ d, stop: i + 1 }))
  const folded = stops.filter(({ d }) => stepStage(d.step) === "done" && !d.toDo)
  const shown = stops.filter(({ d }) => !(stepStage(d.step) === "done" && !d.toDo))
  const [open, setOpen] = useState(false)
  return (
    <BoardColumn
      title={c.name}
      fill={wide}
      drop={drop}
      className="w-[18rem]"
      head={
        <div className="flex items-start gap-2.5">
          <PersonAvatar
            name={c.name}
            className={cn(
              "size-9 shrink-0",
              state.signal?.tone === "success" && "ring-2 ring-success",
              state.signal?.tone === "warning" && "ring-2 ring-warning",
            )}
          />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-sm font-semibold">{c.name}</span>
            <span className="truncate text-xs text-muted-foreground">{state.main}</span>
          </span>
          <DoneBar done={column.done} total={column.deliveries.length} />
          {today ? <CourierMenu courier={c} absent={column.absent} onNoShow={onNoShow} /> : null}
        </div>
      }
      below={
        <>
          {column.absent ? (
            <p className="text-xs text-warning">No viene {today ? "hoy" : "ese día"}.</p>
          ) : null}
          <SignalLine state={state} />
          {back ? (
            <p className="text-xs text-destructive">
              {back} {back === 1 ? "vuelve" : "vuelven"} a la tienda
            </p>
          ) : null}
        </>
      }
    >
      {noShow}
      {folded.length ? (
        <Collapsible open={open} onOpenChange={setOpen}>
          <CollapsibleTrigger className="flex min-h-11 w-full items-center gap-2 rounded-lg px-1 text-sm outline-none hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight
              aria-hidden
              className={cn(
                "size-4 transition-transform motion-reduce:transition-none",
                open && "rotate-90",
              )}
            />
            <span aria-hidden className="size-2 rounded-sm bg-success" />
            {folded.length} {folded.length === 1 ? "entregada" : "entregadas"}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="flex flex-col divide-y">
              {folded.map(({ d, stop }) => (
                <StopRow key={`${d.id}/${d.day}`} d={d} sub={`Parada ${stop}`} dense />
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      ) : null}
      {shown.length ? (
        <ul className="flex flex-col gap-2">
          {shown.map(({ d, stop }) => (
            <StopCard
              key={`${d.id}/${d.day}`}
              d={d}
              drag
              context={`Parada ${stop} · ${d.slot?.label ?? "sin franja"}`}
            />
          ))}
        </ul>
      ) : (
        <NothingHere>Ya entregó todo lo suyo.</NothingHere>
      )}
      <CourierMoney doorCents={c.doorCents} close={close} day={day} />
    </BoardColumn>
  )
}

/** El ⋯ de un repartidor hoy: «Kevin no viene hoy» o, si ya se dijo, verlo o deshacerlo. */
function CourierMenu({
  courier,
  absent,
  onNoShow,
}: {
  courier: BoardCourier
  absent: boolean
  onNoShow: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="-mt-1 -mr-1 size-9 shrink-0 touch:size-11"
            aria-label={`Más sobre ${courier.name}`}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem className="min-h-11" onClick={onNoShow}>
          {absent
            ? `${courier.name}: ver o deshacer «No viene hoy»`
            : `${courier.name} no viene hoy`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * Lo que cobra un repartidor ese día (del servidor): «Cobra en la puerta» y, para quien ve Caja, lo
 * que ya cobró y «Recibí S/ … de Jhon»: el mismo cajón y la misma cifra de Caja.
 */
function CourierMoney({
  doorCents,
  close,
  day,
}: {
  doorCents: number
  close?: CashBox["toReceive"][number] | null
  day: string
}) {
  const { store } = useStoreContext()
  const [receiving, setReceiving] = useState(false)
  const m = (cents: number) => money(cents, store.currency)
  const rows: { label: string; value: string }[] = []
  if (doorCents > 0) rows.push({ label: "Cobra en la puerta", value: m(doorCents) })
  if (close && close.cents > 0) rows.push({ label: "Ya cobró en efectivo", value: m(close.cents) })
  if (close && (close.posCents > 0 || close.walletCents > 0))
    rows.push({
      label: "Con POS · con billetera",
      value: `${m(close.posCents)} · ${m(close.walletCents)}`,
    })
  const receive = close && (close.payments.length > 0 || close.returning.length > 0)
  if (rows.length === 0 && !receive) return null
  let action: ReactNode = null
  if (receive)
    action = (
      <>
        <Button variant="secondary" className="h-11" onClick={() => setReceiving(true)}>
          {close.payments.length
            ? `Recibí ${m(close.cents)} de ${close.name ?? "la tienda"}`
            : `Recibir lo que trae ${close.name ?? ""}`.trim()}
        </Button>
        {receiving ? (
          <ReceiveCashDrawer group={close} day={day} onClose={() => setReceiving(false)} />
        ) : null}
      </>
    )
  return (
    <div className="mt-1 flex flex-col gap-2 rounded-xl bg-muted/70 px-3 py-2 text-sm">
      {rows.length ? (
        <dl className="flex flex-col gap-1">
          {rows.map((row) => (
            <div key={row.label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-semibold tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {action}
    </div>
  )
}
