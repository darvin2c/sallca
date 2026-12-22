/**
 * Un caso de Soporte (ADR 0264): la conversación y, abajo, responder o anotar. Ariadna deja lista la
 * respuesta cuando está en la guía; la envía una persona. «Datos y acceso» tiene lo que hace falta a
 * veces: la pantalla, la versión y pedir permiso para mirar su cuenta.
 */
import { Button, cn, toast } from "@shared/ui"
import { Checkbox } from "@shared/ui/components/checkbox"
import { ToggleGroup, ToggleGroupItem } from "@shared/ui/components/toggle-group"
import {
  DetailDrawer,
  DetailField,
  DetailList,
  DetailSection,
  submitErrorMessage,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Check, Paperclip } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import { API_URL } from "../../lib/auth-client"
import { useAdminUserId, useIsAdmin, useRole } from "../../lib/session"
import {
  caseLine,
  grantWords,
  SUPPORT_KIND_LABEL,
  supportDayTime,
} from "../../lib/support-words"
import { PickFilter, ProductMark } from "../product"
import { ReasonDialog } from "../reason-dialog"
import { AccessRequestDialog, CaseComposer } from "../support-forms"
import { SupportCaseReview } from "../support-review"
import {
  type CaseDetail,
  type CaseStatus,
  caseDetail,
  clientOf,
  diagnosticPayload,
  useRefreshCases,
} from "./support-api"

const enc = encodeURIComponent
const draftPayload = z.object({ draft: z.string().nullable() })

