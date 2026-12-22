/**
 * La semana de la Agenda (ADR 0263): en computadora, un calendario con lo agendado y, en blanco, las
 * horas libres de quien presenta (se toca una y se agenda); en el celular, la tira de días, la lista
 * del día y sus horas libres. Las horas son las de Lima y las calcula el servidor.
 */
import { cn, Skeleton, useIsMobile } from "@shared/ui"
import { Plus } from "lucide-react"
import type * as React from "react"
import { ProductDot, ProductMark } from "../product"
import {
  type AgendaEvent,
  type AgendaPerson,
  dayOf,
  eventNeeds,
  firstName,
  timeOf,
  weekdayOf,
} from "./agenda-api"
import { addDays, cap, limaDay, limaInstant, limaTime, longDay, shortDay } from "./agenda-words"

const HOUR = 62
/** Lo que dura una presentación, en minutos: el alto de su cuadro. */
const LENGTH = 45
const minutesOf = (iso: string) => {
  const [h = 0, m = 0] = limaTime(iso).split(":").map(Number)
  return h * 60 + m
}

export interface WeekProps {
  monday: string
  /** El día abierto en el celular. */
  day: string
  onDay: (day: string) => void
  people: AgendaPerson[]
  events: AgendaEvent[]
  openId: string | null
  onOpen: (event: AgendaEvent) => void
  onSlot: (startsAt: string) => void
  /** Lo que va junto a una presentación de la lista del celular («Entrar a la sala»). */
  action: (event: AgendaEvent) => React.ReactNode
}

export function Week(props: WeekProps) {
  return useIsMobile() ? <DayList {...props} /> : <WeekGrid {...props} />
}

const freeOf = (people: AgendaPerson[], day: string) =>
  [...new Set(people.flatMap((person) => person.free.filter((iso) => dayOf(iso) === day)))].sort()

function WeekGrid({ monday, people, events, openId, onOpen, onSlot }: WeekProps) {
  const today = limaDay()
  const timed = events.filter((event) => event.startsAt)
  const onDay = (day: string) => timed.filter((event) => dayOf(event.startsAt as string) === day)
  // El fin de semana solo sale si tiene algo.
  const days = [0, 1, 2, 3, 4, 5, 6]
    .map((offset) => addDays(monday, offset))
    .filter((day, index) => index < 5 || onDay(day).length || freeOf(people, day).length)
  const starts = [
    ...timed.map((event) => minutesOf(event.startsAt as string)),
    ...people.flatMap((person) => person.free.map(minutesOf)),
  ]
  const from = Math.floor(Math.min(540, ...starts) / 60)
  const to = Math.ceil(Math.max(1080, ...starts.map((start) => start + LENGTH)) / 60)
  const top = (minutes: number) => (minutes / 60 - from) * HOUR
  const now = minutesOf(new Date().toISOString())
  return (
    <div className="overflow-x-auto rounded-2xl border bg-card">
      <div
        className="grid min-w-[640px]"
        style={{ gridTemplateColumns: `52px repeat(${days.length}, minmax(0, 1fr))` }}
      >
        <div />
        {days.map((day) => (
          <div
            key={day}
            className={cn(
              "border-b border-l px-2 py-2.5 text-center text-sm text-muted-foreground",
              day === today && "font-semibold text-foreground",
            )}
          >
            {cap(shortDay(day).split(" ").slice(0, 2).join(" "))}
          </div>
        ))}
        <div className="relative" style={{ height: (to - from) * HOUR }}>
          {Array.from({ length: to - from }, (_, index) => (
            <span
              key={from + index}
              className="absolute right-2 -translate-y-1/2 text-xs text-muted-foreground tabular-nums first:translate-y-0.5"
              style={{ top: index * HOUR }}
            >
              {from + index}:00
            </span>
          ))}
        </div>
        {days.map((day) => {
          const list = onDay(day)
          return (
            <div
              key={day}
              className="relative border-l bg-muted/40"
              style={{ height: (to - from) * HOUR }}
            >
              {Array.from({ length: to - from }, (_, index) => (
                <div
                  key={from + index}
                  className="absolute inset-x-0 border-t border-border/60"
                  style={{ top: index * HOUR }}
                />
              ))}
              {freeOf(people, day).map((iso) => (
                <button
                  key={iso}
                  type="button"
                  // Con teclado se agenda desde «Agendar presentación»: aquí serían decenas de paradas.
                  tabIndex={-1}
                  aria-label={`Agendar el ${longDay(day)} a las ${timeOf(iso)}`}
                  onClick={() => onSlot(iso)}
                  className="group absolute inset-x-0 flex h-[31px] items-start bg-card px-1.5 pt-0.5 text-xs"
                  style={{ top: top(minutesOf(iso)) }}
                >
                  <span className="flex items-center gap-1 rounded-full bg-secondary px-2 py-0.5 opacity-0 group-hover:opacity-100">
                    <Plus aria-hidden className="size-3" />
                    {timeOf(iso)}
                  </span>
                </button>
              ))}
              {day === today && now >= from * 60 && now <= to * 60 ? (
                <div
                  aria-hidden
                  className="absolute inset-x-0 z-10 border-t-2 border-foreground"
                  style={{ top: top(now) }}
                />
              ) : null}
              {list.map((event) => {
                const start = minutesOf(event.startsAt as string)
                const beside = list
                  .filter((other) => Math.abs(minutesOf(other.startsAt as string) - start) < LENGTH)
                  .sort((a, b) => a.id.localeCompare(b.id))
                const width = 100 / beside.length
                const needs = eventNeeds(event)
                return (
                  <button
                    key={event.id}
                    type="button"
                    aria-current={event.id === openId || undefined}
                    aria-label={[
                      `${longDay(day)}, ${timeOf(event.startsAt as string)}`,
                      event.client.name,
                      event.client.app,
                      event.presenter ? `presenta ${event.presenter.name}` : null,
                      needs ?? (event.status === "hecha" ? "hecha" : null),
                    ]
                      .filter(Boolean)
                      .join(", ")}
                    onClick={() => onOpen(event)}
                    className={cn(
                      "absolute z-[5] flex h-[46px] flex-col overflow-hidden rounded-lg border bg-card px-2 py-1 text-left text-xs outline-none hover:border-foreground focus-visible:ring-3 focus-visible:ring-ring/40",
                      event.status === "hecha" && "text-muted-foreground",
                      event.id === openId && "border-foreground ring-1 ring-foreground",
                    )}
                    style={{
                      top: top(start),
                      left: `calc(${beside.indexOf(event) * width}% + 2px)`,
                      width: `calc(${width}% - 4px)`,
                    }}
                  >
                    <span className="flex w-full items-center gap-1.5">
                      <ProductDot product={event.client.product} />
                      <span className="truncate font-semibold">{event.client.name}</span>
                    </span>
                    <span className={cn("w-full truncate", needs && "font-medium text-warning")}>
                      {needs ??
                        `${timeOf(event.startsAt as string)} · ${
                          event.status === "hecha"
                            ? "Hecha"
                            : firstName(event.presenter?.name) || "Sin quién presente"
                        }`}
                    </span>
                  </button>
                )
              })}
            </div>
          )
        })}
      </div>
    </div>
  )
}

