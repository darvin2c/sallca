/** Las demos, dentro de Agenda (`components/demos-view.tsx`): las filas por llegar. */
import { Skeleton } from "@shared/ui"
import { TextBase, TextSm } from "./page-loading"

export function DemosListSkeleton() {
  return (
    <ul className="divide-y rounded-xl border bg-card">
      {[0, 1, 2, 3].map((row) => (
        <li key={row} className="flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1 basis-60">
            <TextBase className="w-56" />
            <TextSm className="w-80" />
          </div>
          <div className="flex gap-2">
            <Skeleton className="h-8 w-28 rounded-3xl" />
            <Skeleton className="h-8 w-16 rounded-3xl" />
          </div>
        </li>
      ))}
    </ul>
  )
}
