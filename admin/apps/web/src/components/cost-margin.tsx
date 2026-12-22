/**
 * Costo y margen (ADR 0085, tablero O3): lo facturado a cada cuenta sin impuesto frente a lo que nos
 * costó, con la alarma interna y la cuenta con condiciones garantizadas sin uso. Solo Administración.
 */
import { ScrollArea } from "@shared/ui"
import { ErrorState, LoadingState, ViewTabs } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { api } from "../lib/api"
import { ProductMark, useOrgProducts } from "./product"

interface CostLine {
  key: string
  group: "sofi" | "clio" | "argos" | "regalo" | "no_ia"
  label: string
  count: number | null
  chargedCents: number
  costMicros: number
  marginPct: number | null
  note: string | null
  detail: Array<{
    occurredAt: string
    personName: string | null
    what: string
    calls: number
    chargedCents: number
    costMicros: number
  }>
}

export interface ClinicCostMargin {
  organizationId: string
  organizationName: string
  period: { start: string; end: string; credit: "prueba" | "mes" }
  currency: string
  planName: string | null
  /** Con condiciones garantizadas (un plan especial con meses): no se le cobra el uso. */
  guaranteed: boolean
  /** Una demo para presentar: no se cobra. */
  demo?: boolean
  chargedCents: number
  aiMicros: number
  storageMicros: number
  fixedMicros: number
  costMicros: number
  marginPct: number | null
  commissionCents: number
  marginAfterCommissionPct: number | null
  aiShareBps: number | null
  alarm: boolean
  idle: boolean
  sellerName: string | null
  unpricedCalls: number
  lines: CostLine[]
  /** Informa por bloques de mensajes de la persona (ADR 0105), en sombra; null si el plan no tiene tope. */
  informBlocks?: {
    messageLimit: number
    windows: number
    over: number
    extraInforma: number
    extraCents: number
    maxMessages: number
  } | null
}

/** Lo que regala odentIA por la Ayuda de una app que es otro sistema, en el mes de Lima. */
interface AppHelpCost {
  app: string
  /** «Ayuda de gestorIA». */
  label: string
  period: { start: string; end: string }
  calls: number
  costMicros: number
  /** Llamadas sin costo conocido: no están en el total. */
  unpricedCalls: number
}

/** «Costo y margen» de todas, como lo responde el servidor (`getCostMarginOverview`). */
interface Overview {
  clinics: ClinicCostMargin[]
  /** La Ayuda de cada app: su costo ya está en `costMicros` y `aiMicros`. */
  apps: AppHelpCost[]
  guaranteedCount: number
  chargedCents: number
  costMicros: number
  aiMicros: number
  storageMicros: number
  fixedMicros: number
  marginPct: number | null
  marginAfterCommissionPct: number | null
}

const LOCALE = "es-PE"
const money = (cents: number, currency = "USD") =>
  new Intl.NumberFormat(LOCALE, { style: "currency", currency }).format(cents / 100)
/** Lo que nos cuesta, con los centavos que hacen falta: «USD 0,0031». */
const cost = (micros: number, currency = "USD") =>
  new Intl.NumberFormat(LOCALE, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: micros > 0 && micros < 10_000 ? 4 : 2,
  }).format(micros / 1_000_000)
const month = (iso: string) =>
  new Intl.DateTimeFormat(LOCALE, { month: "long", timeZone: "UTC" }).format(
    new Date(new Date(iso).getTime() - 1),
  )

/** Por qué entra en «Para revisar», en una frase. */
function reviewReason(item: ClinicCostMargin): string {
  if (item.alarm) {
    const share =
      item.aiShareBps !== null
        ? `la IA es el ${Math.round(item.aiShareBps / 100)} % de lo que paga`
        : "la IA pasó de USD 30 este mes"
    return `${share} (${cost(item.aiMicros, item.currency)} de ${money(item.chargedCents, item.currency)}). No se cortó nada: revisa si hay un error o un abuso.`
  }
  return "Con condiciones garantizadas y sin encender ningún agente en 60 días. No se le cobra nada: sus meses están garantizados. Conviene escribirle."
}

