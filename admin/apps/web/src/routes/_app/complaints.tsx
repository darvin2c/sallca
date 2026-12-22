/**
 * Libro de Reclamaciones: lo que falta responder, con su plazo, y lo respondido (ADR 0264). La hoja
 * se abre al lado; antes de enviar se confirma, porque ya no se puede cambiar.
 */
import { Badge, Button, toast } from "@shared/ui"
import {
  ConfirmDialog,
  DetailDrawer,
  DetailField,
  DetailList,
  DetailSection,
  EmptyState,
  ErrorState,
  PageHeader,
  PageNotice,
  PageShell,
  SearchInput,
  SkeletonRegion,
  SubmitButton,
  submitErrorMessage,
  submitForm,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  ViewTabs,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { CircleAlert, Clock } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { ListRow, RowList } from "../../components/row-list"
import { ComplaintsPageSkeleton } from "../../components/skeletons/complaints"
import { HomeSkeleton } from "../../components/skeletons/home"
import { ApiError, api } from "../../lib/api"
import { webUrl } from "../../lib/host"

interface ComplaintsSearch {
  /** Sin valor: por responder. */
  estado?: "respondido" | undefined
  q?: string | undefined
  hoja?: string | undefined
}

export const Route = createFileRoute("/_app/complaints")({
  validateSearch: (search: Record<string, unknown>): ComplaintsSearch => ({
    ...(search.estado === "respondido" ? { estado: search.estado } : {}),
    ...(typeof search.q === "string" && search.q ? { q: search.q } : {}),
    ...(typeof search.hoja === "string" ? { hoja: search.hoja } : {}),
  }),
  pendingComponent: ComplaintsPageSkeleton,
  component: ComplaintsPage,
})

const KIND_LABEL: Record<string, string> = { reclamo: "Reclamo", queja: "Queja" }
const DOCUMENT_LABEL: Record<string, string> = {
  DNI: "DNI",
  CE: "Carné de extranjería",
  PASAPORTE: "Pasaporte",
}
const RESPONSE_LIMIT = 3000
/** La respuesta, con los mismos límites que `consumerComplaintResponseSchema` del servidor. */
const responseSchema = z.object({
  response: z
    .string()
    .trim()
    .min(10, "Escribe al menos 10 caracteres.")
    .max(RESPONSE_LIMIT, `Usa como máximo ${RESPONSE_LIMIT} caracteres en la respuesta`),
})

const timeline = z.object({
  dueDate: z.string(),
  daysLeft: z.number(),
  overdue: z.boolean(),
  respondedOnTime: z.boolean().nullable(),
})
const listItem = z.object({
  id: z.string(),
  number: z.string(),
  createdAt: z.string(),
  kind: z.string(),
  consumerName: z.string(),
  status: z.enum(["recibido", "respondido"]),
  respondedAt: z.string().nullable(),
  responseEmailSent: z.boolean(),
  timeline,
})
type ListItem = z.infer<typeof listItem>
const summary = z.object({ pending: z.number(), dueSoon: z.number(), overdue: z.number() })
const listPayload = z.object({ items: z.array(listItem), total: z.number(), summary })
const detailPayload = listItem.extend({
  consumerAddress: z.string(),
  documentType: z.string(),
  documentNumber: z.string(),
  phone: z.string(),
  email: z.string(),
  isMinor: z.boolean(),
  guardianName: z.string().nullable(),
  itemType: z.string(),
  itemDescription: z.string(),
  amountMinor: z.number().nullable(),
  amountCurrency: z.string().nullable(),
  detail: z.string(),
  request: z.string(),
  providerResponse: z.string().nullable(),
  respondedByName: z.string().nullable(),
  emailSent: z.boolean(),
})
type Detail = z.infer<typeof detailPayload>

const LIMA = "America/Lima"
/** «vie 16 oct 2026»: el plazo y las hojas se leen en el día de Lima. */
const dayFormat = new Intl.DateTimeFormat("es-PE", {
  timeZone: LIMA,
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
})
const longFormat = new Intl.DateTimeFormat("es-PE", {
  timeZone: LIMA,
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
})
const clean = (text: string) => text.replaceAll(".", "").replace(",", "")
const formatDay = (iso: string) => clean(dayFormat.format(new Date(iso)))
/** Un día civil ISO («2026-10-23») sin correrlo por la zona del navegador. */
const formatDueDay = (day: string) =>
  clean(
    new Intl.DateTimeFormat("es-PE", {
      timeZone: "UTC",
      weekday: "short",
      day: "numeric",
      month: "short",
    }).format(new Date(`${day}T12:00:00Z`)),
  )

function amountOf(detail: Detail): string {
  if (detail.amountMinor === null || !detail.amountCurrency) return "No indicado"
  const symbol = detail.amountCurrency === "PEN" ? "S/" : detail.amountCurrency
  return `${symbol} ${(detail.amountMinor / 100).toFixed(2)}`
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many)

/** Cómo va el plazo, en palabras y con su tono. */
function deadlineOf(item: Pick<ListItem, "status" | "timeline">): {
  text: string
  tone: "destructive" | "warning" | "muted" | "success"
} {
  const t = item.timeline
  if (item.status === "respondido") {
    return t.respondedOnTime
      ? { text: "Respondida dentro del plazo", tone: "success" }
      : { text: "Respondida fuera del plazo", tone: "warning" }
  }
  if (t.overdue) {
    return { text: `Venció el ${formatDueDay(t.dueDate)}`, tone: "destructive" }
  }
  if (t.daysLeft === 0) {
    return { text: `Vence hoy (${formatDueDay(t.dueDate)})`, tone: "destructive" }
  }
  const left = `Quedan ${t.daysLeft} ${plural(t.daysLeft, "día hábil", "días hábiles")}`
  return {
    text: `${left} · vence ${formatDueDay(t.dueDate)}`,
    tone: t.daysLeft <= 5 ? "warning" : "muted",
  }
}

function DeadlineBadge({ item }: { item: ListItem }) {
  const deadline = deadlineOf(item)
  if (deadline.tone === "muted") {
    return <span className="text-sm text-muted-foreground">{deadline.text}</span>
  }
  const Icon = deadline.tone === "destructive" ? CircleAlert : Clock
  return (
    <Badge variant={deadline.tone}>
      {deadline.tone === "success" ? null : <Icon aria-hidden />}
      {deadline.text}
    </Badge>
  )
}

function StatusBadge({ item }: { item: Pick<ListItem, "status" | "responseEmailSent"> }) {
  if (item.status === "recibido") return <Badge variant="secondary">Por responder</Badge>
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant="success">Respondida</Badge>
      {item.responseEmailSent ? null : <Badge variant="warning">Correo sin enviar</Badge>}
    </span>
  )
}

