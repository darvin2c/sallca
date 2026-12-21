import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ScrollArea,
} from "@shared/ui"
import { ErrorState, LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CalendarDays, CalendarPlus, ChevronLeft, ExternalLink, MoreHorizontal } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { useAppointmentActions } from "./agenda-actions"
import { BookDrawer } from "./agenda-book"
import { useChatOrder } from "./inbox-order"
import { actionName, appointmentName } from "./lib/action-words"
import { api } from "./lib/api"
import {
  APPOINTMENT_KEY,
  type AppointmentDetail,
  canNoShow,
  citaPathOf,
  clockOf,
  dateChip,
  dayOf,
} from "./lib/appointments"
import { serviceFollowText, serviceTaskOf } from "./lib/my-turn"
import { durationText, placesText, type ServicePlace } from "./lib/services"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { Block, PathCells } from "./order/parts"
import { Photo } from "./parts"
import { useStoreContext } from "./stores"

/**
 * La cita del chat, en la Bandeja de una tienda de servicios: el mismo orden que el panel del pedido
 * (`inbox-order.tsx`): sus pasos, «Te toca» o «Sigue solo» con un solo botón y ⋯, la venta, el cobro
 * y el pie con «Ver en Agenda» y «Cambiar la hora» (solo ahí). Lo que se hace con la cita sale de
 * `useAppointmentActions`, el mismo de la Agenda y de Ventas; confirmar el pago, del cajón del pedido.
 */

/** Los pasos de la cita a lo ancho: Cita · Pago · Llegada · Atención, con lo que pasa ahora. */
function CitaSteps({ appointment }: { appointment: AppointmentDetail }) {
  const { now, cells } = citaPathOf(appointment)
  return (
    <section
      aria-label="Los pasos"
      className="elevated flex min-w-0 flex-col gap-2 rounded-xl border bg-card p-3"
    >
      <p className="text-sm">
        <span className="text-muted-foreground">Ahora · </span>
        <b className="font-semibold">{now}</b>
      </p>
      <PathCells
        compact
        label="Pasos de la cita"
        cells={cells.map((c) => ({
          key: c.key,
          label: c.label,
          status: c.status,
          done: null,
          next: null,
        }))}
      />
    </section>
  )
}

/** «Te toca» o «Sigue solo»: lo que espera a quien mira, con su único botón y el ⋯ de la cita. */
export function TurnCard({
  label,
  person,
  text,
  button,
  onOpen,
  menu,
}: {
  label: string
  person: boolean
  text: string
  button: string | null
  onOpen: () => void
  menu: ReactNode
}) {
  return (
    <section
      aria-label={label}
      className={cn(
        "flex flex-col gap-3 rounded-2xl border p-4",
        person ? "border-primary/25 bg-primary-soft/60" : "bg-card",
      )}
    >
      <div className="-my-1 flex items-center justify-between gap-2">
        <h3
          className={cn(
            "text-xs font-bold tracking-wide uppercase",
            person ? "text-primary" : "text-muted-foreground",
          )}
        >
          {label}
        </h3>
        {menu}
      </div>
      <p className="text-sm">{text}</p>
      {button ? (
        <Button className="min-h-11 w-full" onClick={onOpen}>
          {button}
        </Button>
      ) : null}
    </section>
  )
}

