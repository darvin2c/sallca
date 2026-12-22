import { Button } from "@shared/ui"
import {
  EmptyState,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRegion,
  ViewTabs,
} from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useState } from "react"
import {
  dayOf,
  eventNeeds,
  isPast,
  useAgenda,
} from "../../components/agenda/agenda-api"
import { addDays, cap, limaDay, longDay, nearDay } from "../../components/agenda/agenda-words"
import { type Booking, BookingDrawer } from "../../components/agenda/booking-drawer"
import { EventDetail, RoomLink } from "../../components/agenda/event-detail"
import { EventRow } from "../../components/agenda/week"
import { ConversationDrawer, type ConversationTarget } from "../../components/arm/conversation-drawer"
import { todaySearchOf } from "../../components/arm/hoy-search"
import { useInbox } from "../../components/arm/inbox-api"
import { KairosUnconfirmed } from "../../components/arm/kairos-items"
import { TodayQueues } from "../../components/arm/today-queues"
import { todaySchema, waitRowsOf } from "../../components/arm/today-rows"
import { WaitDetail, WaitListRow } from "../../components/arm/today-wait"
import { AppFilter } from "../../components/product"
import { HomePageSkeleton, HomeSkeleton } from "../../components/skeletons/home"
import { api } from "../../lib/api"
import { useAdminUserId, useIsAdmin } from "../../lib/session"

export const Route = createFileRoute("/_app/")({
  validateSearch: todaySearchOf,
  pendingComponent: HomePageSkeleton,
  component: AdminHome,
})

/** Cuántas filas se ven sin pedir más. */
const SHOWN = 7
/** Hasta cuándo se avisa que quien presenta no va a estar. */
const AHEAD_DAYS = 14

/**
 * Hoy (ADR 0264): las presentaciones de hoy y de mañana, con lo que falta resolver de las demás, y
 * «Te esperan», una fila por cliente con todo lo suyo. Los importes (costo y margen) viven en
 * Reportes, y lo que solo cuenta, en el menú.
 */
