/**
 * Hoy (`routes/_app/index.tsx`): las presentaciones y «Te esperan», filas con nombre, una línea y su
 * botón.
 */
import { Skeleton } from "@shared/ui"
import { PageLoading, TextBase, TextSm } from "./page-loading"

export function HomeSkeleton({ rows }: { rows: number }) {
  return (
    <ul className="divide-y rounded-2xl border bg-card">
      {Array.from({ length: rows }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: filas de relleno, siempre las mismas.
        <li key={row} className="flex items-center gap-3 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <TextBase className="w-48 max-w-full" />
            <TextSm className="w-72 max-w-full" />
          </div>
          <Skeleton className="h-8 w-24 rounded-3xl" />
        </li>
      ))}
    </ul>
  )
}

export function HomePageSkeleton() {
  return (
    <PageLoading title="Hoy" className="flex flex-col gap-7" bodyClassName="flex flex-col gap-7">
      <div className="flex flex-col gap-2.5">
        <TextBase className="w-36" />
        <HomeSkeleton rows={2} />
      </div>
      <div className="flex flex-col gap-2.5">
        <TextBase className="w-28" />
        <HomeSkeleton rows={5} />
      </div>
    </PageLoading>
  )
}
