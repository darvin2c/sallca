/**
 * Clientes (ADR 0185 y 0264): todos los negocios de cualquier app de Sallca, desde el primer
 * contacto hasta los que pagan, en una lista o en un tablero por etapa (antes, «Embudo»). La etapa
 * la calcula el servidor; nadie la mueve a mano. Una fila abre lo que sigue al lado, y de ahí su
 * ficha. Un partner ve los suyos (`PartnerClients`). Las demos no son clientes: están en Agenda.
 */
import { Button } from "@shared/ui"
import {
  DataTable,
  EmptyState,
  ErrorState,
  SearchInput,
  PageHeader,
  PageShell,
  ViewTabs,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { createFileRoute } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { CalendarPlus, KanbanSquare, List, Plus } from "lucide-react"
import * as React from "react"
import { type Booking, BookingDrawer } from "../../components/agenda/booking-drawer"
import {
  AltaBoard,
  type AltaCard,
  altaMissingWords,
  altaWhoWords,
  KairosSays,
  SaleBoard,
  useAltaBoard,
} from "../../components/arm/client-board"
import {
  type ClientListItem,
  clientListSchema,
  dayWords,
  nextStepWords,
  stageWords,
  VIEW_WORDS,
} from "../../components/arm/client-model"
import { ClientPeek } from "../../components/arm/client-peek"
import { NewClientDrawer, useStaff } from "../../components/arm/new-client-drawer"
import { limaDay } from "../../components/arm/sale-words"
import { PartnerClients } from "../../components/partner-clients"
import { AppFilter, FilterRow, PickFilter, ProductMark } from "../../components/product"
import { NameCell } from "../../components/row-list"
import { ClientsPageSkeleton, ClientsTableSkeleton } from "../../components/skeletons/clients"
import { api } from "../../lib/api"
import {
  CLIENT_LIST_VIEWS,
  type ClientListView,
  type ClientsSearch,
  clientsSearchOf,
  rememberClientsSearch,
} from "../../lib/list-search"
import { useRole } from "../../lib/session"

export const Route = createFileRoute("/_app/clients")({
  // Cada filtro va siempre, vacío si su valor no sirve: «?vista=xyz» se ignora.
  validateSearch: (search: Record<string, unknown>): ClientsSearch => clientsSearchOf(search),
  pendingComponent: ClientsPageSkeleton,
  component: ClientsPage,
})

const PAGE_SIZE = 50

function ClientsPage() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const setSearch = React.useCallback(
    (next: Partial<ClientsSearch>) =>
      void navigate({ search: (prev) => ({ ...prev, ...next }), replace: true }),
    [navigate],
  )
  return useRole() === "partner" ? (
    <PartnerClients search={search} onSearch={setSearch} />
  ) : (
    <TeamClients search={search} onSearch={setSearch} />
  )
}