/** La cuenta del mes (tablero O3), dentro de Reportes › Ingresos: qué queda, qué revisar y cada cuenta. */
export function CostMarginOverviewSection({ month: name, collected }: { month: string; collected: string }) {
  const [order, setOrder] = useState<"margen" | "costo">("margen")
  const query = useQuery({
    queryKey: ["admin", "billing", "cost-margin"],
    queryFn: () => api<Overview>("/api/admin/billing/cost-margin"),
  })
  const products = useOrgProducts().data ?? {}
  if (query.isPending) return <LoadingState message="Calculando el costo…" />
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
  const data = query.data
  const commission = data.clinics.reduce((sum, item) => sum + item.commissionCents, 0)
  const review = data.clinics.filter((item) => item.alarm || item.idle)
  const sorted = [...data.clinics].sort((a, b) =>
    order === "margen" ? (a.marginPct ?? -1) - (b.marginPct ?? -1) : b.costMicros - a.costMicros,
  )
  const left = data.chargedCents - Math.round(data.costMicros / 10_000) - commission
  return (
    <>
      <section aria-labelledby="cuenta-mes" className="flex flex-col gap-2.5">
        <h2 id="cuenta-mes" className="font-semibold">
          {name.charAt(0).toUpperCase() + name.slice(1)}, hasta hoy
        </h2>
        <dl className="flex max-w-xl flex-col gap-2.5 rounded-2xl border bg-card p-4">
          {[
            { label: "Facturado, sin impuestos", value: money(data.chargedCents) },
            {
              label: "Costo del servicio",
              value: `− ${cost(data.costMicros)}`,
              detail: `IA ${cost(data.aiMicros)} · espacio ${cost(data.storageMicros)} · servidor ${cost(data.fixedMicros)}`,
            },
            { label: "Comisiones", value: `− ${money(commission)}` },
            { label: "Queda", value: money(left), strong: true },
          ].map((row) => (
            <div
              key={row.label}
              className={row.strong ? "flex justify-between gap-4 border-t pt-2.5 font-semibold" : "flex justify-between gap-4"}
            >
              <dt>
                {row.label}
                {row.detail ? <span className="block text-sm text-muted-foreground">{row.detail}</span> : null}
              </dt>
              <dd className="shrink-0 tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
        <p className="text-sm text-muted-foreground">
          Cobrado en {name}: {collected}.
        </p>
      </section>
      {review.length > 0 ? (
        <section aria-labelledby="para-revisar" className="flex flex-col gap-2.5">
          <h2 id="para-revisar" className="font-semibold">
            Para revisar
          </h2>
          <ul className="divide-y rounded-2xl border bg-card">
            {review.map((item) => (
              <li key={item.organizationId} className="px-3.5 py-2.5">
                <p className="flex flex-wrap items-center gap-x-2">
                  <AccountLink item={item} />
                  <ProductMark product={products[item.organizationId]} />
                </p>
                <p className="text-sm text-muted-foreground">{reviewReason(item)}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {data.clinics.length > 0 ? (
        <section aria-labelledby="cada-cuenta" className="flex flex-col gap-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="cada-cuenta" className="font-semibold">
              Cada cuenta
            </h2>
            {/* ViewTabs se desplaza en su sitio: a 390 px las dos pestañas desbordaban la página. */}
            <ViewTabs
              label="Orden"
              value={order}
              options={[
                { value: "margen", label: "Menor margen primero" },
                { value: "costo", label: "Mayor costo primero" },
              ]}
              onValueChange={setOrder}
            />
          </div>
          <ScrollArea horizontal className="max-w-full rounded-2xl border bg-card">
            <table className="w-full min-w-[34rem] text-sm [&_td]:px-3.5 [&_td]:py-2.5 [&_th]:px-3.5 [&_th]:py-2.5">
              <thead className="border-b text-left text-muted-foreground">
                <tr>
                  <th scope="col" className="font-normal">Cliente</th>
                  <th scope="col" className="text-right font-normal">Facturado</th>
                  <th scope="col" className="text-right font-normal">Costo</th>
                  <th scope="col" className="text-right font-normal">Margen</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {sorted.map((item) => (
                  <tr key={item.organizationId}>
                    <th scope="row" className="text-left font-normal">
                      <AccountLink item={item} />
                      <ProductMark product={products[item.organizationId]} className="mt-0.5 flex" />
                    </th>
                    <td className="text-right tabular-nums">{money(item.chargedCents, item.currency)}</td>
                    <td className="text-right tabular-nums">{cost(item.costMicros)}</td>
                    <td className="text-right tabular-nums">
                      {item.marginPct !== null ? `${item.marginPct} %` : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ScrollArea>
          {data.apps.map((item) => (
            <p key={item.app} className="text-sm text-muted-foreground">
              {item.label}, que regalamos: {cost(item.costMicros)} en {month(item.period.start)}
              {item.unpricedCalls > 0
                ? `, sin contar ${item.unpricedCalls === 1 ? "1 llamada" : `${item.unpricedCalls} llamadas`} sin precio conocido`
                : ""}
              . Ya está en el costo.
            </p>
          ))}
        </section>
      ) : null}
    </>
  )
}

function AccountLink({ item }: { item: ClinicCostMargin }) {
  return (
    <Link
      to="/organizations/$organizationId"
      params={{ organizationId: item.organizationId }}
      search={{ tab: "gastos" }}
      className="font-semibold underline-offset-4 hover:underline"
    >
      {item.organizationName}
    </Link>
  )
}
