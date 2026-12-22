/** Equipo (`routes/_app/team.tsx`): cada persona, en su fila. */
import { HomeSkeleton } from "./home"
import { PageLoading } from "./page-loading"

export function TeamPageSkeleton() {
  return (
    <PageLoading title="Equipo">
      <HomeSkeleton rows={3} />
    </PageLoading>
  )
}