/** Borrador por hoja en este equipo: cambiar de hoja o recargar no lo pierde. */
const draftKey = (id: string) => `odentia.admin.complaint-draft.${id}`
function readDraft(id: string): string {
  try {
    return window.localStorage.getItem(draftKey(id)) ?? ""
  } catch {
    return ""
  }
}
function writeDraft(id: string, text: string) {
  try {
    if (text) window.localStorage.setItem(draftKey(id), text)
    else window.localStorage.removeItem(draftKey(id))
  } catch {
    // Sin almacenamiento el borrador vive mientras la hoja siga abierta.
  }
}

function ComplaintsPage() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const status = search.estado ?? "recibido"
  const list = useQuery({
    queryKey: ["admin", "complaints", status, search.q ?? ""],
    queryFn: async () => {
      const params = new URLSearchParams({ status, limit: "100" })
      if (search.q) params.set("q", search.q)
      return listPayload.parse(await api(`/api/admin/consumer-complaints?${params}`))
    },
  })
  const items = list.data?.items ?? []
  const open = (id: string | undefined) =>
    void navigate({ search: (prev) => ({ ...prev, hoja: id }), replace: true })

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader title="Libro de Reclamaciones" />
      <div className="flex flex-wrap items-center gap-2">
        <ViewTabs
          label="Qué hojas ver"
          value={status}
          onValueChange={(next) =>
            void navigate({ search: { estado: next === "respondido" ? "respondido" : undefined } })
          }
          options={[
            {
              value: "recibido",
              label: "Por responder",
              ...(list.data ? { count: list.data.summary.pending } : {}),
            },
            { value: "respondido", label: "Respondidas" },
          ]}
        />
        {status === "respondido" ? (
          <SearchInput
            placeholder="Buscar por número, nombre o documento"
            isFetching={list.isFetching && !list.isPending}
            className="w-full sm:w-80"
          />
        ) : null}
      </div>
      {list.isPending ? (
        <SkeletonRegion message="Cargando las hojas…">
          <HomeSkeleton rows={3} />
        </SkeletonRegion>
      ) : list.isError && !list.data ? (
        <ErrorState
          title="No pude cargar las hojas"
          error={list.error}
          onRetry={() => void list.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            search.q
              ? "Ninguna hoja con esa búsqueda"
              : status === "recibido"
                ? "No hay hojas por responder"
                : "Aún no hay hojas respondidas"
          }
          {...(search.q
            ? {
                actionLabel: "Quitar la búsqueda",
                onAction: () => void navigate({ search: (prev) => ({ ...prev, q: undefined }) }),
              }
            : {
                learnMoreLabel: "Ver el formulario en la web",
                learnMoreHref: webUrl("/pe/libro-de-reclamaciones"),
              })}
        />
      ) : (
        <RowList label="Hojas de reclamación">
          {items.map((item) => (
            <ListRow
              key={item.id}
              title={item.consumerName}
              line={`Hoja N.º ${item.number} · ${KIND_LABEL[item.kind] ?? item.kind} · ${formatDay(item.createdAt)}`}
              // La respuesta que no le llegó a la persona importa más que el plazo ya cumplido.
              side={
                item.status === "respondido" && !item.responseEmailSent ? (
                  <Badge variant="warning">Correo sin enviar</Badge>
                ) : (
                  <DeadlineBadge item={item} />
                )
              }
              selected={item.id === search.hoja}
              onOpen={() => open(item.id)}
            />
          ))}
        </RowList>
      )}
      <p className="text-sm text-muted-foreground">
        La ley da 15 días hábiles para responder, sin prórroga.
      </p>
      {search.hoja ? (
        <ComplaintDrawer key={search.hoja} id={search.hoja} onClose={() => open(undefined)} />
      ) : null}
    </PageShell>
  )
}

function ComplaintDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient()
  const detail = useQuery({
    queryKey: ["admin", "complaint", id],
    queryFn: async () => detailPayload.parse(await api(`/api/admin/consumer-complaints/${id}`)),
  })
  const [confirming, setConfirming] = React.useState(false)
  /** «Enviar respuesta…» valida y pide confirmar; solo la confirmación envía. */
  const confirmed = React.useRef(false)

  const refresh = (sheet: Detail) => {
    queryClient.setQueryData(["admin", "complaint", id], sheet)
    void queryClient.invalidateQueries({ queryKey: ["admin", "complaints"] })
    void queryClient.invalidateQueries({ queryKey: ["admin", "complaints-summary"] })
    void queryClient.invalidateQueries({ queryKey: ["admin", "overview"] })
  }
  const respond = useMutation({
    mutationFn: async (response: string) =>
      detailPayload.parse(
        await api(`/api/admin/consumer-complaints/${id}/response`, {
          method: "POST",
          body: JSON.stringify({ response }),
        }),
      ),
    onSuccess: (sheet) => {
      writeDraft(id, "")
      refresh(sheet)
      if (sheet.responseEmailSent) toast.success(`Respuesta enviada a ${sheet.email}`)
    },
    onError: (error) => {
      // Otra persona respondió antes: se muestra su respuesta y el texto queda en el borrador.
      if (error instanceof ApiError && error.status === 409) void detail.refetch()
    },
  })
  const form = useAppForm({
    defaultValues: { response: readDraft(id) },
    validators: { onSubmit: responseSchema },
    onSubmit: async ({ value, formApi }) => {
      if (!confirmed.current) {
        setConfirming(true)
        return
      }
      confirmed.current = false
      try {
        await respond.mutateAsync(value.response.trim())
        formApi.reset({ response: "" })
      } finally {
        // Si falla, el diálogo se cierra para que el motivo se vea junto a la respuesta.
        setConfirming(false)
      }
    },
  })
  const submitOptions = {
    formMessage: (error: unknown) =>
      error instanceof ApiError && error.status === 409
        ? `${error.message}. Tu texto sigue aquí por si lo necesitas.`
        : null,
  }
  const onSubmit = useFormSubmit(form, submitOptions)
  const submitError = useFormSubmitError(form)
  const draft = useStore(form.store, (state) => state.values.response)
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting)
  const resend = useMutation({
    mutationFn: async () =>
      detailPayload.parse(
        await api(`/api/admin/consumer-complaints/${id}/response-email`, { method: "POST" }),
      ),
    onSuccess: (sheet) => {
      refresh(sheet)
      if (sheet.responseEmailSent) toast.success(`Respuesta enviada a ${sheet.email}`)
    },
  })

  const sheet = detail.data
  const firstName = sheet?.consumerName.split(" ")[0] ?? ""

  return (
    <DetailDrawer
      open
      size="lg"
      onClose={onClose}
      isDirty={sheet?.status === "recibido" && draft.trim().length > 0}
      isSubmitting={isSubmitting}
      title={sheet ? `Hoja N.º ${sheet.number}` : "Hoja de reclamación"}
      isLoading={detail.isPending}
      error={detail.isError ? "No pude abrir la hoja. Cierra y vuelve a intentarlo." : null}
      headerContent={
        sheet ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline">{KIND_LABEL[sheet.kind] ?? sheet.kind}</Badge>
              <StatusBadge item={sheet} />
              <DeadlineBadge item={sheet} />
            </div>
            <p className="text-sm text-muted-foreground">
              Recibida el {longFormat.format(new Date(sheet.createdAt))} (hora de Lima).{" "}
              {sheet.emailSent
                ? "La persona recibió su copia por correo."
                : "Su copia por correo no salió."}
            </p>
          </div>
        ) : undefined
      }
    >
      {sheet ? (
        <div className="flex flex-col gap-6">
          <DetailSection title="1 · Quién reclama">
            <DetailList>
              <DetailField label="Nombre">{sheet.consumerName}</DetailField>
              <DetailField label="Documento">
                {DOCUMENT_LABEL[sheet.documentType] ?? sheet.documentType} {sheet.documentNumber}
              </DetailField>
              <DetailField label="Domicilio">{sheet.consumerAddress}</DetailField>
              <DetailField label="Teléfono">{sheet.phone}</DetailField>
              <DetailField label="Correo">{sheet.email}</DetailField>
              {sheet.isMinor ? (
                <DetailField label="Padre, madre o apoderado">{sheet.guardianName}</DetailField>
              ) : null}
            </DetailList>
          </DetailSection>
          <DetailSection title="2 · Lo que contrató">
            <DetailList>
              <DetailField label="Tipo">{sheet.itemType === "producto" ? "Producto" : "Servicio"}</DetailField>
              <DetailField label="Monto reclamado">{amountOf(sheet)}</DetailField>
              <DetailField label="Descripción" className="@md:col-span-2">
                {sheet.itemDescription}
              </DetailField>
            </DetailList>
          </DetailSection>
          <DetailSection title="3 · Detalle y pedido">
            <DetailList columns={1}>
              <DetailField label="Detalle">
                <span className="whitespace-pre-wrap">{sheet.detail}</span>
              </DetailField>
              <DetailField label="Pedido">
                <span className="whitespace-pre-wrap">{sheet.request}</span>
              </DetailField>
            </DetailList>
          </DetailSection>

          {sheet.status === "respondido" ? (
            <DetailSection title="4 · Nuestra respuesta">
              <div className="flex flex-col gap-3">
                <p className="whitespace-pre-wrap rounded-lg bg-muted px-3 py-2.5 text-sm leading-relaxed">
                  {sheet.providerResponse}
                </p>
                <DetailList>
                  <DetailField label="Respondió">
                    {sheet.respondedByName ?? "Una persona del equipo"}
                    {sheet.respondedAt ? `, el ${longFormat.format(new Date(sheet.respondedAt))}` : ""}
                  </DetailField>
                  <DetailField label="Correo">
                    {sheet.responseEmailSent ? `Enviado a ${sheet.email}` : "Sin enviar"}
                  </DetailField>
                </DetailList>
                {sheet.responseEmailSent ? (
                  <p className="text-sm text-muted-foreground">
                    Ya no se puede cambiar. Queda en el libro tal como se envió.
                  </p>
                ) : (
                  <PageNotice
                    tone="alarma"
                    label="Correo sin enviar"
                    action={
                      <SubmitButton
                        variant="outline"
                        size="sm"
                        pending={resend.isPending}
                        onClick={() => resend.mutate()}
                      >
                        Reenviar el correo
                      </SubmitButton>
                    }
                  >
                    La respuesta quedó guardada, pero el correo a {firstName} no salió. No lo
                    reintentamos solos para no mandarle dos correos. También puedes llamar al{" "}
                    {sheet.phone}.
                  </PageNotice>
                )}
                {resend.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    {submitErrorMessage(resend.error)}
                  </p>
                ) : null}
              </div>
            </DetailSection>
          ) : (
            <DetailSection title="4 · Nuestra respuesta">
              <form noValidate onSubmit={onSubmit} className="flex flex-col gap-2">
                <form.AppField name="response" listeners={{ onChange: ({ value }) => writeDraft(id, value) }}>
                  {(field) => (
                    <field.TextareaField
                      id="libro-respuesta"
                      label="Qué hicimos y qué le respondemos"
                      description={`Escríbele a ${firstName} directamente. Le llega por correo junto con su hoja completa y queda en el libro.`}
                      rows={8}
                      maxLength={RESPONSE_LIMIT}
                    />
                  )}
                </form.AppField>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>{draft ? "Borrador guardado en este equipo" : ""}</span>
                  <span aria-live="polite">
                    {draft.length} / {RESPONSE_LIMIT}
                  </span>
                </div>
                {submitError ? (
                  <p role="alert" className="text-sm text-destructive">
                    {submitError}
                  </p>
                ) : null}
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <Button type="submit" disabled={isSubmitting}>
                    Enviar respuesta…
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    Al menos 10 caracteres. Te pedimos confirmar antes de enviar.
                  </span>
                </div>
              </form>
            </DetailSection>
          )}

          <ConfirmDialog
            open={confirming}
            title={`¿Enviar la respuesta a ${sheet.consumerName}?`}
            description={`Se guarda en la hoja N.º ${sheet.number}, pasa a «Respondida» y le llega a ${sheet.email} con su hoja completa. Después no se puede cambiar ni borrar: queda en el libro tal como la envías.`}
            confirmLabel="Enviar respuesta"
            variant="default"
            cancelLabel="Seguir revisando"
            pending={isSubmitting}
            onConfirm={() => {
              confirmed.current = true
              void submitForm(form, submitOptions)
            }}
            onClose={() => {
              confirmed.current = false
              setConfirming(false)
            }}
          >
            <p className="line-clamp-4 whitespace-pre-wrap rounded-lg bg-muted px-3 py-2.5 text-sm">
              {draft.trim()}
            </p>
          </ConfirmDialog>
        </div>
      ) : null}
    </DetailDrawer>
  )
}
