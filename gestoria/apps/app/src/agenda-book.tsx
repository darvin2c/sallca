import { FieldGroup, toast } from "@shared/ui"
import {
  type CountryCode,
  DatePickerButton,
  FormDrawer,
  normalizeCountry,
  RadioChips,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRef } from "react"
import { refreshAppointments } from "./agenda-move"
import {
  isOutside,
  nearestSlots,
  SlotChips,
  upcoming,
  useBookableServices,
  useFreeDay,
} from "./agenda-slots"
import { useDeliveryOptions } from "./deliveries"
import { appointmentDone, appointmentName } from "./lib/action-words"
import { momentWords } from "./lib/agenda"
import { api } from "./lib/api"
import { type AppointmentDetail, clockOf, dayOf } from "./lib/appointments"
import type { CustomerList } from "./lib/customers"
import { storeToday } from "./lib/orders"
import { durationText, PLACE_WORDS, type ServicePlace } from "./lib/services"
import { money } from "./lib/store"
import { useStoreContext } from "./stores"

/**
 * «Agendar cita» (`APPOINTMENT_WORDS.book`): el cajón con servicio, quién atiende, día y horas libres
 * (`GET availability`), la clienta (de su ficha, del chat o con nombre y celular) y cómo paga. Lo usan
 * la Agenda (desde el «+» de una hora libre) y la Bandeja (la clienta sin cita). El cobro es el que
 * dice «Cuándo te pagan» de Ajustes, salvo que aquí se elija otro medio.
 */
