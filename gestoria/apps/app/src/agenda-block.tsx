import { Button, toast } from "@shared/ui"
import {
  DatePickerButton,
  FormDrawer,
  minutesToInstant,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { appointmentDone, appointmentName } from "./lib/action-words"
import { api } from "./lib/api"
import { AGENDA_KEY, clockOf, dayOf, whenWords } from "./lib/appointments"
import { storeToday } from "./lib/orders"
import { useStoreContext } from "./stores"

interface BlockRow {
  id: string
  staffUserId: string | null
  startsAt: string
  endsAt: string
  reason: string | null
}

const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number)
  return (h ?? 0) * 60 + (m ?? 0)
}

/**
 * «Bloquear»: un rato en que alguien (o todo el local) no atiende. No cancela citas: las horas libres
 * lo descuentan, y si cruza citas ya agendadas, lo dice para que la persona decida qué hace con ellas.
 * Debajo, los bloqueos que vienen, cada uno con «Quitar».
 */
export function BlockDrawer({
  open,
  onClose,
  day,
  staff,
}: {
  open: boolean
  onClose: () => void
  /** El día que se está mirando: donde empieza el bloqueo. */
  day: string
  staff: { userId: string; name: string }[]
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const from = day < storeToday(store.timeZone) ? storeToday(store.timeZone) : day
  const blocks = useQuery({
    queryKey: [...AGENDA_KEY(store.id), "blocks", from],
    enabled: open,
    queryFn: async () =>
      (
        await api<{ blocks: BlockRow[] }>(
          `/api/stores/${store.id}/schedule/blocks?from=${from}&to=${from.slice(0, 4)}-12-31`,
        )
      ).blocks,
  })
  const remove = useMutation({
    mutationFn: (id: string) =>
      api(`/api/stores/${store.id}/schedule/blocks/${id}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: AGENDA_KEY(store.id) })
      toast.success("Bloqueo quitado")
    },
  })
  const form = useAppForm({
    defaultValues: { staffUserId: "", day: from, from: "13:00", to: "14:00", reason: "" },
    validators: {
      onSubmit: ({ value }) =>
        toMinutes(value.to) <= toMinutes(value.from)
          ? { fields: { to: "Termina después de empezar" } }
          : undefined,
    },
    onSubmit: async ({ value }) => {
      const made = await api<{ id: string; crossedAppointments: number }>(
        `/api/stores/${store.id}/schedule/blocks`,
        {
          method: "POST",
          body: {
            staffUserId: value.staffUserId || null,
            startsAt: minutesToInstant(value.day, toMinutes(value.from), store.timeZone),
            endsAt: minutesToInstant(value.day, toMinutes(value.to), store.timeZone),
            reason: value.reason.trim() || null,
          },
        },
      )
      await queryClient.invalidateQueries({ queryKey: AGENDA_KEY(store.id) })
      toast.success(
        made.crossedAppointments > 0
          ? `${appointmentDone("block")}. Cruza ${made.crossedAppointments} ${made.crossedAppointments === 1 ? "cita" : "citas"} ya agendadas: siguen en pie.`
          : appointmentDone("block"),
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const nameOf = (id: string | null) => staff.find((p) => p.userId === id)?.name ?? "Todo el local"
  return (
    <FormDrawer
      {...surface}
      open={open}
      onClose={onClose}
      title={appointmentName("block")}
      description="Un rato en que nadie agenda. Las citas que ya hay no se anulan."
      submitLabel={appointmentName("block")}
      dock={false}
    >
      <form.AppField name="staffUserId">
        {(field) => (
          <field.SelectField
            label="Quién"
            options={[
              { value: "", label: "Todo el local" },
              ...staff.map((p) => ({ value: p.userId, label: p.name })),
            ]}
          />
        )}
      </form.AppField>
      <form.AppField name="day">
        {(field) => (
          <field.Group legend="Día" id="block-day">
            {(control) => (
              <DatePickerButton
                id={control.id}
                value={field.state.value}
                onChange={(next) => field.handleChange(next)}
                min={storeToday(store.timeZone)}
                aria-label="Día del bloqueo"
                className="w-full"
              />
            )}
          </field.Group>
        )}
      </form.AppField>
      <div className="grid grid-cols-2 gap-3">
        <form.AppField name="from">
          {(field) => (
            <field.Group legend="Desde" id="block-from">
              {(control) => (
                <TimeSelect
                  id={control.id}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next)}
                  aria-label="Desde"
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <form.AppField name="to">
          {(field) => (
            <field.Group legend="Hasta" id="block-to">
              {(control) => (
                <TimeSelect
                  id={control.id}
                  value={field.state.value}
                  onChange={(next) => field.handleChange(next)}
                  aria-label="Hasta"
                  invalid={control.invalid}
                  aria-describedby={control.describedBy}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
      </div>
      <form.AppField name="reason">
        {(field) => (
          <field.TextField
            label="Motivo"
            maxLength={120}
            placeholder="Por ejemplo: almuerzo, capacitación"
            description="Opcional."
          />
        )}
      </form.AppField>
      {blocks.data && blocks.data.length > 0 ? (
        <section aria-label="Bloqueos que vienen" className="flex flex-col gap-2 border-t pt-3">
          <h3 className="text-sm font-medium">Bloqueos que vienen</h3>
          <ul className="flex flex-col gap-1.5">
            {blocks.data.map((b) => (
              <li key={b.id} className="flex items-center gap-2 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="font-medium">{nameOf(b.staffUserId)}</span> ·{" "}
                  {whenWords(b.startsAt, store.timeZone)}–{clockOf(b.endsAt, store.timeZone)}
                  {dayOf(b.endsAt, store.timeZone) !== dayOf(b.startsAt, store.timeZone)
                    ? " (sigue otro día)"
                    : ""}
                  {b.reason ? ` · ${b.reason}` : ""}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="touch:min-h-11"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(b.id)}
                >
                  Quitar
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </FormDrawer>
  )
}
