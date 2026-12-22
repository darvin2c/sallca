/**
 * Cobros y planes (ADR 0264): lo que espera confirmación y todas las cuentas en una sola lista, las
 * de las clínicas y las de las apps que son otro sistema; los planes de cada app (ADR 0093 y 0211) y
 * los medios de pago. Cada cosa se abre al lado.
 */
import { CLINICAL_PRODUCTS, isClinicalProduct } from "@clinics/clinical"
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  toast,
} from "@shared/ui"
import {
  DetailDrawer,
  DetailField,
  DetailList,
  EmptyState,
  ErrorState,
  FormDrawer,
  PageHeader,
  PageShell,
  SkeletonRegion,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
  ViewTabs,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import {
  ACCOUNT_STATUS,
  AppPlanDrawer,
  accountRowSchema,
  EXTERNAL_APPS,
} from "../../components/app-accounts"
import { OpenAppAccountDrawer } from "../../components/app-requests"
import {
  type BillingAccount,
  BillingAccountDetail,
  owesWords,
} from "../../components/billing-account"
import { money, usePaymentActions, usePaymentMethods } from "../../components/billing-payments"
import { NegotiationsSection } from "../../components/billing-terms"
import { CommercialTermsSection } from "../../components/commercial-terms"
import { type AdminPlan, PlanDrawer } from "../../components/plan-drawer"
import {
  AppFilter,
  appsKey,
  PickFilter,
  ProductMark,
  useAppName,
  useApps,
  useOrgProducts,
} from "../../components/product"
import { ListRow, RowList } from "../../components/row-list"
import { BillingPageSkeleton } from "../../components/skeletons/billing"
import { HomeSkeleton } from "../../components/skeletons/home"
import { api } from "../../lib/api"
import { appKeyOf } from "../../lib/list-search"
import { requireAdminRole } from "../../lib/session"

interface BillingSearch {
  /** Sin valor: las cuentas. */
  ver?: "planes" | "medios" | undefined
  app?: string | undefined
  estado?: string | undefined
  cuenta?: string | undefined
}

export const Route = createFileRoute("/_app/billing")({
  validateSearch: (search: Record<string, unknown>): BillingSearch => ({
    ver: search.ver === "planes" || search.ver === "medios" ? search.ver : undefined,
    app: appKeyOf(search.app),
    estado:
      search.estado === OWES || (typeof search.estado === "string" && search.estado in ACCOUNT_STATUS)
        ? String(search.estado)
        : undefined,
    cuenta: typeof search.cuenta === "string" ? search.cuenta : undefined,
  }),
  beforeLoad: requireAdminRole,
  pendingComponent: BillingPageSkeleton,
  component: BillingPage,
})

const OWES = "debe"
const LOCALE = "es-PE"
/** Cuántas cuentas trae la lista; las demás se buscan por su ficha. */
const LIMIT = 200

interface OverviewRow {
  organizationId: string
  organizationName: string | null
  /** La app de una cuenta que no es una clínica (gestorIA); nula en una clínica. */
  app: string | null
  status: string
  isDemo: boolean
  planName: string | null
  outstandingByCurrency: Array<{ currency: string; cents: number }>
}

interface PendingPayment {
  id: string
  organizationId: string
  organizationName: string | null
  chargeId: string | null
  amountCents: number
  currency: string
  methodCode: string
  receiptFilename: string | null
  createdAt: string
}

/** «Por tipo · Sofi 0,20 / 0,50 / 1,00 · Clío 0,10 / 0,30 / 0,50 · cita 2,00 · Argos 100 + 3,00 · 20 GB + 0,20» (ADR 0085 y 0105). */
function tierSummary(plan: AdminPlan): string {
  const n = (micros: number | null | undefined, fallback: number | null) => {
    const value = micros ?? fallback
    return value === null ? "—" : new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 3 }).format(value / 1_000_000)
  }
  const parts = [
    `Sofi ${n(plan.conversationInformMicros, plan.conversationMicros)} / ${n(plan.conversationMicros, null)} / ${n(plan.conversationAgendaMicros, plan.conversationMicros)}`,
    `Clío ${n(plan.consultationSimpleMicros, plan.consultationMicros)} / ${n(plan.consultationStandardMicros, plan.consultationMicros)} / ${n(plan.consultationMicros, null)}`,
    `cita ${n(plan.recoveryMicros, null)}`,
  ]
  if (plan.argosPackMicros !== null) parts.push(`Argos ${plan.argosIncludedQuestions} + ${n(plan.argosPackMicros, null)}`)
  if (plan.storageGbMicros !== null) parts.push(`${plan.storageIncludedGb} GB + ${n(plan.storageGbMicros, null)}`)
  return `Por tipo (${plan.currency}) · ${parts.join(" · ")}`
}

