/** Cobros y planes (`routes/_app/billing.tsx`): la lista de cuentas, y lo que carga aparte. */
import { Skeleton } from "@shared/ui"
import { HomeSkeleton } from "./home"
import { ControlSkeleton, PageLoading, RowSkeleton, TextSm } from "./page-loading"

export function BillingHistorySkeleton() {
  return (
    <ul className="flex flex-col gap-2">
      {[0, 1, 2].map((row) => (
        <RowSkeleton key={row} value actions={["w-12", "w-20", "w-20"]} />
      ))}
    </ul>
  )
}

/** Condiciones comerciales: una tarjeta por grupo, con su «Cambiar». */
export function CommercialTermsSkeleton() {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))] gap-2">
      {[0, 1, 2, 3, 4].map((card) => (
        <div key={card} className="flex flex-col gap-1.5 rounded-lg border p-4">
          <div className="flex items-center justify-between gap-2">
            <TextSm className="w-1/2" />
            <Skeleton className="h-8 w-20 shrink-0 rounded-3xl" />
          </div>
          <div className="flex flex-col gap-1.5">
            <TextSm className="w-full" />
            <TextSm className="w-4/5" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function BillingPageSkeleton() {
  return (
    <PageLoading title="Cobros y planes">
      <ControlSkeleton className="w-72" />
      <HomeSkeleton rows={6} />
    </PageLoading>
  )
}