export function BookDrawer({
  open,
  onClose,
  initial,
  onBooked,
}: {
  open: boolean
  onClose: () => void
  initial?: {
    /** ISO con zona: la hora elegida en la Agenda. */
    startsAt?: string
    staffUserId?: string | null
    productId?: string
    customer?: { id?: string | null; name?: string; phone?: string | null }
    conversationId?: string | null
  }
  onBooked?: (appointment: AppointmentDetail) => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const clientKey = useRef(crypto.randomUUID())
  const services = useBookableServices(open)
  const { payments } = useDeliveryOptions()
  const methods = payments.filter((m) => m.isActive)
  const form = useAppForm({
    defaultValues: {
      // Con el primero puesto, a la vista: así las horas libres se ven de entrada.
      productId: initial?.productId ?? services.data?.[0]?.id ?? "",
      day: initial?.startsAt ? dayOf(initial.startsAt, store.timeZone) : storeToday(store.timeZone),
      staffUserId: initial?.staffUserId ?? "",
      startsAt: initial?.startsAt ?? "",
      customerId: initial?.customer?.id ?? "",
      customerName: initial?.customer?.name ?? "",
      customerPhone: initial?.customer?.phone ?? "",
      paymentMethodId: "",
      place: "",
      address: "",
      query: "",
    },
    validators: {
      onSubmit: ({ value }) => {
        const fields: Record<string, string> = {}
        if (!value.productId) fields.productId = "Elige el servicio"
        if (places.length > 1 && !value.place) fields.place = "Elige dónde se atiende"
        if (!value.startsAt) fields.startsAt = "Elige la hora"
        if (!value.customerId && !value.customerName.trim())
          fields.customerName = "Escribe el nombre de la clienta"
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const booked = await api<{ appointment: AppointmentDetail }>(
        `/api/stores/${store.id}/appointments`,
        {
          method: "POST",
          body: {
            productId: value.productId,
            startsAt: new Date(value.startsAt).toISOString(),
            staffUserId: value.staffUserId || null,
            outsideHours: isOutside(slots, value.startsAt),
            customerId: value.customerId || null,
            customerName: value.customerName.trim(),
            customerPhone: value.customerPhone.trim(),
            ...(initial?.conversationId ? {} : { channel: "counter" }),
            paymentMethodId: value.paymentMethodId || null,
            ...(place ? { place } : {}),
            address: place === "home" ? value.address.trim() : "",
            conversationId: initial?.conversationId ?? null,
            clientKey: clientKey.current,
          },
        },
      )
      await refreshAppointments(queryClient, store.id)
      toast.success(appointmentDone("book"))
      onBooked?.(booked.appointment)
      onClose()
    },
  })
  const surface = useFormSurface(form)
  const values = useStore(form.store, (s) => s.values)
  const list = services.data ?? []
  const { productId } = values
  const service = list.find((s) => s.id === productId)
  const places = service?.places ?? []
  // Con un solo lugar no se pregunta; con varios, se elige.
  const place = places.length === 1 ? places[0] : (values.place as ServicePlace | "")
  const free = useFreeDay(productId || null, values.day, values.staffUserId || null)
  const day = free.data?.days[0]
  // Hoy no se ofrece lo que ya pasó.
  const slots = upcoming(day?.slots ?? [], Date.now())
  const timeZone = free.data?.timeZone ?? store.timeZone
  // Quiénes atienden ese servicio ese día (con «Cualquiera», todos los que salen en alguna hora).
  const anyDay = useFreeDay(productId || null, values.day, null)
  const people = new Map<string, string>()
  for (const slot of anyDay.data?.days[0]?.slots ?? [])
    for (const p of slot.staff) people.set(p.userId, p.name)
  const outside =
    Boolean(free.data) && Boolean(values.startsAt) && isOutside(slots, values.startsAt)
  const near = outside ? nearestSlots(slots, values.startsAt) : []
  const search = useQuery({
    queryKey: ["agenda", store.id, "customers", values.query],
    enabled: open && values.query.trim().length >= 2,
    queryFn: () =>
      api<CustomerList>(
        `/api/stores/${store.id}/customers?q=${encodeURIComponent(values.query.trim())}`,
      ),
  })
  const fixedCustomer = Boolean(initial?.customer?.id)
  return (
    <FormDrawer
      {...surface}
      open={open}
      onClose={onClose}
      title={appointmentName("book")}
      description={initial?.startsAt ? momentWords(initial.startsAt, store.timeZone) : undefined}
      isLoading={services.isPending}
      submitLabel={appointmentName("book")}
      dock={false}
    >
      <FieldGroup>
        {list.length === 0 && !services.isPending ? (
          <p role="alert" className="text-sm text-destructive">
            Todavía no hay servicios para agendar: créalos en el Catálogo.
          </p>
        ) : null}
        <form.AppField
          name="productId"
          listeners={{
            onChange: () => {
              form.setFieldValue("startsAt", "")
              form.setFieldValue("place", "")
            },
          }}
        >
          {(field) => (
            <field.SelectField
              label="Servicio"
              placeholder="Elige el servicio"
              options={list.map((s) => ({
                value: s.id,
                label: `${s.name} · ${durationText(s.durationMinutes)} · ${money(s.listPriceCents, store.currency)}`,
              }))}
            />
          )}
        </form.AppField>
        {places.length > 1 ? (
          <form.AppField name="place">
            {(field) => (
              <field.Group legend="Dónde" id="book-place">
                {(control) => (
                  <RadioChips
                    id={control.id}
                    aria-label="Dónde se atiende"
                    value={field.state.value}
                    options={places.map((p) => ({ value: p, label: PLACE_WORDS[p] }))}
                    onChange={(next) => field.handleChange(next)}
                    onBlur={control.onBlur}
                  />
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
        {place === "home" ? (
          <form.AppField name="address">
            {(field) => (
              <field.TextareaField
                label="Dirección"
                rows={2}
                maxLength={300}
                description="Con su distrito y una referencia. Si todavía no la tienes, la escribes después."
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField
          name="day"
          listeners={{ onChange: () => form.setFieldValue("startsAt", "") }}
        >
          {(field) => (
            <field.Group legend="Día" id="book-day">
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
        <form.AppField
          name="staffUserId"
          listeners={{ onChange: () => form.setFieldValue("startsAt", initial?.startsAt ?? "") }}
        >
          {(field) => (
            <field.SelectField
              label="Quién atiende"
              options={[
                { value: "", label: "Cualquiera" },
                ...[...people.entries()].map(([value, label]) => ({ value, label })),
                // La persona de la columna donde se tocó, aunque no salga libre: se agenda a sabiendas.
                ...(initial?.staffUserId && !people.has(initial.staffUserId)
                  ? [{ value: initial.staffUserId, label: "La de esa columna" }]
                  : []),
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="startsAt">
          {(field) => (
            <field.Group
              legend="Hora"
              id="book-time"
              description={
                day?.closed
                  ? `${day.closed}: no hay horas libres.`
                  : free.data?.missing
                    ? "La tienda todavía no tiene horario de atención."
                    : free.isPending
                      ? "Buscando horas libres…"
                      : slots.length === 0
                        ? "No quedan horas libres ese día."
                        : service
                          ? `${durationText(service.durationMinutes)} cada cita.`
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
        {outside ? (
          <p className="text-sm text-muted-foreground">
            {clockOf(values.startsAt, timeZone)} no figura entre las horas libres: se agenda fuera
            del horario, a sabiendas. Si se cruza con otra cita de esa persona, gestorIA lo dirá.
          </p>
        ) : null}
        {outside && near.length > 0 ? (
          <div className="flex flex-col gap-1.5">
            <p className="text-sm font-medium">Las horas libres más cercanas</p>
            <SlotChips
              aria-label="Horas libres cercanas"
              slots={near}
              showOff={false}
              value={values.startsAt}
              timeZone={timeZone}
              onChange={(next) => form.setFieldValue("startsAt", next)}
            />
          </div>
        ) : null}
        {fixedCustomer ? (
          <p className="text-sm">
            <span className="font-medium">Clienta: </span>
            {initial?.customer?.name}
            {initial?.customer?.phone ? ` · ${initial.customer.phone}` : ""}
          </p>
        ) : (
          <>
            <form.AppField name="query">
              {(field) => (
                <field.TextField
                  label="Buscar una clienta de la tienda"
                  autoComplete="off"
                  description="Opcional: si no la encuentras, escribe su nombre y su celular abajo."
                />
              )}
            </form.AppField>
            {search.data && search.data.customers.length > 0 ? (
              <ul className="flex flex-col gap-1" aria-label="Clientas encontradas">
                {search.data.customers.slice(0, 5).map((c) => (
                  <li key={c.id}>
                    <button
                      type="button"
                      className="flex min-h-9 w-full items-center justify-between rounded-md border px-3 text-left text-sm hover:bg-muted touch:min-h-11"
                      aria-pressed={values.customerId === c.id}
                      onClick={() => {
                        form.setFieldValue("customerId", c.id)
                        form.setFieldValue("customerName", c.name)
                        form.setFieldValue("customerPhone", c.phones[0] ?? "")
                      }}
                    >
                      <span className="font-medium">{c.name}</span>
                      <span className="text-muted-foreground">{c.phones[0] ?? "Sin celular"}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <form.AppField
              name="customerName"
              listeners={{ onChange: () => form.setFieldValue("customerId", "") }}
            >
              {(field) => (
                <field.TextField label="Nombre de la clienta" autoComplete="off" maxLength={120} />
              )}
            </form.AppField>
            <form.AppField name="customerPhone">
              {(field) => (
                <field.PhoneField
                  label="Celular"
                  defaultCountry={normalizeCountry(store.country) as CountryCode | undefined}
                />
              )}
            </form.AppField>
          </>
        )}
        <form.AppField name="paymentMethodId">
          {(field) => (
            <field.SelectField
              label="Cobro"
              description="Sin elegir, se cobra como dice «Cuándo te pagan» en Ajustes."
              options={[
                { value: "", label: "Como lo dice la tienda" },
                ...methods.map((m) => ({ value: m.id, label: m.name })),
              ]}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}
