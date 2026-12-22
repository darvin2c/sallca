/**
 * Reportes (solo Administración, ADR 0264): cuatro preguntas, una por pestaña, y cada cifra una vez.
 * Las cifras y cómo se calculan vienen del servidor (`/api/admin/reports`).
 */
import {
  Button,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@shared/ui"
import {
  DetailDrawer,
  EmptyState,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRegion,
  ViewTabs,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { type ReactNode, useState } from "react"
import { z } from "zod"
import {
  DEFAULT_REPORT_MONTHS,
  REPORT_MONTHS,
  type ReportMonths,
  reportsSearchOf,
} from "../../components/arm/hoy-search"
import { CostMarginOverviewSection } from "../../components/cost-margin"
import { ProductMark } from "../../components/product"
import { ListRow, RowList } from "../../components/row-list"
import { HomeSkeleton } from "../../components/skeletons/home"
import { REPORTS_TITLE, ReportsPageSkeleton } from "../../components/skeletons/reports"
import { api } from "../../lib/api"
import { money } from "../../lib/cost-format"
import { limaDayWords } from "../../lib/invitation-words"
import { requireAdminRole } from "../../lib/session"

export const Route = createFileRoute("/_app/reports")({
  // Reportes llevan importes: solo Administración (la API también se lo niega a Soporte).
  beforeLoad: requireAdminRole,
  validateSearch: reportsSearchOf,
  pendingComponent: ReportsPageSkeleton,
  component: ReportsPage,
})

const figure = z.object({ value: z.number(), words: z.string(), howCalculated: z.string() })
const maybeFigure = z.object({
  value: z.number().nullable(),
  words: z.string(),
  howCalculated: z.string(),
})
const ratio = z.object({
  n: z.number(),
  m: z.number(),
  pct: z.number().nullable(),
  words: z.string(),
  howCalculated: z.string(),
})
const moneyFigure = z.object({
  amounts: z.array(z.object({ currency: z.string(), cents: z.number() })),
  words: z.string(),
  howCalculated: z.string(),
})
const counts = z.record(z.string(), z.number())
const group = z.object({
  key: z.string(),
  label: z.string(),
  clients: z.number(),
  outcomes: counts,
  conversion: ratio,
})

const funnelSchema = z.object({
  months: z.number(),
  clients: figure,
  conversion: ratio,
  stages: z.array(
    z.object({
      stage: z.string(),
      label: z.string(),
      reached: figure,
      medianDays: maybeFigure.extend({ cases: z.number() }).nullable(),
    }),
  ),
  outcomes: z.record(z.string(), figure.extend({ label: z.string() })),
  byOrigin: z.array(group),
  byProduct: z.array(group),
  byOwner: z.array(group),
  groupsHowCalculated: z.string(),
  lostReasons: z.array(z.object({ reason: z.string(), label: z.string(), count: z.number() })),
  lost: figure,
})

const altaSchema = z.object({
  months: z.number(),
  entered: figure,
  paid: ratio,
  daysToPay: maybeFigure.extend({ cases: z.number() }),
  stalls: z.array(z.object({ step: z.string(), label: z.string(), count: z.number() })),
  stallsHowCalculated: z.string(),
})

const revenueSchema = z.object({
  month: z.string(),
  monthLabel: z.string(),
  paying: figure,
  monthlyFee: moneyFigure,
  collected: moneyFigure,
  movements: z.array(
    z.object({ month: z.string(), label: z.string(), starts: z.number(), stops: z.number() }),
  ),
  movementsHowCalculated: z.string(),
  costMargin: z.object({ charged: moneyFigure }),
})

const forecastSchema = z.object({
  today: z.string(),
  proposals: figure,
  total: moneyFigure,
  rows: z.array(
    z.object({
      proposalId: z.string(),
      clientId: z.string(),
      clientName: z.string(),
      product: z.string(),
      version: z.number(),
      planName: z.string(),
      currency: z.string(),
      monthlyCents: z.number(),
      discountBps: z.number(),
      discountMonths: z.number().nullable(),
      validUntil: z.string(),
      daysLeft: z.number(),
      sentAt: z.string().nullable(),
    }),
  ),
})

const count = (value: number) => new Intl.NumberFormat("es-PE").format(value)
const plural = (value: number, one: string, many: string) =>
  `${count(value)} ${value === 1 ? one : many}`
const joinWords = (parts: string[]) =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`

function ReportsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const tab = search.pestana ?? "ventas"
  const months: ReportMonths = search.meses ?? DEFAULT_REPORT_MONTHS
  const setSearch = (next: Partial<typeof search>) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true })
  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader title={REPORTS_TITLE} />
      <div className="flex flex-wrap items-center gap-3">
        <ViewTabs
          label="Qué reporte ver"
          value={tab}
          options={[
            { value: "ventas", label: "Ventas" },
            { value: "alta", label: "Alta" },
            { value: "ingresos", label: "Ingresos" },
            { value: "prevision", label: "Previsión" },
          ]}
          onValueChange={(next) => setSearch({ pestana: next === "ventas" ? undefined : next })}
        />
        {/* La previsión mira hacia adelante y los ingresos, el mes en curso. */}
        {tab === "ventas" || tab === "alta" ? (
          <Select
            value={String(months)}
            onValueChange={(value) => {
              const next = REPORT_MONTHS.find((option) => String(option) === value)
              setSearch({
                meses: next === DEFAULT_REPORT_MONTHS ? undefined : (next as typeof search.meses),
              })
            }}
          >
            <SelectTrigger aria-label="Período" className="w-48">
              <SelectValue>{() => `Últimos ${months} meses`}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {REPORT_MONTHS.map((value) => (
                <SelectItem key={value} value={String(value)}>
                  Últimos {value} meses
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : null}
      </div>
      {tab === "ventas" ? (
        <SalesTab months={months} />
      ) : tab === "alta" ? (
        <OnboardingTab months={months} />
      ) : tab === "ingresos" ? (
        <RevenueTab />
      ) : (
        <ForecastTab />
      )}
    </PageShell>
  )
}

/** Una pestaña: la respuesta en una frase, lo que la explica y, al lado, cómo se calcula. */
function Report<T>({
  path,
  schema,
  empty,
  how,
  children,
}: {
  path: string
  schema: z.ZodType<T>
  /** Lo que dice si no hay nada que contar. */
  empty?: (data: T) => string | null
  how: (data: T) => { label: string; text: string }[]
  children: (data: T) => ReactNode
}) {
  const [explaining, setExplaining] = useState(false)
  const report = useQuery({
    queryKey: ["admin", "reports", path],
    queryFn: async () => schema.parse(await api<unknown>(`/api/admin/reports/${path}`)),
    placeholderData: keepPreviousData,
  })
  if (report.isPending)
    return (
      <SkeletonRegion message="Calculando…">
        <HomeSkeleton rows={4} />
      </SkeletonRegion>
    )
  if (report.isError) return <ErrorState error={report.error} onRetry={() => void report.refetch()} />
  const nothing = empty?.(report.data)
  if (nothing) return <EmptyState title={nothing} />
  return (
    <div className="flex flex-col gap-6" aria-busy={report.isFetching || undefined}>
      {children(report.data)}
      <p className="text-sm text-muted-foreground">
        Sin demos ni clientes archivados.{" "}
        <Button variant="link" className="h-auto p-0 max-md:min-h-11" onClick={() => setExplaining(true)}>
          Cómo se calcula
        </Button>
      </p>
      <DetailDrawer open={explaining} onClose={() => setExplaining(false)} title="Cómo se calcula">
        <dl className="flex flex-col gap-4">
          {how(report.data).map((item) => (
            <div key={item.label}>
              <dt className="font-semibold">{item.label}</dt>
              <dd className="text-muted-foreground">{item.text}</dd>
            </div>
          ))}
        </dl>
      </DetailDrawer>
    </div>
  )
}

function Answer({ children }: { children: ReactNode }) {
  return <p className="text-lg [&_b]:font-semibold">{children}</p>
}

function Block({ title, side, children }: { title: string; side?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h2 className="font-semibold">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  )
}

const TABLE = "w-full text-sm [&_td]:px-3.5 [&_td]:py-2.5 [&_th]:px-3.5 [&_th]:py-2.5"
const NUMBER = "text-right tabular-nums"

/* ---------- Ventas ---------- */

const GROUPS = { origen: "Origen", app: "App", responsable: "Responsable" } as const

function SalesTab({ months }: { months: number }) {
  const [by, setBy] = useState<keyof typeof GROUPS>("origen")
  return (
    <Report
      path={`funnel?months=${months}`}
      schema={funnelSchema}
      empty={(data) => (data.clients.value === 0 ? "Nadie escribió por primera vez en esos meses" : null)}
      how={(data) => [
        { label: "Los que escribieron", text: data.clients.howCalculated },
        { label: "Entraron", text: data.conversion.howCalculated },
        ...data.stages.slice(0, 1).map((stage) => ({
          label: "Hasta dónde llegan",
          text: stage.reached.howCalculated,
        })),
        ...data.stages.slice(0, 1).flatMap((stage) =>
          stage.medianDays ? [{ label: "Días en la etapa", text: stage.medianDays.howCalculated }] : [],
        ),
        { label: "De dónde vienen", text: data.groupsHowCalculated },
        { label: "Por qué no entraron", text: data.lost.howCalculated },
      ]}
    >
      {(data) => {
        const open = data.outcomes.abierta?.value ?? 0
        const out = data.clients.value - data.conversion.n - open
        const groups = { origen: data.byOrigin, app: data.byProduct, responsable: data.byOwner }[by]
        return (
          <>
            <Answer>
              De {count(data.clients.value)} que escribieron,{" "}
              <b>
                {data.conversion.n === 1 ? "entró" : "entraron"} {count(data.conversion.n)}
              </b>
              . {open === 1 ? "Sigue abierta" : "Siguen abiertas"} {count(open)} y {count(out)} no{" "}
              {out === 1 ? "entró" : "entraron"}.
            </Answer>
            <Block title="Hasta dónde llegan">
              <div className="rounded-2xl border bg-card">
                <table className={TABLE}>
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className="font-normal">Etapa</th>
                      <th scope="col" className={`font-normal ${NUMBER}`}>Llegaron</th>
                      <th aria-hidden className="w-2/5 max-sm:hidden" />
                      <th scope="col" className={`font-normal ${NUMBER}`}>Días en la etapa</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {data.stages.map((stage) => (
                      <tr key={stage.stage}>
                        <th scope="row" className="text-left font-normal">{stage.label}</th>
                        <td className={NUMBER}>{count(stage.reached.value)}</td>
                        <td aria-hidden className="max-sm:hidden">
                          <span
                            className="block h-2 min-w-1 rounded-full bg-primary"
                            style={{ width: `${(stage.reached.value / data.clients.value) * 100}%` }}
                          />
                        </td>
                        <td className={`text-muted-foreground ${NUMBER}`}>{stage.medianDays?.words}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Block>
            <Block
              title="De dónde vienen"
              side={
                <Select value={by} onValueChange={(next) => next && setBy(next as typeof by)}>
                  <SelectTrigger aria-label="Ver por" className="w-40">
                    <SelectValue>{() => GROUPS[by]}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(GROUPS).map(([key, label]) => (
                      <SelectItem key={key} value={key}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              }
            >
              <div className="rounded-2xl border bg-card">
                <table className={TABLE}>
                  <thead className="border-b text-left text-muted-foreground">
                    <tr>
                      <th scope="col" className="font-normal">{GROUPS[by]}</th>
                      <th scope="col" className={`font-normal ${NUMBER}`}>Llegaron</th>
                      <th scope="col" className={`font-normal ${NUMBER}`}>Entraron</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {groups.map((row) => (
                      <tr key={row.key}>
                        <th scope="row" className="text-left font-normal [overflow-wrap:anywhere]">
                          {by === "app" ? <ProductMark product={row.key} className="text-sm" /> : row.label}
                        </th>
                        <td className={NUMBER}>{count(row.clients)}</td>
                        <td className={NUMBER}>{count(row.conversion.n)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Block>
            {data.lostReasons.length > 0 ? (
              <p>
                Por qué no entraron:{" "}
                {joinWords(data.lostReasons.map((item) => `${item.label} (${count(item.count)})`))}.
              </p>
            ) : null}
          </>
        )
      }}
    </Report>
  )
}

/* ---------- Alta ---------- */

function OnboardingTab({ months }: { months: number }) {
  return (
    <Report
      path={`alta?months=${months}`}
      schema={altaSchema}
      empty={(data) => (data.entered.value === 0 ? "Nadie entró en esos meses" : null)}
      how={(data) => [
        { label: "Los que entraron", text: data.entered.howCalculated },
        { label: "Ya pagan", text: data.paid.howCalculated },
        { label: "Días hasta el primer pago", text: data.daysToPay.howCalculated },
        { label: "Qué les falta", text: data.stallsHowCalculated },
      ]}
    >
      {(data) => (
        <>
          <Answer>
            De {data.entered.value === 1 ? "la que entró" : `las ${count(data.entered.value)} que entraron`},{" "}
            <b>
              {data.paid.n === 0
                ? "ninguna paga todavía"
                : `${count(data.paid.n)} ya ${data.paid.n === 1 ? "paga" : "pagan"}`}
            </b>
            .{data.daysToPay.value === null ? "" : ` Tardan ${data.daysToPay.words} hasta el primer pago.`}
          </Answer>
          {data.stalls.length > 0 ? (
            <Block title="Qué les falta a las demás">
              <ul className="divide-y rounded-2xl border bg-card">
                {data.stalls.map((stall) => (
                  <li key={stall.step} className="flex min-h-12 items-center justify-between gap-4 px-3.5 py-2.5">
                    <span>{stall.label}</span>
                    <span className="tabular-nums">{count(stall.count)}</span>
                  </li>
                ))}
              </ul>
            </Block>
          ) : null}
        </>
      )}
    </Report>
  )
}

/* ---------- Ingresos ---------- */

function RevenueTab() {
  return (
    <Report
      path="revenue?months=1"
      schema={revenueSchema}
      how={(data) => [
        { label: "Los que pagan", text: data.paying.howCalculated },
        { label: "Cuota al mes", text: data.monthlyFee.howCalculated },
        { label: "Empezaron y se fueron", text: data.movementsHowCalculated },
        { label: "Cobrado", text: data.collected.howCalculated },
        { label: "Facturado, costo y comisiones", text: data.costMargin.charged.howCalculated },
      ]}
    >
      {(data) => {
        const starts = data.movements.at(-1)?.starts ?? 0
        const stops = data.movements.at(-1)?.stops ?? 0
        return (
          <>
            <Answer>
              {data.paying.value === 0 ? (
                "Nadie paga todavía."
              ) : (
                <>
                  {data.paying.value === 1 ? "Paga" : "Pagan"}{" "}
                  {plural(data.paying.value, "cliente", "clientes")}: <b>{data.monthlyFee.words} al mes</b>.
                </>
              )}{" "}
              En {data.monthLabel}{" "}
              {starts === 0
                ? "nadie empezó a pagar"
                : `${starts === 1 ? "empezó" : "empezaron"} a pagar ${count(starts)}`}{" "}
              y {stops === 0 ? "no se fue nadie" : `${stops === 1 ? "se fue" : "se fueron"} ${count(stops)}`}.
            </Answer>
            <CostMarginOverviewSection month={data.monthLabel} collected={data.collected.words} />
          </>
        )
      }}
    </Report>
  )
}

/* ---------- Previsión ---------- */

function ForecastTab() {
  const navigate = useNavigate()
  return (
    <Report
      path="forecast"
      schema={forecastSchema}
      empty={(data) => (data.rows.length === 0 ? "No hay propuestas enviadas que sigan vigentes" : null)}
      how={(data) => [
        { label: "Propuestas abiertas", text: data.proposals.howCalculated },
        { label: "Lo que suman", text: data.total.howCalculated },
      ]}
    >
      {(data) => (
        <>
          <Answer>
            {data.rows.length === 1
              ? "Si entra la propuesta abierta, suma "
              : `Si entran las ${count(data.rows.length)} propuestas abiertas, suman `}
            <b>{data.total.words} al mes</b>.
          </Answer>
          <RowList label="Propuestas abiertas">
            {data.rows.map((row) => (
              <ListRow
                key={row.proposalId}
                title={row.clientName}
                app={row.product}
                line={
                  <span className={row.daysLeft <= 3 ? "text-warning" : undefined}>
                    {row.daysLeft === 0 ? "Vence hoy" : `Vence el ${limaDayWords(row.validUntil)}`}
                    {row.discountBps > 0 ? ` · ${row.discountBps / 100} % menos en cada acción` : ""}
                  </span>
                }
                side={`${money(row.monthlyCents, row.currency)} al mes`}
                onOpen={() =>
                  void navigate({
                    to: "/clients/$clientId",
                    params: { clientId: row.clientId },
                    search: { tab: "venta" },
                  })
                }
              />
            ))}
          </RowList>
        </>
      )}
    </Report>
  )
}
