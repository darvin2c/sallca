/**
 * Equipo (ADR 0264): cada persona con su rol y cuándo presenta; al lado, su horario, su sala, su
 * correo y su acceso. Lo que le quita o le cambia el acceso a alguien se confirma y queda auditado.
 */
import { Button, FieldGroup, toast } from "@shared/ui"
import {
  ConfirmDialog,
  DetailDrawer,
  DetailField,
  DetailList,
  ErrorState,
  FormDrawer,
  PageHeader,
  PageNotice,
  PageShell,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { ReasonDialog } from "../../components/reason-dialog"
import { ListRow, RowList } from "../../components/row-list"
import { HomeSkeleton } from "../../components/skeletons/home"
import { TeamPageSkeleton } from "../../components/skeletons/team"
import { StaffMailDrawer, StaffMailLine } from "../../components/staff-mail"
import {
  StaffScheduleDrawer,
  StaffScheduleLine,
  useStaffSchedule,
} from "../../components/staff-schedule"
import { ApiError, api } from "../../lib/api"
import { useAdminUserId, useIsAdmin } from "../../lib/session"

export const Route = createFileRoute("/_app/team")({
  pendingComponent: TeamPageSkeleton,
  component: TeamPage,
})

interface StaffRow {
  userId: string
  name: string
  email: string
  role: "admin" | "support"
  active: boolean
  createdAt: string
  /** Su dirección en las marcas (`<mailLocal>@`), la copia y desde cuándo queda fija. */
  mailLocal?: string | null
  mailCopyTo?: string | null
  mailFirstSentAt?: string | null
}

interface InvitationRow {
  id: string
  email: string
  role: "admin" | "support"
  status: string
  expiresAt: string
  createdAt: string
}
interface TeamData {
  staff: StaffRow[]
  invitations: InvitationRow[]
}

interface InviteResult {
  invitationId: string
  email: string
  role: "admin" | "support"
  expiresAt: string
  delivery: "sent" | "uncertain"
  token: string
}

function inviteLinkOf(token: string): string {
  return `${window.location.origin}/security?invitation=${encodeURIComponent(token)}`
}

function TeamPage() {
  // Soporte solo ve y cambia lo suyo: su horario, su sala y sus ausencias.
  return useIsAdmin() ? <ManagerTeamPage /> : <MySchedulePage />
}

/** Equipo para Soporte: lo suyo para las presentaciones (el resto del equipo lo ve Administración). */
function MySchedulePage() {
  const myUserId = useAdminUserId()
  const mine = useStaffSchedule(myUserId)
  const [open, setOpen] = useState(false)
  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader title="Equipo" />
      {mine.isPending ? (
        <SkeletonRegion message="Cargando tu horario…">
          <HomeSkeleton rows={1} />
        </SkeletonRegion>
      ) : mine.isError ? (
        <ErrorState error={mine.error} onRetry={() => void mine.refetch()} />
      ) : (
        <RowList>
          <ListRow
            title={mine.data.name || "Tú"}
            line={<StaffScheduleLine userId={myUserId} />}
            onOpen={() => setOpen(true)}
          />
        </RowList>
      )}
      {open ? (
        <StaffScheduleDrawer
          userId={myUserId}
          name={mine.data?.name ?? ""}
          self
          onClose={() => setOpen(false)}
        />
      ) : null}
    </PageShell>
  )
}

const ROLE_WORDS = { admin: "Administración", support: "Soporte" } as const

/** Lo que se confirma sobre alguien del equipo, con lo que pasa y si pide un motivo auditado. */
type Change =
  | { kind: "role"; row: StaffRow }
  | { kind: "deactivate"; row: StaffRow }
  | { kind: "reactivate"; row: StaffRow }
  | { kind: "reset"; row: StaffRow }
  | { kind: "resend"; invitation: InvitationRow }
  | { kind: "revoke"; invitation: InvitationRow }

const otherRole = (row: StaffRow) => (row.role === "admin" ? "support" : "admin")

