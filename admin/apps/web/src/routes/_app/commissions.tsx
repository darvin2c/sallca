/**
 * Comisiones (ADR 0264): los partners primero, con lo que hay por liquidar; al lado, sus meses, sus
 * liquidaciones y sus datos. El plan y los premios, en su pestaña.
 */
import { formatMoney } from "@clinics/clinical"
import { Button, toast } from "@shared/ui"
import {
  ConfirmDialog,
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
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Plus } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { cap } from "../../components/agenda/agenda-words"
import { ReasonDialog } from "../../components/reason-dialog"
import { ListRow, RowList } from "../../components/row-list"
import { CommissionsPageSkeleton } from "../../components/skeletons/commissions"
import { HomeSkeleton } from "../../components/skeletons/home"
import { api } from "../../lib/api"
import { requireAdminRole } from "../../lib/session"

interface CommissionsSearch {
  /** Sin valor: los partners. */
  ver?: "plan" | undefined
  partner?: string | undefined
}

export const Route = createFileRoute("/_app/commissions")({
  validateSearch: (search: Record<string, unknown>): CommissionsSearch => ({
    ver: search.ver === "plan" ? "plan" : undefined,
    partner: typeof search.partner === "string" ? search.partner : undefined,
  }),
  beforeLoad: requireAdminRole,
  pendingComponent: CommissionsPageSkeleton,
  component: CommissionsPage,
})

const LOCALE = "es-PE"
const KEY = ["admin", "commissions"] as const

interface Seller {
  id: string
  userId: string | null
  displayName: string
  rateBps: number
  windowDays: number
  isActive: boolean
  parentSellerId: string | null
  parentName: string | null
  /** Llegó por el enlace de un partner y espera su activación. */
  pending: boolean
  email: string | null
  levelName: string | null
  clients: number
}

interface PartnerPlan {
  firstPaymentBps: number
  monthlyBps: number
  uplineShareBps: number
  uplineLevels: number
  rates: number[]
}

interface RewardLevel {
  id: string
  name: string
  gift: string
  minBillingCents: number
  minClients: number | null
  minPartners: number | null
  holders: number
}

interface PendingReward {
  id: string
  sellerId: string
  sellerName: string
  levelName: string
  gift: string
  reachedAt: string
}

interface PendingCommission {
  id: string
  sellerId: string
  organizationId: string
  organizationName: string | null
  baseCents: number
  commissionCents: number
  currency: string
  rateBps: number
  occurredAt: string
}

interface Settlement {
  id: string
  sellerId: string
  periodYear: number
  periodMonth: number
  currency: string
  grossCents: number
  adjustmentCents: number
  totalCents: number
  settledAt: string | null
  lineCount: number
}

function money(cents: number, currency: string): string {
  try {
    return formatMoney(cents, currency, LOCALE)
  } catch {
    return `${cents} ${currency}`
  }
}