function TeamClients({
  search,
  onSearch: setSearch,
}: {
  search: ClientsSearch
  onSearch: (next: Partial<ClientsSearch>) => void
}) {
  const [creating, setCreating] = React.useState(false)
  const [booking, setBooking] = React.useState<Booking | null>(null)
  const [ended, setEnded] = React.useState(false)
  const view: ClientListView = search.vista ?? "por_vender"
  const boards = view === "por_vender" || view === "en_alta"
  const board = boards && search.ver === "tablero"
  const page = search.pagina ?? 1
  // El responsable se elige solo en «Por vender»: en las demás vistas no filtra a escondidas.
  const owner = view === "por_vender" ? search.responsable : undefined
  const openId = search.cliente ?? null
  // «← Clientes» de la ficha vuelve con lo que se miraba.
  React.useEffect(() => rememberClientsSearch(search), [search])

  const list = useQuery({
    queryKey: ["admin", "clients", "list", view, search.producto, owner, search.q, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        view,
        limit: String(PAGE_SIZE),
        offset: String((page - 1) * PAGE_SIZE),
      })
      if (search.producto) params.set("product", search.producto)
      if (owner) params.set("owner", owner)
      if (search.q) params.set("q", search.q)
      return clientListSchema.parse(await api<unknown>(`/api/admin/clients?${params}`))
    },
  })
  // Otra búsqueda vuelve a la primera página.
  const lastQuery = React.useRef(search.q)
  React.useEffect(() => {
    if (lastQuery.current === search.q) return
    lastQuery.current = search.q
    if (search.pagina) setSearch({ pagina: undefined })
  })
  const altaBoard = useAltaBoard(view === "en_alta")
  const altas = React.useMemo(
    () =>
      new Map(
        (altaBoard.data ?? []).flatMap((column) =>
          column.cards.map((card) => [card.clientId, card] as const),
        ),
      ),
    [altaBoard.data],
  )
  const staff = useStaff()
  const rows = React.useMemo(() => list.data?.items ?? [], [list.data?.items])
  const open = React.useCallback(
    (clientId: string) => {
      setBooking(null)
      setEnded(false)
      setSearch({ cliente: clientId })
    },
    [setSearch],
  )
  const columns = React.useMemo(
    () => columnsOf(view, altas, open, setBooking),
    [view, altas, open],
  )
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() })

  const counts = list.data?.counts
  const filtered = Boolean(search.producto || owner || search.q)
  const total = list.data?.total ?? 0
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const boardProps = {
    product: search.producto,
    query: search.q ?? "",
    openId,
    onOpen: open,
    ended,
    onEnded: (next: boolean) => {
      setSearch({ cliente: undefined })
      setEnded(next)
    },
  }

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader
        title="Clientes"
        primary={{
          label: "Nuevo cliente",
          icon: <Plus aria-hidden />,
          onClick: () => setCreating(true),
        }}
      />
      <div className="flex flex-col gap-4">
        <ViewTabs
          label="En qué van"
          value={view}
          options={CLIENT_LIST_VIEWS.map((value) => ({
            value,
            label: VIEW_WORDS[value],
            ...(counts ? { count: counts[value] ?? 0 } : {}),
          }))}
          onValueChange={(next) => {
            setEnded(false)
            setSearch({
              vista: next === "por_vender" ? undefined : next,
              pagina: undefined,
              cliente: undefined,
            })
          }}
        />
        <div className="flex flex-wrap items-start gap-2">
          <SearchInput
            label="Buscar en clientes"
            placeholder="Negocio, persona, correo o teléfono"
            isFetching={list.isFetching && !list.isPending}
            className="w-auto flex-1 md:w-72 md:flex-none"
          />
          {boards ? (
            <div className="shrink-0 md:order-last">
              <ViewTabs
                label="Cómo verlos"
                value={board ? "tablero" : "lista"}
                options={[
                  { value: "lista", label: "Lista", icon: <List aria-hidden /> },
                  { value: "tablero", label: "Tablero", icon: <KanbanSquare aria-hidden /> },
                ]}
                onValueChange={(next) =>
                  setSearch({ ver: next === "tablero" ? "tablero" : undefined })
                }
              />
            </div>
          ) : null}
          <FilterRow>
            <AppFilter
              value={search.producto}
              onChange={(producto) => setSearch({ producto, pagina: undefined })}
            />
            {view === "por_vender" ? (
              <PickFilter
                label="Responsable"
                all="Todos los responsables"
                value={search.responsable}
                onChange={(responsable) => setSearch({ responsable, pagina: undefined })}
                options={[
                  { value: "mio", label: "Los míos" },
                  { value: "sin", label: "Sin responsable" },
                  ...(staff.data ?? []).map((row) => ({
                    value: row.userId,
                    label: row.name || row.email,
                  })),
                ]}
              />
            ) : null}
            {board ? (
              <Button variant="outline" onClick={() => boardProps.onEnded(true)}>
                {view === "en_alta" ? "Pagaron en 30 días" : "Decidieron en 30 días"}
              </Button>
            ) : null}
          </FilterRow>
        </div>

        {board ? (
          view === "en_alta" ? (
            <AltaBoard {...boardProps} />
          ) : (
            <SaleBoard {...boardProps} owner={owner} />
          )
        ) : list.isPending ? (
          <ClientsTableSkeleton />
        ) : list.isError && !list.data ? (
          <ErrorState
            title="No pude cargar los clientes"
            error={list.error}
            onRetry={() => void list.refetch()}
          />
        ) : rows.length === 0 ? (
          filtered ? (
            <EmptyState
              title="Ninguno con estos filtros"
              description="Mira los números de arriba: puede estar en otra pestaña."
              actionLabel="Quitar los filtros"
              onAction={() =>
                setSearch({
                  producto: undefined,
                  responsable: undefined,
                  q: undefined,
                  pagina: undefined,
                })
              }
            />
          ) : (
            <EmptyState
              title={view === "por_vender" ? "No hay clientes por vender" : "Ninguno por ahora"}
              description="Las solicitudes de la web llegan solas; los demás se agregan con «Nuevo cliente»."
            />
          )
        ) : (
          <>
            <DataTable
              table={table}
              wrap
              isFetching={list.isFetching}
              isRowActive={(row) => row.id === openId}
              onRowClick={(row) => open(row.id)}
            />
            {pages > 1 ? (
              <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
                <span>
                  {total} clientes · página {page} de {pages}
                </span>
                <span className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setSearch({ pagina: page - 1 > 1 ? page - 1 : undefined })}
                  >
                    Anterior
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= pages}
                    onClick={() => setSearch({ pagina: page + 1 })}
                  >
                    Siguiente
                  </Button>
                </span>
              </div>
            ) : null}
          </>
        )}
      </div>
      <NewClientDrawer open={creating} onClose={() => setCreating(false)} />
      {openId && !booking && !creating ? (
        <ClientPeek
          key={openId}
          clientId={openId}
          alta={altas.get(openId)}
          onClose={() => setSearch({ cliente: undefined })}
          onBook={setBooking}
        />
      ) : null}
      <BookingDrawer booking={booking} onClose={() => setBooking(null)} />
    </PageShell>
  )
}

