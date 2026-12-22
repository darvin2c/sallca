/**
 * Una presentación, al lado de la lista (ADR 0264): cuándo, quién presenta, con quién, la sala, lo
 * que ya sabe el cliente y el guion de Kairós. Desde aquí se cambia, se pasa a otra persona, se pide
 * otra hora, se cancela o se anota cómo fue.
 */
import { Badge, Button, buttonVariants, toast } from "@shared/ui"
import {
  ConfirmDialog,
  common,
  DetailDrawer,
  DetailField,
  DetailList,
  EmptyState,
  ErrorState,
  FormDrawer,
  LoadingState,
  SpeechInput,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Check, Clock, ExternalLink } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { useAdminUserId, useRole } from "../../lib/session"
import { isSlotClash } from "../arm/slot-clash"
import { isDemoOpenable, useDemos, useOpenDemo } from "../demos"
import { ProductMark } from "../product"
import { api } from "../../lib/api"
import {
  type AgendaEvent,
  type AgendaRoute,
  dayOf,
  eventNeeds,
  firstName,
  isPast,
  timeOf,
  useAgenda,
  useAgendaPath,
  useNoticePreview,
  usePresenters,
  useRefreshAgenda,
} from "./agenda-api"
import { addDays, cap, limaDay, longDay, nearDay, postJson, viaWords } from "./agenda-words"
import { type Booking, BookingDrawer, Chip, NO_ROUTE_WORDS, NoticeText } from "./booking-drawer"

type Step = "ver" | "como_fue" | "cancelar" | { booking: Booking }

/**
 * El detalle y todo lo que se hace desde él. Lo usan la Agenda, Hoy, Kairós, Clientes y la Bandeja:
 * una presentación se cambia igual desde cualquiera.
 */
export function EventDetail({
  event,
  onClose,
  onRoom,
}: {
  event: AgendaEvent | null
  onClose: () => void
  /** «Ponerla»: abre el horario y la sala de quien presenta. */
  onRoom?: (userId: string, name: string) => void
}) {
  const [step, setStep] = React.useState<Step>("ver")
  const id = event?.id
  // Otra presentación abierta empieza en su detalle.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de presentación
  React.useEffect(() => setStep("ver"), [id])
  if (!event) return null
  if (typeof step === "object")
    return <BookingDrawer booking={step.booking} onClose={() => setStep("ver")} />
  if (step === "como_fue")
    return (
      <OutcomeDrawer
        event={event}
        onClose={() => setStep("ver")}
        onDone={onClose}
        onReschedule={() => setStep({ booking: { event } })}
      />
    )
  return (
    <>
      <EventView event={event} onClose={onClose} onStep={setStep} onRoom={onRoom} />
      {step === "cancelar" ? (
        <CancelDialog event={event} onClose={() => setStep("ver")} onDone={onClose} />
      ) : null}
    </>
  )
}

const STATUS_WORDS: Record<string, string> = {
  pendiente: "está por salir",
  enviado: "enviado",
  incierto: "no se sabe si salió",
  no_salio: "no salió",
}
const NOTICE_WORDS: Record<string, string> = {
  confirmacion: "Confirmación",
  recordatorio: "Recordatorio",
  cambio: "Aviso del cambio",
  otra_hora: "Pedido de otra hora",
  cancelada: "Aviso de la cancelación",
}