export function CaseDrawer({
  id,
  team,
  onOnlyClient,
  onClose,
}: {
  id: string
  /** A quién se le puede dejar el caso (un partner solo lo toma para sí). */
  team: ReadonlyArray<{ userId: string; name: string }>
  onOnlyClient: (organizationId: string) => void
  onClose: () => void
}) {
  const refresh = useRefreshCases()
  const isAdmin = useIsAdmin()
  const isPartner = useRole() === "partner"
  const myUserId = useAdminUserId()
  const [view, setView] = useState<"conversacion" | "datos">("conversacion")
  const [writes, setWrites] = useState<"responder" | "nota" | null>(null)
  const path = `/api/admin/support/cases/${enc(id)}`
  const detail = useQuery({
    queryKey: ["admin-support-case", id],
    queryFn: async () => caseDetail.parse(await api<unknown>(path)),
  })
  const kase = detail.data
  const answered = kase?.messages.some((message) => message.authorKind === "staff" && !message.isInternal)
  const wantsDraft = kase?.kind === "pregunta" && kase.status !== "resuelto" && !answered
  // shortcut: Ariadna la busca una vez por caso y pestaña; se guarda en el caso si llega a pesar.
  const draft = useQuery({
    queryKey: ["admin-support-draft", id],
    queryFn: async () => draftPayload.parse(await api<unknown>(`${path}/draft`)).draft,
    enabled: wantsDraft,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
  })

  const post = (what: string, body: unknown) =>
    api(`${path}/${what}`, { method: "POST", body: JSON.stringify(body) })
  const onError = (error: unknown) => toast.error(submitErrorMessage(error))
  const assign = useMutation({
    mutationFn: (staffUserId: string | null) => post("assign", { staffUserId }),
    onSuccess: refresh,
    onError,
  })
  const setStatus = useMutation({
    mutationFn: (status: CaseStatus) => post("status", { status }),
    onSuccess: (_data, status) => {
      toast.success(status === "resuelto" ? "Caso resuelto" : "Caso abierto otra vez")
      refresh()
    },
    onError,
  })
  const upload = useMutation({
    mutationFn: (file: File) => {
      const body = new FormData()
      body.append("file", file)
      return api(`${path}/attachments`, { method: "POST", body })
    },
    onSuccess: refresh,
    onError,
  })

  const toReview = kase?.review?.status === "pendiente"
  // La respuesta de una revisión de cobro sale al decidirla: lo que se escribe aparte suele ser una nota.
  const note = (writes ?? (toReview ? "nota" : "responder")) === "nota"
  const people = isPartner
    ? [
        { value: myUserId, label: "Yo" },
        ...(kase?.assigneeStaffId && kase.assigneeStaffId !== myUserId
          ? [{ value: kase.assigneeStaffId, label: "Alguien de Soporte" }]
          : []),
      ]
    : team.map((one) => ({ value: one.userId, label: one.name }))

  return (
    <DetailDrawer
      open
      size="lg"
      onClose={onClose}
      title={kase ? clientOf(kase) : "Caso de soporte"}
      isLoading={detail.isPending}
      error={detail.isError ? "No pude abrir el caso. Ciérralo y vuelve a intentarlo." : null}
      headerContent={kase ? <CaseHeader kase={kase} /> : undefined}
      footer={
        kase && view === "conversacion" ? (
          <div className="flex w-full flex-col gap-2">
            <ToggleGroup
              aria-label="Qué escribes"
              value={[note ? "nota" : "responder"]}
              onValueChange={(next: unknown[]) => {
                if (next[0] === "nota" || next[0] === "responder") setWrites(next[0])
              }}
              spacing={1}
              className="self-start rounded-3xl bg-muted p-1"
            >
              {(["responder", "nota"] as const).map((option) => (
                <ToggleGroupItem
                  key={option}
                  value={option}
                  className="h-auto min-h-8 rounded-3xl px-3 text-sm aria-pressed:bg-background aria-pressed:font-semibold max-md:min-h-11"
                >
                  {option === "nota" ? "Nota interna" : "Responder"}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
            <CaseComposer
              key={note ? "nota" : "responder"}
              draftKey={`caso:${id}:${note ? "nota" : "responder"}`}
              note={note}
              suggestion={note || !wantsDraft ? null : (draft.data ?? null)}
              attaching={upload.isPending}
              onAttach={(file) => upload.mutate(file)}
              send={async (body) => {
                await post(note ? "notes" : "messages", { body })
                refresh()
              }}
            />
          </div>
        ) : undefined
      }
    >
      {kase ? (
        <div className="flex flex-col gap-5 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <PickFilter
              label="Responsable"
              all="Sin responsable"
              value={kase.assigneeStaffId ?? undefined}
              onChange={(next) => assign.mutate(next ?? null)}
              options={people}
            />
            {kase.status === "resuelto" ? (
              <Button
                type="button"
                variant="outline"
                className="max-md:h-11"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate("en_atencion")}
              >
                Volver a abrir
              </Button>
            ) : toReview ? null : (
              // Una «Revisión de cobro» se resuelve al decidirla (ADR 0054).
              <Button
                type="button"
                variant="secondary"
                className="max-md:h-11"
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate("resuelto")}
              >
                <Check aria-hidden /> Resolver
              </Button>
            )}
          </div>
          {view === "datos" ? (
            <>
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0 max-md:min-h-11"
                onClick={() => setView("conversacion")}
              >
                Volver a la conversación
              </Button>
              <CaseFacts kase={kase} isPartner={isPartner} onOnlyClient={onOnlyClient} />
            </>
          ) : (
            <>
              <CaseThread kase={kase} isPartner={isPartner} />
              {kase.review ? (
                <SupportCaseReview caseId={kase.id} review={kase.review} roleLabel={kase.role} isAdmin={isAdmin} />
              ) : null}
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0 max-md:min-h-11"
                onClick={() => setView("datos")}
              >
                Datos y acceso
              </Button>
            </>
          )}
        </div>
      ) : null}
    </DetailDrawer>
  )
}

function CaseHeader({ kase }: { kase: CaseDetail }) {
  const line = caseLine(kase)
  return (
    <p className="flex flex-wrap items-center gap-x-2 text-sm">
      {kase.product ? <ProductMark product={kase.product} /> : null}
      <span className={cn(line.urgent ? "font-medium text-destructive" : "text-muted-foreground")}>{line.text}</span>
    </p>
  )
}

/** La conversación, desde lo que preguntó. */
function CaseThread({ kase, isPartner }: { kase: CaseDetail; isPartner: boolean }) {
  const asker = kase.opener ? `${kase.opener.name} (${kase.opener.roleLabel})` : kase.role || "Aviso automático"
  const team = isPartner ? "Tú o Soporte" : "Soporte"
  return (
    <div className="flex flex-col gap-3">
      <ol aria-label="La conversación" className="flex flex-col gap-3">
        <Bubble who={asker} at={kase.createdAt} text={[kase.question, kase.detail].filter(Boolean).join("\n\n")} />
        {kase.messages.map((message) => (
          <Bubble
            key={message.id}
            who={message.isInternal ? "Nota interna" : message.authorKind === "staff" ? team : message.authorKind === "cliente" ? asker : "Automático"}
            at={message.createdAt}
            text={message.body}
            {...(message.isInternal ? { side: "nota" } : message.authorKind === "staff" ? { side: "equipo" } : {})}
          />
        ))}
      </ol>
      {kase.attachments.length > 0 ? (
        <ul aria-label="Adjuntos" className="flex flex-wrap gap-2">
          {kase.attachments.map((file) => (
            <li key={file.id} className="max-w-full">
              <Button
                variant="outline"
                size="sm"
                className="max-w-full max-md:h-11"
                render={
                  // biome-ignore lint/a11y/useAnchorContent: el contenido lo pone Button.
                  <a
                    href={`${API_URL}/api/admin/support/cases/${enc(kase.id)}/attachments/${enc(file.id)}`}
                    target="_blank"
                    rel="noreferrer"
                  />
                }
              >
                <Paperclip aria-hidden />
                <span className="truncate">{file.filename}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}

function Bubble({
  who,
  at,
  text,
  side = "cliente",
}: {
  who: string
  at: string
  text: string
  side?: "cliente" | "equipo" | "nota"
}) {
  return (
    <li
      className={cn(
        "flex flex-col gap-1 rounded-xl p-3",
        side === "cliente"
          ? "mr-6 rounded-tl-none bg-muted sm:mr-10"
          : "ml-6 rounded-tr-none border bg-card sm:ml-10",
        side === "nota" && "border-dashed",
      )}
    >
      <p className="text-xs text-muted-foreground">
        {who} · {supportDayTime(at)}
      </p>
      <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>
    </li>
  )
}

/** A quién le llega el pedido y quién lo autoriza. */
function accessRecipientsWords(kase: CaseDetail): string {
  const person = (who: { name: string; roleLabel: string }) => `${who.name} (${who.roleLabel})`
  const opener = kase.opener ? person(kase.opener) : "quien abrió el caso"
  if (kase.openerCanGrant) return `Le llega a ${opener}, que puede autorizarlo.`
  const owner = kase.granters[0]
  return `Le llega a ${opener}. Lo autoriza ${owner ? person(owner) : "su propietario"} o un administrador de la cuenta.`
}

function CaseFacts({
  kase,
  isPartner,
  onOnlyClient,
}: {
  kase: CaseDetail
  isPartner: boolean
  onOnlyClient: (organizationId: string) => void
}) {
  const refresh = useRefreshCases()
  const queryClient = useQueryClient()
  const [asking, setAsking] = useState(false)
  const [escalating, setEscalating] = useState(false)
  const now = new Date()
  const grant = kase.grants.find((one) => one.active)
  const past = kase.grants.filter((one) => !one.active)
  const path = `/api/admin/support/cases/${enc(kase.id)}`
  const post = (what: string, body?: unknown) =>
    api<unknown>(`${path}/${what}`, { method: "POST", ...(body ? { body: JSON.stringify(body) } : {}) })
  const onError = (error: unknown) => toast.error(submitErrorMessage(error))
  const words = (one: CaseDetail["grants"][number]) =>
    grantWords(
      {
        ...one,
        viewRoleLabel:
          kase.accessViewRoles?.find((role) => role.value === one.viewRole)?.label ?? one.viewRole ?? null,
      },
      now,
    )

  const diagnostic = useQuery({
    queryKey: ["admin-support-diagnostic", kase.id],
    queryFn: async () => diagnosticPayload.parse(await api<unknown>(`${path}/diagnostic`)),
    // Cada lectura queda en la auditoría: solo si se pide.
    enabled: false,
    retry: false,
  })
  // Un pase de un minuto, en otra pestaña, solo para mirar.
  const enter = useMutation({
    mutationFn: async () => z.object({ url: z.string() }).parse(await post("pass")),
    onSuccess: ({ url }) => {
      window.open(url, "_blank", "noopener")
    },
    onError,
  })
  const revoke = useMutation({
    mutationFn: (grantId: string) =>
      api("/api/admin/support/grants/revoke", { method: "POST", body: JSON.stringify({ grantId }) }),
    onSuccess: refresh,
    onError,
  })
  const gap = useMutation({
    mutationFn: (on: boolean) => api(`${path}/guide-gap`, { method: on ? "PUT" : "DELETE" }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["admin-support-guide-gaps"] })
      refresh()
    },
    onError,
  })

  return (
    <>
      <DetailList>
        <DetailField label="Cliente" className="@md:col-span-2">
          {kase.organizationId ? (
            <span className="flex flex-wrap gap-x-4">
              <Button
                type="button"
                variant="link"
                className="h-auto p-0 max-md:min-h-11"
                onClick={() => kase.organizationId && onOnlyClient(kase.organizationId)}
              >
                Ver sus casos
              </Button>
              {isPartner ? null : (
                <Button
                  variant="link"
                  className="h-auto p-0 max-md:min-h-11"
                  render={
                    <Link
                      to="/organizations/$organizationId"
                      params={{ organizationId: kase.organizationId }}
                      search={{ tab: "equipo" }}
                    />
                  }
                >
                  Ver su ficha
                </Button>
              )}
            </span>
          ) : (
            "No es de una cuenta"
          )}
        </DetailField>
        <DetailField label="Qué es">{SUPPORT_KIND_LABEL[kase.kind]}</DetailField>
        <DetailField label="Pantalla">{kase.screen}</DetailField>
        <DetailField label="Quién escribe">
          {kase.opener ? `${kase.opener.name} (${kase.opener.roleLabel})` : kase.role || "Nadie: es automático"}
        </DetailField>
        <DetailField label="Versión">{kase.appVersion ?? "No se sabe"}</DetailField>
        {kase.reopenedCount > 0 ? (
          <DetailField label="Se volvió a abrir">
            {kase.reopenedCount === 1 ? "1 vez" : `${kase.reopenedCount} veces`}
          </DetailField>
        ) : null}
      </DetailList>

      {kase.organizationId ? (
        <DetailSection title="Mirar su cuenta">
          <div className="flex flex-col gap-3">
            <p className="text-muted-foreground">
              {grant
                ? `${words(grant)}.`
                : kase.accessRequestPending && kase.accessRequestedAt
                  ? `Pedido el ${supportDayTime(kase.accessRequestedAt)}. Falta que lo acepten.`
                  : (kase.accessRequestBlocked ?? "Hace falta su permiso.")}
            </p>
            <div className="flex flex-wrap gap-2">
              {grant ? (
                <>
                  {grant.scope === "rol" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      className="max-md:h-11"
                      disabled={enter.isPending}
                      onClick={() => enter.mutate()}
                    >
                      Abrir la cuenta
                    </Button>
                  ) : null}
                  <Button
                    type="button"
                    variant="outline"
                    className="max-md:h-11"
                    disabled={diagnostic.isFetching}
                    onClick={() => void diagnostic.refetch()}
                  >
                    {diagnostic.data ? "Actualizar diagnóstico" : "Ver diagnóstico"}
                  </Button>
                  {isPartner ? null : (
                    <Button
                      type="button"
                      variant="ghost"
                      className="max-md:h-11"
                      disabled={revoke.isPending}
                      onClick={() => revoke.mutate(grant.id)}
                    >
                      Quitar acceso
                    </Button>
                  )}
                </>
              ) : kase.accessRequestText ? (
                <Button
                  type="button"
                  variant="secondary"
                  className="max-md:h-11"
                  onClick={() => setAsking(true)}
                >
                  Pedir permiso
                </Button>
              ) : null}
            </div>
            {diagnostic.isError ? (
              <p role="alert" className="text-destructive">
                {submitErrorMessage(diagnostic.error)}
              </p>
            ) : diagnostic.data ? (
              <Diagnostic data={diagnostic.data} />
            ) : null}
            {past.length > 0 ? (
              <ul aria-label="Accesos anteriores" className="flex flex-col gap-1 text-muted-foreground">
                {past.map((one) => (
                  <li key={one.id}>{words(one)}</li>
                ))}
              </ul>
            ) : null}
          </div>
        </DetailSection>
      ) : null}

      {isPartner ? (
        <DetailSection title="¿Necesitas ayuda?">
          <Button type="button" variant="outline" className="max-md:h-11" onClick={() => setEscalating(true)}>
            Pasar a Soporte
          </Button>
        </DetailSection>
      ) : (
        <label className="flex min-h-11 items-center gap-3" htmlFor={`falta-guia-${kase.id}`}>
          <Checkbox
            id={`falta-guia-${kase.id}`}
            checked={kase.guideGapMarkedAt !== null}
            disabled={gap.isPending}
            onCheckedChange={(on) => gap.mutate(on === true)}
          />
          Falta en la guía de Ariadna
        </label>
      )}

      <ReasonDialog
        open={escalating}
        id="soporte-escalar"
        label="Qué necesita el cliente"
        variant="default"
        title="Pasar a Soporte"
        description="Queda una nota interna y el caso vuelve a Soporte, sin responsable."
        confirmLabel="Pasar a Soporte"
        placeholder="Cuenta lo que pasa y qué necesita"
        onConfirm={async (body) => {
          await post("escalate", { body })
          toast.success("El caso pasó a Soporte")
          refresh()
        }}
        onClose={() => setEscalating(false)}
      />
      {kase.accessRequestText ? (
        <AccessRequestDialog
          open={asking}
          description={accessRecipientsWords(kase)}
          requestText={kase.accessRequestText}
          roles={kase.accessViewRoles ?? []}
          onClose={() => setAsking(false)}
          request={async (input) => {
            await post("request-access", input)
            setAsking(false)
            toast.success("Pedido: el caso espera al cliente")
            refresh()
          }}
        />
      ) : null}
    </>
  )
}

/** El estado de un canal de la clínica, en palabras. */
const CHANNEL_STATUS_WORDS: Record<string, string> = {
  active: "conectado",
  pending: "conectándose",
  error: "con error",
  disabled: "desactivado",
  revoked: "desconectado",
}

/** La configuración de la cuenta, sin nada de sus personas. */
function Diagnostic({ data }: { data: z.infer<typeof diagnosticPayload> }) {
  const { profile, agent } = data
  return (
    <DetailList>
      <DetailField label="Cuenta">
        {data.organization.name} ({data.organization.slug})
      </DetailField>
      <DetailField label="Región">
        {profile ? [profile.countryCode, profile.currency, profile.timezone].join(" · ") : "No se sabe"}
      </DetailField>
      <DetailField label="Sedes">
        {data.branches.map((one) => `${one.name}${one.isActive ? "" : " (inactiva)"}`).join(" · ") || "Ninguna"}
      </DetailField>
      <DetailField label="Servicios">{data.services.total}</DetailField>
      <DetailField label="Agente">
        {agent ? `${agent.enabled ? "Encendido" : "Apagado"} · decide ${agent.decisionProvider}` : "Sin configurar"}
      </DetailField>
      <DetailField label="Canales">
        {data.channels
          .map((one) => `${one.displayName} (${CHANNEL_STATUS_WORDS[one.status] ?? one.status})`)
          .join(" · ") || "Ninguno"}
      </DetailField>
      <DetailField label="Equipo" className="@md:col-span-2">
        {data.membersByRole.map((row) => `${row.label}: ${row.total}`).join(" · ") || "Nadie"}
      </DetailField>
    </DetailList>
  )
}