/** Las columnas de cada vista: solo lo que ahí se decide. Lo demás está al lado. */
function columnsOf(
  view: ClientListView,
  altas: Map<string, AltaCard>,
  onOpen: (clientId: string) => void,
  onBook: (booking: Booking) => void,
): ColumnDef<ClientListItem>[] {
  const name: ColumnDef<ClientListItem> = {
    id: "client",
    header: "Cliente",
    cell: ({ row }) => (
      <span className="flex min-w-0 flex-col gap-1">
        <NameCell
          name={row.original.name}
          product={row.original.product}
          onOpen={() => onOpen(row.original.id)}
        />
        {view === "por_vender" && row.original.signals[0] ? (
          <KairosSays words={row.original.signals[0].words} />
        ) : null}
      </span>
    ),
    meta: { view: { role: "title" } },
  }
  const app: ColumnDef<ClientListItem> = {
    id: "product",
    header: "App",
    cell: ({ row }) => <ProductMark product={row.original.product} />,
    meta: { view: { tableOnly: true } },
  }
  if (view === "activos")
    return [
      name,
      app,
      {
        id: "since",
        header: "Cliente desde",
        cell: ({ row }) =>
          row.original.activeSince ? dayWords(limaDay(new Date(row.original.activeSince))) : "—",
      },
    ]
  if (view === "no_entraron")
    return [
      name,
      app,
      { id: "why", header: "Cómo quedó", cell: ({ row }) => stageWords(row.original) },
    ]
  if (view === "en_alta")
    return [
      name,
      app,
      {
        id: "missing",
        header: "Lo que falta",
        cell: ({ row }) => {
          const alta = altas.get(row.original.id)
          return alta ? (
            <span className="flex flex-col">
              {altaMissingWords(alta)}
              <span className="text-muted-foreground">{altaWhoWords(alta)}</span>
            </span>
          ) : (
            "—"
          )
        },
        meta: { view: { primary: true } },
      },
    ]
  return [
    name,
    app,
    { id: "stage", header: "Etapa", cell: ({ row }) => stageWords(row.original) },
    {
      id: "next",
      header: "Próximo paso",
      cell: ({ row }) => <NextStepCell item={row.original} />,
      meta: { view: { primary: true } },
    },
    {
      id: "owner",
      header: "Responsable",
      cell: ({ row }) => (
        <span className="text-muted-foreground">
          {row.original.owner?.name || "Sin responsable"}
        </span>
      ),
    },
    {
      id: "book",
      header: () => <span className="sr-only">Agendar presentación</span>,
      cell: ({ row }) =>
        row.original.stage === "presentacion_agendada" ? null : (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Agendar presentación a ${row.original.name}`}
            onClick={(event) => {
              event.stopPropagation()
              onBook({ client: row.original, lockClient: true })
            }}
          >
            <CalendarPlus aria-hidden />
            Agendar
          </Button>
        ),
      // En el celular está al abrir el cliente: ahí no ocupa otra línea.
      meta: { view: { tableOnly: true } },
    },
  ]
}

function NextStepCell({ item }: { item: ClientListItem }) {
  if (!item.nextStep) return <span className="text-warning">Sin próximo paso</span>
  const { when, what } = nextStepWords(item.nextStep)
  return (
    <span className="flex min-w-0 flex-col">
      <span className={item.nextStep.overdue ? "text-destructive" : ""}>{when}</span>
      <span className="text-muted-foreground [overflow-wrap:anywhere]">{what}</span>
    </span>
  )
}
