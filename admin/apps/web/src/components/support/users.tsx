/**
 * Soporte › Usuarios (ADR 0264): encontrar a alguien que no puede entrar y ayudarle. Bloquear o
 * cerrar una cuenta es solo de Administración. Los roles y las salidas de una cuenta se ven en la
 * ficha del cliente.
 */
import { ORG_ROLES, type OrgRole, roleLabel } from "@clinics/auth/permissions"
import type { ClinicalProduct } from "@clinics/clinical"
import { Button, toast } from "@shared/ui"
import {
  ConfirmDialog,
  clockMinutes,
  clockValue,
  DatePickerButton,
  DetailDrawer,
  DetailField,
  DetailList,
  DetailSection,
  dayMinutesIn,
  dueParts,
  EmptyState,
  ErrorState,
  type FieldControl,
  FormDrawer,
  formatDateLong,
  minutesToInstant,
  parseUserAgent,
  regionTimeZone,
  SearchInput,
  SkeletonRegion,
  submitErrorMessage,
  TimeSelect,
  useAppForm,
  useFormSurface,
  zonedDateOf,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import type { SupportSearch } from "../../lib/list-search"
import { useIsAdmin } from "../../lib/session"
import { PickFilter, useOrgProducts } from "../product"
import { ReasonDialog } from "../reason-dialog"
import { ListRow, RowList } from "../row-list"
import { HomeSkeleton } from "../skeletons/home"

const LIMIT = 50
const USERS = "/api/admin/organizations/users"

const userItem = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  blocked: z.boolean(),
  organizationCount: z.number(),
})
const usersPayload = z.object({ items: z.array(userItem), total: z.number() })
const userDetail = userItem.extend({
  memberships: z.array(z.object({ organizationId: z.string(), organizationName: z.string(), role: z.string() })),
  providers: z.array(z.string()),
  sessions: z.array(
    z.object({ id: z.string(), ipAddress: z.string().nullable(), userAgent: z.string().nullable() }),
  ),
  block: z.object({ reason: z.string() }).nullable(),
  recoveryCases: z.array(z.object({ id: z.string(), kind: z.string(), status: z.string() })),
})
type UserDetail = z.infer<typeof userDetail>
const PROVIDER_WORDS: Record<string, string> = { credential: "Contraseña", google: "Google", microsoft: "Microsoft" }

const recoverySchema = z.object({
  email: z.string().trim().email("Correo inválido").max(320, "Escribe como mucho 320 caracteres"),
  kind: z.enum(["acceso", "propiedad"]),
  description: z.string().trim().min(10, "Describe la evidencia").max(2000, "Escribe como mucho 2000 caracteres"),
  verifiedBy: z.string().trim().min(1, "Quién la verificó").max(200, "Escribe como mucho 200 caracteres"),
  // Hora universal (ISO 8601 con zona): lo que se eligió, sin depender de la zona de quien lo lea después.
  verifiedAt: z
    .string()
    .trim()
    .min(1, "Cuándo se verificó")
    .max(100, "Escribe como mucho 100 caracteres")
    .refine((value) => !Number.isNaN(Date.parse(value)), "Elige el día y la hora")
    .refine((value) => Date.parse(value) <= Date.now(), "Elige un momento que ya pasó"),
  method: z
    .string()
    .trim()
    .min(5, "Cómo se verificó (un adjunto solo no basta)")
    .max(500, "Escribe como mucho 500 caracteres"),
})

/** Lo que pide un caso de recuperación: el mismo nombre en el formulario y en la ficha. */
const RECOVERY_KINDS = [
  { value: "acceso", label: "Recuperar acceso" },
  { value: "propiedad", label: "Disputa de propiedad" },
] as const

/** En qué va un caso de recuperación: ejecutarlo exige dos aprobaciones, una de admin. */
const RECOVERY_STATUS: Record<string, string> = {
  pendiente: "Por aprobar",
  aprobada: "Aprobado, por ejecutar",
  rechazada: "Rechazado",
  ejecutada: "Ejecutado",
}

/** El rol en la clínica, en palabras y con su producto («Propietario», «Médico»); uno desconocido, tal cual. */
function memberRoleLabel(role: string, product: ClinicalProduct | undefined): string {
  return (ORG_ROLES as readonly string[]).includes(role) ? roleLabel(role as OrgRole, product) : role
}

const STATUSES = [
  { value: "activos", label: "Activos" },
  { value: "sin_verificar", label: "Sin verificar" },
  { value: "bloqueados", label: "Bloqueados" },
]

const statusOf = (user: { blocked: boolean; emailVerified: boolean }) =>
  user.blocked ? "Bloqueado" : user.emailVerified ? null : "Sin verificar"

