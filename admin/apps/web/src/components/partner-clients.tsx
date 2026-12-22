/**
 * Los clientes de un partner (ADR 0264): los que vende, los que están entrando y los que ya pagan,
 * con lo que gana por cada uno. Lo que anota el equipo no llega aquí: lo quita el servidor.
 */
import { Button, buttonVariants, cn } from "@shared/ui"
import {
  DataTable,
  DetailDrawer,
  DetailField,
  DetailList,
  EmptyState,
  ErrorState,
  SearchInput,
  PageHeader,
  PageShell,
  ViewTabs,
} from "@shared/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { CalendarPlus, Plus } from "lucide-react"
import * as React from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { CLIENT_LIST_VIEWS, type ClientListView, type ClientsSearch } from "../lib/list-search"
import { usd } from "../lib/partner-projection"
import { dayOf, timeOf } from "./agenda/agenda-api"
import { addDays, cap, limaDay, nearDay } from "./agenda/agenda-words"
import { type Booking, BookingDrawer } from "./agenda/booking-drawer"
import { PresentationDetail } from "./agenda/event-detail"
import { dayWords, stageWords, VIEW_WORDS } from "./arm/client-model"
import { AppFilter, ProductMark } from "./product"
import { NameCell } from "./row-list"
import { ClientsTableSkeleton } from "./skeletons/clients"

const rowSchema = z.object({
  id: z.string(),
  name: z.string(),
  product: z.string(),
  stage: z.string(),
  phase: z.string(),
  since: z.string().nullable(),
  earnsCents: z.number(),
  organizationId: z.string().nullable(),
  contact: z
    .object({ name: z.string(), phone: z.string().nullable(), email: z.string().nullable() })
    .nullable(),
  presentation: z
    .object({
      id: z.string(),
      startsAt: z.string().nullable(),
      dueOn: z.string(),
      presenter: z.string(),
    })
    .nullable(),
})
type Row = z.infer<typeof rowSchema>
const listSchema = z.object({
  items: z.array(rowSchema),
  total: z.number(),
  counts: z.record(z.string(), z.number()),
})

const VIEWS = CLIENT_LIST_VIEWS.filter((view) => view !== "no_entraron")
const PAGE_SIZE = 50
type Presentation = NonNullable<Row["presentation"]>
const when = ({ startsAt }: Presentation) => {
  const today = limaDay()
  return startsAt
    ? `${cap(nearDay(dayOf(startsAt), today, addDays(today, 1)))}, ${timeOf(startsAt)}`
    : "Falta la hora"
}

export function PartnerClients({
  search,
  onSearch: setSearch,
}: {
  search: ClientsSearch
  onSearch: (next: Partial<ClientsSearch>) => void
}) {
  const view: ClientListView =
    search.vista && search.vista !== "no_entraron" ? search.vista : "por_vender"
  const page = search.pagina ?? 1
  const [booking, setBooking] = React.useState<Booking | null>(null)
  const [event, setEvent] = React.useState<Presentation | null>(null)
  const list = useQuery({
    queryKey: ["admin", "clients", "partner", view, search.producto, search.q, page],
    placeholderData: keepPreviousData,
    queryFn: async () => {
      const params = new URLSearchParams({
        view,
        limit: String(PAGE_SIZE),
        offset: String((page - 1) * PAGE_SIZE),
      })
      if (search.producto) params.set("product", search.producto)
      if (search.q) params.set("q", search.q)
      return listSchema.parse(await api<unknown>(`/api/admin/partner/clients?${params}`))
    },
  })
  const rows = React.useMemo(() => list.data?.items ?? [], [list.data])
  const opened = rows.find((row) => row.id === search.cliente) ?? null
  const open = React.useCallback(
    (clientId: string) => {
      setBooking(null)
      setSearch({ cliente: clientId })
    },
    [setSearch],
  )
  const columns = React.useMemo(() => columnsOf(view, open, setBooking), [view, open])
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() })
  const counts = list.data?.counts
  const total = list.data?.total ?? 0

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader
        title="Clientes"
        primary={{
          label: "Nuevo cliente",
          icon: <Plus aria-hidden />,
          onClick: () => setBooking({ draft: {} }),
        }}
      />
      <div className="flex flex-col gap-4">
        <ViewTabs
          label="En qué van"
          value={view}
          options={VIEWS.map((value) => ({
            value,
            label: VIEW_WORDS[value],
            ...(counts ? { count: counts[value] ?? 0 } : {}),
          }))}
          onValueChange={(next) =>
            setSearch({
              vista: next === "por_vender" ? undefined : next,
              pagina: undefined,
              cliente: undefined,
            })
          }
        />
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput
            label="Buscar en tus clientes"
            placeholder="Negocio o persona"
            isFetching={list.isFetching && !list.isPending}
            className="w-full md:w-72"
          />
          <AppFilter
            value={search.producto}
            onChange={(producto) => setSearch({ producto, pagina: undefined })}
          />
        </div>
        {list.isPending ? (
          <ClientsTableSkeleton />
        ) : list.isError && !list.data ? (
          <ErrorState
            title="No pude cargar tus clientes"
            error={list.error}
            onRetry={() => void list.refetch()}
          />
        ) : rows.length === 0 ? (
          search.q || search.producto ? (
            <EmptyState
              title="Ninguno con estos filtros"
              description="Mira los números de arriba: puede estar en otra pestaña."
              actionLabel="Quitar los filtros"
              onAction={() => setSearch({ q: undefined, producto: undefined, pagina: undefined })}
            />
          ) : (
            <EmptyState
              title={view === "por_vender" ? "Todavía no tienes a quién venderle" : "Ninguno por ahora"}
              description={
                view === "por_vender"
                  ? "Registra un negocio y agéndale su presentación en el mismo paso."
                  : "Aquí aparecen cuando entran, y luego cuando pagan."
              }
            />
          )
        ) : (
          <DataTable
            table={table}
            wrap
            isFetching={list.isFetching}
            isRowActive={(row) => row.id === opened?.id}
            onRowClick={(row) => open(row.id)}
          />
        )}
        {total > PAGE_SIZE ? (
          <div className="flex justify-end gap-2">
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
              disabled={page * PAGE_SIZE >= total}
              onClick={() => setSearch({ pagina: page + 1 })}
            >
              Siguiente
            </Button>
          </div>
        ) : null}
      </div>
      {event ? (
        <PresentationDetail taskId={event.id} dueOn={event.dueOn} onClose={() => setEvent(null)} />
      ) : opened && !booking ? (
        <ClientView
          row={opened}
          onClose={() => setSearch({ cliente: undefined })}
          onBook={setBooking}
          onEvent={setEvent}
        />
      ) : null}
      <BookingDrawer booking={booking} onClose={() => setBooking(null)} />
    </PageShell>
  )
}

