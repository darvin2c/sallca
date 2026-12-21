import { Button } from "@shared/ui"
import {
  addDays,
  DatePickerButton,
  ErrorState,
  formatDateLong,
  hourLabel,
  LoadingState,
  minutesToInstant,
  PageNotice,
  SCHEDULE_SMALL_QUERY,
  type ScheduleAgendaItem,
  ScheduleAgendaList,
  type ScheduleAvailability,
  type ScheduleBlocked,
  type ScheduleColumn,
  ScheduleDayHeader,
  ScheduleDayStrip,
  ScheduleGrid,
  type ScheduleLane,
  ScheduleResourceChips,
  ScheduleToolbar,
  scheduleToneAt,
  useMediaQuery,
  useScheduleNow,
  zonedDateOf,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { CalendarClock, ChevronDown, Lock, Plus } from "lucide-react"
import { useMemo, useState } from "react"
import { useAppointmentActions } from "./agenda-actions"
import { BlockDrawer } from "./agenda-block"
import { BookDrawer } from "./agenda-book"
import { AppointmentDrawer, appointmentMenu, useRunServiceTask } from "./agenda-detail"
import { APPOINTMENT_WORDS } from "./lib/action-words"
import {
  type AgendaSearch,
  type AgendaView,
  closedReason,
  countsByDay,
  entryOf,
  weekOf,
  workRangesOn,
} from "./lib/agenda"
import { api } from "./lib/api"
import { AGENDA_KEY, type Agenda } from "./lib/appointments"
import { fillHeight } from "./lib/fill-height"
import { serviceTaskOf } from "./lib/my-turn"
import { storeToday } from "./lib/orders"
import { money } from "./lib/store"
import { StoreHeader, useStoreContext } from "./stores"

const VIEWS = [
  { id: "day", label: "Día" },
  { id: "week", label: "Semana" },
  { id: "list", label: "Lista" },
] as const

const BOARD =
  "flex min-h-[26rem] min-w-0 flex-col h-[calc(100svh-var(--fill-top,11.75rem)-1.5rem-var(--bottom-nav-h,0px))]"

/** «21 – 27 de diciembre» o «28 dic – 3 ene»: la semana, para la barra. */
function weekRangeLabel(dates: string[]): string {
  const first = dates[0] ?? ""
  const last = dates.at(-1) ?? first
  return `Semana del ${formatDateLong(first)} al ${formatDateLong(last)}`
}

/**
 * La Agenda de una tienda de servicios: las citas de cada persona que atiende, en Día, Semana y Lista
 * (`@shared/ui-patterns/schedule`). Arrastrar una cita nunca la mueve: abre «Cambiar la hora» ya
 * lleno, y se confirma ahí. Lo que la tienda atiende (su horario, sus feriados, sus bloqueos) lo
 * dice el servidor con `GET agenda`; aquí solo se dibuja.
 */
export function AgendaPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const search = useSearch({ strict: false }) as AgendaSearch
  const today = storeToday(store.timeZone)
  const day = search.day ?? today
  const view: AgendaView = search.view ?? "day"
  const small = useMediaQuery(SCHEDULE_SMALL_QUERY)
  const nowIso = useScheduleNow()
  const now = useMemo(() => new Date(nowIso), [nowIso])
  const week = useMemo(() => weekOf(day), [day])
  const monday = week[0] ?? day
  const canBlock = store.permissions.includes("settings")

  const setSearch = (patch: Partial<AgendaSearch>) =>
    void navigate({
      to: ".",
      search: (previous: Record<string, unknown>) =>
        ({ ...previous, ...patch }) as Record<string, unknown>,
      replace: true,
    } as Parameters<typeof navigate>[0])
  const goTo = (next: string) => setSearch({ day: next === today ? undefined : next })

  const query = useQuery({
    queryKey: [...AGENDA_KEY(store.id), "week", monday],
    queryFn: () => api<Agenda>(`/api/stores/${store.id}/agenda?day=${monday}&view=week`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
  const data = query.data
  const timeZone = data?.timeZone ?? store.timeZone

  const [booking, setBooking] = useState<{
    startsAt?: string
    staffUserId?: string
  } | null>(null)
  const [blocking, setBlocking] = useState(false)
  const actions = useAppointmentActions()
  const runTask = useRunServiceTask(actions)

  // Quién atiende, con su color: el mismo en todas las vistas.
  const people: ScheduleColumn[] = useMemo(
    () =>
      (data?.staff ?? []).map((p, index) => ({
        id: p.userId,
        label: p.name,
        tone: scheduleToneAt(index),
      })),
    [data],
  )
  // La semana se mira de a una persona (la elegida o la primera); Día y Lista, de todas o de una.
  const chosen = search.staff && people.some((p) => p.id === search.staff) ? search.staff : null
  const weekPerson = chosen ?? people[0]?.id ?? null
  const shown =
    view === "week"
      ? people.filter((p) => p.id === weekPerson)
      : chosen
        ? people.filter((p) => p.id === chosen)
        : people

  const appointments = useMemo(
    () =>
      (data?.appointments ?? []).filter(
        (a) =>
          !chosen || a.staffUserId === chosen || (view === "week" && a.staffUserId === weekPerson),
      ),
    [data, chosen, view, weekPerson],
  )
  const byId = useMemo(() => new Map(appointments.map((a) => [a.id, a])), [appointments])
  const counts = useMemo(() => countsByDay(appointments, timeZone), [appointments, timeZone])

  const availability: ScheduleAvailability[] = useMemo(() => {
    if (!data) return []
    const days = view === "week" ? week : [day]
    return shown.flatMap((person) =>
      days.flatMap((date) =>
        workRangesOn(date, data, data.staff.find((p) => p.userId === person.id)?.workHours).map(
          (r) => ({
            columnId: person.id,
            start: minutesToInstant(date, r.from, timeZone),
            end: minutesToInstant(date, r.to, timeZone),
          }),
        ),
      ),
    )
  }, [data, shown, view, week, day, timeZone])

  const blocked: ScheduleBlocked[] = useMemo(
    () =>
      (data?.blocks ?? []).flatMap((b) =>
        shown
          .filter((p) => !b.staffUserId || b.staffUserId === p.id)
          .map((p) => ({
            id: `${b.id}:${p.id}`,
            columnId: p.id,
            start: b.startsAt,
            end: b.endsAt,
            label: b.reason ?? "Bloqueado",
          })),
      ),
    [data, shown],
  )

  const lanes: ScheduleLane[] = useMemo(() => {
    if (!data) return []
    if (view === "week")
      return week.map((date) => ({
        id: date,
        columnId: weekPerson ?? "",
        date,
        label: formatDateLong(date).split(" ").slice(0, 2).join(" "),
        kind: "day" as const,
        ...(closedReason(date, data) ? { summary: closedReason(date, data) ?? undefined } : {}),
        ...(workRangesOn(date, data, data.staff.find((p) => p.userId === weekPerson)?.workHours)[0]
          ? {
              detail: (() => {
                const r = workRangesOn(
                  date,
                  data,
                  data.staff.find((p) => p.userId === weekPerson)?.workHours,
                )
                return `${hourLabel(r[0]!.from)}–${hourLabel(r.at(-1)!.to)}`
              })(),
            }
          : {}),
      }))
    const reason = closedReason(day, data)
    return shown.map((person) => {
      const ranges = workRangesOn(
        day,
        data,
        data.staff.find((p) => p.userId === person.id)?.workHours,
      )
      const n = appointments.filter(
        (a) =>
          a.staffUserId === person.id &&
          a.state !== "cancelled" &&
          zonedDateOf(a.startsAt, timeZone) === day,
      ).length
      return {
        id: person.id,
        columnId: person.id,
        date: day,
        label: person.label,
        kind: "resource" as const,
        tone: person.tone,
        detail:
          reason ??
          (ranges[0]
            ? `${hourLabel(ranges[0].from)}–${hourLabel(ranges.at(-1)!.to)}`
            : "No atiende"),
        summary: `${n} ${n === 1 ? "cita" : "citas"}`,
      }
    })
  }, [data, view, week, weekPerson, day, shown, appointments, timeZone])

  const entries = useMemo(
    () => appointments.filter((a) => a.state !== "cancelled").map((a) => entryOf(a, timeZone)),
    [appointments, timeZone],
  )

  const openAppointment = (id: string | undefined) => setSearch({ appointment: id })
  const moveFromDrag = (id: string, startsAt: string, staffUserId: string) => {
    const appointment = byId.get(id)
    // Nunca se mueve al soltar: se abre «Cambiar la hora» con la hora y la persona ya puestas.
    if (appointment)
      actions.open("move", appointment, {
        startsAt,
        ...(staffUserId !== appointment.staffUserId ? { staffUserId } : {}),
      })
  }

  const dayAppointments = appointments.filter(
    (a) => zonedDateOf(a.startsAt, timeZone) === day && a.state !== "cancelled",
  )
  const rangeLabel = view === "week" || view === "list" ? weekRangeLabel(week) : formatDateLong(day)
  const step = view === "day" ? 1 : 7
  const closedToday = data && view === "day" ? closedReason(day, data) : null

  const listDays = week
    .map((date) => ({
      date,
      items: appointments
        .filter((a) => zonedDateOf(a.startsAt, timeZone) === date)
        .map(
          (a): ScheduleAgendaItem => ({
            entry: entryOf(a, timeZone),
            resourceLabel: a.staffName,
            resourceTone: people.find((p) => p.id === a.staffUserId)?.tone,
          }),
        ),
    }))
    .filter((d) => d.items.length > 0)

  const content = (() => {
    if (query.isPending) return <LoadingState message="Cargando la agenda…" />
    if (query.isError && !data)
      return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
    if (!data) return null
    if (people.length === 0)
      return (
        <PageNotice tone="aviso" label="Aviso">
          Nadie atiende todavía: marca en Ajustes → Tu equipo quién atiende para ver su agenda.
        </PageNotice>
      )
    if (view === "list")
      return (
        <div className="min-h-0 flex-1 overflow-y-auto">
          {listDays.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">
              No hay citas esta semana.
            </p>
          ) : (
            <div className="flex flex-col gap-3 pr-1">
              {listDays.map((d) => (
                <section key={d.date} className="flex flex-col gap-2">
                  <ScheduleDayHeader
                    date={d.date}
                    today={today}
                    summary={`${d.items.length} ${d.items.length === 1 ? "cita" : "citas"}`}
                  />
                  <ScheduleAgendaList
                    items={d.items}
                    timeZone={timeZone}
                    now={d.date === today ? nowIso : undefined}
                    onOpen={(entry) => openAppointment(entry.id)}
                    primaryAction={({ entry }) => {
                      const a = byId.get(entry.id)
                      if (!a) return null
                      const task = serviceTaskOf(
                        a,
                        (c) => money(c, a.currency),
                        now,
                        timeZone,
                        store.permissions.includes("payments.confirm"),
                      )
                      if (!task) return null
                      return {
                        label:
                          task.action === "confirm"
                            ? task.button
                            : task.action === "move"
                              ? APPOINTMENT_WORDS.move.name
                              : task.action === "arrived"
                                ? APPOINTMENT_WORDS.arrived.name
                                : APPOINTMENT_WORDS.attended.name,
                        onSelect: () => runTask(task.action, a),
                      }
                    }}
                    menuItems={({ entry }) => {
                      const a = byId.get(entry.id)
                      return a ? appointmentMenu(a, actions, now) : []
                    }}
                  />
                </section>
              ))}
            </div>
          )}
        </div>
      )
    return (
      <ScheduleGrid
        className="min-h-0 flex-1"
        label={view === "week" ? weekRangeLabel(week) : `Agenda del ${formatDateLong(day)}`}
        lanes={lanes}
        timeZone={timeZone}
        entries={entries}
        availability={availability}
        blocked={blocked}
        hourHeight={small ? 88 : view === "week" ? 96 : 72}
        minLaneWidth={view === "week" ? 132 : 168}
        now={nowIso}
        selectedEntryId={search.appointment}
        onEntryClick={(entry) => openAppointment(entry.id)}
        onEntryMove={(entry, move) => moveFromDrag(entry.id, move.start, move.columnId)}
        onCreate={(t) => setBooking({ startsAt: t.start, staffUserId: t.columnId })}
        onCreateException={(t) => setBooking({ startsAt: t.start, staffUserId: t.columnId })}
        emptyLabel="Nadie atiende este día."
      />
    )
  })()

  const book = <Plus aria-hidden />
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <StoreHeader
        title="Agenda"
        primary={{
          label: APPOINTMENT_WORDS.book.name,
          icon: book,
          onClick: () => setBooking({}),
        }}
        secondary={{
          label: "Horarios",
          icon: <CalendarClock aria-hidden />,
          onClick: () =>
            void navigate({
              to: "/s/$id/settings/schedule",
              params: { id: store.id },
            } as unknown as Parameters<typeof navigate>[0]),
        }}
        menu={
          canBlock
            ? [
                {
                  label: APPOINTMENT_WORDS.block.name,
                  icon: <Lock aria-hidden />,
                  onSelect: () => setBlocking(true),
                },
              ]
            : []
        }
      />
      <ScheduleToolbar
        rangeLabel={rangeLabel}
        rangeControl={
          <DatePickerButton
            value={day}
            onChange={goTo}
            variant="ghost"
            aria-label={`${rangeLabel}. Ir a otra fecha`}
            className="h-9 min-w-0 gap-1 px-1 text-base font-bold tracking-tight"
          >
            <span className="truncate">{rangeLabel}</span>
            <ChevronDown aria-hidden className="shrink-0" />
          </DatePickerButton>
        }
        summary={
          view === "day"
            ? `${dayAppointments.length} ${dayAppointments.length === 1 ? "cita" : "citas"}`
            : undefined
        }
        refreshing={query.isFetching && !query.isPending}
        onPrevious={() => goTo(addDays(day, -step))}
        onNext={() => goTo(addDays(day, step))}
        onToday={day === today ? undefined : () => goTo(today)}
        previousLabel={view === "day" ? "Día anterior" : "Semana anterior"}
        nextLabel={view === "day" ? "Día siguiente" : "Semana siguiente"}
        views={VIEWS.map((v) => ({ id: v.id, label: v.label }))}
        view={view}
        onViewChange={(next) =>
          setSearch({ view: next === "day" ? undefined : (next as AgendaView) })
        }
      />
      <ScheduleDayStrip
        // Los días que la tienda atiende (más el que se está mirando y los feriados, que se marcan).
        dates={week.filter(
          (date) =>
            !data ||
            date === day ||
            data.holidays.some((h) => h.day === date) ||
            closedReason(date, data) !== "Cerrado",
        )}
        value={day}
        today={today}
        loadDisplay="count"
        onChange={goTo}
        onPrevious={() => goTo(addDays(day, -7))}
        onNext={() => goTo(addDays(day, 7))}
        load={(date) => ({
          count: counts.get(date) ?? 0,
          ...(data?.holidays.find((h) => h.day === date)
            ? { holiday: data.holidays.find((h) => h.day === date)?.name }
            : {}),
        })}
      />
      {people.length > 1 ? (
        <ScheduleResourceChips
          aria-label="Quién atiende"
          resources={people}
          formatLabel={(p) => p.label.split(" ")[0] ?? p.label}
          allLabel={view === "week" ? undefined : "Todos"}
          value={view === "week" ? weekPerson : chosen}
          onChange={(id) => setSearch({ staff: id ?? undefined })}
        />
      ) : null}
      {query.isError && data ? (
        <p role="alert" className="text-sm text-destructive">
          No se pudo actualizar la agenda; se muestra lo último que se cargó.{" "}
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            Reintentar
          </Button>
        </p>
      ) : null}
      {closedToday ? (
        <p role="status" className="text-sm text-muted-foreground">
          {closedToday === "Cerrado"
            ? "La tienda no atiende este día."
            : `Feriado: ${closedToday}.`}{" "}
          Puedes agendar una cita fuera de horario a sabiendas.
        </p>
      ) : null}
      <div ref={fillHeight} className={BOARD}>
        {content}
      </div>
      {search.appointment ? (
        <AppointmentDrawer
          key={search.appointment}
          id={search.appointment}
          actions={actions}
          now={now}
          onClose={() => openAppointment(undefined)}
        />
      ) : null}
      {actions.sheet}
      {booking ? (
        <BookDrawer
          open
          initial={{
            ...(booking.startsAt ? { startsAt: booking.startsAt } : {}),
            ...(booking.staffUserId ? { staffUserId: booking.staffUserId } : {}),
          }}
          onClose={() => setBooking(null)}
        />
      ) : null}
      {blocking ? (
        <BlockDrawer
          open
          day={day}
          staff={people.map((p) => ({ userId: p.id, name: p.label }))}
          onClose={() => setBlocking(false)}
        />
      ) : null}
    </div>
  )
}
