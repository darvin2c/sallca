/**
 * Mis ganancias (partner, ADR 0264): lo que gana este mes, su enlace y su gente, los premios con lo
 * que le falta para el próximo, y una cuenta de ejemplo. Solo la ve un partner; la API además se lo
 * cierra a los demás.
 */
import { Button, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Slider, toast } from "@shared/ui"
import { ErrorState, PageHeader, PageShell, SkeletonRegion, submitErrorMessage } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { Check, Copy, MessageCircle } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { z } from "zod"
import { PageLoading, TextBase, TextSm } from "../../components/skeletons/page-loading"
import { api } from "../../lib/api"
import { adminUrl } from "../../lib/host"
import { projectEarnings, RECRUIT_SELLS_PER_MONTH, usd } from "../../lib/partner-projection"
import { requirePartnerRole } from "../../lib/session"

export const Route = createFileRoute("/_app/earnings")({
  beforeLoad: requirePartnerRole,
  pendingComponent: () => <EarningsLoading />,
  component: EarningsPage,
})

const levelSchema = z.object({
  id: z.string(),
  name: z.string(),
  gift: z.string(),
  minBillingCents: z.number(),
  minClients: z.number().nullable(),
  minPartners: z.number().nullable(),
  reachedAt: z.string().nullable(),
  deliveredAt: z.string().nullable(),
})
const summarySchema = z.object({
  name: z.string(),
  inviteCode: z.string(),
  month: z.object({ totalCents: z.number(), ownCents: z.number(), teamCents: z.number(), currency: z.string() }),
  lastMonth: z.object({ totalCents: z.number(), settled: z.boolean() }).nullable(),
  metrics: z.object({ billingCents: z.number(), clients: z.number(), ownClients: z.number(), partners: z.number() }),
  team: z.array(z.object({ name: z.string(), clients: z.number(), pending: z.boolean() })),
  plan: z.object({ firstPaymentBps: z.number(), rates: z.array(z.number()) }),
  products: z.array(z.object({ name: z.string(), priceCents: z.number(), currency: z.string() })),
  levels: z.array(levelSchema),
})
type Summary = z.infer<typeof summarySchema>
type Level = Summary["levels"][number]

const percent = (bps: number) => `${new Intl.NumberFormat("es-PE", { maximumFractionDigits: 2 }).format(bps / 100)} %`
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
const productLine = (product: Summary["products"][number]) => `${product.name} · ${usd(product.priceCents)} al mes`

const GRID = "grid items-start gap-4 lg:grid-cols-2 lg:grid-rows-[auto_1fr]"

function BodySkeleton() {
  return (
    <>
      {["h-40", "h-64 lg:row-span-2", "h-72"].map((size) => (
        <div key={size} className={`flex flex-col gap-3 rounded-2xl border bg-card p-5 ${size}`}>
          <TextBase className="w-40" />
          <TextSm className="w-56" />
        </div>
      ))}
    </>
  )
}

function EarningsLoading() {
  return (
    <PageLoading title="Mis ganancias" bodyClassName={GRID}>
      <BodySkeleton />
    </PageLoading>
  )
}

function EarningsPage() {
  const summary = useQuery({
    queryKey: ["admin", "partner", "summary"],
    queryFn: async () => summarySchema.parse(await api<unknown>("/api/admin/partner/summary")),
  })
  return (
    <PageShell className="flex flex-col gap-6">
      <PageHeader title="Mis ganancias" />
      {summary.isPending ? (
        <SkeletonRegion message="Cargando tus ganancias…" className={GRID}>
          <BodySkeleton />
        </SkeletonRegion>
      ) : summary.isError ? (
        <ErrorState
          title="No pudimos cargar tus ganancias"
          message={submitErrorMessage(summary.error)}
          onRetry={() => void summary.refetch()}
        />
      ) : (
        <div className={GRID}>
          <Month data={summary.data} />
          <div className="flex flex-col gap-4 lg:row-span-2">
            <Invite data={summary.data} />
            <Prizes data={summary.data} />
          </div>
          <Projection data={summary.data} />
        </div>
      )}
    </PageShell>
  )
}

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-5">
      <h2 id={id} className="text-base font-semibold">
        {title}
      </h2>
      {children}
    </section>
  )
}

