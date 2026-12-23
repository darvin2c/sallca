import { toast } from "@shared/ui"
import {
  ConfirmDialog,
  FormDrawer,
  RadioChips,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"
import { z } from "zod"
import { MoveDrawer, refreshAppointments } from "./agenda-move"
import { useDeliveryOptions } from "./deliveries"
import { appointmentDone, appointmentName } from "./lib/action-words"
import { api } from "./lib/api"
import {
  APPOINTMENT_KEY,
  type Appointment,
  type AppointmentDetail,
  whenWords,
} from "./lib/appointments"
import type { AppointmentAction } from "./lib/my-turn"
import { money } from "./lib/store"
import { CancelMoney, type CancelPreview } from "./order/cancel-money"
import { useStoreContext } from "./stores"

export { refreshAppointments } from "./agenda-move"

type Target = Pick<Appointment, "id" | "startsAt" | "staffUserId" | "version"> &
  Partial<Appointment>
type Open = Exclude<AppointmentAction, "book" | "block">

/** La cita entera (su venta, su saldo y quién atiende): lo que piden las ventanas de cada acción. */
export function useAppointmentDetail(id: string | null) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: APPOINTMENT_KEY(store.id, id ?? ""),
    enabled: Boolean(id),
    queryFn: async () =>
      (await api<{ appointment: AppointmentDetail }>(`/api/stores/${store.id}/appointments/${id}`))
        .appointment,
  })
}

/**
 * Las acciones de una cita, una sola vez para la Agenda, la Bandeja y Ventas (una acción, una forma:
 * mismo nombre, misma ventana y misma respuesta, `APPOINTMENT_WORDS`). `open` abre la ventana de la
 * acción (cambiar la hora, cancelar con lo que pasa con el dinero, atendida con su cobro, «No vino»)
 * o la hace si no pide nada («Llegó», «Confirmar asistencia»); `sheet` se pinta una vez en la pantalla.
 * Al terminar pone al día la Agenda, la cita, Ventas y la Bandeja y llama a `onDone`.
 */
export function useAppointmentActions(options: { onDone?: () => void } = {}): {
  open: (
    action: Open,
    appointment: Target,
    /** Para «Cambiar la hora»: lo que ya se eligió (al arrastrar en la Agenda). */
    initial?: { startsAt?: string; staffUserId?: string },
  ) => void
  sheet: ReactNode
} {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [current, setCurrent] = useState<{
    action: "move" | "cancel" | "attended" | "no_show" | "address"
    appointment: Target
    initial?: { startsAt?: string; staffUserId?: string }
  } | null>(null)
  const close = () => setCurrent(null)
  const done = () => {
    close()
    options.onDone?.()
  }
  // «Llegó» y «Confirmar asistencia» solo anotan un hecho: no piden nada más.
  const note = useMutation({
    mutationFn: ({ path, id }: { path: "arrived" | "confirm"; id: string; done: string }) =>
      api(`/api/stores/${store.id}/appointments/${id}/${path}`, { method: "POST", body: {} }),
    onSuccess: async (_, vars) => {
      await refreshAppointments(queryClient, store.id)
      toast.success(vars.done)
      options.onDone?.()
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : "No se pudo anotar"),
  })
  const open = (
    action: Open,
    appointment: Target,
    initial?: { startsAt?: string; staffUserId?: string },
  ) => {
    if (action === "arrived")
      return note.mutate({ path: "arrived", id: appointment.id, done: appointmentDone("arrived") })
    if (action === "confirm_attendance")
      return note.mutate({
        path: "confirm",
        id: appointment.id,
        done: appointmentDone("confirm_attendance"),
      })
    setCurrent({ action, appointment, initial })
  }
  return {
    open,
    sheet: current ? (
      current.action === "move" ? (
        <MoveFor key={current.appointment.id} current={current} onClose={close} onMoved={done} />
      ) : current.action === "cancel" ? (
        <CancelDrawer
          key={current.appointment.id}
          id={current.appointment.id}
          onClose={close}
          onDone={done}
        />
      ) : current.action === "address" ? (
        <AddressDrawer
          key={current.appointment.id}
          appointment={current.appointment}
          onClose={close}
          onDone={done}
        />
      ) : current.action === "attended" ? (
        <AttendedDrawer
          key={current.appointment.id}
          id={current.appointment.id}
          onClose={close}
          onDone={done}
        />
      ) : (
        <NoShowDialog
          key={current.appointment.id}
          appointment={current.appointment}
          onClose={close}
          onDone={done}
        />
      )
    ) : null,
  }
}