export function SupportUsers({
  search,
  setSearch,
}: {
  search: SupportSearch
  setSearch: (patch: Partial<SupportSearch>) => void
}) {
  const params = new URLSearchParams({ q: search.q ?? "", status: search.cuenta ?? "todos", limit: String(LIMIT) })
  const users = useQuery({
    queryKey: ["admin-users", params.toString()],
    queryFn: async () => usersPayload.parse(await api<unknown>(`${USERS}?${params}`)),
  })
  const items = users.data?.items ?? []
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          label="Buscar usuarios"
          placeholder="Buscar por correo o nombre"
          isFetching={users.isFetching && !users.isPending}
          className="w-full sm:w-80"
        />
        <PickFilter
          label="Estado"
          all="Todos"
          value={search.cuenta}
          onChange={(cuenta) => setSearch({ cuenta: cuenta as SupportSearch["cuenta"] })}
          options={STATUSES}
        />
      </div>
      {users.isPending ? (
        <SkeletonRegion message="Cargando los usuarios…">
          <HomeSkeleton rows={5} />
        </SkeletonRegion>
      ) : users.isError && !users.data ? (
        <ErrorState title="No pude cargar los usuarios" error={users.error} onRetry={() => void users.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState title="Nadie con ese nombre o correo" />
      ) : (
        <RowList label="Usuarios">
          {items.map((user) => (
            <ListRow
              key={user.id}
              title={user.name || user.email}
              line={
                <span className="[overflow-wrap:anywhere]">
                  {user.email} ·{" "}
                  {user.organizationCount === 0
                    ? "sin cuenta de cliente"
                    : user.organizationCount === 1
                      ? "1 cliente"
                      : `${user.organizationCount} clientes`}
                </span>
              }
              side={statusOf(user) ? <span className="font-medium text-warning">{statusOf(user)}</span> : null}
              selected={user.id === search.usuario}
              onOpen={() => setSearch({ usuario: user.id })}
            />
          ))}
        </RowList>
      )}
      {items.length === LIMIT ? (
        <p className="text-sm text-muted-foreground">Se ven los {LIMIT} primeros: busca por correo o nombre.</p>
      ) : null}
      {search.usuario ? (
        <UserDrawer key={search.usuario} id={search.usuario} onClose={() => setSearch({ usuario: undefined })} />
      ) : null}
    </>
  )
}

function UserDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const queryClient = useQueryClient()
  const isAdmin = useIsAdmin()
  const products = useOrgProducts().data
  const [asking, setAsking] = useState<"sesiones" | "bloquear" | "cerrar" | "recuperar" | null>(null)
  const path = `${USERS}/${encodeURIComponent(id)}`
  const detail = useQuery({
    queryKey: ["admin-user", id],
    queryFn: async () => userDetail.parse(await api<unknown>(path)),
  })
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["admin-users"] })
    void queryClient.invalidateQueries({ queryKey: ["admin-user"] })
  }
  const onError = (error: unknown) => toast.error(submitErrorMessage(error))
  const sendLink = useMutation({
    mutationFn: () => api(`${path}/access-recovery`, { method: "POST" }),
    onSuccess: () => toast.success("Le salió el correo para entrar"),
    onError,
  })
  const endSessions = useMutation({
    mutationFn: () => api(`${path}/sessions/revoke`, { method: "POST", body: JSON.stringify({}) }),
    onSuccess: () => {
      toast.success("Sesiones cerradas: tiene que entrar otra vez")
      setAsking(null)
      refresh()
    },
    onError,
  })
  const unblock = useMutation({
    mutationFn: () => api(`${path}/block`, { method: "DELETE" }),
    onSuccess: () => {
      toast.success("Ya puede entrar")
      refresh()
    },
    onError,
  })
  const withReason = async (what: "block" | "close", reason: string, done: string) => {
    await api(`${path}/${what}`, { method: "POST", body: JSON.stringify({ reason }) })
    toast.success(done)
    refresh()
  }

  const user = detail.data
  const back = () => setAsking(null)
  // Un cajón a la vez: el formulario va en el lugar de la ficha y al cerrarlo se vuelve a ella.
  if (asking === "recuperar" && user)
    return <RecoveryDrawer email={user.email} onDone={refresh} onClose={back} />
  const status = user ? statusOf(user) : null
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={user?.name || user?.email || "Usuario"}
      {...(user ? { description: user.email } : {})}
      isLoading={detail.isPending}
      error={detail.isError ? "No pude abrir este usuario. Ciérralo y vuelve a intentarlo." : null}
      actions={
        user && !user.blocked ? (
          <Button type="button" className="max-md:h-11" disabled={sendLink.isPending} onClick={() => sendLink.mutate()}>
            {sendLink.isPending ? "Enviando…" : "Enviarle el enlace para entrar"}
          </Button>
        ) : undefined
      }
    >
      {user ? (
        <div className="flex flex-col gap-6 text-sm">
          <UserFacts user={user} status={status} products={products} onEndSessions={() => setAsking("sesiones")} />
          <DetailSection title="Si no puede entrar">
            <Button type="button" variant="outline" className="max-md:h-11" onClick={() => setAsking("recuperar")}>
              Recuperar con evidencia
            </Button>
          </DetailSection>
          {isAdmin ? (
            <DetailSection title="Seguridad">
              <div className="flex flex-wrap gap-2">
                {user.blocked ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="max-md:h-11"
                    disabled={unblock.isPending}
                    onClick={() => unblock.mutate()}
                  >
                    Quitar el bloqueo
                  </Button>
                ) : (
                  <Button type="button" variant="outline" className="max-md:h-11" onClick={() => setAsking("bloquear")}>
                    Bloquear
                  </Button>
                )}
                <Button type="button" variant="ghost" className="max-md:h-11" onClick={() => setAsking("cerrar")}>
                  Cerrar la cuenta
                </Button>
              </div>
            </DetailSection>
          ) : null}
        </div>
      ) : null}
      <ConfirmDialog
        open={asking === "sesiones"}
        title="¿Cerrar sus sesiones?"
        description="Tiene que entrar otra vez en todos sus equipos."
        confirmLabel="Cerrar sesiones"
        variant="default"
        pending={endSessions.isPending}
        onConfirm={() => endSessions.mutate()}
        onClose={back}
      />
      <ReasonDialog
        open={asking === "bloquear"}
        id="usuario-bloquear"
        title="¿Bloquear esta cuenta?"
        description="Se cierran sus sesiones y no puede entrar a ninguna app. Lo que hizo se conserva."
        confirmLabel="Bloquear"
        placeholder="Por qué se bloquea"
        minLength={10}
        maxLength={500}
        onConfirm={(reason) => withReason("block", reason, "Cuenta bloqueada")}
        onClose={back}
      />
      <ReasonDialog
        open={asking === "cerrar"}
        id="usuario-cerrar"
        title="¿Cerrar esta cuenta?"
        description="Se cierran sus sesiones, sale de sus clientes y no puede volver a entrar. Lo que hizo se conserva."
        confirmLabel="Cerrar la cuenta"
        placeholder="Por qué se cierra"
        minLength={10}
        maxLength={500}
        onConfirm={(reason) => withReason("close", reason, "Cuenta cerrada")}
        onClose={back}
      />
    </DetailDrawer>
  )
}

