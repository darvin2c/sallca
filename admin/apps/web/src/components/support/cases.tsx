/**
 * Soporte › Casos (ADR 0263): lo que te toca responder, lo que espera al cliente y lo resuelto, con
 * el caso al lado. Administración responde a varios a la vez con el mismo texto; un partner ve solo
 * los de sus clientes.
 */
import { Button, cn } from "@shared/ui"
import { Checkbox } from "@shared/ui/components/checkbox"
import { EmptyState, ErrorState, SkeletonRegion, ViewTabs } from "@shared/ui-patterns"
import { useInfiniteQuery, useQuery } from "@tanstack/react-query"
import { X } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import type { SupportSearch } from "../../lib/list-search"
import { useAdminUserId, useIsAdmin, useRole } from "../../lib/session"
import { caseLine, minutesWords } from "../../lib/support-words"
import { AppFilter, FilterRow, PickFilter } from "../product"
import { ListRow, RowList } from "../row-list"
import { HomeSkeleton } from "../skeletons/home"
import { CaseDrawer } from "./case-drawer"
import { ManyReplyDrawer } from "./many-reply-drawer"
import { type CaseItem, type CaseView, casesPayload, clientOf } from "./support-api"

const PAGE = 50
const VIEWS = [
  { value: "te_toca", label: "Te toca" },
  { value: "espera", label: "Espera al cliente" },
  { value: "resuelto", label: "Resueltos" },
] as const

const metricsPayload = z.object({ activeGrants: z.number(), avgFirstReplyMinutes: z.number().nullable() })
const assigneesPayload = z.array(z.object({ userId: z.string(), name: z.string() }))