function EventView({
  event,
  onClose,
  onStep,
  onRoom,
}: {
  event: AgendaEvent
  onClose: () => void
  onStep: (step: Step) => void
  onRoom?: ((userId: string, name: string) => void) | undefined
}) {
  const path = useAgendaPath()
  const refresh = useRefreshAgenda()
  const role = useRole()
  const me = useAdminUserId()
  const partner = role === "partner"
  const open = event.status === "abierta"
  const past = isPast(event)
  const needs = eventNeeds(event)
  const away = open && event.presenterAbsent && !past
  // Quien puede tomarla a esa misma hora, si la persona no está.
  const others = usePresenters(event.client.id, event.id)
  const canPass = role === "admin" || partner || event.presenter?.me
  const swap =
    away && canPass && event.startsAt
      ? others.data?.find(
          (person) =>
            person.userId !== event.presenter?.userId &&
            person.free.includes(event.startsAt as string),
        )
      : undefined
  const run = useMutation({
    mutationFn: async (action: { say: string; call: () => Promise<unknown> }) => {
      await action.call()
      return action.say
    },
    onSuccess: (say) => {
      refresh()
      toast.success(say)
    },
    onError: (error) =>
      toast.error(
        isSlotClash(error) ? (error.shape.message ?? "") : submitErrorMessage(error),
      ),
  })
  const today = limaDay()
  const demos = useDemos(!partner && Boolean(event.demo))
  const demo = demos.data?.find((each) => each.id === event.demo?.id)
  const openDemo = useOpenDemo()
  const presenter = event.presenter
  const contact = event.contact
  const canChange = role !== "support" || presenter?.userId === me || !presenter || !away

  const actions = !open ? null : past ? (
    <>
      <Button variant="ghost" onClick={() => onStep({ booking: { event } })}>
        Cambiar
      </Button>
      <Button onClick={() => onStep("como_fue")}>Anotar cómo fue</Button>
    </>
  ) : (
    <>
      <Button variant="ghost" onClick={() => onStep("cancelar")}>
        Cancelar presentación
      </Button>
      {away && !partner && event.notice.via ? (
        <Button
          variant="outline"
          disabled={run.isPending || event.askedNewTime}
          onClick={() =>
            run.mutate({
              say: `Sale un mensaje a ${firstName(contact?.name) || "el cliente"} para pedirle otra hora`,
              call: () => postJson(`${path}/${event.id}/new-time`),
            })
          }
        >
          {event.askedNewTime ? "Ya se le pidió otra hora" : "Pedir otra hora"}
        </Button>
      ) : null}
      {canChange ? (
        <Button
          variant={swap || (event.room && event.startsAt && dayOf(event.startsAt) === today) ? "outline" : "default"}
          onClick={() => onStep({ booking: { event } })}
        >
          {event.startsAt ? "Cambiar" : "Elegir hora"}
        </Button>
      ) : null}
      {swap && event.startsAt ? (
        <Button
          disabled={run.isPending}
          onClick={() =>
            run.mutate({
              say: `La presenta ${swap.name}${event.notice.on && event.notice.via ? ": el cliente recibe el aviso" : ""}`,
              call: () =>
                api(`${path}/${event.id}`, {
                  method: "PATCH",
                  body: JSON.stringify({
                    startsAt: event.startsAt,
                    presenterUserId: swap.userId,
                    notify: event.notice.on,
                  }),
                }),
            })
          }
        >
          Pasar a {swap.me ? "mí" : firstName(swap.name)}
        </Button>
      ) : event.room && event.startsAt && dayOf(event.startsAt) === today && !away ? (
        <RoomLink room={event.room} />
      ) : null}
    </>
  )

  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={event.client.name}
      headerContent={
        <span className="flex flex-wrap items-center gap-2">
          <ProductMark product={event.client.product} />
          <Badge variant={needs ? "warning" : "secondary"}>
            {needs ?? (open ? "Agendada" : "Hecha")}
          </Badge>
        </span>
      }
      actions={actions}
    >
      <div className="flex flex-col gap-5">
        <DetailList columns={1}>
          <DetailField label="Cuándo">
            {event.startsAt && event.endsAt
              ? `${cap(longDay(dayOf(event.startsAt)))}, ${timeOf(event.startsAt)} a ${timeOf(event.endsAt)}`
              : "Falta elegir la hora"}
          </DetailField>
          <DetailField label="Presenta">
            {presenter
              ? `${presenter.name}${presenter.me ? " (tú)" : presenter.partner && !partner ? " (partner)" : ""}`
              : "Falta quién presenta"}
          </DetailField>
          <DetailField label="Con quién">
            {contact ? (
              <>
                {contact.name}
                <span className="block text-muted-foreground">
                  {contact.phone ?? contact.email ?? ""}
                </span>
              </>
            ) : (
              "Todavía no se sabe"
            )}
          </DetailField>
          {event.demo ? (
            <DetailField label="Demo">
              {event.demo.name}
              {demo && isDemoOpenable(demo) ? (
                <>
                  {" · "}
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0"
                    onClick={() => openDemo.mutate(demo)}
                  >
                    Abrir demo
                    <ExternalLink aria-hidden />
                  </Button>
                </>
              ) : null}
            </DetailField>
          ) : null}
          <DetailField label="Sala">
            {event.room ? (
              <a
                href={event.room}
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 [overflow-wrap:anywhere]"
              >
                {event.room}
              </a>
            ) : (
              <>
                {firstName(presenter?.name) || "Nadie"} no tiene sala: el enlace se comparte antes de
                empezar.
                {presenter && onRoom && (presenter.me || role === "admin") ? (
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto p-0 pl-1"
                    onClick={() => onRoom(presenter.userId, presenter.name)}
                  >
                    Ponerla
                  </Button>
                ) : null}
              </>
            )}
          </DetailField>
          <DetailField label="Agendó">{event.bookedBy}</DetailField>
        </DetailList>

        {open && event.startsAt && !past && !away ? <ClientKnows event={event} /> : null}

        {event.script && open ? (
          <section aria-label="Guion" className="flex flex-col gap-1.5">
            <h3 className="text-sm font-semibold">Guion que preparó Kairós</h3>
            <p className="text-sm whitespace-pre-line">{event.script}</p>
          </section>
        ) : null}
        {partner ? null : (
          <div>
            <Link
              to="/clients/$clientId"
              params={{ clientId: event.client.id }}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              Ver su ficha
            </Link>
          </div>
        )}
      </div>
    </DetailDrawer>
  )
}