function UserFacts({
  user,
  status,
  products,
  onEndSessions,
}: {
  user: UserDetail
  status: string | null
  products: Record<string, ClinicalProduct> | undefined
  onEndSessions: () => void
}) {
  const sessions = user.sessions.length
  return (
    <DetailList columns={1}>
      {status ? (
        <DetailField label="Estado">
          <span className="font-medium text-warning">{status}</span>
          {user.block ? `: ${user.block.reason}` : ""}
        </DetailField>
      ) : null}
      <DetailField label={user.memberships.length > 1 ? "Clientes" : "Cliente"}>
        {user.memberships.length === 0 ? (
          "Ninguno"
        ) : (
          <ul className="flex flex-col gap-1">
            {user.memberships.map((one) => (
              <li key={one.organizationId}>
                {one.organizationName} · {memberRoleLabel(one.role, products?.[one.organizationId])}
              </li>
            ))}
          </ul>
        )}
      </DetailField>
      <DetailField label="Entra con">
        {user.providers.map((one) => PROVIDER_WORDS[one] ?? one).join(" o ") || "Todavía nada"}
      </DetailField>
      <DetailField label="Sesiones">
        {sessions === 0 ? (
          "Ninguna abierta"
        ) : (
          <>
            <span className="flex flex-wrap items-center gap-x-3">
              {sessions === 1 ? "1 abierta" : `${sessions} abiertas`}
              <Button type="button" variant="link" className="h-auto p-0 max-md:min-h-11" onClick={onEndSessions}>
                {sessions === 1 ? "Cerrarla" : "Cerrarlas"}
              </Button>
            </span>
            <ul aria-label="Dónde tiene la sesión abierta" className="text-muted-foreground">
              {user.sessions.map((one) => {
                const { browser, os } = parseUserAgent(one.userAgent)
                return (
                  <li key={one.id} className="[overflow-wrap:anywhere]">
                    {browser} en {os}
                    {one.ipAddress ? ` · ${one.ipAddress}` : ""}
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </DetailField>
      {user.recoveryCases.length > 0 ? (
        <DetailField label="Recuperaciones">
          <ul className="flex flex-col gap-1">
            {user.recoveryCases.map((one) => (
              <li key={one.id}>
                {RECOVERY_KINDS.find((kind) => kind.value === one.kind)?.label ?? one.kind} ·{" "}
                {RECOVERY_STATUS[one.status] ?? one.status}
              </li>
            ))}
          </ul>
        </DetailField>
      ) : null}
    </DetailList>
  )
}

/** Recuperar una cuenta con evidencia: abre un caso, que necesita dos aprobaciones para ejecutarse. */
function RecoveryDrawer({
  email,
  onDone,
  onClose,
}: {
  email: string
  onDone: () => void
  onClose: () => void
}) {
  const form = useAppForm({
    defaultValues: {
      email,
      kind: "acceso" as "acceso" | "propiedad",
      description: "",
      verifiedBy: "",
      verifiedAt: "",
      method: "",
    },
    validators: { onSubmit: recoverySchema },
    onSubmit: async ({ value }) => {
      const { email: account, kind, ...evidence } = value
      await api("/api/admin/organizations/recovery-cases", {
        method: "POST",
        body: JSON.stringify({ email: account, kind, evidence }),
      })
      toast.success("Recuperación abierta: faltan dos aprobaciones")
      onDone()
      onClose()
    },
  })
  // La ruta nombra la evidencia como `evidence.description`…; el formulario, sin prefijo.
  const surface = useFormSurface(form, { fieldMap: (field) => field.replace(/^evidence\./, "") })
  return (
    <FormDrawer
      {...surface}
      open
      onClose={onClose}
      title="Recuperar con evidencia"
      description="Para ejecutarla hacen falta dos aprobaciones, una de Administración."
      submitLabel="Abrir recuperación"
    >
      <div className="flex flex-col gap-4">
        <form.AppField name="email">
          {(field) => <field.TextField id="rec-email" label="Correo de la cuenta" type="email" maxLength={320} />}
        </form.AppField>
        <form.AppField name="kind">
          {(field) => (
            <field.SelectField
              id="rec-kind"
              label="Tipo"
              options={[...RECOVERY_KINDS]}
            />
          )}
        </form.AppField>
        <form.AppField name="description">
          {(field) => <field.TextField id="rec-desc" label="Evidencia presentada" maxLength={2000} />}
        </form.AppField>
        <form.AppField name="method">
          {(field) => <field.TextField id="rec-method" label="Cómo se verificó la autoridad" maxLength={500} />}
        </form.AppField>
        <form.AppField name="verifiedBy">
          {(field) => <field.TextField id="rec-by" label="Quién la verificó" maxLength={200} />}
        </form.AppField>
        <form.AppField name="verifiedAt">
          {(field) => (
            <field.Control id="rec-at" label="Cuándo se verificó">
              {(control) => <VerifiedAtControl control={control} value={field.state.value} onChange={field.handleChange} />}
            </field.Control>
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

/** Hasta la hora de ahora, en cuartos de hora: la hora de hoy no pasa de lo que ya fue. */
function nowClock(timeZone: string): string {
  const minutes = dayMinutesIn(new Date().toISOString(), timeZone)
  return clockValue(Math.floor(minutes / 15) * 15)
}

/**
 * «Cuándo se verificó»: un momento que ya pasó, elegido con el día (hasta hoy)
 * y la hora, en la hora de quien lo mira. Guarda un instante ISO 8601 en hora
 * universal. No pinta etiqueta ni error: son los del campo.
 */
function VerifiedAtControl({
  control,
  value,
  onChange,
}: {
  control: FieldControl
  value: string
  onChange: (value: string) => void
}) {
  const timeZone = regionTimeZone()
  const parts = dueParts(value, timeZone)
  const today = zonedDateOf(new Date().toISOString(), timeZone)
  const minutes = parts?.minutes ?? 12 * 60
  const at = (date: string, chosen: number) => {
    // Hoy no se puede elegir una hora que aún no llega.
    const limit = date === today ? (clockMinutes(nowClock(timeZone)) ?? chosen) : chosen
    return minutesToInstant(date, Math.min(chosen, limit), timeZone)
  }
  return (
    <div className="flex flex-wrap items-center gap-2">
      <DatePickerButton
        id={control.id}
        value={parts?.date ?? ""}
        max={today}
        aria-label={parts ? `Día: ${formatDateLong(parts.date)}` : "Elegir el día"}
        aria-invalid={control.props["aria-invalid"]}
        aria-describedby={control.describedBy}
        onChange={(date) => onChange(at(date, minutes))}
      >
        {parts ? formatDateLong(parts.date) : "Elegir el día"}
      </DatePickerButton>
      {parts ? (
        <TimeSelect
          aria-label="Hora"
          min="00:00"
          max={parts.date === today ? nowClock(timeZone) : "23:45"}
          value={clockValue(minutes)}
          invalid={control.invalid}
          onChange={(time) => onChange(at(parts.date, clockMinutes(time) ?? minutes))}
        />
      ) : null}
    </div>
  )
}