function wordsOf(change: Change): { title: string; what: string; confirm: string; reason: boolean } {
  switch (change.kind) {
    case "role":
      return {
        title: change.row.role === "admin" ? "Pasar a Soporte" : "Hacer administrador",
        what: `${change.row.email} pasa a ${ROLE_WORDS[otherRole(change.row)]}.`,
        confirm: "Cambiar",
        reason: false,
      }
    case "deactivate":
      return {
        title: "Desactivar",
        what: `${change.row.email} deja de entrar y se cierran sus sesiones.`,
        confirm: "Desactivar",
        reason: true,
      }
    case "reactivate":
      return {
        title: "Reactivar",
        what: `${change.row.email} vuelve a entrar con su mismo rol.`,
        confirm: "Reactivar",
        reason: true,
      }
    case "reset":
      return {
        title: "Restablecer su acceso en dos pasos",
        what: `${change.row.email} tendrá que activarlo de nuevo. Antes, confirma por otro medio que es esa persona.`,
        confirm: "Restablecer",
        reason: true,
      }
    case "resend":
      return {
        title: "Reenviar la invitación",
        what: `La anterior deja de servir y sale una nueva para ${change.invitation.email}.`,
        confirm: "Reenviar",
        reason: true,
      }
    case "revoke":
      return {
        title: "Quitar la invitación",
        what: `El enlace que recibió ${change.invitation.email} deja de servir.`,
        confirm: "Quitar",
        reason: false,
      }
  }
}

function send(change: Change, reason: string): Promise<unknown> {
  const post = (path: string, body: object = {}) =>
    api(`/api/admin/access/team/${path}`, { method: "POST", body: JSON.stringify(body) })
  switch (change.kind) {
    case "role":
      return post(`${change.row.userId}/role`, { role: otherRole(change.row) })
    case "deactivate":
    case "reactivate":
      return post(`${change.row.userId}/active`, { active: change.kind === "reactivate", reason })
    case "reset":
      return post(`${change.row.userId}/factor-reset`, { reason })
    case "resend":
      return post(`invitations/${change.invitation.id}/resend`, { reason })
    case "revoke":
      return post(`invitations/${change.invitation.id}/revoke`)
  }
}