const bookingOf = (row: Row): Booking => ({
  client: {
    id: row.id,
    name: row.name,
    product: row.product,
    contact: row.contact?.name ?? null,
  },
  lockClient: true,
})

function ClientView({
  row,
  onClose,
  onBook,
  onEvent,
}: {
  row: Row
  onClose: () => void
  onBook: (booking: Booking) => void
  onEvent: (event: Presentation) => void
}) {
  const selling = row.phase === "por_vender"
  const event = row.presentation
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={row.name}
      headerContent={
        <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <ProductMark product={row.product} />
          {stageWords(row)}
        </span>
      }
      actions={
        event ? (
          <Button onClick={() => onEvent(event)}>Ver presentación</Button>
        ) : selling ? (
          <Button onClick={() => onBook(bookingOf(row))}>
            <CalendarPlus aria-hidden />
            Agendar presentación
          </Button>
        ) : null
      }
    >
      <div className="flex flex-col gap-5 text-sm">
        {event ? (
          <section aria-label="Próximo paso">
            <h3 className="font-semibold">Próximo paso</h3>
            <p>{when(event)}</p>
            <p className="text-muted-foreground">Presentación con {event.presenter}</p>
          </section>
        ) : null}
        {row.phase === "activo" ? (
          <section aria-label="Lo que ganas">
            <h3 className="font-semibold">Lo que ganas</h3>
            <p>{usd(row.earnsCents)} este mes</p>
          </section>
        ) : null}
        <DetailList columns={1}>
          <DetailField label="Contacto">
            {row.contact ? (
              <>
                {row.contact.name}
                <span className="block text-muted-foreground">
                  {row.contact.phone ?? row.contact.email ?? ""}
                </span>
              </>
            ) : (
              "Todavía no se sabe"
            )}
          </DetailField>
          {row.since ? (
            <DetailField label="Cliente desde">
              {dayWords(limaDay(new Date(row.since)))}
            </DetailField>
          ) : null}
        </DetailList>
        {row.organizationId ? (
          <div>
            <Link
              to="/support"
              search={{ clinica: row.organizationId }}
              className={cn(buttonVariants({ variant: "link" }), "h-auto p-0 max-md:min-h-11")}
            >
              Ver sus casos en Soporte
            </Link>
          </div>
        ) : null}
      </div>
    </DetailDrawer>
  )
}

function columnsOf(
  view: ClientListView,
  onOpen: (clientId: string) => void,
  onBook: (booking: Booking) => void,
): ColumnDef<Row>[] {
  const base: ColumnDef<Row>[] = [
    {
      id: "client",
      header: "Cliente",
      cell: ({ row }) => (
        <NameCell
          name={row.original.name}
          product={row.original.product}
          onOpen={() => onOpen(row.original.id)}
        />
      ),
      meta: { view: { role: "title" } },
    },
    {
      id: "product",
      header: "App",
      cell: ({ row }) => <ProductMark product={row.original.product} />,
      meta: { view: { tableOnly: true } },
    },
  ]
  if (view === "activos")
    return [
      ...base,
      {
        id: "since",
        header: "Cliente desde",
        cell: ({ row }) =>
          row.original.since ? dayWords(limaDay(new Date(row.original.since))) : "—",
      },
      {
        id: "earns",
        header: "Ganas este mes",
        cell: ({ row }) => <span className="tabular-nums">{usd(row.original.earnsCents)}</span>,
        meta: { view: { primary: true } },
      },
    ]
  if (view === "en_alta") return base
  return [
    ...base,
    { id: "stage", header: "Etapa", cell: ({ row }) => stageWords(row.original) },
    {
      id: "next",
      header: "Próximo paso",
      cell: ({ row }) =>
        row.original.presentation ? (
          <span className="flex flex-col">
            {when(row.original.presentation)}
            <span className="text-muted-foreground">
              Presentación con {row.original.presentation.presenter}
            </span>
          </span>
        ) : (
          <span className="text-muted-foreground">Sin presentación</span>
        ),
      meta: { view: { primary: true } },
    },
    {
      id: "book",
      header: () => <span className="sr-only">Agendar presentación</span>,
      cell: ({ row }) =>
        row.original.presentation ? null : (
          <Button
            size="sm"
            variant="secondary"
            aria-label={`Agendar presentación a ${row.original.name}`}
            onClick={(event) => {
              event.stopPropagation()
              onBook(bookingOf(row.original))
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
