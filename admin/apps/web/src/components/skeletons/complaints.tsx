/** Libro de Reclamaciones (`routes/_app/complaints.tsx`): las hojas por responder. */
import { HomeSkeleton } from "./home"
import { ControlSkeleton, PageLoading } from "./page-loading"

export function ComplaintsPageSkeleton() {
  return (
    <PageLoading title="Libro de Reclamaciones">
      <ControlSkeleton className="w-60" />
      <HomeSkeleton rows={3} />
    </PageLoading>
  )
}