/** Lo que cobra un plan por uso, en una línea. */
const usageSummary = (plan: AdminPlan) =>
  plan.conversationMicros === null
    ? "No cobra por uso"
    : plan.app
      ? `Atendida ${(plan.conversationInformMicros ?? plan.conversationMicros) / 1_000_000} · con pedido ${plan.conversationMicros / 1_000_000} (${plan.currency})`
      : tierSummary(plan)

const placeWords = (plan: AdminPlan) =>
  !plan.isActive
    ? "Archivado"
    : [
        plan.isDefault ? "Por defecto" : null,
        plan.showOnWeb ? "en la web" : plan.isDefault ? null : "Especial, no sale en la web",
      ]
        .filter(Boolean)
        .join(", ")

function BillingPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const setSearch = (next: Partial<BillingSearch>, replace = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace })
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin"] })
  const plans = useQuery({
    queryKey: ["admin", "billing", "plans"],
    queryFn: () => api<AdminPlan[]>("/api/admin/billing/plans?includeInactive=1"),
  })
  const methods = usePaymentMethods()
  const [methodOpen, setMethodOpen] = useState(false)
  const [newPlan, setNewPlan] = useState<string | null>(null)
  const [opening, setOpening] = useState<string | null>(null)
  const nameOf = useAppName()
  // Solo se abre una cuenta en una app que ya tiene plan.
  const openable = EXTERNAL_APPS.filter((app) =>
    plans.data?.some((plan) => plan.app === app && plan.isActive),
  )

  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader
        title="Cobros y planes"
        primary={
          search.ver === "medios"
            ? { label: "Nuevo medio", icon: <Plus aria-hidden />, onClick: () => setMethodOpen(true) }
            : undefined
        }
        menu={
          search.ver
            ? undefined
            : openable.map((app) => ({
                label: `Abrir una cuenta de ${nameOf(app)}`,
                onSelect: () => setOpening(app),
              }))
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <ViewTabs
          label="Qué ver"
          value={search.ver ?? "cuentas"}
          onValueChange={(ver) =>
            setSearch({
              ver: ver === "cuentas" ? undefined : (ver as "planes" | "medios"),
              cuenta: undefined,
            })
          }
          options={[
            { value: "cuentas", label: "Cuentas" },
            { value: "planes", label: "Planes" },
            { value: "medios", label: "Medios de pago" },
          ]}
        />
      </div>
      {search.ver === "medios" ? (
        <Methods methods={methods} />
      ) : search.ver === "planes" ? (
        <Plans
          plans={plans}
          app={search.app}
          onApp={(app) => setSearch({ app })}
          onNew={setNewPlan}
          onChanged={refresh}
        />
      ) : (
        <Accounts
          search={search}
          setSearch={setSearch}
          plans={plans.data ?? []}
          methods={methods.data ?? []}
          onChanged={refresh}
        />
      )}
      {methodOpen ? <MethodDrawer onClose={() => setMethodOpen(false)} onSaved={refresh} /> : null}
      {newPlan ? (
        <PlanForm
          app={newPlan}
          plans={plans.data ?? []}
          onClose={() => setNewPlan(null)}
          onSaved={refresh}
        />
      ) : null}
      {opening ? (
        <OpenAppAccountDrawer
          app={opening}
          plans={plans.data ?? []}
          onClose={() => setOpening(null)}
          onSaved={() => {
            toast.success("Cuenta abierta: su app la abre ahora para su dueño.")
            refresh()
          }}
        />
      ) : null}
    </PageShell>
  )
}

