import { Button, cn } from "@shared/ui"
import {
  DetailDrawer,
  DetailField,
  DetailSection,
  type RowActionItem,
  RowActions,
} from "@shared/ui-patterns"
import { useNavigate } from "@tanstack/react-router"
import { Check, Circle, CircleDot, Minus } from "lucide-react"
import { type useAppointmentActions, useAppointmentDetail } from "./agenda-actions"
import { ACTION_WORDS, APPOINTMENT_WORDS } from "./lib/action-words"
import {
  type Appointment,
  type AppointmentStep,
  canNoShow,
  spanWords,
  whenWords,
} from "./lib/appointments"
import { type ServiceTask, serviceFollowText, serviceTaskOf } from "./lib/my-turn"
import { money } from "./lib/store"
import { AppointmentPlace } from "./parts"
import { useStoreContext } from "./stores"

type Actions = ReturnType<typeof useAppointmentActions>

/**
 * Lo que hace el botón de «Te toca» de una cita: el pago se confirma en el cajón del pedido (el de
 * siempre); lo demás, con las acciones de la cita. Nada actúa en un toque: todo abre su ventana o
 * anota un hecho con su aviso.
 */
export function useRunServiceTask(actions: Actions) {
  const navigate = useNavigate()
  return (
    task: ServiceTask["action"],
    appointment: Pick<Appointment, "id" | "orderId" | "startsAt" | "staffUserId" | "version">,
  ) => {
    if (task === "confirm")
      void navigate({
        to: ".",
        search: (previous: Record<string, unknown>) => ({
          ...previous,
          appointment: undefined,
          order: appointment.orderId,
          action: "confirm",
        }),
      } as Parameters<typeof navigate>[0])
    else actions.open(task, appointment)
  }
}

/** El menú ⋯ de una cita: lo que no es su único botón. */
export function appointmentMenu(
  appointment: Pick<
    Appointment,
    | "id"
    | "state"
    | "startsAt"
    | "arrivedAt"
    | "attendance"
    | "staffUserId"
    | "version"
    | "place"
    | "address"
  >,
  actions: Actions,
  now: Date,
): RowActionItem[] {
  const open = appointment.state === "scheduled"
  const items: RowActionItem[] = []
  if (open || appointment.state === "no_show")
    items.push({
      key: "move",
      label: APPOINTMENT_WORDS.move.name,
      onSelect: () => actions.open("move", appointment),
    })
  if (open && appointment.attendance === "pending")
    items.push({
      key: "confirm_attendance",
      label: APPOINTMENT_WORDS.confirm_attendance.name,
      onSelect: () => actions.open("confirm_attendance", appointment),
    })
  if (appointment.place === "home" && (open || appointment.state === "no_show"))
    items.push({
      key: "address",
      label: APPOINTMENT_WORDS.address.name,
      onSelect: () => actions.open("address", appointment),
    })
  if (canNoShow(appointment, now))
    items.push({
      key: "no_show",
      label: APPOINTMENT_WORDS.no_show.name,
      onSelect: () => actions.open("no_show", appointment),
    })
  if (open || appointment.state === "no_show")
    items.push({
      key: "cancel",
      label: APPOINTMENT_WORDS.cancel.name,
      tone: "danger",
      onSelect: () => actions.open("cancel", appointment),
    })
  return items
}

const STEP_ICON = {
  done: Check,
  current: CircleDot,
  todo: Circle,
  skipped: Minus,
} as const

