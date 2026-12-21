import { Badge, Button, cn } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Banknote, CalendarClock, CalendarDays, UserRound } from "lucide-react"
import type { ReactNode } from "react"
import { useAppointmentActions } from "../agenda-actions"
import { APPOINTMENT_WORDS } from "../lib/action-words"
import { api } from "../lib/api"
import {
  APPOINTMENT_KEY,
  type AppointmentDetail,
  canNoShow,
  dayOf,
  isOpen,
  whenWords,
} from "../lib/appointments"
import { serviceFollowText, serviceTaskOf } from "../lib/my-turn"
import { serviceSteps, stepLabel } from "../lib/order-steps"
import type { OrderDetail } from "../lib/orders"
import { money } from "../lib/store"
import { StepBadge } from "../parts"
import { useStoreContext } from "../stores"
import { Cart } from "./parts"

/**
 * La venta de un servicio en el cajón y en su página: la cita en lugar de la entrega. Los pasos
 * (Por cobrar · Pago por confirmar · Pagada · Atendida · Anulada) y lo que se puede hacer los dice
 * el servidor; aquí solo se arman las piezas. Las acciones de la cita son las de la Agenda
 * (`useAppointmentActions`), con los mismos nombres (`APPOINTMENT_WORDS`).
 */
export function useServiceOrder(order: OrderDetail | undefined) {
  const { store } = useStoreContext()
  const service = order?.service === true
  const id = service ? (order?.appointmentId ?? null) : null
  const query = useQuery({
    queryKey: APPOINTMENT_KEY(store.id, id ?? ""),
    enabled: Boolean(id),
    queryFn: async () =>
      (await api<{ appointment: AppointmentDetail }>(`/api/stores/${store.id}/appointments/${id}`))
        .appointment,
  })
  const actions = useAppointmentActions({ onDone: () => void query.refetch() })
  const appointment = query.data
  const now = new Date()
  const m = (cents: number) => money(cents, order?.currency ?? store.currency)
  const task =
    service && appointment
      ? serviceTaskOf(
          appointment,
          m,
          now,
          store.timeZone,
          store.permissions.includes("payments.confirm"),
        )
      : null
  const follow = service && appointment ? serviceFollowText(appointment, now, store.timeZone) : null
  /** El ⋯ de la cita: «Cancelar cita» y «No vino» (este, solo pasada la hora). */
  const menu =
    service && appointment && order?.state !== "cancelled"
      ? [
          ...(isOpen(appointment) || appointment.state === "no_show"
            ? [
                {
                  label: APPOINTMENT_WORDS.cancel.name,
                  onSelect: () => actions.open("cancel", appointment),
                },
              ]
            : []),
          ...(canNoShow(appointment, now)
            ? [
                {
                  label: APPOINTMENT_WORDS.no_show.name,
                  onSelect: () => actions.open("no_show", appointment),
                },
              ]
            : []),
        ]
      : []
  return { service, appointment, query, actions, task, follow, menu }
}

export type ServiceOrder = ReturnType<typeof useServiceOrder>

/** Cita · Pago · Llegada · Atención: en qué va la venta, en una barra, como «Cómo va» del pedido. */
export function ServiceComoVa({ order, svc }: { order: OrderDetail; svc: ServiceOrder }) {
  const cancelled = order.step === "cancelled"
  const a = svc.appointment
  const attended = order.step === "delivered"
  const phases = [
    { id: "cita", name: "Cita", done: true },
    { id: "pago", name: "Pago", done: order.balance.paid || attended },
    { id: "llegada", name: "Llegada", done: Boolean(a?.arrivedAt) || attended },
    { id: "atencion", name: "Atención", done: attended },
  ]
  const at = cancelled ? -1 : phases.findIndex((p) => !p.done)
  return (
    <section aria-label="Cómo va" className="flex flex-col gap-2 rounded-2xl border bg-card p-3.5">
      <h3 className="text-sm font-semibold">
        {cancelled
          ? "Anulada"
          : at === -1
            ? `Listo: ${stepLabel(order.step, true).toLowerCase()}`
            : `Ahora: ${stepLabel(order.step, true)}`}
        <span className="font-normal text-muted-foreground">
          {" "}
          · {serviceSteps(order.step).find((s) => s.status === "current")?.label}
        </span>
      </h3>
      <ol className="grid grid-cols-4 gap-1">
        {phases.map((phase, index) => {
          const state = cancelled
            ? "pending"
            : phase.done
              ? "done"
              : index === at
                ? "current"
                : "pending"
          return (
            <li
              key={phase.id}
              aria-current={state === "current" ? "step" : undefined}
              className="flex min-w-0 flex-col gap-1.5"
            >
              <span
                aria-hidden
                className={cn(
                  "h-1.5 rounded-full",
                  state === "done" && "bg-primary",
                  state === "current" && "bg-primary/50",
                  state === "pending" && "bg-muted",
                )}
              />
              <span
                className={cn(
                  "truncate text-xs",
                  state === "current" ? "font-semibold text-foreground" : "text-muted-foreground",
                )}
              >
                {state === "done" ? "✓ " : ""}
                {phase.name}
                <span className="sr-only">
                  {state === "done" ? ": hecho" : state === "current" ? ": ahora" : ": falta"}
                </span>
              </span>
            </li>
          )
        })}
      </ol>
      {cancelled ? (
        <Badge variant="outline" className="self-start">
          {stepLabel("cancelled", true)}
        </Badge>
      ) : null}
    </section>
  )
}

