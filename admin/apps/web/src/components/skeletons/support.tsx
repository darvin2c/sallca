/** Soporte (`routes/_app/support.tsx`): los casos que te toca responder. */
import { HomeSkeleton } from "./home"
import { ControlSkeleton, PageLoading } from "./page-loading"

export function SupportPageSkeleton() {
  return (
    <PageLoading title="Soporte" className="flex flex-col gap-5" bodyClassName="flex flex-col gap-5">
      <ControlSkeleton className="w-80" />
      <HomeSkeleton rows={4} />
    </PageLoading>
  )
}