function DayList({ monday, day, onDay, people, events, onOpen, onSlot, action }: WeekProps) {
  const list = events
    .filter((event) => event.startsAt && dayOf(event.startsAt) === day)
    .sort((a, b) => (a.startsAt as string).localeCompare(b.startsAt as string))
  const free = freeOf(people, day)
  return (
    <div className="flex flex-col gap-4">
      <div className="grid grid-cols-7 gap-1">
        {[0, 1, 2, 3, 4, 5, 6].map((offset) => {
          const each = addDays(monday, offset)
          const some = events.some((event) => event.startsAt && dayOf(event.startsAt) === each)
          return (
            <button
              key={each}
              type="button"
              aria-pressed={each === day}
              aria-label={`${longDay(each)}${some ? ", con presentaciones" : ""}`}
              onClick={() => onDay(each)}
              className="flex min-h-14 flex-col items-center justify-center gap-0.5 rounded-xl text-xs text-muted-foreground aria-pressed:bg-foreground aria-pressed:text-background"
            >
              {"DLMXJVS"[weekdayOf(each)]}
              <span className="text-base font-medium">{Number(each.slice(-2))}</span>
              <span
                aria-hidden
                className={cn("size-1 rounded-full bg-current", !some && "invisible")}
              />
            </button>
          )
        })}
      </div>
      <h2 className="text-base font-semibold">{cap(longDay(day))}</h2>
      {list.length ? (
        <ul className="divide-y rounded-2xl border bg-card">
          {list.map((event) => (
            <EventRow key={event.id} event={event} onOpen={onOpen} action={action(event)} />
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Sin presentaciones este día.</p>
      )}
      {free.length ? (
        <section aria-label="Horas libres" className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold">Horas libres</h3>
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
            {free.map((iso) => (
              <button
                key={iso}
                type="button"
                aria-label={`Agendar a las ${timeOf(iso)}`}
                onClick={() => onSlot(iso)}
                className="min-h-11 shrink-0 rounded-full border bg-card px-4 text-sm tabular-nums"
              >
                {timeOf(iso)}
              </button>
            ))}
          </div>
        </section>
      ) : null}
    </div>
  )
}

/** Una presentación en una lista: la misma fila en la Agenda del celular, en Hoy y en Kairós. */
export function EventRow({
  event,
  onOpen,
  action,
  when,
}: {
  event: AgendaEvent
  onOpen: (event: AgendaEvent) => void
  action?: React.ReactNode
  /** El día, donde la lista mezcla varios («hoy», «mañana»). */
  when?: string
}) {
  const needs = eventNeeds(event)
  return (
    <li className="flex items-center gap-3 px-3.5 py-3">
      <span className="w-14 shrink-0 text-sm font-medium tabular-nums">
        {event.startsAt ? timeOf(event.startsAt) : "Sin hora"}
        {when ? <span className="block text-xs font-normal text-muted-foreground">{when}</span> : null}
      </span>
      <button
        type="button"
        onClick={() => onOpen(event)}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left outline-none focus-visible:underline"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="max-w-full truncate font-semibold">{event.client.name}</span>
          <ProductMark product={event.client.product} />
        </span>
        <span className={cn("text-sm text-muted-foreground", needs && "text-warning")}>
          {needs ??
            (event.status === "hecha" ? "Hecha" : `Presenta ${firstName(event.presenter?.name)}`)}
        </span>
      </button>
      {action}
    </li>
  )
}

export function WeekSkeleton() {
  return <Skeleton className="h-[560px] w-full rounded-2xl" />
}

/** La hora escrita a mano, como instante de Lima. */
export const slotAt = (day: string, time: string) => limaInstant(day, time)
