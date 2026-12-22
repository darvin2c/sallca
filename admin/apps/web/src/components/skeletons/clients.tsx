/** Clientes (`routes/_app/clients.tsx`): las vistas con sus nombres, los filtros y las filas por llegar. */
import { DataTableSkeleton, SkeletonRegion } from "@shared/ui-patterns"
import { Plus } from "lucide-react"
import { CLIENT_LIST_VIEWS } from "../../lib/list-search"
import { useRole } from "../../lib/session"
import { VIEW_WORDS } from "../arm/client-model"
import { ControlSkeleton, PageLoading, TextSm, TextXs } from "./page-loading"

export function ClientsTableSkeleton() {
  return <DataTableSkeleton columnCount={5} rowCount={6} label="Cargando los clientes" />
}

/** El tablero: cuatro columnas de tarjetas; en el celular, una. */
export function ClientBoardSkeleton() {
  return (
    <SkeletonRegion
      message="Cargando el tablero…"
      className="grid grid-cols-[repeat(auto-fit,minmax(13.5rem,1fr))] gap-4"
    >
      {[0, 1, 2, 3].map((column) => (
        <div key={column} className="flex flex-col gap-2 max-md:not-first:hidden">
          <TextSm className="w-24" />
          {[0, 1].map((card) => (
            <div key={card} className="flex flex-col gap-2 rounded-2xl border bg-card px-3.5 py-3">
              <TextSm className="w-36" />
              <TextSm className="w-28" />
              <TextXs className="w-20" />
            </div>
          ))}
        </div>
      ))}
    </SkeletonRegion>
  )
}

export function ClientsPageSkeleton() {
  const partner = useRole() === "partner"
  return (
    <PageLoading
      title="Clientes"
      primary={{ label: "Nuevo cliente", icon: <Plus aria-hidden />, disabled: true }}
      className="flex flex-col gap-5"
      bodyClassName="flex flex-col gap-4"
    >
      <div aria-hidden className="flex gap-2 overflow-hidden">
        {CLIENT_LIST_VIEWS.filter((view) => !partner || view !== "no_entraron").map((view) => (
          <span
            key={view}
            className="inline-flex h-[34px] shrink-0 items-center rounded-full bg-muted px-3.5 text-sm text-muted-foreground max-md:h-11"
          >
            {VIEW_WORDS[view]}
          </span>
        ))}
      </div>
      <ControlSkeleton className="w-full md:w-80" />
      <ControlSkeleton className="w-40" />
      <ClientsTableSkeleton />
    </PageLoading>
  )
}