function useChatAppointment(orderId: string) {
  const { store } = useStoreContext()
  const orderPanel = useChatOrder(orderId)
  const appointmentId =
    (orderPanel.order as { appointmentId?: string | null } | undefined)?.appointmentId ?? null
  const detail = useQuery({
    queryKey: APPOINTMENT_KEY(store.id, appointmentId ?? ""),
    enabled: Boolean(appointmentId),
    queryFn: async () =>
      (
        await api<{ appointment: AppointmentDetail }>(
          `/api/stores/${store.id}/appointments/${appointmentId}`,
        )
      ).appointment,
  })
  const actions = useAppointmentActions({ onDone: () => void detail.refetch() })
  const drawer = useOrderDrawer()
  const can = (permission: string) => store.permissions.includes(permission)
  const a = detail.data
  const now = new Date()
  const m = (cents: number) => money(cents, a?.currency ?? store.currency)
  const task = a ? serviceTaskOf(a, m, now, store.timeZone, can("payments.confirm")) : null
  // Atendida y con saldo, sin otro paso pendiente: toca anotar el pago, el mismo del cajón del pedido.
  const collect =
    a && !task && a.state === "attended" && !a.balance.paid && a.balance.dueCents > 0
      ? {
          text: `Falta cobrar ${m(a.balance.dueCents)}. Anota el pago cuando lo reciba.`,
          button: actionName("proof"),
        }
      : null
  const follow = a ? serviceFollowText(a, now, store.timeZone, m) : null
  const open = a ? a.state === "scheduled" || a.state === "no_show" : false
  // El ⋯: «Confirmar asistencia» solo antes de que llegue; «No vino», solo pasada la hora.
  const menu: ("confirm_attendance" | "cancel" | "no_show")[] = []
  if (a?.state === "scheduled") {
    if (a.attendance !== "confirmed" && !a.arrivedAt) menu.push("confirm_attendance")
    menu.push("cancel")
    if (canNoShow(a, now)) menu.push("no_show")
  }

  const body = detail.isError ? (
    <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  ) : orderPanel.detail.isError ? null : !a ? (
    <LoadingState message="Cargando la cita" />
  ) : (
    <div className="flex flex-col gap-5">
      <CitaSteps appointment={a} />
      <TurnCard
        label={task || collect ? "Te toca" : (follow?.label ?? "Sigue solo")}
        person={Boolean(task || collect)}
        text={task ? task.text : (collect?.text ?? follow?.text ?? "")}
        // «Cambiar la hora» va solo al pie: aquí no se repite.
        button={task ? (task.action !== "move" ? task.button : null) : (collect?.button ?? null)}
        onOpen={() => {
          if (!task && collect) return drawer.switchTo(a.orderId, "proof")
          if (!task || task.action === "move") return
          if (task.action === "confirm") drawer.switchTo(a.orderId, "confirm")
          else actions.open(task.action, a)
        }}
        menu={
          menu.length > 0 ? (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0"
                    aria-label={`Más: la cita ${a.number}`}
                  />
                }
              >
                <MoreHorizontal aria-hidden />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-56">
                {menu.map((item) => (
                  <DropdownMenuItem
                    key={item}
                    className="min-h-11"
                    onClick={() => actions.open(item, a)}
                  >
                    {appointmentName(item)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null
        }
      />
      <Block
        title={`Venta ${a.number}`}
        actions={<Badge variant="outline">{citaPathOf(a).now}</Badge>}
      >
        <div className="flex flex-col gap-3 text-sm">
          <div className="flex items-center gap-3">
            <Photo
              storeId={store.id}
              photoId={a.photoId ?? null}
              alt=""
              className="size-12 shrink-0 rounded-xl"
            />
            <div className="min-w-0 flex-1">
              <b className="block truncate">{a.serviceName}</b>
              <span className="text-xs text-muted-foreground">
                {a.durationMinutes ? `${durationText(a.durationMinutes)} · ` : ""}
                {placesText([a.place as ServicePlace])}
              </span>
            </div>
            <b className="tabular-nums">{m(a.totalCents)}</b>
          </div>
          <div className="flex flex-col gap-1 rounded-xl bg-muted/50 p-3">
            <b className="flex items-center gap-2">
              <CalendarDays className="size-4 shrink-0" aria-hidden />
              {dateChip(a.startsAt, a.endsAt, store.timeZone)}
            </b>
            <span className="text-muted-foreground">
              {a.staffName}
              {a.arrivedAt ? ` · Llegó ${clockOf(a.arrivedAt, store.timeZone)}` : ""}
            </span>
          </div>
          {a.state === "cancelled" ? (
            <p className="text-muted-foreground">
              Cita cancelada{a.cancelReason ? `: ${a.cancelReason}` : ""}
            </p>
          ) : (
            <div className="flex flex-col gap-1 border-t pt-3">
              <div className="flex justify-between gap-2">
                <b>{a.paymentName ?? "Pago en el local"}</b>
                {a.advanceCents > 0 && a.totalCents > 0 ? (
                  <span className="text-muted-foreground">
                    Adelanto del {Math.round((a.advanceCents / a.totalCents) * 100)} %
                  </span>
                ) : null}
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-muted-foreground">Cobrado</span>
                <span className="tabular-nums">{m(a.balance.confirmedCents)}</span>
              </div>
              {a.balance.pendingCents > 0 ? (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Por confirmar</span>
                  <span className="tabular-nums">{m(a.balance.pendingCents)}</span>
                </div>
              ) : null}
              {a.balance.dueCents > 0 ? (
                <div className="flex justify-between gap-2">
                  <span className="text-muted-foreground">Falta cobrar</span>
                  <b className="tabular-nums">{m(a.balance.dueCents)}</b>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </Block>
    </div>
  )

  const footer = a ? (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        className="min-h-11 flex-1"
        render={
          <Link
            to="/s/$id/agenda"
            params={{ id: store.id }}
            search={{ day: dayOf(a.startsAt, store.timeZone), appointment: a.id }}
          />
        }
      >
        Ver en Agenda
      </Button>
      {open ? (
        <Button
          variant="outline"
          className="min-h-11 flex-1"
          onClick={() => actions.open("move", a)}
        >
          {appointmentName("move")}
        </Button>
      ) : null}
    </div>
  ) : null
  return {
    body,
    footer,
    sheet: orderPanel.sheet,
    actionsSheet: actions.sheet,
    appointment: a,
    order: orderPanel.order,
  }
}

/** Al lado del chat (escritorio): el cuerpo se desplaza y el pie queda abajo. */
export function AppointmentColumn({ orderId }: { orderId: string }) {
  const panel = useChatAppointment(orderId)
  return (
    <div className="flex h-full min-h-0 flex-col">
      {panel.sheet}
      {panel.actionsSheet}
      <ScrollArea className="min-h-0 flex-1">
        <div className="pt-3 pr-3">{panel.body}</div>
      </ScrollArea>
      <div className="pt-3 pr-3">{panel.footer}</div>
    </div>
  )
}

/** En el celular: hoja a pantalla completa con «‹ Volver», como la del pedido. */
export function AppointmentSheet({
  orderId,
  onBack,
  onCustomer,
}: {
  orderId: string
  onBack: () => void
  onCustomer?: () => void
}) {
  const { store } = useStoreContext()
  const panel = useChatAppointment(orderId)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    root.current?.focus()
  }, [])
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={panel.appointment ? `Cita ${panel.appointment.number}` : "Cita"}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") onBack()
      }}
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none sm:left-auto sm:w-[28rem] sm:border-l sm:shadow-xl"
    >
      <header className="grid min-h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b px-2">
        <Button
          variant="ghost"
          className="min-h-11 justify-self-start text-primary"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden />
          Volver
        </Button>
        <h2 className="text-sm font-medium text-muted-foreground">
          {panel.appointment ? `Cita ${panel.appointment.number}` : "Cita"}
        </h2>
        <span className="flex items-center gap-1 justify-self-end">
          {onCustomer ? (
            <Button variant="ghost" className="min-h-11" onClick={onCustomer}>
              Ver clienta
            </Button>
          ) : null}
          {panel.order ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Ver la venta"
              render={
                <Link
                  to="/s/$id/orders/$orderId"
                  params={{ id: store.id, orderId: panel.order.id }}
                />
              }
            >
              <ExternalLink aria-hidden />
            </Button>
          ) : null}
        </span>
      </header>
      {panel.sheet}
      {panel.actionsSheet}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{panel.body}</div>
      <div className="border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {panel.footer}
      </div>
    </div>
  )
}

/**
 * La clienta que todavía no tiene cita: «Agendar cita» abre el cajón con ella y su chat ya puestos.
 * Va en la pestaña «Cita» y arriba de su ficha en el celular.
 */
export function BookCard({
  chat,
}: {
  chat: { id: string; name: string | null; customerId: string | null }
}) {
  const [open, setOpen] = useState(false)
  const first = chat.name?.trim().split(/\s+/)[0]
  return (
    <section aria-label="Cita" className="flex flex-col gap-3 rounded-2xl border bg-card p-4">
      <h3 className="text-xs font-bold tracking-wide text-muted-foreground uppercase">Cita</h3>
      <p className="text-sm">
        {first ? `${first} todavía no tiene una cita.` : "Todavía no tiene una cita."}
      </p>
      <Button className="min-h-11 w-full" onClick={() => setOpen(true)}>
        <CalendarPlus aria-hidden />
        {appointmentName("book")}
      </Button>
      <BookDrawer
        open={open}
        onClose={() => setOpen(false)}
        initial={{
          customer: { id: chat.customerId, ...(chat.name ? { name: chat.name } : {}) },
          conversationId: chat.id,
        }}
      />
    </section>
  )
}

/** La pestaña «Cita» de un chat sin cita, al lado (escritorio). */
export function BookColumn({
  chat,
}: {
  chat: { id: string; name: string | null; customerId: string | null }
}) {
  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="pt-3 pr-3">
        <BookCard chat={chat} />
      </div>
    </ScrollArea>
  )
}