function Row({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof UserRound
  label: string
  children: ReactNode
}) {
  return (
    <div className="grid grid-cols-[6.5rem_1fr] items-start gap-x-2 text-sm">
      <span className="flex items-center gap-2 py-0.5 text-muted-foreground">
        <Icon aria-hidden className="size-4 shrink-0" />
        {label}
      </span>
      <div className="flex min-w-0 flex-col items-start gap-0.5">{children}</div>
    </div>
  )
}

/** Lo de la cita de una venta: día y hora, quién atiende, asistencia y cobro. */
export function ServiceFacts({
  order,
  appointment,
}: {
  order: OrderDetail
  appointment?: AppointmentDetail
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, order.currency)
  const due = order.balance.dueCents
  return (
    <div className="flex flex-col gap-3">
      <Row icon={CalendarClock} label="Cita">
        <b className="font-semibold first-letter:uppercase">
          {appointment ? whenWords(appointment.startsAt, store.timeZone) : "…"}
        </b>
        {appointment?.state === "no_show" ? (
          <span className="text-muted-foreground">No vino</span>
        ) : appointment?.outsideHours ? (
          <span className="text-muted-foreground">Fuera del horario de atención</span>
        ) : null}
      </Row>
      <Row icon={UserRound} label="Atiende">
        <b className="font-semibold">{appointment?.staffName ?? "…"}</b>
        {appointment && appointment.state === "scheduled" ? (
          <span className="text-muted-foreground">{appointment.attendanceLabel}</span>
        ) : null}
      </Row>
      {order.state === "cancelled" ? null : (
        <Row icon={Banknote} label="Cobro">
          <b className="font-semibold">
            {order.balance.paid
              ? `Pagado ${m(order.totalCents)}`
              : due > 0
                ? `Falta ${m(due)}`
                : m(order.totalCents)}
          </b>
        </Row>
      )}
    </div>
  )
}

/** La tarjeta de la venta: su paso, lo que lleva (el servicio) y los datos de la cita. */
export function ServiceSection({ order, svc }: { order: OrderDetail; svc: ServiceOrder }) {
  return (
    <section aria-label="Venta" className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-heading text-base font-semibold">Venta {order.number}</h3>
        <StepBadge step={order.step} service />
      </div>
      <Cart order={order} bare />
      <div className="border-t pt-3">
        <ServiceFacts order={order} appointment={svc.appointment} />
      </div>
    </section>
  )
}

/** El pie: «Ver en Agenda» y «Cambiar la hora», con los mismos nombres de la Agenda y la Bandeja. */
export function ServiceFooter({ svc, children }: { svc: ServiceOrder; children?: ReactNode }) {
  const { store } = useStoreContext()
  const a = svc.appointment
  if (!a) return null
  const movable = a.state === "scheduled" || a.state === "no_show"
  return (
    <>
      {children}
      <Button
        variant="outline"
        render={
          <Link
            to="/s/$id/agenda"
            params={{ id: store.id }}
            search={{ day: dayOf(a.startsAt, store.timeZone), appointment: a.id }}
          />
        }
      >
        <CalendarDays aria-hidden />
        Ver en Agenda
      </Button>
      {movable && a.orderState !== "cancelled" ? (
        <Button variant="outline" onClick={() => svc.actions.open("move", a)}>
          {APPOINTMENT_WORDS.move.name}
        </Button>
      ) : null}
    </>
  )
}
