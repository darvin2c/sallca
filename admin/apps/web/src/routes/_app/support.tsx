/**
 * Soporte (ADR 0263): los casos de los clientes, cómo le va a Ariadna y los usuarios que no pueden
 * entrar. Un partner ve solo los casos de los suyos.
 */
import { PageHeader, PageShell, ViewTabs } from "@shared/ui-patterns"
import { createFileRoute, useNavigate } from "@tanstack/react-router"
import { SupportPageSkeleton } from "../../components/skeletons/support"
import { AriadnaView } from "../../components/support/ariadna"
import { SupportCases } from "../../components/support/cases"
import { SupportUsers } from "../../components/support/users"
import { type SupportSearch, supportSearchOf } from "../../lib/list-search"
import { useRole } from "../../lib/session"

export const Route = createFileRoute("/_app/support")({
  validateSearch: (search: Record<string, unknown>): SupportSearch => supportSearchOf(search),
  pendingComponent: SupportPageSkeleton,
  component: SupportPage,
})

function SupportPage() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const setSearch = (patch: Partial<SupportSearch>) =>
    void navigate({ search: (prev) => ({ ...prev, ...patch }), replace: true })
  const partner = useRole() === "partner"
  const view = partner ? "casos" : (search.pestana ?? "casos")

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader
        title="Soporte"
        inline
        views={
          partner ? undefined : (
            <ViewTabs
              label="Vistas de Soporte"
              value={view}
              // Cada vista empieza limpia: lo buscado en una no filtra otra.
              onValueChange={(next) => void navigate({ search: next === "casos" ? {} : { pestana: next } })}
              options={[
                { value: "casos", label: "Casos" },
                { value: "ariadna", label: "Ariadna" },
                { value: "usuarios", label: "Usuarios" },
              ]}
            />
          )
        }
      />
      {view === "ariadna" ? (
        <AriadnaView onCase={(caso) => void navigate({ search: { caso } })} />
      ) : view === "usuarios" ? (
        <SupportUsers search={search} setSearch={setSearch} />
      ) : (
        <SupportCases search={search} setSearch={setSearch} />
      )}
    </PageShell>
  )
}