function percent(rateBps: number): string {
  return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 }).format(rateBps / 100)} %`
}

/** «20» o «12,5» a puntos base; null si no es un porcentaje válido. */
function parsePercentBps(text: string): number | null {
  const value = text.trim().replace(",", ".")
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(value)) return null
  const number = Number(value)
  return number <= 100 ? Math.round(number * 100) : null
}

/** Un monto en USD con 2 decimales solo si hacen falta: «20», «2.50». */
function plainAmount(bps: number): string {
  const amount = bps / 100
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

/** Lo que gana cada nivel de arriba: cada uno la parte indicada del de abajo. */
function uplineRates(monthlyBps: number, shareBps: number, levels: number): number[] {
  const rates: number[] = []
  let current = monthlyBps
  for (let level = 0; level < levels; level += 1) {
    current = Math.round((current * shareBps) / 10000)
    rates.push(current)
  }
  return rates
}

function joinWords(parts: string[]): string {
  if (parts.length <= 1) return parts.join("")
  return `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`
}

function usd(cents: number): string {
  return `USD ${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 2 }).format(cents / 100)}`
}

function requirementsWords(level: RewardLevel): string {
  const parts = [`Facturación ${usd(level.minBillingCents)} al mes`]
  if (level.minClients !== null) parts.push(`${level.minClients} clientes`)
  if (level.minPartners !== null) parts.push(`${level.minPartners} partners`)
  return parts.join(" · ")
}

function reachedDay(iso: string): string {
  return new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" }).format(new Date(iso))
}

const monthWords = (year: number, month: number) =>
  cap(
    new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric", timeZone: "UTC" }).format(
      new Date(Date.UTC(year, month - 1, 1)),
    ),
  )

/** Lo que se liquida de una vez: un mes y una moneda. El servidor corta el mes en UTC. */
interface Due {
  key: string
  year: number
  month: number
  currency: string
  cents: number
  lines: PendingCommission[]
}
function duesOf(rows: readonly PendingCommission[]): Due[] {
  const dues = new Map<string, Due>()
  for (const row of rows) {
    const at = new Date(row.occurredAt)
    const [year, month] = [at.getUTCFullYear(), at.getUTCMonth() + 1]
    const key = `${year}-${String(month).padStart(2, "0")}-${row.currency}`
    const due = dues.get(key) ?? { key, year, month, currency: row.currency, cents: 0, lines: [] }
    due.cents += row.commissionCents
    due.lines.push(row)
    dues.set(key, due)
  }
  return [...dues.values()].sort((a, b) => a.key.localeCompare(b.key))
}
/** «USD 12 · PEN 40»: lo que falta liquidar, por moneda. */
function dueTotal(dues: readonly Due[]): string {
  const totals = new Map<string, number>()
  for (const due of dues) totals.set(due.currency, (totals.get(due.currency) ?? 0) + due.cents)
  return [...totals].map(([currency, cents]) => money(cents, currency)).join(" · ")
}

function CommissionsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const queryClient = useQueryClient()
  const [creating, setCreating] = useState<"partner" | "nivel" | null>(null)
  const plan = search.ver === "plan"
  const sellers = useSellers()
  const refresh = () => void queryClient.invalidateQueries({ queryKey: KEY })
  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader
        title="Comisiones"
        primary={{
          label: plan ? "Agregar nivel" : "Nuevo partner",
          icon: <Plus aria-hidden />,
          onClick: () => setCreating(plan ? "nivel" : "partner"),
        }}
      />
      <ViewTabs
        label="Qué ver"
        value={search.ver ?? "partners"}
        onValueChange={(ver) =>
          void navigate({ search: { ver: ver === "plan" ? "plan" : undefined }, replace: true })
        }
        options={[
          { value: "partners", label: "Partners" },
          { value: "plan", label: "Plan y premios" },
        ]}
      />
      {plan ? (
        <PlanAndPrizes onChanged={refresh} />
      ) : (
        <Partners
          sellers={sellers}
          openId={search.partner}
          onOpen={(partner) => void navigate({ search: (prev) => ({ ...prev, partner }) })}
          onChanged={refresh}
        />
      )}
      {creating === "partner" ? (
        <SellerDrawer
          partners={sellers.data ?? []}
          onClose={() => setCreating(null)}
          onSaved={refresh}
        />
      ) : creating === "nivel" ? (
        <LevelDrawer onClose={() => setCreating(null)} onSaved={refresh} />
      ) : null}
    </PageShell>
  )
}

const useSellers = () =>
  useQuery({
    queryKey: [...KEY, "sellers"],
    queryFn: () => api<Seller[]>("/api/admin/billing/sellers?includeInactive=1"),
  })

function useActivate(onChanged: () => void) {
  return useMutation({
    mutationFn: (seller: Seller) =>
      api(`/api/admin/billing/sellers/${seller.id}/activate`, { method: "POST" }),
    onSuccess: (_, seller) => {
      toast.success(`${seller.displayName} ya puede vender`)
      onChanged()
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
}

function Partners({
  sellers,
  openId,
  onOpen,
  onChanged,
}: {
  sellers: ReturnType<typeof useSellers>
  openId: string | undefined
  onOpen: (id: string | undefined) => void
  onChanged: () => void
}) {
  const pending = useQuery({
    queryKey: [...KEY, "pending"],
    queryFn: () => api<PendingCommission[]>("/api/admin/billing/commissions/pending"),
  })
  const activate = useActivate(onChanged)
  const duesFor = (seller: Seller) =>
    duesOf((pending.data ?? []).filter((row) => row.sellerId === seller.id))
  if (sellers.isPending || pending.isPending)
    return (
      <SkeletonRegion message="Cargando partners…">
        <HomeSkeleton rows={4} />
      </SkeletonRegion>
    )
  if (!sellers.data || !pending.data) {
    const failed = sellers.data ? pending : sellers
    return (
      <ErrorState
        title="No se pudieron cargar los partners"
        error={failed.error}
        onRetry={() => void failed.refetch()}
      />
    )
  }
  // Primero lo que espera algo de nosotros: activarlo o liquidarle.
  const rows = sellers.data
    .map((seller) => ({ seller, dues: duesFor(seller) }))
    .sort((a, b) => rank(a) - rank(b))
  const open = rows.find((row) => row.seller.id === openId)
  return (
    <div className="flex flex-col gap-7">
      <PendingRewards onChanged={onChanged} />
      {rows.length === 0 ? (
        <EmptyState
          title="Sin partners"
          description="Un partner trae clientes y gana mientras le paguen."
        />
      ) : (
        <RowList label="Partners">
          {rows.map(({ seller, dues }) => (
            <ListRow
              key={seller.id}
              title={seller.displayName}
              line={sellerLine(seller)}
              side={
                seller.pending || !seller.isActive ? null : dues.length ? (
                  <>
                    <span className="block font-medium">{dueTotal(dues)}</span>
                    <span className="block text-muted-foreground">por liquidar</span>
                  </>
                ) : (
                  <span className="text-muted-foreground">Al día</span>
                )
              }
              action={
                seller.pending ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-md:h-11"
                    disabled={activate.isPending}
                    onClick={() => activate.mutate(seller)}
                  >
                    Activar
                  </Button>
                ) : null
              }
              selected={seller.id === openId}
              onOpen={() => onOpen(seller.id)}
            />
          ))}
        </RowList>
      )}
      {open ? (
        <PartnerDetail
          key={open.seller.id}
          seller={open.seller}
          dues={open.dues}
          partners={sellers.data}
          onChanged={onChanged}
          onClose={() => onOpen(undefined)}
        />
      ) : null}
    </div>
  )
}

const rank = ({ seller, dues }: { seller: Seller; dues: Due[] }) =>
  seller.pending ? 0 : !seller.isActive ? 3 : dues.length ? 1 : 2

const sellerLine = (seller: Seller) =>
  [
    seller.pending
      ? "Por activar"
      : !seller.isActive
        ? "Inactivo"
        : `${seller.clients} ${seller.clients === 1 ? "cliente" : "clientes"}`,
    seller.parentName ? `lo trajo ${seller.parentName}` : null,
    seller.levelName,
  ]
    .filter(Boolean)
    .join(" · ")

function PartnerDetail({
  seller,
  dues,
  partners,
  onChanged,
  onClose,
}: {
  seller: Seller
  dues: Due[]
  partners: Seller[]
  onChanged: () => void
  onClose: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [settling, setSettling] = useState<Due | null>(null)
  const [voiding, setVoiding] = useState<Settlement | null>(null)
  const activate = useActivate(onChanged)
  const settlements = useQuery({
    queryKey: [...KEY, "settlements", seller.id],
    queryFn: () =>
      api<Settlement[]>(
        `/api/admin/billing/settlements?limit=50&sellerId=${encodeURIComponent(seller.id)}`,
      ),
  })
  const settle = useMutation({
    mutationFn: (due: Due) =>
      api("/api/admin/billing/settlements", {
        method: "POST",
        body: JSON.stringify({
          sellerId: seller.id,
          year: due.year,
          month: due.month,
          currency: due.currency,
        }),
      }),
    onSuccess: (_, due) => {
      toast.success(`${monthWords(due.year, due.month)} liquidado: le llega su resumen por correo`)
      setSettling(null)
      onChanged()
    },
  })
  if (editing)
    return (
      <SellerDrawer
        seller={seller}
        partners={partners}
        onClose={() => setEditing(false)}
        onSaved={onChanged}
      />
    )
  const off = seller.pending || !seller.isActive
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={seller.displayName}
      actions={
        <>
          <Button variant={off ? "outline" : "default"} onClick={() => setEditing(true)}>
            Editar
          </Button>
          {off ? (
            <Button disabled={activate.isPending} onClick={() => activate.mutate(seller)}>
              Activar
            </Button>
          ) : null}
        </>
      }
    >
      <div className="flex flex-col gap-6">
        {seller.pending ? (
          <p className="text-sm text-muted-foreground">
            Se registró con el enlace de quien lo trajo. Falta activarlo.
          </p>
        ) : null}
        <DetailList>
          <DetailField label="Clientes">{seller.clients}</DetailField>
          <DetailField label="Lo trajo">{seller.parentName ?? "Nadie"}</DetailField>
          <DetailField label="Correo de su cuenta">{seller.email ?? "Sin cuenta"}</DetailField>
          <DetailField label="Nivel">{seller.levelName ?? "Sin nivel todavía"}</DetailField>
        </DetailList>
        {seller.pending ? null : (
          <section aria-labelledby="partner-por-liquidar" className="flex flex-col gap-2">
            <h3 id="partner-por-liquidar" className="text-sm font-semibold">
              Por liquidar
            </h3>
            {dues.length ? (
              <ul className="flex flex-col divide-y">
                {dues.map((due) => (
                  <li key={due.key} className="flex flex-wrap items-center gap-2 py-2.5">
                    <div className="min-w-0 flex-1 basis-40">
                      <p className="text-sm">
                        {monthWords(due.year, due.month)} ·{" "}
                        <span className="font-semibold tabular-nums">
                          {money(due.cents, due.currency)}
                        </span>
                      </p>
                      <ul className="text-sm text-muted-foreground">
                        {due.lines.map((line) => (
                          <li key={line.id} className="[overflow-wrap:anywhere]">
                            {line.organizationName ?? "Un cliente"} ·{" "}
                            {money(line.commissionCents, line.currency)} ({percent(line.rateBps)})
                          </li>
                        ))}
                      </ul>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      className="max-md:h-11"
                      onClick={() => setSettling(due)}
                    >
                      Liquidar
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Nada. Una comisión nace al confirmar un pago.
              </p>
            )}
          </section>
        )}
        {settlements.isError ? (
          <ErrorState
            title="No se pudieron cargar las liquidaciones"
            error={settlements.error}
            onRetry={() => void settlements.refetch()}
          />
        ) : settlements.data?.length ? (
          <section aria-labelledby="partner-liquidaciones" className="flex flex-col gap-2">
            <h3 id="partner-liquidaciones" className="text-sm font-semibold">
              Liquidaciones
            </h3>
            <ul className="flex flex-col divide-y">
              {settlements.data.map((one) => (
                <li key={one.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm">
                  <p className="min-w-0 flex-1 basis-40">
                    {monthWords(one.periodYear, one.periodMonth)} ·{" "}
                    <span className="tabular-nums">{money(one.totalCents, one.currency)}</span>
                    {one.adjustmentCents > 0 ? (
                      <span className="block text-muted-foreground">
                        {money(one.grossCents, one.currency)} menos{" "}
                        {money(one.adjustmentCents, one.currency)} de pagos devueltos
                      </span>
                    ) : null}
                  </p>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="max-md:h-11"
                    onClick={() => setVoiding(one)}
                  >
                    Anular
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
      <ConfirmDialog
        open={settling !== null}
        title={
          settling ? `Liquidar ${monthWords(settling.year, settling.month).toLowerCase()}` : ""
        }
        description={
          settling
            ? `${money(settling.cents, settling.currency)} para ${seller.displayName}, menos los pagos devueltos si los hay. Le llega un resumen por correo.`
            : ""
        }
        confirmLabel="Liquidar"
        variant="default"
        pending={settle.isPending}
        error={settle.isError ? submitErrorMessage(settle.error) : null}
        onConfirm={() => {
          if (settling) settle.mutate(settling)
        }}
        onClose={() => {
          settle.reset()
          setSettling(null)
        }}
      />
      <ReasonDialog
        open={voiding !== null}
        id="void-reason"
        title="Anular liquidación"
        description="Sus comisiones vuelven a quedar por liquidar. Lo que decía se conserva."
        confirmLabel="Anular"
        placeholder="Por qué se anula"
        onConfirm={async (reason) => {
          await api(`/api/admin/billing/settlements/${voiding?.id}/void`, {
            method: "POST",
            body: JSON.stringify({ reason }),
          })
          onChanged()
        }}
        onClose={() => setVoiding(null)}
      />
    </DetailDrawer>
  )
}

/** Los premios que alguien ya ganó y falta darle; sin ninguno, no ocupa sitio. */
function PendingRewards({ onChanged }: { onChanged: () => void }) {
  const rewards = useQuery({
    queryKey: [...KEY, "rewards"],
    queryFn: () => api<PendingReward[]>("/api/admin/billing/rewards/pending"),
  })
  const delivered = useMutation({
    mutationFn: (reward: PendingReward) =>
      api(`/api/admin/billing/rewards/${reward.id}/delivered`, { method: "POST" }),
    onSuccess: onChanged,
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  if (rewards.isError && !rewards.data)
    return (
      <ErrorState
        title="No se pudieron cargar los premios"
        error={rewards.error}
        onRetry={() => void rewards.refetch()}
      />
    )
  if (!rewards.data?.length) return null
  return (
    <section aria-labelledby="premios-por-entregar" className="flex flex-col gap-2.5">
      <h2 id="premios-por-entregar" className="text-base font-semibold">
        Premios por entregar
      </h2>
      <ul className="divide-y rounded-2xl border bg-card">
        {rewards.data.map((reward) => (
          <li key={reward.id} className="flex flex-wrap items-center gap-3 px-3.5 py-3">
            <div className="min-w-0 flex-1 basis-56">
              <p className="font-semibold">{reward.sellerName}</p>
              <p className="text-sm text-muted-foreground">
                {reward.gift} · llegó a {reward.levelName} el {reachedDay(reward.reachedAt)}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              className="max-md:h-11"
              disabled={delivered.isPending}
              onClick={() => delivered.mutate(reward)}
            >
              Marcar entregado
            </Button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function PlanAndPrizes({ onChanged }: { onChanged: () => void }) {
  const plan = useQuery({
    queryKey: [...KEY, "plan"],
    queryFn: () => api<PartnerPlan>("/api/admin/billing/partner-plan"),
  })
  const levels = useQuery({
    queryKey: [...KEY, "levels"],
    queryFn: () => api<RewardLevel[]>("/api/admin/billing/reward-levels"),
  })
  const [editing, setEditing] = useState<"plan" | RewardLevel | null>(null)
  const [removing, setRemoving] = useState<RewardLevel | null>(null)
  const remove = useMutation({
    mutationFn: (level: RewardLevel) =>
      api(`/api/admin/billing/reward-levels/${level.id}`, { method: "DELETE" }),
    onSuccess: () => {
      setRemoving(null)
      onChanged()
    },
  })
  if (plan.isPending || levels.isPending)
    return (
      <SkeletonRegion message="Cargando el plan…">
        <HomeSkeleton rows={4} />
      </SkeletonRegion>
    )
  if (!plan.data || !levels.data) {
    const failed = plan.data ? levels : plan
    return (
      <ErrorState
        title="No se pudo cargar el plan"
        error={failed.error}
        onRetry={() => void failed.refetch()}
      />
    )
  }
  const { firstPaymentBps, monthlyBps, uplineLevels, rates } = plan.data
  return (
    <div className="flex flex-col gap-7">
      <section aria-labelledby="plan-comisiones" className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="plan-comisiones" className="text-base font-semibold">
            Lo que gana un partner
          </h2>
          <Button
            size="sm"
            variant="outline"
            className="max-md:h-11"
            onClick={() => setEditing("plan")}
          >
            Editar
          </Button>
        </div>
        <p>
          El {percent(firstPaymentBps)} del primer pago y el {percent(monthlyBps)} cada mes, mientras
          el cliente pague.{" "}
          {uplineLevels === 0 || rates.length < 2
            ? "Quien lo trajo no cobra."
            : `Quien lo trajo gana ${joinWords(rates.slice(1).map(percent))}, hasta ${uplineLevels} ${uplineLevels === 1 ? "nivel" : "niveles"} arriba.`}
        </p>
      </section>
      <section aria-labelledby="niveles-premios" className="flex flex-col gap-2.5">
        <h2 id="niveles-premios" className="text-base font-semibold">
          Premios
        </h2>
        {levels.data.length === 0 ? (
          <EmptyState
            title="Sin premios"
            description="Agrega un nivel con su premio y lo que hay que lograr para ganarlo."
          />
        ) : (
          <RowList label="Premios">
            {levels.data.map((level) => (
              <ListRow
                key={level.id}
                title={`${level.name} · ${level.gift}`}
                line={requirementsWords(level)}
                side={
                  <span className="text-muted-foreground">
                    {level.holders === 0
                      ? "Nadie aún"
                      : `${level.holders} lo ${level.holders === 1 ? "tiene" : "tienen"}`}
                  </span>
                }
                action={
                  <Button
                    size="sm"
                    variant="ghost"
                    className="max-md:h-11"
                    onClick={() => setRemoving(level)}
                  >
                    Quitar
                  </Button>
                }
                onOpen={() => setEditing(level)}
              />
            ))}
          </RowList>
        )}
      </section>
      {editing === "plan" ? (
        <PlanDrawer plan={plan.data} onClose={() => setEditing(null)} onSaved={onChanged} />
      ) : editing ? (
        <LevelDrawer
          key={editing.id}
          level={editing}
          onClose={() => setEditing(null)}
          onSaved={onChanged}
        />
      ) : null}
      <ConfirmDialog
        open={removing !== null}
        title={removing ? `Quitar el nivel ${removing.name}` : ""}
        description="Nadie más lo podrá ganar. Quien ya lo ganó lo conserva."
        confirmLabel="Quitar"
        pending={remove.isPending}
        error={remove.isError ? submitErrorMessage(remove.error) : null}
        onConfirm={() => {
          if (removing) remove.mutate(removing)
        }}
        onClose={() => {
          remove.reset()
          setRemoving(null)
        }}
      />
    </div>
  )
}

const sellerSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(1, "Escribe el nombre del partner")
    .max(120, "Escribe el nombre en 120 caracteres como mucho"),
  rate: z
    .string()
    .trim()
    .min(1, "Escribe el porcentaje")
    .regex(/^\d{1,3}([.,]\d{1,2})?$/, "Escribe el porcentaje con hasta dos decimales, como 10 o 12,5")
    .refine((value) => Number(value.replace(",", ".")) <= 100, "El porcentaje debe estar entre 0 y 100 %"),
  email: z
    .string()
    .trim()
    .refine((value) => value === "" || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value), "Escribe un correo válido"),
  parentId: z.string(),
  windowDays: z
    .string()
    .trim()
    .min(1, "Escribe la ventana en días")
    .regex(/^\d+$/, "Escribe la ventana en días enteros")
    .refine((value) => Number(value) <= 730, "La ventana debe estar entre 0 y 730 días"),
})

function SellerDrawer({
  seller,
  partners,
  onClose,
  onSaved,
}: {
  seller?: Seller
  partners: Seller[]
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: {
      id?: string
      userId: string | null
      displayName: string
      rateBps: number
      windowDays: number
      email?: string
      parentSellerId: string | null
    }) =>
      api("/api/admin/billing/sellers", { method: "PUT", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: {
      displayName: seller?.displayName ?? "",
      rate: seller ? String(seller.rateBps / 100) : "",
      email: seller?.email ?? "",
      parentId: seller?.parentSellerId ?? "",
      windowDays: seller ? String(seller.windowDays) : "90",
    },
    validators: { onSubmit: sellerSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        ...(seller ? { id: seller.id } : {}),
        userId: seller?.userId ?? null,
        displayName: value.displayName.trim(),
        rateBps: Math.round(Number(value.rate.trim().replace(",", ".")) * 100),
        windowDays: Number(value.windowDays.trim()),
        ...(value.email.trim() ? { email: value.email.trim() } : {}),
        parentSellerId: value.parentId || null,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer
      {...useFormSurface(form, { fieldMap: { rateBps: "rate", parentSellerId: "parentId" } })}
      open
      title={seller ? "Editar partner" : "Nuevo partner"}
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        El porcentaje y la ventana se congelan por cobro al confirmar; cambiarlos no toca lo ya
        liquidado.
      </p>
      <form.AppField name="displayName">
        {(field) => <field.TextField id="seller-name" label="Nombre" maxLength={120} />}
      </form.AppField>
      <form.AppField name="email">
        {(field) => (
          <field.TextField
            id="seller-email"
            label="Correo de su cuenta"
            type="email"
            autoComplete="off"
            description="Con esa cuenta entra a ver sus ganancias"
          />
        )}
      </form.AppField>
      <form.AppField name="parentId">
        {(field) => (
          <field.SelectField
            id="seller-parent"
            label="Lo trajo"
            options={[
              { value: "", label: "Nadie" },
              ...partners
                .filter((partner) => partner.id !== seller?.id)
                .map((partner) => ({ value: partner.id, label: partner.displayName })),
            ]}
          />
        )}
      </form.AppField>
      <div className="grid grid-cols-2 gap-3">
        <form.AppField name="rate">
          {(field) => <field.TextField id="seller-rate" label="Porcentaje (0–100)" inputMode="decimal" />}
        </form.AppField>
        <form.AppField name="windowDays">
          {(field) => <field.TextField id="seller-window" label="Ventana (días)" inputMode="numeric" />}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}

const planSchema = z.object({
  firstPayment: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 100 o 12,5"),
  monthly: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 20 o 12,5"),
  share: z
    .string()
    .trim()
    .refine((value) => parsePercentBps(value) !== null, "Escribe un porcentaje entre 0 y 100, como 50"),
  levels: z
    .string()
    .trim()
    .regex(/^\d{1,2}$/, "Escribe los niveles con un número entero")
    .refine((value) => Number(value) <= 10, "Pueden ser de 0 a 10 niveles"),
})

function PlanDrawer({
  plan,
  onClose,
  onSaved,
}: {
  plan: PartnerPlan
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: PlanBody) =>
      api("/api/admin/billing/partner-plan", { method: "PUT", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: {
      firstPayment: String(plan.firstPaymentBps / 100),
      monthly: String(plan.monthlyBps / 100),
      share: String(plan.uplineShareBps / 100),
      levels: String(plan.uplineLevels),
    },
    validators: { onSubmit: planSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        firstPaymentBps: parsePercentBps(value.firstPayment) ?? 0,
        monthlyBps: parsePercentBps(value.monthly) ?? 0,
        uplineShareBps: parsePercentBps(value.share) ?? 0,
        uplineLevels: Number(value.levels.trim()),
      })
      onSaved()
      onClose()
    },
  })
  const values = useStore(form.store, (state) => state.values)
  const monthlyBps = parsePercentBps(values.monthly)
  const shareBps = parsePercentBps(values.share)
  const levelCount = /^\d{1,2}$/.test(values.levels.trim()) ? Math.min(Number(values.levels.trim()), 10) : null
  const preview =
    monthlyBps !== null && shareBps !== null && levelCount !== null
      ? [
          `quien vende ${plainAmount(monthlyBps)}`,
          ...uplineRates(monthlyBps, shareBps, levelCount).map(
            (bps, index) => `nivel ${index + 1} gana ${plainAmount(bps)}`,
          ),
        ].join(" · ")
      : null

  return (
    <FormDrawer
      {...useFormSurface(form, {
        fieldMap: {
          firstPaymentBps: "firstPayment",
          monthlyBps: "monthly",
          uplineShareBps: "share",
          uplineLevels: "levels",
        },
      })}
      open
      title="Editar plan de comisiones"
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        Rige para lo que se cobre desde que guardas. Lo ya cobrado no cambia.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="firstPayment">
          {(field) => (
            <field.TextField id="plan-first" label="Primer pago para quien vende (%)" inputMode="decimal" />
          )}
        </form.AppField>
        <form.AppField name="monthly">
          {(field) => (
            <field.TextField id="plan-monthly" label="Cada mes para quien vende (%)" inputMode="decimal" />
          )}
        </form.AppField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="share">
          {(field) => (
            <field.TextField
              id="plan-share"
              label="Cada nivel de arriba gana (% de lo del de abajo)"
              inputMode="decimal"
            />
          )}
        </form.AppField>
        <form.AppField name="levels">
          {(field) => (
            <field.TextField id="plan-levels" label="Niveles de arriba que cobran" inputMode="numeric" maxLength={2} />
          )}
        </form.AppField>
      </div>
      {preview ? (
        <p className="rounded-lg bg-muted p-3 text-sm" aria-live="polite">
          De cada USD 100 al mes: {preview}
        </p>
      ) : null}
    </FormDrawer>
  )
}

interface PlanBody {
  firstPaymentBps: number
  monthlyBps: number
  uplineShareBps: number
  uplineLevels: number
}

const optionalCount = z
  .string()
  .trim()
  .refine((value) => value === "" || (/^\d{1,6}$/.test(value) && Number(value) > 0), "Escribe un número entero mayor que 0, o déjalo vacío")

const levelSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Escribe el nombre del nivel")
    .max(80, "Escribe el nombre en 80 caracteres como mucho"),
  gift: z
    .string()
    .trim()
    .min(1, "Escribe el premio")
    .max(200, "Escribe el premio en 200 caracteres como mucho"),
  billing: z
    .string()
    .trim()
    .min(1, "Escribe la facturación")
    .regex(/^\d+([.,]\d{1,2})?$/, "Escribe el monto en USD, como 1500 o 1500,50"),
  clients: optionalCount,
  partners: optionalCount,
})

function LevelDrawer({
  level,
  onClose,
  onSaved,
}: {
  level?: RewardLevel
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: {
      name: string
      gift: string
      minBillingCents: number
      minClients: number | null
      minPartners: number | null
    }) =>
      api(level ? `/api/admin/billing/reward-levels/${level.id}` : "/api/admin/billing/reward-levels", {
        method: level ? "PUT" : "POST",
        body: JSON.stringify(body),
      }),
  })
  const form = useAppForm({
    defaultValues: {
      name: level?.name ?? "",
      gift: level?.gift ?? "",
      billing: level ? String(level.minBillingCents / 100) : "",
      clients: level?.minClients != null ? String(level.minClients) : "",
      partners: level?.minPartners != null ? String(level.minPartners) : "",
    },
    validators: { onSubmit: levelSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        name: value.name.trim(),
        gift: value.gift.trim(),
        minBillingCents: Math.round(Number(value.billing.trim().replace(",", ".")) * 100),
        minClients: value.clients.trim() ? Number(value.clients.trim()) : null,
        minPartners: value.partners.trim() ? Number(value.partners.trim()) : null,
      })
      onSaved()
      onClose()
    },
  })

  return (
    <FormDrawer
      {...useFormSurface(form, {
        fieldMap: { minBillingCents: "billing", minClients: "clients", minPartners: "partners" },
      })}
      open
      title={level ? "Editar nivel" : "Agregar nivel"}
      submitLabel="Guardar"
      onClose={onClose}
    >
      <p className="text-sm text-muted-foreground">
        Facturación: lo cobrado en un mes, sin impuestos, de sus clientes y los de su gente. El
        nivel no se pierde.
      </p>
      <form.AppField name="name">
        {(field) => <field.TextField id="level-name" label="Nombre" maxLength={80} />}
      </form.AppField>
      <form.AppField name="gift">
        {(field) => <field.TextField id="level-gift" label="Premio" maxLength={200} />}
      </form.AppField>
      <form.AppField name="billing">
        {(field) => <field.TextField id="level-billing" label="Facturación al mes (USD)" inputMode="decimal" />}
      </form.AppField>
      <div className="grid gap-3 sm:grid-cols-2 sm:items-end">
        <form.AppField name="clients">
          {(field) => (
            <field.TextField id="level-clients" label="Clientes (vacío si no se pide)" inputMode="numeric" />
          )}
        </form.AppField>
        <form.AppField name="partners">
          {(field) => (
            <field.TextField
              id="level-partners"
              label="Partners traídos (vacío si no se pide)"
              inputMode="numeric"
            />
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}
