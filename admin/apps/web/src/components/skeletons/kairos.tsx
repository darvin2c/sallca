/** Kairós (`routes/_app/kairos.tsx`): su interruptor, sus presentaciones y lo que hizo. */
import { Skeleton } from "@shared/ui"
import { HomeSkeleton } from "./home"
import { PageLoading, TextSm, TextXs } from "./page-loading"

export const KAIROS_TITLE = "Kairós"

/** Las frases de «Lo que hizo». */
export function KairosDoneSkeleton() {
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="flex flex-wrap items-start gap-3 p-4">
          <TextXs className="w-20" />
          <div className="min-w-0 flex-1 basis-60">
            <TextSm className="w-72" />
            <TextXs className="w-32" />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function KairosPageSkeleton() {
  return (
    <PageLoading title={KAIROS_TITLE}>
      <Skeleton className="h-16 w-full rounded-2xl" />
      <HomeSkeleton rows={2} />
      <KairosDoneSkeleton />
    </PageLoading>
  )
}