export function RoomLink({ room, small = false }: { room: string; small?: boolean }) {
  return (
    <a
      href={room}
      target="_blank"
      rel="noopener noreferrer"
      className={buttonVariants({ size: small ? "sm" : "default" })}
    >
      Entrar a la sala
    </a>
  )
}

/** Lo que sabe el cliente: el último aviso, el recordatorio que falta o cómo avisarle ahora. */
function ClientKnows({ event }: { event: AgendaEvent }) {
  const path = useAgendaPath()
  const refresh = useRefreshAgenda()
  const { on, last, via } = event.notice
  const told = on || last !== null
  const preview = useNoticePreview(
    event.startsAt && event.presenter && via
      ? {
          clientId: event.client.id,
          contactId: event.contact?.id ?? null,
          taskId: event.id,
          startsAt: event.startsAt,
          presenterUserId: event.presenter.userId,
          ...(last?.kind === "cambio" ? { change: true } : {}),
        }
      : null,
  )
  const tell = useMutation({
    mutationFn: () => postJson(`${path}/${event.id}/tell`),
    onSuccess: () => {
      refresh()
      toast.success(`El aviso sale por ${viaWords(via as AgendaRoute)}`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const reminder = preview.data?.reminderAt
  return (
    <section aria-label="Lo que sabe el cliente" className="flex flex-col gap-2.5">
      <h3 className="text-sm font-semibold">Lo que sabe el cliente</h3>
      {told ? (
        <ul className="flex flex-col gap-1.5 text-sm">
          <li className="flex items-start gap-2">
            {last?.status === "enviado" ? (
              <Check aria-hidden className="mt-0.5 size-4 shrink-0" />
            ) : (
              <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
            )}
            {last
              ? `${NOTICE_WORDS[last.kind] ?? "Aviso"} por ${viaWords(last.by)}: ${STATUS_WORDS[last.status]}`
              : via
                ? `La confirmación está por salir por ${viaWords(via)}`
                : "Todavía no se le avisó"}
          </li>
          {on && reminder && last?.kind !== "recordatorio" ? (
            <li className="flex items-start gap-2 text-muted-foreground">
              <Clock aria-hidden className="mt-0.5 size-4 shrink-0" />
              Recordatorio el {longDay(dayOf(reminder))}, desde las {timeOf(reminder)}
            </li>
          ) : null}
        </ul>
      ) : via ? (
        <p className="text-sm text-muted-foreground">Todavía no se le avisó.</p>
      ) : (
        <p className="text-sm text-warning">
          {NO_ROUTE_WORDS}
        </p>
      )}
      {via && preview.data ? <NoticeText {...preview.data} /> : null}
      {via && !told ? (
        <div>
          <Button variant="outline" disabled={tell.isPending} onClick={() => tell.mutate()}>
            Enviar por {viaWords(via)}
          </Button>
        </div>
      ) : null}
    </section>
  )
}

const OUTCOMES = [
  { value: "se_hizo", label: "Se hizo" },
  { value: "no_se_conecto", label: "No se conectó" },
  { value: "reprogramar", label: "Reprogramar" },
] as const

const outcomeSchema = z
  .object({ outcome: z.enum(["se_hizo", "no_se_conecto", "reprogramar"]), note: z.string() })
  .superRefine((value, ctx) => {
    if (value.outcome !== "reprogramar" && !value.note.trim())
      ctx.addIssue({ code: "custom", path: ["note"], message: "Escribe o dicta qué pasó" })
  })

/** «Anotar cómo fue»: se hizo, no se conectó o se elige otra hora. */
function OutcomeDrawer({
  event,
  onClose,
  onDone,
  onReschedule,
}: {
  event: AgendaEvent
  onClose: () => void
  onDone: () => void
  onReschedule: () => void
}) {
  const path = useAgendaPath()
  const refresh = useRefreshAgenda()
  const form = useAppForm({
    defaultValues: { outcome: "se_hizo", note: "" } as z.infer<typeof outcomeSchema>,
    validators: { onSubmit: outcomeSchema },
    onSubmit: async ({ value }) => {
      if (value.outcome === "reprogramar") return onReschedule()
      await postJson(`${path}/${event.id}/outcome`, {
        outcome: value.outcome,
        note: value.note.trim(),
      })
      refresh()
      toast.success(
        value.outcome === "se_hizo" ? "Anotada: la presentación se hizo" : "Anotada: no se conectó",
      )
      onDone()
    },
  })
  const surface = useFormSurface(form)
  const outcome = useStore(form.store, (state) => state.values.outcome)
  const move = outcome === "reprogramar"
  return (
    <FormDrawer
      {...surface}
      open
      onClose={onClose}
      title="Cómo fue"
      description={
        event.startsAt
          ? `${event.client.name} · ${nearDay(dayOf(event.startsAt), limaDay(), addDays(limaDay(), 1))}, ${timeOf(event.startsAt)}`
          : event.client.name
      }
      submitLabel={move ? "Elegir nueva hora" : "Guardar"}
      cancelLabel={common.actions.cancel}
    >
      <div className="flex flex-col gap-4">
        <form.AppField name="outcome">
          {(field) => (
            <field.Group legend={<span className="sr-only">Cómo fue</span>}>
              {() => (
                <div className="flex flex-wrap gap-2">
                  {OUTCOMES.map((option) => (
                    <Chip
                      key={option.value}
                      pressed={outcome === option.value}
                      onClick={() => field.handleChange(option.value)}
                    >
                      {option.label}
                    </Chip>
                  ))}
                </div>
              )}
            </field.Group>
          )}
        </form.AppField>
        {move ? null : (
          <form.AppField name="note">
            {(field) => (
              <>
                <field.TextareaField
                  id="como-fue"
                  label="Qué pasó"
                  description="No escribas nombres de pacientes."
                  rows={4}
                  maxLength={2000}
                  placeholder={
                    outcome === "se_hizo"
                      ? "Ej.: Les gustó la agenda; piden la propuesta para 4 profesionales."
                      : "Ej.: No entró y no contestó el WhatsApp."
                  }
                />
                <div>
                  <SpeechInput
                    lang="es-PE"
                    size="icon"
                    type="button"
                    aria-label="Dictar cómo fue"
                    onTranscriptionChange={(text) =>
                      field.handleChange((now) => (now ? `${now} ${text}` : text))
                    }
                  />
                </div>
              </>
            )}
          </form.AppField>
        )}
        <p className="text-sm text-muted-foreground">
          {outcome === "se_hizo"
            ? "Queda en su historial y la venta pasa a «Presentación hecha»."
            : outcome === "no_se_conecto"
              ? "Queda una nota y la presentación se cierra. Puedes agendar otra cuando quieras."
              : "Eliges el día y la hora nuevos, y al cliente le llega el cambio."}
        </p>
      </div>
    </FormDrawer>
  )
}

/** Cancelar: si el cliente ya la conocía, se le avisa; si no, no recibe nada. */
function CancelDialog({
  event,
  onClose,
  onDone,
}: {
  event: AgendaEvent
  onClose: () => void
  onDone: () => void
}) {
  const path = useAgendaPath()
  const refresh = useRefreshAgenda()
  const knows = event.notice.last !== null
  const via = event.notice.cancelVia
  const tells = knows && via !== null
  const cancel = useMutation({
    mutationFn: () => postJson(`${path}/${event.id}/cancel`, { notify: tells }),
    onSuccess: () => {
      refresh()
      toast.success(`Presentación cancelada.${tells ? " El aviso sale al cliente." : ""}`)
      onDone()
    },
  })
  return (
    <ConfirmDialog
      open
      title={`¿Cancelar la presentación de ${event.client.name}?`}
      description={
        tells
          ? `${firstName(event.contact?.name) || "El cliente"} ya sabe de esta presentación: le llega un aviso por ${viaWords(via)} de que se cancela, con la opción de pedir otro día.`
          : knows
            ? `${firstName(event.contact?.name) || "El cliente"} ya sabe de esta presentación, pero desde aquí no se le puede avisar que se cancela: no escribió en las últimas 24 horas y no tiene correo. Avísale tú${event.contact?.phone ? ` al ${event.contact.phone}` : ""}.`
            : "Al cliente no se le avisó de esta presentación, así que no recibe nada."
      }
      confirmLabel={tells ? "Cancelar y avisar" : "Cancelar presentación"}
      cancelLabel="Conservarla"
      pending={cancel.isPending}
      error={cancel.isError ? submitErrorMessage(cancel.error) : null}
      onConfirm={() => cancel.mutate()}
      onClose={onClose}
    />
  )
}

/** Una presentación por su id, desde donde solo se conoce su tarea (Clientes, Hoy, la ficha). */
export function PresentationDetail({
  taskId,
  dueOn,
  onClose,
}: {
  taskId: string
  dueOn: string
  onClose: () => void
}) {
  const agenda = useAgenda(dueOn, addDays(dueOn, 1))
  const event = agenda.data?.events.find((each) => each.id === taskId) ?? null
  if (event) return <EventDetail event={event} onClose={onClose} />
  return (
    <DetailDrawer open onClose={onClose} title="Presentación" isLoading={agenda.isPending}>
      {agenda.isPending ? (
        <LoadingState message="Cargando la presentación…" />
      ) : agenda.isError ? (
        <ErrorState error={agenda.error} onRetry={() => void agenda.refetch()} />
      ) : (
        <EmptyState
          title="Esa presentación ya no está"
          description="Se canceló, se cambió de día o ya se anotó."
        />
      )}
    </DetailDrawer>
  )
}