function Month({ data }: { data: Summary }) {
  const { month, lastMonth, metrics } = data
  return (
    <Section id="earn-month" title="Este mes ganas">
      <p className="text-4xl font-semibold tabular-nums">{usd(month.totalCents)}</p>
      <div>
        <p>
          {usd(month.ownCents)} de tus {plural(metrics.ownClients, "cliente", "clientes")}
        </p>
        <p>
          {usd(month.teamCents)} de tu gente ({plural(metrics.partners, "partner", "partners")})
        </p>
        {lastMonth ? (
          <p className="text-muted-foreground">
            El mes pasado: {usd(lastMonth.totalCents)}, {lastMonth.settled ? "pagado" : "por pagar"}
          </p>
        ) : null}
      </div>
    </Section>
  )
}

function Progress({ label, value, max, valueText }: { label: string; value: number; max: number; valueText: string }) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span id={id}>{label}</span>
        <span className="tabular-nums text-muted-foreground">{valueText}</span>
      </div>
      <div
        role="progressbar"
        aria-labelledby={id}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={Math.min(value, max)}
        aria-valuetext={valueText}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-primary"
          style={{ width: `${Math.round(Math.min(1, value / max) * 100)}%` }}
        />
      </div>
    </div>
  )
}

/** Lo que pide un nivel, con lo que ya se tiene de cada cosa. */
function goals(level: Level, metrics: Summary["metrics"]) {
  const parts = [
    {
      asks: `${usd(level.minBillingCents)} al mes`,
      missing: (left: number) => `Te faltan ${usd(left)} al mes`,
      value: metrics.billingCents,
      max: level.minBillingCents,
      text: `${usd(metrics.billingCents)} de ${usd(level.minBillingCents)}`,
    },
    ...[
      { max: level.minClients ?? 0, value: metrics.clients, one: "cliente", many: "clientes" },
      { max: level.minPartners ?? 0, value: metrics.partners, one: "partner", many: "partners" },
    ].map(({ max, value, one, many }) => ({
      asks: plural(max, one, many),
      missing: (left: number) => `${left === 1 ? "Te falta" : "Te faltan"} ${plural(left, one, many)}`,
      value,
      max,
      text: `${value} de ${max}`,
    })),
  ]
  return parts.filter((part) => part.max > 0)
}

