import { FieldGroup, toast } from "@shared/ui"
import { DatePickerButton, FormDrawer, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQueryClient } from "@tanstack/react-query"
import { type FreeSlot, isOutside, SlotChips, useFreeDay } from "./agenda-slots"
import { appointmentDone, appointmentName } from "./lib/action-words"
import { api } from "./lib/api"
import {
  AGENDA_KEY,
  type Appointment,
  type AppointmentDetail,
  clockOf,
  dayOf,
  whenWords,
} from "./lib/appointments"
import { useStoreContext } from "./stores"

/** Lo que se ponen al día al cambiar una cita: la Agenda, la cita, Ventas, el pedido y la Bandeja. */
export function refreshAppointments(
  queryClient: ReturnType<typeof useQueryClient>,
  storeId: string,
) {
  return Promise.all(
    [
      AGENDA_KEY(storeId),
      ["appointment", storeId],
      ["pedidos", storeId],
      ["pedido", storeId],
      ["inbox", storeId],
      ["despachos-resumen", storeId],
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )
}

type MoveTarget = Pick<
  Appointment,
  "id" | "startsAt" | "staffUserId" | "version" | "productId" | "serviceName" | "customerName"
> &
  Partial<Appointment>

/**
 * «Cambiar la hora»: la misma cita y la misma venta, en otra hora o con otra persona. Nunca mueve sin
 * confirmar: arrastrar en la Agenda solo abre esto ya lleno (`initial`). El servidor dice si la hora
 * se cruza con otra cita; una hora fuera de las libres se agenda a sabiendas.
 */
export function MoveDrawer({
  appointment,
  initial,
  open = true,
  onClose,
  onMoved,
}: {
  appointment: MoveTarget
  /** Lo ya elegido, al arrastrar: la hora (ISO) y la persona de donde se soltó. */
  initial?: { startsAt?: string; staffUserId?: string }
  open?: boolean
  onClose: () => void
  onMoved?: (appointment: AppointmentDetail) => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const startsAt = initial?.startsAt ?? appointment.startsAt
  const form = useAppForm({
    defaultValues: {
      day: dayOf(startsAt, store.timeZone),
      startsAt,
      staffUserId: initial?.staffUserId ?? appointment.staffUserId,
    },
    onSubmit: async ({ value }) => {
      const moved = await api<{ appointment: AppointmentDetail }>(
        `/api/stores/${store.id}/appointments/${appointment.id}/move`,
        {
          method: "POST",
          body: {
            startsAt: new Date(value.startsAt).toISOString(),
            staffUserId: value.staffUserId,
            outsideHours: isOutside(slots, value.startsAt),
            version: appointment.version,
          },
        },
      )
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("move"))
      onMoved?.(moved.appointment)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const day = useStore(form.store, (s) => s.values.day)
  const chosen = useStore(form.store, (s) => s.values.startsAt)
  const staffUserId = useStore(form.store, (s) => s.values.staffUserId)
  const free = useFreeDay(appointment.productId, day)
  const slots: FreeSlot[] = free.data?.days[0]?.slots ?? []
  const slot = slots.find((s) => Date.parse(s.startsAt) === Date.parse(chosen))
  const timeZone = free.data?.timeZone ?? store.timeZone
  const outside = Boolean(free.data) && isOutside(slots, chosen)
  return (
    <FormDrawer
      {...surface}
      open={open}
      onClose={onClose}
      title={appointmentName("move")}
      description={`${appointment.customerName} · ${appointment.serviceName}. Ahora: ${whenWords(appointment.startsAt, store.timeZone)}.`}
      submitLabel={appointmentName("move")}
      dock={false}
    >
      <FieldGroup>
        <form.AppField
          name="day"
          listeners={{
            onChange: ({ value }) => {
              // Otro día: la hora de antes ya no vale; se elige entre las libres.
              if (value !== dayOf(form.getFieldValue("startsAt"), store.timeZone))
                form.setFieldValue("startsAt", "")
            },
          }}
        >
          {(field) => (
            <field.Group legend="Día" id="move-day">
              {(control) => (
                <DatePickerButton
                  id={control.id}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next)}
                  aria-label="Día de la cita"
                  className="w-full"
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="startsAt">
          {(field) => (
            <field.Group
              legend="Hora"
              id="move-time"
              description={
                free.data?.days[0]?.closed
                  ? `${free.data.days[0].closed}: no hay horas libres.`
                  : free.isPending
                    ? "Buscando horas libres…"
                    : slots.length === 0
                      ? "No quedan horas libres ese día."
                      : undefined
              }
            >
              {(control) => (
                <SlotChips
                  id={control.id}
                  aria-label="Hora de la cita"
                  aria-describedby={control.describedBy}
                  onBlur={control.onBlur}
                  slots={slots}
                  value={field.state.value}
                  timeZone={timeZone}
                  onChange={(next) => field.handleChange(next)}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        {slot && slot.staff.length > 1 ? (
          <form.AppField name="staffUserId">
            {(field) => (
              <field.SelectField
                label="Quién atiende"
                options={slot.staff.map((p) => ({ value: p.userId, label: p.name }))}
              />
            )}
          </form.AppField>
        ) : null}
        {outside && chosen ? (
          <p className="text-sm text-muted-foreground">
            {clockOf(chosen, timeZone)} no figura entre las horas libres: se agenda fuera del
            horario, a sabiendas. Si se cruza con otra cita de{" "}
            {staffUserId === appointment.staffUserId ? "la misma persona" : "esa persona"}, gestorIA
            lo dirá.
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">
          El dinero registrado se queda con la venta y la asistencia vuelve a quedar por confirmar.
        </p>
      </FieldGroup>
    </FormDrawer>
  )
}
