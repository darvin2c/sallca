import { type ClinicalProduct, isClinicalProduct } from "@clinics/clinical"
import { appKeyOf } from "../../lib/list-search"

/*
 * Lo que Hoy, la Agenda, Reportes y Demos leen de la dirección. Como en
 * `lib/list-search.ts`, cada clave va siempre, con `undefined` si su valor no
 * sirve: el router junta la búsqueda cruda con la de la ruta y una clave
 * omitida dejaría pasar el valor crudo («?ver=cualquiera») hasta la API.
 * Lo que es el valor de siempre también va como `undefined`, para que la
 * dirección quede limpia.
 */

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : undefined
const productOf = (value: unknown): ClinicalProduct | undefined =>
  isClinicalProduct(value) ? value : undefined

export interface TodaySearch {
  /** Sin valor: todo lo que espera. */
  ver?: "mias" | "kairos" | undefined
  app?: string | undefined
}

export function todaySearchOf(search: Record<string, unknown>): TodaySearch {
  return {
    ver: oneOf(["mias", "kairos"] as const, search.ver),
    app: appKeyOf(search.app),
  }
}

/** Cuántos meses mira el embudo; 6 es el de siempre (`FUNNEL_DEFAULT_MONTHS`). */
export const REPORT_MONTHS = [3, 6, 12, 24] as const
export type ReportMonths = (typeof REPORT_MONTHS)[number]
export const DEFAULT_REPORT_MONTHS: ReportMonths = 6

export interface ReportsSearch {
  /** Sin valor: «Embudo». */
  pestana?: "alta" | "ingresos" | "prevision" | undefined
  /** Sin valor: 6 meses. */
  meses?: Exclude<ReportMonths, 6> | undefined
}

export function reportsSearchOf(search: Record<string, unknown>): ReportsSearch {
  // «?meses=12» llega como número; «?meses="12"», como texto: los dos sirven.
  const months = Number(search.meses)
  const meses = REPORT_MONTHS.find(
    (value) => value === months && value !== DEFAULT_REPORT_MONTHS,
  ) as Exclude<ReportMonths, 6> | undefined
  return {
    pestana: oneOf(["alta", "ingresos", "prevision"] as const, search.pestana),
    meses,
  }
}

export interface DemosSearch {
  producto?: ClinicalProduct | "gestoria" | undefined
  /** La demo abierta en su cajón. */
  demo?: string | undefined
}

export function demosSearchOf(search: Record<string, unknown>): DemosSearch {
  return {
    producto: search.producto === "gestoria" ? "gestoria" : productOf(search.producto),
    demo: typeof search.demo === "string" && search.demo ? search.demo : undefined,
  }
}

export interface AgendaSearch extends DemosSearch {
  /** Sin valor: las presentaciones. */
  ver?: "demos" | undefined
  /** Un día de la semana que se mira; sin él, esta semana. */
  dia?: string | undefined
  /** Quién presenta. */
  quien?: string | undefined
  app?: string | undefined
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

export function agendaSearchOf(search: Record<string, unknown>): AgendaSearch {
  return {
    ...demosSearchOf(search),
    ver: oneOf(["demos"] as const, search.ver),
    dia:
      typeof search.dia === "string" && DAY.test(search.dia) && !Number.isNaN(Date.parse(search.dia))
        ? search.dia
        : undefined,
    quien: typeof search.quien === "string" && search.quien ? search.quien : undefined,
    app: appKeyOf(search.app),
  }
}
