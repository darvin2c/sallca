/** Comisiones (`routes/_app/commissions.tsx`): los partners. */
import { HomeSkeleton } from "./home"
import { ControlSkeleton, PageLoading } from "./page-loading"

export function CommissionsPageSkeleton() {
  return (
    <PageLoading title="Comisiones">
      <ControlSkeleton className="w-56" />
      <HomeSkeleton rows={4} />
    </PageLoading>
  )
}
