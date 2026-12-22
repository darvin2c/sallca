/**
 * Agendar o cambiar una presentación (ADR 0264), igual desde la Agenda, un cliente, una conversación
 * o la ficha: con quién, quién presenta, un día y una hora libre de esa persona. El aviso al cliente
 * viene marcado y se lee antes de guardar: es el mismo texto que sale después.
 */
import { Button, cn, Input, toast } from "@shared/ui"
import {
  common,
  DatePickerButton,
  type FieldControl,
  FormDrawer,
  LoadingState,
  PersonAvatar,
  setSubmitErrors,
  submitErrorMessage,
  submitForm,
  TimeSelect,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { Check, Plus } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { ApiError, api } from "../../lib/api"
import { useRole } from "../../lib/session"
import { useClientContacts } from "../arm/client-queries"
import { isSlotClash } from "../arm/slot-clash"
import { ProductMark, useApps } from "../product"
import {
  type AgendaEvent,
  type AgendaPerson,
  dayOf,
  firstName,
  timeOf,
  useAgendaPath,
  useNoticePreview,
  usePresenters,
  useRefreshAgenda,
  weekdayOf,
} from "./agenda-api"
import { addDays, cap, limaDay, limaInstant, limaTime, longDay, nearDay, postJson, viaWords } from "./agenda-words"

/** El cliente elegido: lo que hace falta para decir con quién es. */
export interface BookingClient {
  id: string
  name: string
  product: string
  /** Con quién se habla; sin saberlo (la lista no lo trae) no se dice nada. */
  contact?: string | null
}

/** El cliente de una ficha, para agendarle. */
export const bookingClientOf = (client: {
  id: string
  name: string
  product: string
  contacts: ReadonlyArray<{ name: string; isPrimary: boolean }>
}): BookingClient => ({
  id: client.id,
  name: client.name,
  product: client.product,
  contact: (client.contacts.find((row) => row.isPrimary) ?? client.contacts[0])?.name ?? null,
})

export interface Booking {
  /** La que se cambia; sin ella, una nueva. */
  event?: AgendaEvent
  client?: BookingClient
  /** El cliente ya está dado (una ficha, una fila): no se cambia. */
  lockClient?: boolean
  startsAt?: string
  presenterUserId?: string
  /** Uno que todavía no es cliente (una conversación de la Bandeja). */
  draft?: Partial<NewClient>
  chatId?: string
  /** El correo desde donde se agenda. */
  emailId?: string
}

/** Un cliente que todavía no está: lo mismo aquí y en «Nuevo cliente». */
export interface NewClient {
  name: string
  product: string
  person: string
  /** WhatsApp o correo, en un solo campo. */
  reach: string
}
export const EMPTY_CLIENT: NewClient = { name: "", product: "", person: "", reach: "" }

/** Lo que falta de un cliente nuevo, cada cosa en su campo. */
export function checkNewClient(value: NewClient, ctx: z.RefinementCtx): void {
  const need = (path: keyof NewClient, message: string) => {
    if (!value[path].trim()) ctx.addIssue({ code: "custom", path: [path], message })
  }
  need("name", "Escribe el nombre del negocio")
  need("product", "Elige la app")
  need("person", "Escribe con quién hablas")
  need("reach", "Escribe su WhatsApp o su correo")
}
export const newClientShape = {
  name: z.string().max(160, "Usa como máximo 160 caracteres"),
  product: z.string(),
  person: z.string().max(160, "Usa como máximo 160 caracteres"),
  reach: z.string().max(254, "Usa como máximo 254 caracteres"),
}

const bookingSchema = z
  .object({
    client: z.custom<BookingClient | null>(),
    /** Con quién de ese cliente; vacío, su contacto principal. */
    contactId: z.string(),
    isNew: z.boolean(),
    ...newClientShape,
    startsAt: z.string().min(1, "Elige la hora de la presentación"),
    notify: z.boolean(),
  })
  .superRefine((value, ctx) => {
    if (value.client) return
    if (value.isNew) checkNewClient(value, ctx)
    else
      ctx.addIssue({
        code: "custom",
        path: ["client"],
        message: "Elige con quién es la presentación",
      })
  })

export function BookingDrawer({ booking, onClose }: { booking: Booking | null; onClose: () => void }) {
  if (!booking) return null
  return (
    <BookingForm
      key={booking.event?.id ?? booking.client?.id ?? booking.startsAt ?? "nueva"}
      booking={booking}
      onClose={onClose}
    />
  )
}

/** «+51 987 654 321» o «rosa@correo.com»: el mismo campo, según lo que se escribió. */
export const reachOf = (text: string) => {
  const value = text.trim()
  if (value.includes("@")) return { email: value.toLowerCase() }
  // Un celular del Perú sin el prefijo, como se escribe aquí: los demás llevan su código.
  const digits = value.replace(/[\s().-]/g, "")
  return { phone: /^9\d{8}$/.test(digits) ? `+51${digits}` : value }
}

/** Cómo se llama aquí cada dato que señala el servidor. */
export const NEW_CLIENT_FIELDS: Record<string, keyof NewClient> = {
  "contact.name": "person",
  "contact.phone": "reach",
  "contact.email": "reach",
}
const FIELD_MAP = {
  "newClient.name": "name",
  "newClient.product": "product",
  "newClient.contact.name": "person",
  "newClient.contact.phone": "reach",
  "newClient.contact.email": "reach",
}

const duplicateSchema = z.array(
  z.object({ clientId: z.string().nullable(), words: z.string() }).loose(),
)
export type SameClient = z.infer<typeof duplicateSchema>[number]
/** Los que se parecen, si el servidor preguntó «¿es el mismo?». */
export function sameClientsOf(error: unknown): SameClient[] | null {
  if (!(error instanceof ApiError) || error.shape.code !== "CLIENT_MAYBE_DUPLICATE") return null
  return duplicateSchema.safeParse(error.details.duplicates).data ?? []
}

function BookingForm({ booking, onClose }: { booking: Booking; onClose: () => void }) {
  const { event } = booking
  const path = useAgendaPath()
  const refresh = useRefreshAgenda()
  const today = limaDay()
  const tomorrow = addDays(today, 1)
  const editing = Boolean(event)
  // Lo que ya pasó o se quedó sin quien presente pide otra hora: no se propone la de antes.
  const keep =
    event?.startsAt && !event.presenterAbsent && Date.parse(event.startsAt) > Date.now()
      ? event.startsAt
      : null
  const [picked, setPicked] = React.useState(booking.presenterUserId ?? event?.presenter?.userId)
  const [day, setDay] = React.useState<string | null>(
    booking.startsAt || keep ? dayOf((booking.startsAt ?? keep) as string) : null,
  )
  const [other, setOther] = React.useState(false)
  const [clash, setClash] = React.useState<string | null>(null)
  const [same, setSame] = React.useState<SameClient[] | null>(null)
  // La persona ya vio los parecidos y dijo «Es otro»: vale para ese envío.
  const confirmNew = React.useRef(false)
  const presenterId = React.useRef<string | null>(null)

  const [initial] = React.useState(() => ({
    client: (event
      ? {
          id: event.client.id,
          name: event.client.name,
          product: event.client.product,
          contact: event.contact?.name ?? null,
        }
      : (booking.client ?? null)) as BookingClient | null,
    contactId: "",
    isNew: Boolean(booking.draft),
    ...EMPTY_CLIENT,
    ...booking.draft,
    startsAt: booking.startsAt ?? keep ?? "",
    notify: event ? event.notice.on : true,
  }))
  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: bookingSchema },
    onSubmit: async ({ value }) => {
      if (!presenterId.current) return setSubmitErrors(form, { form: "Elige quién presenta", fields: {} })
      const body = {
        startsAt: value.startsAt,
        presenterUserId: presenterId.current,
        notify: value.notify,
        // «Agendar igual»: ya leyó que choca, y el botón lo dice.
        ...(clash ? { force: true } : {}),
      }
      const isOther = confirmNew.current
      confirmNew.current = false
      try {
        if (event)
          await api(`${path}/${event.id}`, { method: "PATCH", body: JSON.stringify(body) })
        else
          await postJson(path, {
            ...body,
            ...(value.client
              ? {
                  clientId: value.client.id,
                  ...(value.contactId ? { contactId: value.contactId } : {}),
                }
              : {
                  newClient: {
                    name: value.name.trim(),
                    product: value.product,
                    contact: { name: value.person.trim(), ...reachOf(value.reach) },
                    ...(isOther ? { confirmNew: true } : {}),
                  },
                }),
            ...(booking.chatId ? { chatId: booking.chatId } : {}),
            ...(booking.emailId ? { emailId: booking.emailId } : {}),
          })
      } catch (error) {
        if (isSlotClash(error)) return setClash(error.shape.message ?? "Esa hora choca.")
        const found = sameClientsOf(error)
        if (found) return setSame(found)
        throw error
      }
      refresh()
      const when = `${nearDay(dayOf(value.startsAt), today, tomorrow)} a las ${timeOf(value.startsAt)}`
      toast.success(
        `${editing ? "Cambiada" : "Agendada"}: ${value.client?.name ?? value.name.trim()}, ${when}.${
          tells && via ? ` El aviso sale por ${viaWords(via)}.` : ""
        }`,
      )
      onClose()
    },
  })
  const surface = useFormSurface(form, { fieldMap: FIELD_MAP })
  const values = useStore(form.store, (state) => state.values)
  const { client, contactId, isNew, startsAt, notify } = values
  const drafting = isNew && !client
  const role = useRole()
  const clientContacts = useClientContacts(
    client?.id ?? "",
    Boolean(client) && !editing && role !== "partner",
  )
  const contacts = (clientContacts.data ?? []).filter((each) => each.source === "contacto" && each.id)
  const contact = contacts.find((each) => each.id === contactId) ?? contacts.find((each) => each.isPrimary)
  // Con varios, el principal viene elegido a la vista: es a quien le llega el aviso.
  const mainId = contacts.length > 1 && !contactId ? contact?.id : null
  React.useEffect(() => {
    if (mainId) form.setFieldValue("contactId", mainId, { dontUpdateMeta: true })
  }, [mainId, form])

  const presenters = usePresenters(client?.id ?? null, event?.id ?? null, day)
  // Soporte cambia la hora de la de otra persona, pero no la pasa: eso es de quien la tiene o de Administración.
  const onlyTheirs = role === "support" && event?.presenter && !event.presenter.me
  const people = (presenters.data ?? []).filter(
    (each) => !onlyTheirs || each.userId === event?.presenter?.userId,
  )
  // Quien presenta: el elegido; si no, tú si tienes horas libres, o el primero que tenga.
  const person: AgendaPerson | undefined =
    people.find((each) => each.userId === picked) ??
    (startsAt ? people.find((each) => each.free.includes(startsAt)) : undefined) ??
    people.find((each) => each.me && each.free.length) ??
    people.find((each) => each.free.length) ??
    people[0]
  presenterId.current = person?.userId ?? null
  const freeDays = person ? [...new Set(person.free.map(dayOf))] : []
  const shownDay = day ?? freeDays[0] ?? tomorrow
  const hours = person?.free.filter((iso) => dayOf(iso) === shownDay) ?? []
  const outside = Boolean(
    startsAt && person && !person.free.includes(startsAt) && startsAt !== keep,
  )
  const days = Array.from({ length: 15 }, (_, index) => addDays(today, index)).filter(
    (each) => ![0, 6].includes(weekdayOf(each)) || freeDays.includes(each) || each === shownDay,
  )
  if (!days.includes(shownDay)) days.push(shownDay)

  const setStart = (next: string) => {
    setClash(null)
    form.setFieldValue("startsAt", next)
  }
  const choosePerson = (next: AgendaPerson) => {
    setPicked(next.userId)
    setStart(startsAt && !other && !next.free.includes(startsAt) ? "" : startsAt)
  }
  // El día elegido en el calendario puede quedar fuera de la fila: se corre hasta él.
  const dayRow = React.useRef<HTMLDivElement>(null)
  React.useEffect(() => {
    if (day)
      dayRow.current
        ?.querySelector("[aria-pressed=true]")
        ?.scrollIntoView({ block: "nearest", inline: "center" })
  }, [day])
  const chooseDay = (next: string) => {
    setDay(next)
    setOther(false)
    if (startsAt && dayOf(startsAt) !== next) setStart("")
  }

  const draftReady =
    drafting &&
    [values.name, values.product, values.person, values.reach].every((text) => text.trim())
  const preview = useNoticePreview(
    startsAt && person && (client || draftReady)
      ? {
          ...(client
            ? { clientId: client.id, contactId: event?.contact?.id ?? (contactId || null) }
            : {
                newClient: {
                  product: values.product,
                  contactName: values.person.trim(),
                  phone: null,
                  email: null,
                  ...reachOf(values.reach),
                },
              }),
          startsAt,
          presenterUserId: person.userId,
          ...(event ? { taskId: event.id } : {}),
          ...(booking.chatId ? { chatId: booking.chatId } : {}),
          ...(event?.notice.last ? { change: true } : {}),
        }
      : null,
  )
  const via = preview.data?.via ?? null
  const tells = notify && via !== null
  const send = () => void submitForm(form, { fieldMap: FIELD_MAP })

  return (
    <FormDrawer
      {...surface}
      open
      onClose={onClose}
      title={editing ? "Cambiar la presentación" : "Agendar presentación"}
      description={editing ? "Día, hora o quién presenta" : "45 minutos, en hora de Lima"}
      submitLabel={`${editing ? "Guardar cambio" : "Agendar"}${clash ? " igual" : ""}${tells && startsAt ? " y avisar" : ""}`}
      cancelLabel={common.actions.close}
    >
      <div className="flex flex-col gap-5">
        {client ? (
          <>
            <PickedClient
              client={contacts.length > 1 ? { ...client, contact: null } : client}
              {...(editing || booking.lockClient
                ? {}
                : {
                    onChange: () => {
                      form.setFieldValue("client", null)
                      form.setFieldValue("contactId", "")
                    },
                  })}
            />
            {contacts.length > 1 ? (
              <form.AppField name="contactId">
                {(field) => (
                  <field.SelectField
                    id="agenda-contacto"
                    label="Con quién"
                    options={contacts.map((each) => ({
                      value: each.id as string,
                      label: each.title ? `${each.name} · ${each.title}` : each.name,
                    }))}
                  />
                )}
              </form.AppField>
            ) : null}
          </>
        ) : drafting ? (
          <div className="flex flex-col gap-3">
            <NewClientFields form={form} />
            <div>
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 max-md:min-h-11"
                onClick={() => {
                  setSame(null)
                  form.setFieldValue("isNew", false)
                }}
              >
                Buscar uno que ya existe
              </Button>
            </div>
          </div>
        ) : (
          <form.AppField name="client">
            {(field) => (
              <field.Control id="agenda-cliente" label="Con quién">
                {(control) => (
                  <ClientPicker
                    control={control}
                    onPick={(next) => {
                      setSame(null)
                      field.handleChange(next)
                    }}
                    onNew={(name) => {
                      form.setFieldValue("name", name)
                      form.setFieldValue("isNew", true)
                    }}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        )}
        {same && drafting ? (
          <SameClientQuestion
            same={same}
            pending={surface.isSubmitting}
            newLabel="Es otro: registrarlo y agendar"
            pickLabel="Es ese"
            onPick={(hint) => {
              setSame(null)
              form.setFieldValue("client", {
                id: hint.clientId as string,
                name: values.name,
                product: values.product,
              })
            }}
            onNew={() => {
              confirmNew.current = true
              setSame(null)
              send()
            }}
          />
        ) : null}

        {presenters.isPending ? (
          <LoadingState message="Buscando horas libres…" />
        ) : presenters.isError ? (
          <p role="alert" className="text-sm text-destructive">
            {submitErrorMessage(presenters.error)}
          </p>
        ) : (
          <>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-2 text-sm font-medium">Quién presenta</legend>
              {people.map((each) => (
                <PersonOption
                  key={each.userId}
                  person={each}
                  day={shownDay}
                  dayWords={nearDay(shownDay, today, tomorrow)}
                  picked={each.userId === person?.userId}
                  onPick={() => choosePerson(each)}
                />
              ))}
            </fieldset>
            <fieldset className="min-w-0">
              <legend className="mb-2 text-sm font-medium">Día</legend>
              <div
                ref={dayRow}
                className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none]"
              >
                {days.map((each) => (
                  <Chip key={each} pressed={each === shownDay} onClick={() => chooseDay(each)}>
                    {cap(nearDay(each, today, tomorrow))}
                  </Chip>
                ))}
                <DatePickerButton
                  value={shownDay}
                  min={today}
                  align="end"
                  className="shrink-0 rounded-full border border-border bg-background px-3.5 font-normal hover:border-foreground max-md:h-11"
                  onChange={(next) => next && chooseDay(next)}
                >
                  Otro día
                </DatePickerButton>
              </div>
            </fieldset>
            <form.AppField name="startsAt">
              {(field) => (
                <field.Group legend="Hora">
                  {(control) => (
                    <>
                      <div className="flex flex-wrap gap-2">
                        {hours.map((iso) => (
                          <Chip
                            key={iso}
                            pressed={!other && iso === startsAt}
                            onClick={() => {
                              setOther(false)
                              setDay(shownDay)
                              setStart(iso)
                            }}
                          >
                            {timeOf(iso)}
                          </Chip>
                        ))}
                        <Chip
                          pressed={other || Boolean(startsAt && !hours.includes(startsAt))}
                          onClick={() => setOther(true)}
                        >
                          {!other && startsAt && !hours.includes(startsAt)
                            ? timeOf(startsAt)
                            : "Otra hora"}
                        </Chip>
                      </div>
                      {other ? (
                        <div className="max-w-44">
                          <TimeSelect
                            id="agenda-otra-hora"
                            aria-label="Otra hora"
                            invalid={control.invalid}
                            value={startsAt ? limaTime(startsAt) : ""}
                            onChange={(time) => setStart(time ? limaInstant(shownDay, time) : "")}
                          />
                        </div>
                      ) : null}
                      {clash || outside ? (
                        <p role="status" className="text-sm text-warning">
                          {clash ?? `Está fuera de las horas libres de ${firstName(person?.name)}.`}{" "}
                          Puedes {editing ? "cambiarla" : "agendarla"} igual.
                        </p>
                      ) : null}
                    </>
                  )}
                </field.Group>
              )}
            </form.AppField>
          </>
        )}

        {preview.data && startsAt && (client || draftReady) ? (
          via ? (
            <div className="flex flex-col gap-2.5">
              <form.AppField name="notify">
                {(field) => (
                  <field.CheckboxField
                    id="agenda-avisar"
                    label={`Avisar a ${firstName(client ? (contact?.name ?? client.contact) : values.person) || "el cliente"} por ${viaWords(via)}`}
                  />
                )}
              </form.AppField>
              {notify ? (
                <>
                  <NoticeText {...preview.data} />
                  <p className="text-xs text-muted-foreground">
                    {preview.data.reminderAt
                      ? `Le llega un recordatorio el ${longDay(dayOf(preview.data.reminderAt))}, desde las ${timeOf(preview.data.reminderAt)}.`
                      : "Es muy pronto para otro recordatorio: sale solo este aviso."}
                  </p>
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No le llega nada: avísale tú.</p>
              )}
            </div>
          ) : (
            <p className="text-sm text-warning">{NO_ROUTE_WORDS}</p>
          )
        ) : null}
      </div>
    </FormDrawer>
  )
}

/** «¿Es el mismo?»: nada se une solo, lo decide la persona. */
export function SameClientQuestion({
  same,
  pending,
  pickLabel,
  newLabel,
  onPick,
  onNew,
}: {
  same: SameClient[]
  pending: boolean
  pickLabel: string
  newLabel: string
  onPick: (hint: SameClient) => void
  onNew: () => void
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 text-sm">
      <p className="font-semibold">Se parece a uno que ya está. ¿Es el mismo?</p>
      {same.map((hint) => (
        <div key={hint.clientId ?? hint.words} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{hint.words}</span>
          {hint.clientId ? (
            <Button type="button" size="sm" variant="outline" onClick={() => onPick(hint)}>
              {pickLabel}
            </Button>
          ) : null}
        </div>
      ))}
      <div>
        <Button type="button" size="sm" variant="secondary" disabled={pending} onClick={onNew}>
          {newLabel}
        </Button>
      </div>
    </div>
  )
}

/** El mensaje, como lo lee el cliente. */
export function NoticeText({ text, approved }: { text: string; approved: boolean }) {
  return (
    <div className="rounded-2xl bg-muted px-3.5 py-3 text-sm">
      {approved ? (
        <p className="mb-1.5 text-muted-foreground">
          No escribió en las últimas 24 horas: WhatsApp solo deja enviarle el mensaje aprobado, con
          estos datos.
        </p>
      ) : null}
      <p className="whitespace-pre-line [overflow-wrap:anywhere]">{text}</p>
    </div>
  )
}

/** Sin por dónde escribirle: lo que falta, o de quién es ya ese número. */
export const NO_ROUTE_WORDS =
  "Desde aquí no se le puede avisar: le falta WhatsApp o correo, o ese número ya tiene otra conversación en la Bandeja. Avísale tú."

export function Chip({
  pressed,
  onClick,
  children,
}: {
  pressed: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onClick}
      className="min-h-9 shrink-0 rounded-full border bg-background px-3.5 text-sm tabular-nums outline-none hover:border-foreground focus-visible:ring-3 focus-visible:ring-ring/40 aria-pressed:border-foreground aria-pressed:bg-foreground aria-pressed:text-background max-md:min-h-11"
    >
      {children}
    </button>
  )
}

function PersonOption({
  person,
  day,
  dayWords,
  picked,
  onPick,
}: {
  person: AgendaPerson
  day: string
  dayWords: string
  picked: boolean
  onPick: () => void
}) {
  const partnerLooks = useRole() === "partner"
  const free = person.free.filter((iso) => dayOf(iso) === day).length
  const tag = partnerLooks ? (person.partner ? null : "de Sallca") : person.partner ? "partner" : null
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onPick}
      className={cn(
        "flex min-h-14 items-center gap-3 rounded-2xl border bg-background px-3 py-2 text-left outline-none hover:border-foreground focus-visible:ring-3 focus-visible:ring-ring/40",
        picked && "border-foreground",
      )}
    >
      <PersonAvatar name={person.name} decorative />
      <span className="min-w-0 flex-1">
        <span className="font-medium">{person.me ? "Tú" : person.name}</span>
        {tag ? <span className="text-sm text-muted-foreground"> {tag}</span> : null}
        <span className="block text-sm text-muted-foreground">
          {free
            ? `${free} ${free === 1 ? "hora libre" : "horas libres"} ${["hoy", "mañana"].includes(dayWords) ? dayWords : `el ${dayWords}`}`
            : "Sin horas libres ese día"}
          {person.hasRoom ? "" : " · sin sala"}
        </span>
      </span>
      {picked ? <Check aria-hidden className="size-4 shrink-0" /> : null}
    </button>
  )
}

