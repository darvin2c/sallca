/** Reportes (`routes/_app/reports.tsx`, solo Administración): las pestañas y lo que se está calculando. */
import { HomeSkeleton } from "./home"
import { ControlSkeleton, PageLoading } from "./page-loading"

export const REPORTS_TITLE = "Reportes"

export function ReportsPageSkeleton() {
  return (
    <PageLoading title={REPORTS_TITLE}>
      <ControlSkeleton className="w-80 max-w-full" />
      <HomeSkeleton rows={4} />
    </PageLoading>
  )
}