/** Todas las cuentas en una lista: lo que cobra este sistema y las que todavía no tienen plan. */
function useAccounts() {
  const products = useOrgProducts().data ?? {}
  const overview = useQuery({
    queryKey: ["admin", "billing", "overview", LIMIT],
    queryFn: () => api<OverviewRow[]>(`/api/admin/billing/overview?limit=${LIMIT}`),
  })
  const unassigned = useQuery({
    queryKey: ["admin", "billing", "unassigned"],
    queryFn: () =>
      api<Array<{ organizationId: string; organizationName: string | null }>>(
        `/api/admin/billing/unassigned?limit=${LIMIT}`,
      ),
  })
  const external = useQuery({
    queryKey: ["admin", "billing", "accounts"],
    queryFn: async () =>
      z.array(accountRowSchema).parse(await api<unknown>("/api/admin/billing/accounts")),
  })
  const queries = [overview, unassigned, external]
  const rows: BillingAccount[] = [
    ...(overview.data ?? []).map((row) => ({
      id: row.organizationId,
      name: row.organizationName ?? row.organizationId,
      app: row.app ?? products[row.organizationId] ?? null,
      clinic: !row.app,
      status: row.status,
      planName: row.planName,
      owes: row.outstandingByCurrency,
    })),
    ...(unassigned.data ?? []).map((row) => ({
      id: row.organizationId,
      name: row.organizationName ?? row.organizationId,
      app: products[row.organizationId] ?? null,
      clinic: true,
      status: "sin_suscripcion",
      planName: null,
      owes: [],
    })),
    ...(external.data ?? [])
      .filter((row) => !overview.data?.some((one) => one.organizationId === row.id))
      .map((row) => ({
        id: row.id,
        name: row.name ?? row.externalRef,
        app: row.app,
        clinic: false,
        status: row.status,
        planName: row.planName,
        owes: [],
      })),
  ]
  return {
    rows,
    full: (overview.data?.length ?? 0) >= LIMIT,
    isPending: queries.some((query) => query.isPending),
    error: queries.find((query) => query.isError && !query.data)?.error ?? null,
    refetch: () => queries.forEach((query) => void query.refetch()),
  }
}