const pickedSchema = z.object({
  items: z.array(
    z
      .object({
        id: z.string(),
        name: z.string(),
        product: z.string(),
        contact: z.object({ name: z.string() }).loose().nullable().optional(),
      })
      .loose(),
  ),
})

function PickedClient({ client, onChange }: { client: BookingClient; onChange?: () => void }) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border px-3.5 py-3">
      <div className="min-w-0 flex-1">
        <p className="font-medium [overflow-wrap:anywhere]">{client.name}</p>
        {client.contact ? <p className="text-sm text-muted-foreground">{client.contact}</p> : null}
      </div>
      <ProductMark product={client.product} />
      {onChange ? (
        <Button type="button" variant="ghost" size="sm" onClick={onChange}>
          Cambiar
        </Button>
      ) : null}
    </div>
  )
}

function ClientPicker({
  control,
  onPick,
  onNew,
}: {
  control: FieldControl
  onPick: (client: BookingClient) => void
  onNew: (name: string) => void
}) {
  const [query, setQuery] = React.useState("")
  const partner = useRole() === "partner"
  const search = React.useDeferredValue(query.trim())
  const found = useQuery({
    queryKey: ["admin", "clients", "agendar", partner, search],
    queryFn: async () => {
      const params = new URLSearchParams({ view: partner ? "por_vender" : "todos", limit: "5" })
      if (search) params.set("q", search)
      return pickedSchema.parse(
        await api<unknown>(
          partner ? `/api/admin/partner/clients?${params}` : `/api/admin/clients?${params}`,
        ),
      ).items
    },
    placeholderData: (previous) => previous,
  })
  return (
    <div className="flex flex-col gap-2">
      <Input
        {...control.props}
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Busca por nombre o contacto"
        autoComplete="off"
      />
      <ul className="divide-y rounded-2xl border">
        {(found.data ?? []).map((row) => (
          <li key={row.id}>
            <button
              type="button"
              onClick={() =>
                onPick({
                  id: row.id,
                  name: row.name,
                  product: row.product,
                  ...(row.contact ? { contact: row.contact.name } : {}),
                })
              }
              className="flex min-h-12 w-full items-center gap-2 px-3.5 py-2 text-left outline-none hover:bg-muted focus-visible:bg-muted"
            >
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{row.name}</span>
              <ProductMark product={row.product} />
            </button>
          </li>
        ))}
        <li>
          <button
            type="button"
            onClick={() => onNew(query.trim())}
            className="flex min-h-12 w-full items-center gap-2 px-3.5 py-2 text-left font-medium outline-none hover:bg-muted focus-visible:bg-muted"
          >
            <Plus aria-hidden className="size-4" />
            Nuevo cliente{query.trim() ? ` «${query.trim()}»` : ""}
          </button>
        </li>
      </ul>
      {found.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {submitErrorMessage(found.error)}
        </p>
      ) : null}
    </div>
  )
}

