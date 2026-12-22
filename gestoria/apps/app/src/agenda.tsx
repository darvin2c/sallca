import { Button } from "@shared/ui"
import {
  addDays,
  clipRanges,
  DatePickerButton,
  dayRangeOf,
  ErrorState,
  formatDateLong,
  hourLabel,
  LoadingState,
  type MinuteRange,
  minutesToInstant,
  PageNotice,
  SCHEDULE_DEFAULT_WINDOW,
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
  windowCovering,
  zonedDateOf,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { CalendarClock, ChevronDown, Lock, Plus } from "lucide-react"
import { useLayoutEffect, useMemo, useRef, useState } from "react"
import { useAppointmentActions } from "./agenda-actions"
import { BlockDrawer } from "./agenda-block"
import { BookDrawer } from "./agenda-book"
import { AppointmentDrawer, appointmentMenu, useRunServiceTask } from "./agenda-detail"
import { FreeMarks } from "./agenda-marks"
import { upcoming, useBookableServices, useFreeWeek } from "./agenda-slots"
import { APPOINTMENT_WORDS } from "./lib/action-words"
import {
  type AgendaSearch,
  type AgendaView,
  closedReason,
  countsByDay,
  dayShortWords,
  entryOf,
  weekOf,
  weekRangeText,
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
  // Horarios y bloqueos cambian lo que la tienda atiende: solo con el permiso de Ajustes.
  const canSettings = store.permissions.includes("settings")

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
    productId?: string
  } | null>(null)
  const [gridRoot, setGridRoot] = useState<HTMLElement | null>(null)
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
  // El celular muestra una persona a la vez (sus fichas la nombran): sin columnas cortadas.
  const singleGrid = view === "week" || (view === "day" && small)
  const chosen = search.staff && people.some((p) => p.id === search.staff) ? search.staff : null
  const weekPerson = chosen ?? people[0]?.id ?? null
  const shown = singleGrid
    ? people.filter((p) => p.id === weekPerson)
    : chosen
      ? people.filter((p) => p.id === chosen)
      : people

  const appointments = useMemo(
    () =>
      (data?.appointments ?? []).filter(
        (a) => !chosen || a.staffUserId === chosen || (singleGrid && a.staffUserId === weekPerson),
      ),
    [data, chosen, singleGrid, weekPerson],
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

  // Las horas libres de verdad (`GET availability`, a su paso) para el «+» de cada una.
  const bookable = useBookableServices()
  const marksService = bookable.data?.[0]?.id ?? null
  const free = useFreeWeek(marksService, week[0] ?? day, week.at(-1) ?? day)
  const freeSlots = useMemo(
    () =>
      upcoming(
        (free.data?.days ?? []).flatMap((d) => d.slots),
        now.getTime(),
      ),
    [free.data, now],
  )
  const stepMinutes = free.data?.stepMinutes ?? 30
  // El toque libre cae en el paso de las horas libres (15, 20, 30 o 60); otro paso, de 15 en 15.
  const snap = 60 % stepMinutes === 0 ? stepMinutes : 15
  const hourHeight = small ? 88 : view === "week" ? 96 : 72
  // La jornada que dibuja la grilla (horas completas que cubren atención y citas), para ubicar los «+».
  const window = useMemo(() => {
    const ranges: MinuteRange[] = []
    for (const lane of lanes) {
      for (const a of availability)
        if (a.columnId === lane.columnId) {
          const r = dayRangeOf(a.start, a.end, lane.date, timeZone)
          if (r) ranges.push(r)
        }
      for (const e of entries)
        if (e.columnId === lane.columnId) {
          const r = dayRangeOf(e.start, e.end, lane.date, timeZone)
          if (r) ranges.push(r)
        }
    }
    return windowCovering(
      clipRanges(ranges, { startMinutes: 0, endMinutes: 1440 }),
      SCHEDULE_DEFAULT_WINDOW,
    )
  }, [lanes, availability, entries, timeZone])

  // Al abrir (o cambiar de día o de vista) la grilla nunca corta una cita bajo el encabezado: otro
  // día abre en la primera cita entera; hoy conserva la hora actual y solo sube lo que cortaba.
  const lastShown = useRef<string | null>(null)
  const firstDone = view === "list" || !gridRoot || !data
  const shownKey = `${day}:${view}:${weekPerson}:${chosen}:${hourHeight}:${entries.length > 0}`
  useLayoutEffect(() => {
    if (firstDone || lastShown.current === shownKey) return
    lastShown.current = shownKey
    const viewport = gridRoot.closest<HTMLElement>("[data-slot=scroll-area-viewport]")
    if (!viewport) return
    const cards = [...gridRoot.querySelectorAll<HTMLElement>("[data-entry]")]
    if (cards.length === 0) return
    const header = gridRoot.querySelector<HTMLElement>("[data-lane-header]")?.parentElement
    const headerHeight = header && header.offsetHeight > 0 ? header.offsetHeight : 0
    const edge = viewport.getBoundingClientRect().top + headerHeight
    const tops = cards.map((card) => card.getBoundingClientRect())
    if (day === today) {
      const cut = tops.find((box) => box.top < edge && box.bottom > edge)
      if (cut) viewport.scrollTop = Math.max(0, viewport.scrollTop - (edge - cut.top) - 12)
      return
    }
    const first = Math.min(...tops.map((box) => box.top))
    viewport.scrollTop = Math.max(0, viewport.scrollTop + (first - edge) - 12)
  })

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
  const rangeLabel =
    view === "week" || view === "list"
      ? weekRangeText(week)
      : small
        ? dayShortWords(day)
        : formatDateLong(day)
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
                    // Solo hoy se separa a quien ya llegó, lo que viene y lo que pasó.
                    now={d.date === today ? now.toISOString() : undefined}
                    hereLabel="En el local"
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
      <div ref={setGridRoot} className="flex min-h-0 flex-1 flex-col">
        <ScheduleGrid
          className="min-h-0 flex-1"
          label={
            view === "week"
              ? `Agenda de la semana ${weekRangeText(week)}`
              : `Agenda del ${formatDateLong(day)}`
          }
          hideHeader={small && view === "day"}
          window={window}
          snapMinutes={snap}
          createMinutes={stepMinutes}
          lanes={lanes}
          timeZone={timeZone}
          entries={entries}
          availability={availability}
          blocked={blocked}
          hourHeight={hourHeight}
          minLaneWidth={view === "week" ? 132 : 168}
          now={nowIso}
          selectedEntryId={search.appointment}
          onEntryClick={(entry) => openAppointment(entry.id)}
          onEntryMove={(entry, move) => moveFromDrag(entry.id, move.start, move.columnId)}
          onCreate={(t) => setBooking({ startsAt: t.start, staffUserId: t.columnId })}
          onCreateException={(t) => setBooking({ startsAt: t.start, staffUserId: t.columnId })}
          emptyLabel="Nadie atiende este día."
        />
        <FreeMarks
          root={gridRoot}
          lanes={lanes}
          slots={freeSlots}
          timeZone={timeZone}
          windowStart={window.startMinutes}
          hourHeight={hourHeight}
          stepMinutes={stepMinutes}
          onPick={(t) => setBooking({ ...t, ...(marksService ? { productId: marksService } : {}) })}
        />
      </div>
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
        secondary={
          canSettings
            ? {
                label: "Horarios",
                icon: <CalendarClock aria-hidden />,
                onClick: () =>
                  void navigate({
                    to: "/s/$id/settings/schedule",
                    params: { id: store.id },
                  } as unknown as Parameters<typeof navigate>[0]),
              }
            : undefined
        }
        // En el celular «Bloquear» pasa al menú (a la vista, junto a las vistas, en la computadora).
        menu={
          canSettings && small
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
        filters={
          canSettings && !small ? (
            <Button variant="outline" onClick={() => setBlocking(true)}>
              <Lock aria-hidden />
              {APPOINTMENT_WORDS.block.name}
            </Button>
          ) : undefined
        }
        summary={
          view === "day" && !small
            ? `${dayAppointments.length} ${dayAppointments.length === 1 ? "cita" : "citas"}`
            : undefined
        }
        refreshing={query.isFetching && !query.isPending}
        onPrevious={() => goTo(addDays(day, -step))}
        onNext={() => goTo(addDays(day, step))}
        onToday={() => goTo(today)}
        previousLabel={view === "day" ? "Día anterior" : "Semana anterior"}
        nextLabel={view === "day" ? "Día siguiente" : "Semana siguiente"}
        views={VIEWS.map((v) => ({ id: v.id, label: v.label }))}
        view={view}
        onViewChange={(next) =>
          setSearch({ view: next === "day" ? undefined : (next as AgendaView) })
        }
      />
      {small ? null : (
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
          holidayName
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
      )}
      {people.length > 1 ? (
        <ScheduleResourceChips
          aria-label="Quién atiende"
          // El anillo de la elegida sale del borde: sin este margen, la fila que se corre lo cortaba.
          className="p-0.5"
          resources={people}
          formatLabel={(p) => p.label.split(" ")[0] ?? p.label}
          allLabel={singleGrid ? undefined : "Todos"}
          value={singleGrid ? weekPerson : chosen}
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