function AdminHome() {
  const isAdmin = useIsAdmin()
  const userId = useAdminUserId()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })
  const [all, setAll] = useState(false)
  const [booking, setBooking] = useState<Booking | null>(null)
  const [eventId, setEventId] = useState<string | null>(null)
  const [rowKey, setRowKey] = useState<string | null>(null)
  const [talk, setTalk] = useState<ConversationTarget | null>(null)

  const day = limaDay()
  const tomorrow = addDays(day, 1)
  const agenda = useAgenda(day, addDays(day, AHEAD_DAYS))
  const today = useQuery({
    queryKey: ["admin", "kairos", "today"],
    queryFn: async () => todaySchema.parse(await api<unknown>("/api/admin/kairos/today?who=todas")),
  })
  const inbox = useInbox({ estado: "te_toca", limit: 100 }, { enabled: isAdmin })
  const byApp = (product: string | null) => !search.app || product === search.app

  const events = (agenda.data?.events ?? []).filter(
    (event) =>
      event.status === "abierta" &&
      !event.presenter?.partner &&
      byApp(event.client.product) &&
      (eventNeeds(event) !== null || (event.startsAt && dayOf(event.startsAt) <= tomorrow)),
  )
  const rows = today.data
    ? waitRowsOf(today.data, inbox.data?.items ?? [], { userId, isAdmin }).filter((row) =>
        byApp(row.product),
      )
    : []
  const listed =
    search.ver === "mias"
      ? rows.filter((row) => row.items.some((item) => item.mine))
      : search.ver === "kairos"
        ? rows.filter((row) => row.items.some((item) => item.kind === "kairos"))
        : rows
  const shown = all ? listed : listed.slice(0, SHOWN)
  const opened = rows.find((row) => row.key === rowKey) ?? null
  const strangers = search.app ? 0 : (inbox.data?.items ?? []).filter((one) => !one.client).length

  // Al lado cabe una sola cosa: abrir una cierra la otra.
  const show = (next: { booking?: Booking; eventId?: string; rowKey?: string; talk?: ConversationTarget }) => {
    setBooking(next.booking ?? null)
    setEventId(next.eventId ?? null)
    setRowKey(next.rowKey ?? null)
    setTalk(next.talk ?? null)
  }

  return (
    <PageShell className="flex flex-col gap-7">
      <PageHeader
        title="Hoy"
        subtitle={
          <>
            <span className="min-w-0 flex-1">{cap(longDay(day))}</span>
            <AppFilter value={search.app} onChange={(app) => setSearch({ app })} />
          </>
        }
        inline
      />

      <section aria-labelledby="hoy-presentaciones" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="hoy-presentaciones" className="text-base font-semibold">
            Presentaciones
          </h2>
          <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => show({ booking: {} })}>
            <Plus aria-hidden />
            Agendar
          </Button>
        </div>
        {agenda.isPending ? (
          <SkeletonRegion message="Cargando las presentaciones…">
            <HomeSkeleton rows={2} />
          </SkeletonRegion>
        ) : agenda.isError && !agenda.data ? (
          <ErrorState error={agenda.error} onRetry={() => void agenda.refetch()} />
        ) : events.length ? (
          <ul className="divide-y rounded-2xl border bg-card">
            {events.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                when={event.startsAt ? nearDay(dayOf(event.startsAt), day, tomorrow) : ""}
                onOpen={(next) => show({ eventId: next.id })}
                action={
                  event.room && event.startsAt && dayOf(event.startsAt) === day && !isPast(event) ? (
                    <RoomLink room={event.room} small />
                  ) : eventNeeds(event) ? (
                    <Button size="sm" variant="outline" onClick={() => show({ eventId: event.id })}>
                      Resolver
                    </Button>
                  ) : null
                }
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
            Sin presentaciones para hoy ni mañana.
          </p>
        )}
      </section>

      <KairosUnconfirmed app={search.app} />

      <section aria-labelledby="hoy-esperan" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="hoy-esperan" className="text-base font-semibold">
            Te esperan{" "}
            {today.data ? (
              <span className="font-normal text-muted-foreground tabular-nums">{rows.length}</span>
            ) : null}
          </h2>
          <ViewTabs
            label="Qué ver"
            value={search.ver ?? "todo"}
            options={[
              { value: "todo", label: "Todo" },
              { value: "mias", label: "Lo mío" },
              { value: "kairos", label: "Espera tu sí" },
            ]}
            onValueChange={(next) => {
              setAll(false)
              setSearch({ ver: next === "todo" ? undefined : (next as "mias" | "kairos") })
            }}
          />
        </div>
        {today.isPending || (isAdmin && inbox.isPending) ? (
          <SkeletonRegion message="Consultando lo de hoy…">
            <HomeSkeleton rows={5} />
          </SkeletonRegion>
        ) : today.isError && !today.data ? (
          <ErrorState error={today.error} onRetry={() => void today.refetch()} />
        ) : (
          <>
            {inbox.isError && !inbox.data ? (
              <ErrorState
                title="No pude cargar lo que te escribieron"
                error={inbox.error}
                onRetry={() => void inbox.refetch()}
              />
            ) : null}
            {listed.length ? (
              <ul className="divide-y overflow-hidden rounded-2xl border bg-card">
                {shown.map((row) => (
                  <WaitListRow
                    key={row.key}
                    row={row}
                    lead={
                      (search.ver === "kairos"
                        ? row.items.find((item) => item.kind === "kairos")
                        : search.ver === "mias"
                          ? row.items.find((item) => item.mine)
                          : undefined) ?? (row.items[0] as (typeof row.items)[number])
                    }
                    active={row.key === rowKey}
                    onOpen={(next) => show({ rowKey: next.key })}
                    onConversation={(next) => show({ talk: next })}
                  />
                ))}
              </ul>
            ) : (
              <EmptyState title="Nada te espera aquí" />
            )}
            {listed.length > SHOWN ? (
              <Button
                variant="outline"
                className="self-start max-md:h-11"
                onClick={() => setAll(!all)}
              >
                {all ? "Ver menos" : `Ver ${listed.length - SHOWN} más`}
              </Button>
            ) : null}
          </>
        )}
      </section>

      {strangers ? (
        <p className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          {strangers === 1
            ? "Escribió 1 persona que todavía no es cliente."
            : `Escribieron ${strangers} personas que todavía no son clientes.`}
          <Button size="sm" variant="outline" className="max-md:h-11" render={<Link to="/inbox" />}>
            Ver en la Bandeja
          </Button>
        </p>
      ) : null}
      {search.app ? null : <TodayQueues />}

      <BookingDrawer booking={booking} onClose={() => setBooking(null)} />
      <EventDetail
        event={agenda.data?.events.find((event) => event.id === eventId) ?? null}
        onClose={() => setEventId(null)}
      />
      {opened ? (
        <WaitDetail
          row={opened}
          today={day}
          isAdmin={isAdmin}
          onClose={() => setRowKey(null)}
          onConversation={(next) => show({ talk: next })}
        />
      ) : null}
      <ConversationDrawer target={talk} open={Boolean(talk)} onClose={() => setTalk(null)} />
    </PageShell>
  )
}