function Steps({ path }: { path: AppointmentStep[] }) {
  return (
    <ol className="flex flex-wrap gap-x-4 gap-y-1 text-sm" aria-label="Cómo va la venta">
      {path.map((step) => {
        const Icon = STEP_ICON[step.status]
        return (
          <li
            key={step.key}
            aria-current={step.status === "current" ? "step" : undefined}
            className={cn(
              "inline-flex items-center gap-1.5",
              step.status === "current" ? "font-semibold" : "text-muted-foreground",
            )}
          >
            <Icon aria-hidden className="size-4" />
            {step.label}
            <span className="sr-only">
              {step.status === "done" ? " (hecho)" : step.status === "current" ? " (ahora)" : ""}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/**
 * El cajón de una cita, en la Agenda: quién, cuándo, cómo va su venta, lo que toca («Te toca» con su
 * único botón, o «Sigue solo») y, en ⋯, lo demás. Cambiar la hora y cancelar abren sus ventanas.
 */
export function AppointmentDrawer({
  id,
  actions,
  onClose,
  now,
}: {
  id: string
  actions: Actions
  onClose: () => void
  now: Date
}) {
  const { store } = useStoreContext()
  const detail = useAppointmentDetail(id)
  const run = useRunServiceTask(actions)
  const a = detail.data
  const canConfirm = store.permissions.includes("payments.confirm")
  const task = a
    ? serviceTaskOf(a, (c) => money(c, a.currency), now, store.timeZone, canConfirm)
    : null
  const follow = a ? serviceFollowText(a, now, store.timeZone) : null
  const menu = a ? appointmentMenu(a, actions, now) : []
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={a ? `${a.customerName}` : "Cita"}
      description={
        a ? `${a.serviceName} · ${whenWords(a.startsAt, store.timeZone, now)}` : undefined
      }
      isLoading={detail.isPending}
      error={detail.isError ? "No se pudo abrir la cita." : null}
      actions={
        a ? (
          <>
            {a.state === "scheduled" || a.state === "no_show" ? (
              <Button variant="outline" onClick={() => actions.open("move", a)}>
                {APPOINTMENT_WORDS.move.name}
              </Button>
            ) : null}
            {menu.length > 0 ? (
              <RowActions label={`Acciones de la cita de ${a.customerName}`} items={menu} />
            ) : null}
          </>
        ) : undefined
      }
    >
      {a ? (
        <div className="flex flex-col gap-5">
          <Steps path={a.path} />
          <section
            aria-label={task ? "Te toca" : "Sigue solo"}
            className="flex flex-col gap-2 rounded-xl border bg-card p-3"
          >
            <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
              {task ? "Te toca" : (follow?.label ?? "Sigue solo")}
            </p>
            <p className="text-sm">{task ? task.text : follow?.text}</p>
            {task ? (
              <Button className="self-start touch:min-h-11" onClick={() => run(task.action, a)}>
                {task.action === "confirm"
                  ? ACTION_WORDS.confirm.name
                  : task.action === "move"
                    ? APPOINTMENT_WORDS.move.name
                    : task.action === "arrived"
                      ? APPOINTMENT_WORDS.arrived.name
                      : APPOINTMENT_WORDS.attended.name}
              </Button>
            ) : null}
          </section>
          <DetailSection title="La cita">
            <dl className="grid grid-cols-2 gap-3">
              <DetailField label="Cuándo">{whenWords(a.startsAt, store.timeZone, now)}</DetailField>
              <DetailField label="Hora">{spanWords(a, store.timeZone)}</DetailField>
              <DetailField label="Quién atiende">{a.staffName}</DetailField>
              <DetailField label="Dónde">
                <AppointmentPlace appointment={a} />
              </DetailField>
              <DetailField label="Asistencia">{a.attendanceLabel}</DetailField>
              {a.outsideHours ? (
                <DetailField label="Horario">Fuera del horario de atención</DetailField>
              ) : null}
              {a.notes ? <DetailField label="Nota">{a.notes}</DetailField> : null}
            </dl>
          </DetailSection>
          <DetailSection title="La venta">
            <dl className="grid grid-cols-2 gap-3">
              <DetailField label="Venta">{a.number}</DetailField>
              <DetailField label="Total">{money(a.totalCents, a.currency)}</DetailField>
              <DetailField label="Pagado">
                {money(a.balance.confirmedCents, a.currency)}
              </DetailField>
              <DetailField label="Falta cobrar">
                {a.balance.paid ? "Nada" : money(a.balance.dueCents, a.currency)}
              </DetailField>
              {a.balance.pendingCents > 0 ? (
                <DetailField label="Por confirmar">
                  {money(a.balance.pendingCents, a.currency)}
                </DetailField>
              ) : null}
              <DetailField label="Cobro">{a.paymentName}</DetailField>
            </dl>
          </DetailSection>
          <DetailSection title="La clienta">
            <dl className="grid grid-cols-2 gap-3">
              <DetailField label="Nombre">{a.customerName}</DetailField>
              <DetailField label="Celular">{a.customerPhone}</DetailField>
            </dl>
          </DetailSection>
        </div>
      ) : null}
    </DetailDrawer>
  )
}
