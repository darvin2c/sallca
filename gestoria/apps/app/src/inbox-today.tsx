import { Badge, cn } from "@shared/ui"
import { EmptyState, ErrorState, LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type Agenda, AGENDA_KEY, clockOf, type Appointment } from "./lib/appointments"
import { api } from "./lib/api"
import { storeToday } from "./lib/orders"
import { useStoreContext } from "./stores"

/**
 * Las citas de hoy de una tienda de servicios, para «Tu tienda» de la Bandeja en lugar de lo del
 * reparto (lo que sale hoy y lo que no se entregó). Salen de la misma Agenda (`GET agenda`).
 */
export function useTodayAppointments() {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  return useQuery({
    queryKey: [...AGENDA_KEY(store.id), "today", today],
    queryFn: () => api<Agenda>(`/api/stores/${store.id}/agenda?day=${today}&view=day`),
    refetchInterval: 60_000,
  })
}

const STATE: Record<Appointment["state"], { label: string; tone: "outline" | "success" | "warning" }> = {
  scheduled: { label: "Por atender", tone: "outline" },
  attended: { label: "Atendida", tone: "success" },
  no_show: { label: "No vino", tone: "warning" },
  cancelled: { label: "Cancelada", tone: "outline" },
}

/** Las citas de hoy que siguen en pie, por hora; cada una abre su cajón en la Agenda. */
export function TodayAppointments({ appointments, day, timeZone }: {
  appointments: Appointment[]
  day: string
  timeZone: string
}) {
  const { store } = useStoreContext()
  const rows = appointments.filter((a) => a.state !== "cancelled")
  if (rows.length === 0)
    return <EmptyState title="Hoy no hay citas" description="Cuando agendes una para hoy, aparece aquí." />
  return (
    <ul className="flex flex-col divide-y rounded-xl border bg-card">
      {rows.map((a) => (
        <li key={a.id}>
          <Link
            to="/s/$id/agenda"
            params={{ id: store.id }}
            search={{ day, appointment: a.id }}
            className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
          >
            <span className="w-12 shrink-0 font-semibold tabular-nums">{clockOf(a.startsAt, timeZone)}</span>
            <span className="min-w-0 flex-1">
              <b className="block truncate font-medium">{a.customerName}</b>
              <span className="block truncate text-muted-foreground">
                {a.serviceName} · con {a.staffName}
              </span>
            </span>
            <Badge variant={STATE[a.state].tone} className={cn(a.state === "cancelled" && "opacity-70")}>
              {STATE[a.state].label}
            </Badge>
          </Link>
        </li>
      ))}
    </ul>
  )
}

/** «Tu tienda» de una tienda de servicios: las citas de hoy. */
export function TodaySection() {
  const today = useTodayAppointments()
  return (
    <section aria-label="Citas de hoy" className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">Citas de hoy</h2>
      {today.isPending ? <LoadingState message="Cargando las citas de hoy…" /> : null}
      {today.isError ? <ErrorState error={today.error} onRetry={() => void today.refetch()} /> : null}
      {today.data ? (
        <TodayAppointments
          appointments={today.data.appointments}
          day={today.data.today}
          timeZone={today.data.timeZone}
        />
      ) : null}
    </section>
  )
}

/** Lo que cuenta la cifra «Citas hoy» (las que siguen en pie), para la fila de cifras. */
export const countToday = (appointments: Appointment[]) =>
  appointments.filter((a) => a.state === "scheduled" || a.state === "attended").length