function Accounts({
  search,
  setSearch,
  plans,
  methods,
  onChanged,
}: {
  search: BillingSearch
  setSearch: (next: Partial<BillingSearch>, replace?: boolean) => void
  plans: AdminPlan[]
  methods: NonNullable<ReturnType<typeof usePaymentMethods>["data"]>
  onChanged: () => void
}) {
  const accounts = useAccounts()
  const pending = useQuery({
    queryKey: ["admin", "billing", "pending"],
    queryFn: () => api<PendingPayment[]>("/api/admin/billing/payments/pending?limit=100"),
  })
  const payments = usePaymentActions({ onChanged })
  const methodName = (code: string) => methods.find((one) => one.code === code)?.name ?? code
  const byId = new Map(accounts.rows.map((row) => [row.id, row]))
  const ofApp = accounts.rows.filter((row) => !search.app || row.app === search.app)
  const rows = ofApp
    .filter((row) =>
      !search.estado
        ? true
        : search.estado === OWES
          ? row.owes.length > 0
          : row.status === search.estado,
    )
    .sort((a, b) => Number(b.owes.length > 0) - Number(a.owes.length > 0))
  const receipts = (pending.data ?? []).filter(
    (one) => !search.app || byId.get(one.organizationId)?.app === search.app,
  )
  const states = [...new Set(ofApp.map((row) => row.status))]
  const open = search.cuenta ? byId.get(search.cuenta) : undefined

  return (
    <div className="flex flex-col gap-7">
      {pending.isError ? (
        <ErrorState
          title="No se pudieron cargar los comprobantes"
          error={pending.error}
          onRetry={() => void pending.refetch()}
        />
      ) : receipts.length ? (
        <section aria-labelledby="pendientes" className="flex flex-col gap-2.5">
          <h2 id="pendientes" className="text-base font-semibold">
            Por confirmar
          </h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {receipts.map((payment) => {
              const app = byId.get(payment.organizationId)?.app
              return (
                <li key={payment.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1 basis-60">
                    <p className="flex flex-wrap items-center gap-x-2 font-semibold">
                      {payment.organizationName ?? payment.organizationId}
                      {app ? <ProductMark product={app} /> : null}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      Dice que pagó {money(payment.amountCents, payment.currency)} por{" "}
                      {methodName(payment.methodCode)} ·{" "}
                      <button
                        type="button"
                        className="underline underline-offset-2 disabled:opacity-60 max-md:min-h-11"
                        disabled={payments.receiptBusy === payment.id}
                        onClick={() => payments.openReceipt(payment.organizationId, payment.id)}
                      >
                        Ver comprobante
                      </button>
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      variant="ghost"
                      className="max-md:h-11"
                      onClick={() => payments.requestReject(payment)}
                    >
                      Rechazar
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="max-md:h-11"
                      disabled={payments.confirm.isPending}
                      onClick={() => payments.confirm.mutate(payment)}
                    >
                      Confirmar
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
          {payments.confirm.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {submitErrorMessage(payments.confirm.error)}
            </p>
          ) : null}
        </section>
      ) : null}

      <NegotiationsSection
        organizationNames={Object.fromEntries(accounts.rows.map((row) => [row.id, row.name]))}
      />

      <section aria-labelledby="cuentas" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="cuentas" className="text-base font-semibold">
            Cuentas
          </h2>
          <div className="flex flex-wrap gap-2">
            <AppFilter value={search.app} onChange={(app) => setSearch({ app })} />
            <PickFilter
              label="Estado"
              all="Todas"
              value={search.estado}
              onChange={(estado) => setSearch({ estado })}
              options={[
                { value: OWES, label: "Con deuda" },
                ...Object.entries(ACCOUNT_STATUS)
                  .filter(([key]) => states.includes(key) || key === search.estado)
                  .map(([value, label]) => ({ value, label })),
              ]}
            />
          </div>
        </div>
        {accounts.isPending ? (
          <SkeletonRegion message="Cargando las cuentas…">
            <HomeSkeleton rows={5} />
          </SkeletonRegion>
        ) : accounts.error ? (
          <ErrorState
            title="No se pudieron cargar las cuentas"
            error={accounts.error}
            onRetry={accounts.refetch}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={search.app || search.estado ? "Ninguna con estos filtros" : "Sin cuentas todavía"}
            {...(search.app || search.estado
              ? {
                  actionLabel: "Ver todas",
                  onAction: () => setSearch({ app: undefined, estado: undefined }),
                }
              : {})}
          />
        ) : (
          <RowList label="Cuentas">
            {rows.map((row) => (
              <ListRow
                key={row.id}
                title={row.name}
                app={row.app}
                line={[ACCOUNT_STATUS[row.status] ?? row.status, row.planName]
                  .filter(Boolean)
                  .join(" · ")}
                side={
                  row.owes.length ? (
                    <span className="text-destructive">Debe {owesWords(row)}</span>
                  ) : null
                }
                selected={row.id === search.cuenta}
                onOpen={() => setSearch({ cuenta: row.id }, false)}
              />
            ))}
          </RowList>
        )}
        {accounts.full ? (
          <p className="text-sm text-muted-foreground">
            Se ven las {LIMIT} con movimiento más reciente. Las demás se abren desde Clientes.
          </p>
        ) : null}
      </section>
      {open ? (
        <BillingAccountDetail
          key={open.id}
          account={open}
          plans={plans.filter((plan) =>
            open.clinic ? !plan.app && (!open.app || plan.product === open.app) : plan.app === open.app,
          )}
          methods={methods}
          methodName={methodName}
          actions={payments}
          onChanged={onChanged}
          onClose={() => setSearch({ cuenta: undefined }, false)}
        />
      ) : null}
      {payments.dialogs}
      {payments.actionError ? (
        <p role="alert" className="text-sm text-destructive">
          {payments.actionError}
        </p>
      ) : null}
    </div>
  )
}

/** El formulario del plan de cada app: el de las clínicas o el de una app que es otro sistema. */
function PlanForm({
  app,
  plan,
  plans,
  onClose,
  onSaved,
}: {
  app: string
  plan?: AdminPlan
  plans: AdminPlan[]
  onClose: () => void
  onSaved: () => void
}) {
  return isClinicalProduct(app) ? (
    <PlanDrawer
      plan={plan}
      plans={plans.filter((one) => !one.app)}
      product={app}
      onClose={onClose}
      onSaved={onSaved}
    />
  ) : (
    <AppPlanDrawer app={app} {...(plan ? { plan } : {})} onClose={onClose} onSaved={onSaved} />
  )
}

const appOfPlan = (plan: AdminPlan) => plan.app ?? plan.product

function Plans({
  plans,
  app,
  onApp,
  onNew,
  onChanged,
}: {
  plans: Pick<UseQueryResult<AdminPlan[]>, "data" | "isPending" | "error" | "refetch">
  app: string | undefined
  onApp: (app: string | undefined) => void
  onNew: (app: string) => void
  onChanged: () => void
}) {
  const nameOf = useAppName()
  const [open, setOpen] = useState<{ id: string; edit: boolean } | null>(null)
  const billed: readonly string[] = [...CLINICAL_PRODUCTS, ...EXTERNAL_APPS]
  const all = plans.data ?? []
  const rows = billed
    .filter((one) => !app || one === app)
    .flatMap((one) => all.filter((plan) => appOfPlan(plan) === one))
    .sort((a, b) => Number(b.isActive) - Number(a.isActive))
  const plan = all.find((one) => one.id === open?.id)
  const missing = billed.filter((one) => !all.some((plan) => appOfPlan(plan) === one && plan.isActive))
  return (
    <div className="flex flex-col gap-7">
      <section aria-labelledby="planes" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="planes" className="text-base font-semibold">
            Planes
          </h2>
          <div className="flex flex-wrap gap-2">
            <AppFilter value={app} onChange={onApp} only={billed} />
            {app && billed.includes(app) ? (
              <Button className="max-md:h-11" onClick={() => onNew(app)}>
                <Plus aria-hidden />
                Nuevo plan
              </Button>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button className="max-md:h-11" />}>
                  <Plus aria-hidden />
                  Nuevo plan
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {billed.map((one) => (
                    <DropdownMenuItem key={one} onClick={() => onNew(one)}>
                      De {nameOf(one)}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {plans.isPending ? (
          <SkeletonRegion message="Cargando planes…">
            <HomeSkeleton rows={4} />
          </SkeletonRegion>
        ) : !plans.data ? (
          <ErrorState
            title="No se pudieron cargar los planes"
            error={plans.error}
            onRetry={() => void plans.refetch()}
          />
        ) : rows.length ? (
          <RowList label="Planes">
            {rows.map((row) => (
              <ListRow
                key={row.id}
                title={row.name}
                app={appOfPlan(row)}
                line={placeWords(row)}
                side={`${money(row.priceCents, row.currency)} al mes`}
                selected={row.id === open?.id}
                onOpen={() => setOpen({ id: row.id, edit: false })}
              />
            ))}
          </RowList>
        ) : (
          <EmptyState title="Esta app todavía no tiene planes" />
        )}
        {plans.data && missing.length ? (
          <p className="text-sm text-warning">
            Sin plan: {missing.map(nameOf).join(", ")}. Sus cuentas abren sin plan y no se les cobra.
          </p>
        ) : null}
      </section>
      <CommercialTermsSection />
      <AppsSection />
      {plan && open?.edit ? (
        <PlanForm
          app={appOfPlan(plan)}
          plan={plan}
          plans={all}
          onClose={() => setOpen({ id: plan.id, edit: false })}
          onSaved={onChanged}
        />
      ) : plan ? (
        <DetailDrawer
          open
          onClose={() => setOpen(null)}
          title={plan.name}
          actions={<Button onClick={() => setOpen({ id: plan.id, edit: true })}>Editar</Button>}
        >
          <div className="flex flex-col gap-4">
            <ProductMark product={appOfPlan(plan)} />
            <DetailList>
              <DetailField label="Precio">
                {money(plan.priceCents, plan.currency)} al mes
                {plan.creditCents
                  ? ` · vuelve ${money(plan.creditCents, plan.currency)} en crédito`
                  : ""}
              </DetailField>
              <DetailField label="Por uso">{usageSummary(plan)}</DetailField>
              <DetailField label="Dónde sale">
                {placeWords(plan)}
                {plan.guaranteeMonths
                  ? ` · ${plan.guaranteeMonths} ${plan.guaranteeMonths === 1 ? "mes garantizado" : "meses garantizados"}`
                  : ""}
              </DetailField>
              <DetailField label="Prueba">
                {plan.trialDays} días con {money(plan.trialCreditCents, plan.currency)}
              </DetailField>
              <DetailField label="Código">{plan.code}</DetailField>
            </DetailList>
          </div>
        </DetailDrawer>
      ) : null}
    </div>
  )
}

/** Las apps de Sallca: con agregarla ya se le registran clientes, conversaciones y presentaciones. */
function AppsSection() {
  const apps = useApps()
  const queryClient = useQueryClient()
  const [adding, setAdding] = useState(false)
  const add = useMutation({
    mutationFn: (name: string) =>
      api("/api/admin/apps", { method: "POST", body: JSON.stringify({ name }) }),
  })
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: {
      onSubmit: z.object({ name: z.string().trim().min(1, "Escribe el nombre de la app") }),
    },
    onSubmit: async ({ value, formApi }) => {
      const name = value.name.trim()
      await add.mutateAsync(name)
      void queryClient.invalidateQueries({ queryKey: appsKey })
      toast.success(`${name} ya está en la administración`)
      formApi.reset()
      setAdding(false)
    },
  })
  const surface = useFormSurface(form)
  return (
    <section aria-labelledby="apps" className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="apps" className="text-base font-semibold">
          Apps de Sallca
        </h2>
        <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => setAdding(true)}>
          Agregar una app
        </Button>
      </div>
      <p className="flex flex-wrap gap-x-4 gap-y-1">
        {(apps.data ?? []).map((app) => (
          <ProductMark key={app.key} product={app.key} className="text-sm" />
        ))}
      </p>
      {adding ? (
        <FormDrawer
          {...surface}
          open
          title="Agregar una app"
          description="Desde ahora se le registran clientes, conversaciones y presentaciones. Sus cobros se conectan aparte."
          submitLabel="Agregar"
          onClose={() => setAdding(false)}
        >
          <form.AppField name="name">
            {(field) => <field.TextField id="app-name" label="Nombre" maxLength={60} />}
          </form.AppField>
        </FormDrawer>
      ) : null}
    </section>
  )
}

function Methods({ methods }: { methods: ReturnType<typeof usePaymentMethods> }) {
  if (methods.isPending)
    return (
      <SkeletonRegion message="Cargando medios…">
        <HomeSkeleton rows={2} />
      </SkeletonRegion>
    )
  if (!methods.data)
    return (
      <ErrorState
        title="No se pudieron cargar los medios"
        error={methods.error}
        onRetry={() => void methods.refetch()}
      />
    )
  if (methods.data.length === 0)
    return <EmptyState title="Sin medios" description="Configura cómo pueden pagar los clientes." />
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {methods.data.map((method) => (
        <li key={method.id} className="px-3.5 py-3">
          <p className="font-semibold">
            {method.name}
            {method.isActive ? null : (
              <span className="font-normal text-muted-foreground"> · inactivo</span>
            )}
          </p>
          {method.instructions ? (
            <p className="text-sm whitespace-pre-line text-muted-foreground">{method.instructions}</p>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

const methodSchema = z.object({
  code: z.string().trim().min(1, "Escribe el código del medio").max(80, "Escribe el código en 80 caracteres como mucho"),
  name: z.string().trim().min(1, "Escribe el nombre del medio").max(120, "Escribe el nombre en 120 caracteres como mucho"),
  instructions: z.string().max(2000, "Escribe las instrucciones en 2000 caracteres como mucho"),
})

function MethodDrawer({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const save = useMutation({
    mutationFn: (body: { code: string; name: string; instructions: string | null; create: true }) =>
      api("/api/admin/billing/methods", { method: "PUT", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: { code: "", name: "", instructions: "" },
    validators: { onSubmit: methodSchema },
    onSubmit: async ({ value }) => {
      // «Nuevo medio»: un código que ya existe vuelve 409 en su campo, no se sobrescribe.
      await save.mutateAsync({
        code: value.code.trim(),
        name: value.name.trim(),
        instructions: value.instructions.trim() || null,
        create: true,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer {...useFormSurface(form)} open title="Nuevo medio de pago" submitLabel="Guardar" onClose={onClose}>
      <form.AppField name="code">
        {(field) => <field.TextField id="method-code" label="Código" placeholder="transferencia" maxLength={80} />}
      </form.AppField>
      <form.AppField name="name">
        {(field) => <field.TextField id="method-name" label="Nombre" placeholder="Transferencia" maxLength={120} />}
      </form.AppField>
      <form.AppField name="instructions">
        {(field) => (
          <field.TextareaField
            id="method-instructions"
            label="Cómo pagar (lo ve el cliente)"
            placeholder="Cuenta, titular y qué poner en el concepto"
            maxLength={2000}
          />
        )}
      </form.AppField>
    </FormDrawer>
  )
}
