/**
 * Agenda (ADR 0264): las presentaciones con futuros clientes de cualquier app de Sallca. Se ve la
 * semana con las horas libres de quien presenta, se agenda tocando una y el cliente recibe el aviso.
 * Un partner ve las de sus clientes y su propio horario. Las demos para presentar son su otra vista.
 */
import { Button } from "@shared/ui"
import { ErrorState, PageHeader, PageShell, ViewTabs } from "@shared/ui-patterns"
import { createFileRoute } from "@tanstack/react-router"
import { ChevronLeft, ChevronRight, Plus } from "lucide-react"
import { useState } from "react"
import {
  type AgendaEvent,
  dayOf,
  isPast,
  mondayOf,
  useAgenda,
} from "../../components/agenda/agenda-api"
import { addDays, dayMonth, limaDay, nearDay } from "../../components/agenda/agenda-words"
import { type Booking, BookingDrawer } from "../../components/agenda/booking-drawer"
import { EventDetail, RoomLink } from "../../components/agenda/event-detail"
import { EventRow, Week, WeekSkeleton } from "../../components/agenda/week"
import { agendaSearchOf } from "../../components/arm/hoy-search"
import { DemosView } from "../../components/demos-view"
import { AppFilter, PickFilter } from "../../components/product"
import { AgendaPageSkeleton } from "../../components/skeletons/agenda"
import { StaffScheduleDrawer } from "../../components/staff-schedule"
import { useAdminUserId, useIsAdmin, useRole } from "../../lib/session"

export const Route = createFileRoute("/_app/agenda")({
  validateSearch: agendaSearchOf,
  pendingComponent: AgendaPageSkeleton,
  component: AgendaPage,
})

function AgendaPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const partner = useRole() === "partner"
  const isAdmin = useIsAdmin()
  const me = useAdminUserId()
  const today = limaDay()
  const day = search.dia ?? today
  const monday = mondayOf(day)
  const agenda = useAgenda(monday, addDays(monday, 7))
  const [openId, setOpenId] = useState<string | null>(null)
  const [booking, setBooking] = useState<Booking | null>(null)
  const [creatingDemo, setCreatingDemo] = useState(false)
  const [schedule, setSchedule] = useState<{ userId: string; name: string } | null>(null)
  const setSearch = (next: Partial<typeof search>, ignoreBlocker = false) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true, ignoreBlocker })

  const demos = !partner && search.ver === "demos"
  const people = agenda.data?.people ?? []
  const who = partner ? me : search.quien
  const shownPeople = people.filter((person) => !who || person.userId === who)
  const events = (agenda.data?.events ?? []).filter(
    (event) =>
      (!search.quien || event.presenter?.userId === search.quien) &&
      (!search.app || event.client.product === search.app),
  )
  // Lo que no está en la semana a la vista y espera algo: sin hora, o de otra semana y sin anotar.
  const waiting = events.filter(
    (event) => !event.startsAt || (isPast(event) && event.status === "abierta" && dayOf(event.startsAt) < monday),
  )
  const opened = agenda.data?.events.find((event) => event.id === openId) ?? null
  const goTo = (next: string) => setSearch({ dia: next === today ? undefined : next })
  const book = (next: Booking) => {
    setOpenId(null)
    setBooking(next)
  }
  const room = (event: AgendaEvent) =>
    event.status === "abierta" &&
    event.room &&
    event.startsAt &&
    dayOf(event.startsAt) === today &&
    !isPast(event) ? (
      <RoomLink room={event.room} small />
    ) : null

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader
        title="Agenda"
        {...(demos
          ? isAdmin
            ? {
                primary: {
                  label: "Crear demo",
                  icon: <Plus aria-hidden />,
                  onClick: () => setCreatingDemo(true),
                },
              }
            : {}
          : {
              primary: {
                label: "Agendar presentación",
                icon: <Plus aria-hidden />,
                onClick: () => book(search.quien ? { presenterUserId: search.quien } : {}),
              },
            })}
      />
      {partner ? null : (
        <ViewTabs
          label="Qué ver"
          value={demos ? "demos" : "semana"}
          options={[
            { value: "semana", label: "Presentaciones" },
            { value: "demos", label: "Demos" },
          ]}
          onValueChange={(next) =>
            setSearch({ ver: next === "demos" ? "demos" : undefined, demo: undefined })
          }
        />
      )}
      {demos ? (
        <DemosView
          search={search}
          onSearch={setSearch}
          creating={creatingDemo}
          onCreating={setCreatingDemo}
        />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              className="max-md:size-11"
              aria-label="Semana anterior"
              onClick={() => goTo(addDays(monday, -7))}
            >
              <ChevronLeft aria-hidden />
            </Button>
            <Button variant="outline" className="max-md:h-11" onClick={() => goTo(today)}>
              Hoy
            </Button>
            <Button
              variant="outline"
              size="icon"
              className="max-md:size-11"
              aria-label="Semana siguiente"
              onClick={() => goTo(addDays(monday, 7))}
            >
              <ChevronRight aria-hidden />
            </Button>
            <p aria-live="polite" className="mr-auto px-1 font-medium">
              {dayMonth(monday)} al {dayMonth(addDays(monday, 6))}
            </p>
            {partner ? (
              <Button
                variant="outline"
                className="max-md:h-11"
                onClick={() => setSchedule({ userId: me, name: "" })}
              >
                Mi horario y sala
              </Button>
            ) : (
              <PickFilter
                label="Quién presenta"
                all="Todo el equipo"
                value={search.quien}
                onChange={(quien) => setSearch({ quien })}
                options={people.map((person) => ({
                  value: person.userId,
                  label: person.me
                    ? "Mías"
                    : `${person.name}${person.partner ? " (partner)" : ""}`,
                }))}
              />
            )}
            <AppFilter value={search.app} onChange={(app) => setSearch({ app })} />
          </div>
          {agenda.isPending ? (
            <WeekSkeleton />
          ) : agenda.isError && !agenda.data ? (
            <ErrorState error={agenda.error} onRetry={() => void agenda.refetch()} />
          ) : (
            <>
              {waiting.length ? (
                <ul aria-label="Pendientes" className="divide-y rounded-2xl border bg-card">
                  {waiting.map((event) => (
                    <EventRow
                      key={event.id}
                      event={event}
                      onOpen={(next) => setOpenId(next.id)}
                      {...(event.startsAt
                        ? { when: nearDay(dayOf(event.startsAt), today, addDays(today, 1)) }
                        : {})}
                      action={
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => (event.startsAt ? setOpenId(event.id) : book({ event }))}
                        >
                          {event.startsAt ? "Resolver" : "Elegir hora"}
                        </Button>
                      }
                    />
                  ))}
                </ul>
              ) : null}
              <Week
                monday={monday}
                day={day}
                onDay={goTo}
                people={shownPeople}
                events={events}
                openId={openId}
                onOpen={(event) => {
                  setBooking(null)
                  setOpenId(event.id)
                }}
                onSlot={(startsAt) =>
                  book({ startsAt, ...(search.quien ? { presenterUserId: search.quien } : {}) })
                }
                action={room}
              />
              <p className="text-sm text-muted-foreground">
                Hora de Lima.
                <span className="max-md:hidden">
                  {" "}
                  En blanco, {partner ? "tu horario" : "las horas libres del equipo"}: toca una para
                  agendar.
                </span>
              </p>
            </>
          )}
        </>
      )}
      <BookingDrawer booking={booking} onClose={() => setBooking(null)} />
      <EventDetail
        event={booking || schedule ? null : opened}
        onClose={() => setOpenId(null)}
        onRoom={(userId, name) => setSchedule({ userId, name })}
      />
      {schedule ? (
        <StaffScheduleDrawer
          userId={schedule.userId}
          name={schedule.name}
          self={schedule.userId === me}
          onClose={() => setSchedule(null)}
        />
      ) : null}
    </PageShell>
  )
}