function ManagerTeamPage() {
  const queryClient = useQueryClient()
  const myUserId = useAdminUserId()
  const team = useQuery({
    queryKey: ["admin-team"],
    queryFn: () => api<TeamData>("/api/admin/access/team"),
  })
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteLink, setInviteLink] = useState<string | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const [step, setStep] = useState<"ver" | "correo" | "horario">("ver")
  const [change, setChange] = useState<Change | null>(null)
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin-team"] })
  const invited = (result: InviteResult, again: string) => {
    setInviteLink(inviteLinkOf(result.token))
    toast.success(
      result.delivery === "sent"
        ? again
        : "No pudimos confirmar el envío: comparte tú el enlace",
    )
  }
  const open = team.data?.staff.find((row) => row.userId === openId)
  const close = () => {
    setOpenId(null)
    setStep("ver")
  }

  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader
        title="Equipo"
        primary={{ label: "Invitar", icon: <Plus aria-hidden />, onClick: () => setInviteOpen(true) }}
      />
      {team.isPending ? (
        <SkeletonRegion message="Cargando equipo…">
          <HomeSkeleton rows={3} />
        </SkeletonRegion>
      ) : team.isError ? (
        <ErrorState
          message={submitErrorMessage(team.error)}
          onRetry={() => void team.refetch()}
          {...(team.error instanceof ApiError &&
          team.error.status === 403 &&
          (team.error.shape.code === "MFA_REQUIRED" ||
            team.error.shape.code === "MFA_ENROLL_REQUIRED")
            ? { learnMoreLabel: "Verifica en Seguridad de acceso", learnMoreHref: "/security" }
            : {})}
        />
      ) : (
        <>
          {inviteLink ? <InviteLink link={inviteLink} onClose={() => setInviteLink(null)} /> : null}
          <RowList label="Personal">
            {[...team.data.staff]
              .sort((a, b) => Number(b.active) - Number(a.active))
              .map((row) => (
                <ListRow
                  key={row.userId}
                  title={row.name || row.email}
                  line={
                    <>
                      {ROLE_WORDS[row.role]}
                      {row.active ? <StaffScheduleLine userId={row.userId} /> : " · Desactivado"}
                    </>
                  }
                  selected={row.userId === openId}
                  onOpen={() => {
                    setStep("ver")
                    setOpenId(row.userId)
                  }}
                />
              ))}
          </RowList>
          {team.data.invitations.length ? (
            <section aria-labelledby="invitaciones" className="flex flex-col gap-2.5">
              <h2 id="invitaciones" className="text-base font-semibold">
                Invitaciones por aceptar
              </h2>
              <ul className="divide-y rounded-2xl border bg-card">
                {team.data.invitations.map((invitation) => (
                  <li key={invitation.id} className="flex flex-wrap items-center gap-2 px-3.5 py-3">
                    <div className="min-w-0 flex-1 basis-48">
                      <p className="font-semibold [overflow-wrap:anywhere]">{invitation.email}</p>
                      <p className="text-sm text-muted-foreground">
                        {ROLE_WORDS[invitation.role]} · vence el{" "}
                        {new Date(invitation.expiresAt).toLocaleDateString("es-PE")}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="max-md:h-11"
                      onClick={() => setChange({ kind: "resend", invitation })}
                    >
                      Reenviar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-md:h-11"
                      onClick={() => setChange({ kind: "revoke", invitation })}
                    >
                      Quitar
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}
      {inviteOpen ? (
        <InviteDrawer
          onInvited={(result) => {
            invited(result, "Invitación enviada por correo")
            refresh()
          }}
          onClose={() => setInviteOpen(false)}
        />
      ) : open && step === "horario" ? (
        <StaffScheduleDrawer
          userId={open.userId}
          name={open.name || open.email}
          self={open.userId === myUserId}
          onClose={() => setStep("ver")}
        />
      ) : open && step === "correo" ? (
        <StaffMailDrawer row={open} onClose={() => setStep("ver")} />
      ) : open ? (
        <PersonDetail
          row={open}
          self={open.userId === myUserId}
          onStep={setStep}
          onChange={setChange}
          onClose={close}
        />
      ) : null}
      {change ? (
        <ChangeDialog
          change={change}
          onDone={(result) => {
            if (change.kind === "resend") invited(result as InviteResult, "Invitación reenviada")
            else toast.success("Listo")
            refresh()
          }}
          onClose={() => setChange(null)}
        />
      ) : null}
    </PageShell>
  )
}

/** Una persona del equipo, al lado: cómo presenta, con qué correo escribe y su acceso. */
function PersonDetail({
  row,
  self,
  onStep,
  onChange,
  onClose,
}: {
  row: StaffRow
  self: boolean
  onStep: (step: "correo" | "horario") => void
  onChange: (change: Change) => void
  onClose: () => void
}) {
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={row.name || row.email}
      actions={
        row.active ? (
          <Button onClick={() => onStep("horario")}>Horario, sala y ausencias</Button>
        ) : (
          <Button onClick={() => onChange({ kind: "reactivate", row })}>Reactivar</Button>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <DetailList columns={1}>
          <DetailField label="Rol">
            {ROLE_WORDS[row.role]}
            {row.active ? "" : " · Desactivado"}
          </DetailField>
          <DetailField label="Entra con">{row.email}</DetailField>
          {row.active ? (
            <DetailField label="Presentaciones">
              <StaffScheduleLine userId={row.userId} />
            </DetailField>
          ) : null}
          <DetailField label="Su correo de Sallca">
            <StaffMailLine row={row} />
            <Button
              size="sm"
              variant="outline"
              className="mt-2 max-md:h-11"
              onClick={() => onStep("correo")}
            >
              Cambiar
            </Button>
          </DetailField>
        </DetailList>
        {self ? null : (
          <div className="flex flex-wrap gap-2">
            {(row.active ? (["role", "reset", "deactivate"] as const) : (["role"] as const)).map(
              (kind) => (
                <Button
                  key={kind}
                  size="sm"
                  variant={kind === "deactivate" ? "ghost" : "outline"}
                  className="max-md:h-11"
                  onClick={() => onChange({ kind, row })}
                >
                  {wordsOf({ kind, row }).title}
                </Button>
              ),
            )}
          </div>
        )}
      </div>
    </DetailDrawer>
  )
}

function ChangeDialog({
  change,
  onDone,
  onClose,
}: {
  change: Change
  onDone: (result: unknown) => void
  onClose: () => void
}) {
  const words = wordsOf(change)
  const apply = useMutation({
    mutationFn: (reason: string) => send(change, reason),
    onSuccess: (result) => {
      onDone(result)
      onClose()
    },
  })
  if (words.reason)
    return (
      <ReasonDialog
        open
        id="team-reason"
        title={words.title}
        description={words.what}
        confirmLabel={words.confirm}
        placeholder="Por qué (al menos 8 letras)"
        minLength={8}
        maxLength={280}
        onConfirm={(reason) => apply.mutateAsync(reason)}
        onClose={onClose}
      />
    )
  return (
    <ConfirmDialog
      open
      title={words.title}
      description={words.what}
      confirmLabel={words.confirm}
      variant={change.kind === "revoke" ? "destructive" : "default"}
      pending={apply.isPending}
      error={apply.isError ? submitErrorMessage(apply.error) : null}
      onConfirm={() => apply.mutate("")}
      onClose={onClose}
    />
  )
}

/** El enlace de una invitación, que solo se ve una vez. */
function InviteLink({ link, onClose }: { link: string; onClose: () => void }) {
  return (
    <PageNotice
      tone="aviso"
      label="El enlace de la invitación se ve una sola vez"
      action={
        <>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void navigator.clipboard.writeText(link).then(
                () => toast.success("Enlace copiado"),
                () => toast.error("No se pudo copiar"),
              )
            }
          >
            Copiar
          </Button>
          <Button size="sm" variant="ghost" onClick={onClose}>
            Ocultar
          </Button>
        </>
      }
    >
      <code className="break-all">{link}</code>
    </PageNotice>
  )
}

function InviteDrawer({
  onInvited,
  onClose,
}: {
  onInvited: (result: InviteResult) => void
  onClose: () => void
}) {
  const invite = useMutation({
    mutationFn: (input: { email: string; role: "admin" | "support" }) =>
      api<InviteResult>("/api/admin/access/team/invite", {
        method: "POST",
        body: JSON.stringify(input),
      }),
  })
  const form = useAppForm({
    defaultValues: { email: "", role: "support" as "admin" | "support" },
    validators: {
      onSubmit: z.object({
        email: z.email("Escribe un correo válido").max(160, "Escribe como mucho 160 caracteres"),
        role: z.enum(["admin", "support"]),
      }),
    },
    onSubmit: async ({ value }) => {
      onInvited(await invite.mutateAsync({ email: value.email.trim(), role: value.role }))
      onClose()
    },
  })
  return (
    <FormDrawer
      {...useFormSurface(form)}
      open
      title="Invitar al equipo"
      submitLabel="Invitar"
      onClose={onClose}
    >
      <FieldGroup>
        <form.AppField name="email">
          {(field) => (
            <field.TextField
              id="invite-email"
              label="Correo"
              type="email"
              autoComplete="off"
              maxLength={160}
            />
          )}
        </form.AppField>
        <form.AppField name="role">
          {(field) => (
            <field.SelectField
              id="invite-role"
              label="Rol"
              options={[
                { value: "support", label: "Soporte" },
                { value: "admin", label: "Administración" },
              ]}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}