export function SupportCases({
  search,
  setSearch,
}: {
  search: SupportSearch
  setSearch: (patch: Partial<SupportSearch>) => void
}) {
  const isAdmin = useIsAdmin()
  const isPartner = useRole() === "partner"
  const myUserId = useAdminUserId()
  const view: CaseView = search.estado ?? "te_toca"
  /** Nulo: no se está eligiendo. */
  const [picked, setPicked] = useState<string[] | null>(null)
  const [writing, setWriting] = useState(false)

  const filters = new URLSearchParams({ view, limit: String(PAGE) })
  if (search.app) filters.set("app", search.app)
  if (search.quien) filters.set("assignee", search.quien === "mios" ? "me" : "none")
  if (search.clinica) filters.set("organizationId", search.clinica)
  const cases = useInfiniteQuery({
    queryKey: ["admin-support-cases", "lista", filters.toString()],
    queryFn: async ({ pageParam }) =>
      casesPayload.parse(await api<unknown>(`/api/admin/support/cases?${filters}&offset=${pageParam}`)),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((sum, page) => sum + page.items.length, 0)
      return last.items.length > 0 && loaded < last.counts[view] ? loaded : undefined
    },
  })
  const items = cases.data?.pages.flatMap((page) => page.items) ?? []
  const counts = cases.data?.pages[0]?.counts

  const assignees = useQuery({
    queryKey: ["admin-support-assignees"],
    queryFn: async () => assigneesPayload.parse(await api<unknown>("/api/admin/support/assignees")),
    staleTime: 300_000,
    enabled: !isPartner,
  })
  const metrics = useQuery({
    queryKey: ["admin-support-metrics"],
    queryFn: async () => metricsPayload.parse(await api<unknown>("/api/admin/support/metrics")),
    staleTime: 300_000,
    enabled: !isPartner,
  })
  // El nombre del cliente del filtro: de sus filas o, sin filas, de su cuenta.
  const clientFromRows = items.find((item) => item.organizationId === search.clinica)?.organizationName ?? null
  const client = useQuery({
    queryKey: ["admin-support-clinic", search.clinica],
    queryFn: () => api<{ name: string }>(`/api/admin/organizations/${search.clinica}`).then((body) => body.name),
    enabled: !isPartner && Boolean(search.clinica) && cases.isSuccess && clientFromRows === null,
    staleTime: 300_000,
  })

  const ownerOf = (item: CaseItem) =>
    item.assigneeStaffId === null
      ? "Sin responsable"
      : item.assigneeStaffId === myUserId
        ? "Tú"
        : (assignees.data?.find((one) => one.userId === item.assigneeStaffId)?.name ?? "Del equipo")
  const filter = (patch: Partial<SupportSearch>) => {
    if (picked) setPicked([])
    setSearch(patch)
  }
  const chosen = items.filter((item) => picked?.includes(item.id))
  const toggle = (id: string) =>
    setPicked((now) => (now?.includes(id) ? now.filter((one) => one !== id) : [...(now ?? []), id]))
  const now = new Date()
  const filtered = Boolean(search.app || search.quien || search.clinica)

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <ViewTabs
          label="Qué casos ver"
          value={view}
          onValueChange={(next) => filter({ estado: next === "te_toca" ? undefined : next })}
          options={VIEWS.map((one) => ({ ...one, ...(counts ? { count: counts[one.value] } : {}) }))}
        />
        <FilterRow>
          <AppFilter value={search.app} onChange={(app) => filter({ app })} />
          <PickFilter
            label="Quién"
            all="De cualquiera"
            value={search.quien}
            onChange={(quien) => filter({ quien: quien as SupportSearch["quien"] })}
            options={[
              { value: "mios", label: "Míos" },
              { value: "sin", label: "Sin responsable" },
            ]}
          />
          {search.clinica ? (
            <Button
              type="button"
              variant="secondary"
              className="max-w-full max-md:h-11"
              aria-label={`Quitar el filtro de ${clientFromRows ?? client.data ?? "este cliente"}`}
              onClick={() => filter({ clinica: undefined })}
            >
              <span className="truncate">{clientFromRows ?? client.data ?? "Un cliente"}</span>
              <X aria-hidden />
            </Button>
          ) : null}
          {isAdmin && picked === null && items.length > 1 ? (
            <Button type="button" variant="ghost" className="max-md:h-11" onClick={() => setPicked([])}>
              Responder a varios
            </Button>
          ) : null}
        </FilterRow>
      </div>

      {picked ? (
        <div role="status" className="flex flex-wrap items-center gap-2 rounded-2xl bg-muted px-3.5 py-2">
          <span className="min-w-0 flex-1 text-sm">
            {chosen.length === 0
              ? "Elige a quiénes responder"
              : `${chosen.length} ${chosen.length === 1 ? "elegido" : "elegidos"}`}
          </span>
          {chosen.length > 1 ? (
            <Button type="button" size="sm" className="max-md:h-11" onClick={() => setWriting(true)}>
              Escribir la respuesta
            </Button>
          ) : null}
          <Button type="button" size="sm" variant="ghost" className="max-md:h-11" onClick={() => setPicked(null)}>
            Dejarlo
          </Button>
        </div>
      ) : null}

      {cases.isPending ? (
        <SkeletonRegion message="Cargando los casos…">
          <HomeSkeleton rows={4} />
        </SkeletonRegion>
      ) : cases.isError && !cases.data ? (
        <ErrorState title="No pude cargar los casos" error={cases.error} onRetry={() => void cases.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          title={
            filtered
              ? "Ningún caso con esos filtros"
              : view === "te_toca"
                ? "No te toca responder a nadie"
                : view === "espera"
                  ? "Ningún caso espera al cliente"
                  : "Aún no hay casos resueltos"
          }
          {...(filtered
            ? {
                actionLabel: "Quitar los filtros",
                onAction: () => filter({ app: undefined, quien: undefined, clinica: undefined }),
              }
            : {})}
        />
      ) : (
        <RowList label={VIEWS.find((one) => one.value === view)?.label ?? "Casos"}>
          {items.map((item) => {
            const line = caseLine(item, now)
            return (
              <ListRow
                key={item.id}
                title={clientOf(item)}
                app={item.product}
                leading={
                  picked ? (
                    <Checkbox
                      checked={picked.includes(item.id)}
                      onCheckedChange={() => toggle(item.id)}
                      aria-label={`Elegir a ${clientOf(item)}: ${item.question.slice(0, 80)}`}
                    />
                  ) : null
                }
                line={
                  <>
                    <span className="line-clamp-1 text-foreground [overflow-wrap:anywhere]">{item.question}</span>
                    <span className={cn(line.urgent && "font-medium text-destructive")}>{line.text}</span>
                  </>
                }
                side={<span className="text-muted-foreground">{ownerOf(item)}</span>}
                selected={item.id === search.caso}
                onOpen={() => (picked ? toggle(item.id) : setSearch({ caso: item.id }))}
              />
            )
          })}
        </RowList>
      )}
      {cases.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-start max-md:h-11"
          disabled={cases.isFetchingNextPage}
          onClick={() => void cases.fetchNextPage()}
        >
          {cases.isFetchingNextPage ? "Cargando…" : "Ver más"}
        </Button>
      ) : null}
      {metrics.data && metrics.data.avgFirstReplyMinutes !== null ? (
        <p className="text-sm text-muted-foreground">
          Primera respuesta, en promedio: {minutesWords(metrics.data.avgFirstReplyMinutes)}
          {metrics.data.activeGrants > 0
            ? ` · ${metrics.data.activeGrants} ${metrics.data.activeGrants === 1 ? "acceso vigente" : "accesos vigentes"}`
            : ""}
        </p>
      ) : null}

      {writing ? (
        <ManyReplyDrawer
          cases={chosen}
          onSent={() => {
            setWriting(false)
            setPicked(null)
          }}
          onClose={() => setWriting(false)}
        />
      ) : search.caso ? (
        <CaseDrawer
          key={search.caso}
          id={search.caso}
          team={assignees.data ?? []}
          onOnlyClient={(clinica) => setSearch({ clinica, caso: undefined })}
          onClose={() => setSearch({ caso: undefined })}
        />
      ) : null}
    </>
  )
}