/** Los cuatro datos de un cliente nuevo; lo demás se completa en su ficha. */
export function NewClientFields({
  form,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: sirve a cualquier formulario con los datos de `NewClient`.
  form: any
}) {
  const apps = useApps()
  const text = (name: "name" | "person" | "reach", label: string, placeholder?: string) => (
    <form.AppField name={name}>
      {/* biome-ignore lint/suspicious/noExplicitAny: el campo es el del formulario de quien lo usa. */}
      {(field: any) => (
        <field.TextField
          id={`nuevo-${name}`}
          label={label}
          placeholder={placeholder}
          autoComplete="off"
          maxLength={name === "reach" ? 254 : 160}
        />
      )}
    </form.AppField>
  )
  return (
    <div className="flex flex-col gap-4">
      {text("name", "Nombre del negocio")}
      <form.AppField name="product">
        {/* biome-ignore lint/suspicious/noExplicitAny: el campo es el del formulario de quien lo usa. */}
        {(field: any) => (
          <field.Group legend="App">
            {() => (
              <div className="flex flex-wrap gap-2">
                {(apps.data ?? []).map((app) => (
                  <Chip
                    key={app.key}
                    pressed={field.state.value === app.key}
                    onClick={() => field.handleChange(app.key)}
                  >
                    {app.name}
                  </Chip>
                ))}
              </div>
            )}
          </field.Group>
        )}
      </form.AppField>
      <div className="grid gap-4 sm:grid-cols-2">
        {text("person", "Con quién hablas")}
        {text("reach", "WhatsApp o correo", "+51 987 654 321")}
      </div>
    </div>
  )
}