function Prizes({ data }: { data: Summary }) {
  const next = data.levels.find((level) => !level.reachedAt)
  return (
    <Section id="earn-prizes" title="Premios">
      <ul className="flex flex-col gap-4">
        {data.levels.map((level) => {
          const asks = goals(level, data.metrics)
          const missing = asks.filter((goal) => goal.value < goal.max)
          return (
            <li key={level.id} className="flex flex-col gap-2">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <p>
                    <span className="font-semibold">{level.name}</span> · {level.gift}
                  </p>
                  <p className="text-sm text-muted-foreground">{asks.map((goal) => goal.asks).join(" · ")}</p>
                </div>
                {level.reachedAt ? (
                  <span className="shrink-0 text-sm font-medium">
                    {level.deliveredAt ? "Ganado y entregado" : "Ganado"}
                  </span>
                ) : null}
              </div>
              {level.id !== next?.id ? null : missing.length > 0 ? (
                missing.map((goal) => (
                  <Progress
                    key={goal.asks}
                    label={goal.missing(goal.max - goal.value)}
                    value={goal.value}
                    max={goal.max}
                    valueText={goal.text}
                  />
                ))
              ) : (
                <p className="text-sm text-muted-foreground">
                  Ya cumples lo que pide; lo verás ganado en cuanto cierre el mes.
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

function LabeledSlider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span>{label}</span>
        <span className="font-semibold tabular-nums">{value}</span>
      </div>
      <Slider
        aria-label={label}
        min={min}
        max={max}
        step={1}
        value={value}
        onValueChange={(next) => onChange(Array.isArray(next) ? (next[0] ?? min) : next)}
      />
    </div>
  )
}

const TIERS = ["Lo vendes tú", "Lo vende alguien que trajiste", "Lo vende alguien que trajo tu gente", "Un nivel más abajo"]

function Projection({ data }: { data: Summary }) {
  const { products, plan } = data
  const [productIndex, setProductIndex] = useState(0)
  const [sells, setSells] = useState(3)
  const [recruits, setRecruits] = useState(2)
  const product = products[productIndex] ?? products[0]
  if (!product) return null
  const result = projectEarnings({
    priceCents: product.priceCents,
    sellsPerMonth: sells,
    recruits,
    firstPaymentBps: plan.firstPaymentBps,
    rates: plan.rates,
  })
  const last = result.months.at(-1)
  const share = (bps: number) => usd(Math.round((product.priceCents * bps) / 10000))
  return (
    <Section id="earn-project" title="¿Cuánto puedes ganar?">
      <Select value={String(productIndex)} onValueChange={(next) => setProductIndex(Number(next ?? 0))}>
        <SelectTrigger aria-label="Software que vendes" className="w-full sm:w-72">
          <SelectValue>{() => productLine(product)}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          {products.map((option, index) => (
            <SelectItem key={option.name} value={String(index)}>
              {productLine(option)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="grid gap-4 sm:grid-cols-2 sm:items-end">
        <LabeledSlider label="Clientes que vendes al mes" value={sells} min={1} max={10} onChange={setSells} />
        <LabeledSlider
          label={`Partners que traes (cada uno vende ${RECRUIT_SELLS_PER_MONTH} al mes)`}
          value={recruits}
          min={0}
          max={10}
          onChange={setRecruits}
        />
      </div>
      {last ? (
        <div aria-live="polite">
          <p>
            En 12 meses estarías ganando{" "}
            <span className="text-xl font-semibold tabular-nums">{usd(last.totalCents)}</span> al mes
          </p>
          <p className="text-sm text-muted-foreground">
            {usd(last.ownCents)} tuyos y {usd(last.teamCents)} de tu gente · En el año: {usd(result.yearCents)}
          </p>
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">
        Es una cuenta de ejemplo: lo que ganes depende de lo que paguen tus clientes.
      </p>
      <h3 className="pt-1 text-sm font-semibold">Por cada cliente de {product.name}</h3>
      <ul className="flex flex-col gap-2.5 text-sm">
        {plan.rates.slice(0, TIERS.length).map((rate, index) => (
          <li key={TIERS[index]} className="flex items-start gap-4">
            <span className="min-w-0 flex-1">{TIERS[index]}</span>
            <span className="text-right tabular-nums">
              {index === 0 ? `${share(plan.firstPaymentBps)} el primer mes y ` : ""}
              {share(rate)} cada mes
              <span className="block text-muted-foreground">
                {index === 0 ? `${percent(plan.firstPaymentBps)} y ` : ""}
                {percent(rate)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">
        Desde el segundo mes y mientras el cliente siga pagando.
      </p>
    </Section>
  )
}

function Invite({ data }: { data: Summary }) {
  const link = adminUrl(`/partner/${data.inviteCode}`)
  const [copied, setCopied] = useState(false)
  const whatsapp = `https://wa.me/?text=${encodeURIComponent(`Te invito a vender nuestro software y ganar conmigo: ${link}`)}`
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      toast.success("Copiado")
      window.setTimeout(() => setCopied(false), 3000)
    } catch {
      toast.error("No pudimos copiarlo. Selecciónalo y cópialo a mano.")
    }
  }
  return (
    <Section id="earn-invite" title="Trae partners y gana con lo que venden">
      <Input aria-label="Tu enlace" readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
      <div className="flex flex-wrap gap-2">
        <Button render={<a href={whatsapp} target="_blank" rel="noreferrer" />}>
          <MessageCircle aria-hidden />
          Compartir por WhatsApp
        </Button>
        <Button type="button" variant="outline" onClick={() => void copy()}>
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
          {copied ? "Copiado" : "Copiar"}
        </Button>
      </div>
      <h3 className="pt-1 text-sm font-semibold">Tu equipo</h3>
      {data.team.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no traes a nadie. Comparte tu enlace.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {data.team.map((member, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: el equipo no trae identificador y puede repetir nombres.
            <li key={index} className="flex items-baseline justify-between gap-4">
              <span className="min-w-0 truncate">{member.name}</span>
              <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                {member.pending ? "por activar" : plural(member.clients, "cliente", "clientes")}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  )
}