/** «Cambiar la hora» necesita el servicio de la cita: se pide entera si quien llamó no la trajo. */
function MoveFor({
  current,
  onClose,
  onMoved,
}: {
  current: { appointment: Target; initial?: { startsAt?: string; staffUserId?: string } }
  onClose: () => void
  onMoved: () => void
}) {
  const known = current.appointment as Partial<AppointmentDetail> & Target
  const full = useAppointmentDetail(known.productId ? null : known.id)
  const appointment = known.productId ? known : full.data
  if (!appointment) return null
  return (
    <MoveDrawer
      appointment={{
        ...appointment,
        productId: appointment.productId ?? "",
        serviceName: appointment.serviceName ?? "",
        customerName: appointment.customerName ?? "",
      }}
      initial={current.initial}
      onClose={onClose}
      onMoved={onMoved}
    />
  )
}

/* --------------------------------------------------------------- Cambiar la dirección */

/** La dirección de una cita a domicilio: escribirla si faltaba o corregirla. */
function AddressDrawer({
  appointment,
  onClose,
  onDone,
}: {
  appointment: Target
  onClose: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const form = useAppForm({
    defaultValues: { address: appointment.address ?? "" },
    validators: {
      onSubmit: z.object({ address: z.string().trim().min(1, "Escribe la dirección") }),
    },
    onSubmit: async ({ value }) => {
      await api(`/api/stores/${store.id}/appointments/${appointment.id}/address`, {
        method: "POST",
        body: { address: value.address.trim() },
      })
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("address"))
      onDone()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      dock={false}
      onClose={onClose}
      title={appointmentName("address")}
      submitLabel={appointmentName("address")}
    >
      <form.AppField name="address">
        {(field) => (
          <field.TextareaField
            label="Dirección"
            rows={3}
            maxLength={300}
            description="Con su distrito y una referencia."
          />
        )}
      </form.AppField>
    </FormDrawer>
  )
}

/* -------------------------------------------------------------------------- No vino */

function NoShowDialog({
  appointment,
  onClose,
  onDone,
}: {
  appointment: Target
  onClose: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const run = useMutation({
    mutationFn: () =>
      api(`/api/stores/${store.id}/appointments/${appointment.id}/no-show`, {
        method: "POST",
        body: {},
      }),
    onSuccess: async () => {
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("no_show"))
      onDone()
    },
  })
  return (
    <ConfirmDialog
      open
      variant="default"
      title={appointmentName("no_show")}
      description={`La cita ${whenWords(appointment.startsAt, store.timeZone)} queda como «No vino». La venta sigue abierta${(appointment.balance?.dueCents ?? 0) > 0 ? ", pero deja de sumar en «Falta cobrar»" : ""}: después puedes darle otra hora o cancelar la cita.`}
      confirmLabel={appointmentName("no_show")}
      pending={run.isPending}
      error={run.isError ? (run.error as Error).message : null}
      onConfirm={() => run.mutate()}
      onClose={onClose}
    />
  )
}

/* ---------------------------------------------------------------------- Cancelar cita */

const cancelSchema = z.object({
  reason: z.string().trim().min(3, "Escribe el motivo, con al menos 3 letras"),
  by: z.enum(["customer", "business", "other"]),
  refundAll: z.boolean(),
  how: z.enum(["done", "later"]),
  methodId: z.string(),
})

const CANCELLED_BY = [
  { value: "customer", label: "Ella avisó" },
  { value: "business", label: "La tienda" },
  { value: "other", label: "Otro motivo" },
] as const

/**
 * «Cancelar cita»: anula su venta (la regla de siempre). Con dinero pagado, dice lo que pasaría con
 * él antes de confirmar; gestorIA no mueve el dinero: se devuelve desde tu app y aquí se anota.
 */
export function CancelDrawer({
  id,
  onClose,
  onDone,
}: {
  id: string
  onClose: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const detail = useAppointmentDetail(id)
  const { payments } = useDeliveryOptions()
  const methods = payments.filter((m) => m.isActive && m.collection !== "link")
  const form = useAppForm({
    defaultValues: {
      reason: "",
      by: "customer" as "customer" | "business" | "other",
      refundAll: false,
      how: "later" as "done" | "later",
      methodId: "",
    },
    validators: { onSubmit: cancelSchema },
    onSubmit: async ({ value }) => {
      const owes = Boolean(plan && plan.refundCents > 0 && plan.refundingCents === 0)
      await api(`/api/stores/${store.id}/appointments/${id}/cancel`, {
        method: "POST",
        body: {
          reason: value.reason.trim(),
          by: value.by,
          ...(plan && plan.paidCents > 0
            ? {
                refundAll: value.refundAll,
                refund:
                  owes && value.how === "done"
                    ? { methodId: value.methodId || methods[0]?.id || null }
                    : null,
              }
            : {}),
        },
      })
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("cancel"))
      onDone()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const method = methods.find((m) => m.id === (values.methodId || methods[0]?.id))
  const preview = useQuery({
    queryKey: [
      "appointment",
      store.id,
      id,
      "cancel-preview",
      values.refundAll,
      values.how,
      method?.name,
    ],
    queryFn: () =>
      api<CancelPreview>(`/api/stores/${store.id}/appointments/${id}/cancel/preview`, {
        method: "POST",
        body: {
          refundAll: values.refundAll,
          methodName: values.how === "done" ? (method?.name ?? null) : null,
        },
      }),
    placeholderData: keepPreviousData,
  })
  const plan = preview.data
  const cur = detail.data?.currency ?? store.currency
  const owes = Boolean(plan && plan.refundCents > 0 && plan.refundingCents === 0)
  return (
    <FormDrawer
      {...surface}
      open
      dock={false}
      onClose={onClose}
      title={appointmentName("cancel")}
      description={
        detail.data
          ? `${detail.data.customerName} · ${detail.data.serviceName}, ${whenWords(detail.data.startsAt, store.timeZone)}. La hora queda libre.`
          : undefined
      }
      isLoading={detail.isPending || preview.isPending}
      submitDisabled={preview.isPlaceholderData}
      submitLabel={appointmentName("cancel")}
    >
      <form.AppField name="reason">
        {(field) => (
          <field.TextareaField
            label="Motivo"
            rows={3}
            maxLength={300}
            placeholder="Por ejemplo: se enfermó, pidió otro día"
            description="Queda escrito en la venta, con tu nombre."
          />
        )}
      </form.AppField>
      <form.AppField name="by">
        {(field) => (
          <field.Group legend="Quién canceló" id="cancel-by">
            {(control) => (
              <RadioChips
                id={control.id}
                aria-label="Quién canceló"
                value={field.state.value}
                options={CANCELLED_BY}
                onChange={(next) => field.handleChange(next)}
                onBlur={control.onBlur}
              />
            )}
          </field.Group>
        )}
      </form.AppField>
      {preview.isError ? (
        <p role="alert" className="text-sm text-destructive">
          No se pudo ver qué pasa con el dinero. Cierra y vuelve a abrir la cita.
        </p>
      ) : null}
      {plan && plan.paidCents > 0 ? (
        <div className="flex flex-col gap-3 text-sm">
          <CancelMoney plan={plan} refunded={values.how === "done"} money={(c) => money(c, cur)} />
          <p className="text-muted-foreground">
            gestorIA no mueve el dinero: lo devuelves desde tu app y aquí lo anotas.
          </p>
          {plan.ruleKeptCents > 0 ? (
            <form.AppField name="refundAll">
              {(field) => (
                <field.CheckboxField
                  label="Devolverle todo esta vez"
                  description={`Esta vez no te quedas los ${money(plan.ruleKeptCents, cur)} de tu regla del adelanto.`}
                />
              )}
            </form.AppField>
          ) : null}
          {plan.refundCents > 0 && plan.refundingCents > 0 ? (
            <p className="text-muted-foreground">
              La pasarela está devolviendo {money(plan.refundingCents, cur)}.
            </p>
          ) : null}
          {owes ? (
            <>
              <form.AppField name="how">
                {(field) => (
                  <field.Group legend="La devolución" id="cancel-how">
                    {(control) => (
                      <RadioChips
                        id={control.id}
                        aria-label="La devolución"
                        value={field.state.value}
                        options={[
                          { value: "later", label: "La devuelvo después" },
                          { value: "done", label: "Ya se la devolví" },
                        ]}
                        onChange={(next) => field.handleChange(next)}
                        onBlur={control.onBlur}
                      />
                    )}
                  </field.Group>
                )}
              </form.AppField>
              {values.how === "done" && methods.length > 0 ? (
                <form.AppField name="methodId">
                  {(field) => (
                    <field.SelectField
                      label="Con qué se la devolviste"
                      options={methods.map((m) => ({ value: m.id, label: m.name }))}
                    />
                  )}
                </form.AppField>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
      {plan?.notice ? (
        <p className="text-sm text-muted-foreground">Le avisamos por su chat: «{plan.notice}»</p>
      ) : null}
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------------- Atendida */

/**
 * «Atendida»: cierra la venta como atendida y la cita como atendida. Si falta cobrar (se cobra en el
 * local), aquí se anota lo cobrado con su medio.
 */
function AttendedDrawer({
  id,
  onClose,
  onDone,
}: {
  id: string
  onClose: () => void
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const detail = useAppointmentDetail(id)
  const { payments } = useDeliveryOptions()
  const appointment = detail.data
  const toCollect = appointment && !appointment.balance.paid ? appointment.balance.dueCents : 0
  // Se cobra con un medio «en el local»: los de la tienda que se cobran al recibir.
  const methods = payments.filter((m) => m.isActive && m.collection === "on_delivery")
  const form = useAppForm({
    defaultValues: { methodId: "" },
    validators: {
      // Con varios medios se elige: cobrar con el primero sin decirlo descuadra la caja.
      onSubmit: z.object({
        methodId: z
          .string()
          .refine((v) => v || toCollect === 0 || methods.length < 2, "Elige con qué te pagó"),
      }),
    },
    onSubmit: async ({ value }) => {
      await api(`/api/stores/${store.id}/appointments/${id}/attended`, {
        method: "POST",
        body:
          toCollect > 0
            ? {
                collectedCents: toCollect,
                methodId: value.methodId || methods[0]?.id || null,
                notify: false,
              }
            : { notify: false },
      })
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("attended"))
      onDone()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      dock={false}
      onClose={onClose}
      title={appointmentName("attended")}
      description={
        appointment
          ? `${appointment.customerName} · ${appointment.serviceName}, ${whenWords(appointment.startsAt, store.timeZone)}.`
          : undefined
      }
      isLoading={detail.isPending}
      submitLabel={appointmentName("attended")}
    >
      {appointment && toCollect > 0 ? (
        <>
          <p className="text-sm">
            Falta cobrar {money(toCollect, appointment.currency)}
            {appointment.paymentName ? ` (${appointment.paymentName})` : ""}. Al anotarla como
            atendida queda cobrado con{" "}
            {methods.length === 1 ? methods[0]?.name : "el medio que elijas"}.
          </p>
          {methods.length === 1 ? null : methods.length > 1 ? (
            <form.AppField name="methodId">
              {(field) => (
                <field.SelectField
                  label="Con qué te pagó"
                  options={methods.map((m) => ({ value: m.id, label: m.name }))}
                />
              )}
            </form.AppField>
          ) : (
            <p role="alert" className="text-sm text-destructive">
              La tienda no tiene un medio para cobrar en el local: agrégalo en Ajustes → Cobros.
            </p>
          )}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          La venta ya está pagada: queda atendida y la cita cerrada.
        </p>
      )}
    </FormDrawer>
  )
}
