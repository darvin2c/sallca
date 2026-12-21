import { Badge, Button, cn, Skeleton, toast } from "@shared/ui"
import {
  DataTable,
  DataTableSkeleton,
  EmptyState,
  ErrorState,
  FormDrawer,
  PageNotice,
  SkeletonRegion,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { Ban, Camera, Plus, Scissors, X } from "lucide-react"
import { type ReactNode, useId, useMemo, useRef, useState } from "react"
import { CATALOG_KEY, CatalogCrumbs, DraftList, useCatalog, useDrafts } from "./catalog"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import { FROM_LIST } from "./lib/back-to-list"
import { HOME_KEY } from "./lib/home"
import {
  durationText,
  PLACE_WORDS,
  placesText,
  readMinutes,
  SERVICES_KEY,
  type ServiceRow,
  staffText,
} from "./lib/services"
import { type CatalogItem, money, moneyInput, readMoney } from "./lib/store"
import { Photo } from "./parts"
import { ServicePreviewCard } from "./product/service-preview"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * El catálogo y la ficha de una tienda de servicios (lienzo «Servicios con agenda»). Un servicio es
 * un producto sin stock, con su duración, quién lo atiende y dónde. Lo configurable va en su
 * tarjeta con «Cambiar», que abre su cajón. Las fotos, el precio y la descripción son los mismos
 * del producto; lo de servicios lo guarda `PATCH /api/stores/:id/services/:productId`.
 */

function useServices(storeId: string) {
  return useQuery({
    queryKey: SERVICES_KEY(storeId),
    queryFn: () =>
      api<{ services: ServiceRow[] }>(`/api/stores/${storeId}/services`).then((r) => r.services),
  })
}

/** Quién atiende hoy, para nombrar y elegir: el equipo que dice su horario. */
interface Attendant {
  userId: string
  name: string
  attends: boolean
}

function useAttendants(storeId: string, enabled: boolean) {
  return useQuery({
    queryKey: ["agenda-equipo", storeId],
    queryFn: () =>
      api<{ members: Attendant[] }>(`/api/stores/${storeId}/schedule`).then((r) => r.members),
    enabled,
    // Sin permiso para ver al equipo, la ficha se ve igual.
    retry: false,
  })
}

/* ----------------------------------------------------------------------- la lista */

export function ServicesCatalogPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const catalog = useCatalog(store.id)
  const rows = useServices(store.id)
  const attendants = useAttendants(store.id, store.permissions.includes("team.view"))
  const navigate = useNavigate()
  const drafts = useDrafts(store.id, canEdit)
  // Quién atiende y dónde: lo dice `GET /services`; el catálogo común no lo trae.
  const extra = useMemo(() => new Map((rows.data ?? []).map((r) => [r.id, r])), [rows.data])
  const names = useMemo(
    () => new Map((attendants.data ?? []).map((m) => [m.userId, m.name])),
    [attendants.data],
  )
  const services = useMemo(
    () => (catalog.data?.products ?? []).filter((p) => p.kind === "service"),
    [catalog.data],
  )
  const columns = useMemo<ColumnDef<CatalogItem>[]>(
    () => [
      {
        id: "photo",
        header: "Foto",
        meta: { view: { role: "media" } },
        cell: ({ row }) => (
          <Photo
            storeId={store.id}
            photoId={row.original.photoId}
            alt=""
            className="size-11 md:size-9"
          />
        ),
      },
      {
        id: "service",
        header: "Servicio",
        meta: { view: { role: "title" } },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            <Link
              to="/s/$id/catalog/$productId"
              params={{ id: store.id, productId: row.original.id }}
              className="truncate rounded-sm font-semibold outline-none hover:underline focus-visible:underline focus-visible:ring-3 focus-visible:ring-ring/40"
            >
              {row.original.name}
            </Link>
            {row.original.category ? (
              <span className="truncate text-xs text-muted-foreground">
                {row.original.category}
              </span>
            ) : null}
          </span>
        ),
      },
      {
        id: "price",
        header: "Precio",
        meta: { view: { primary: true } },
        cell: ({ row }) => (
          <span className="tabular-nums">{money(row.original.listPriceCents, store.currency)}</span>
        ),
      },
      {
        id: "duration",
        header: "Duración",
        meta: { view: { primary: true } },
        cell: ({ row }) =>
          row.original.durationMinutes ? (
            <span className="whitespace-nowrap tabular-nums">
              {durationText(row.original.durationMinutes)}
            </span>
          ) : (
            <span className="text-muted-foreground">—</span>
          ),
      },
      {
        id: "staff",
        header: "Quién atiende",
        meta: { view: { primary: true } },
        cell: ({ row }) => {
          const chosen = extra.get(row.original.id)?.staff
          if (!chosen) return <span className="text-muted-foreground">—</span>
          // Sin permiso para ver al equipo no hay nombres: no se inventan.
          if (chosen.length > 0 && names.size === 0)
            return <span className="text-muted-foreground">—</span>
          return <span className="text-sm">{staffText(chosen, names)}</span>
        },
      },
      {
        id: "places",
        header: "Dónde se atiende",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const found = extra.get(row.original.id)
          return found ? (
            <span className="text-sm">{placesText(found.places)}</span>
          ) : (
            <span className="text-muted-foreground">—</span>
          )
        },
      },
      {
        id: "state",
        header: "Estado",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) =>
          row.original.state === "discontinued" ? (
            <Badge variant="outline">Ya no se vende</Badge>
          ) : (
            <Badge variant="success">● Disponible</Badge>
          ),
      },
    ],
    [store.id, store.currency, extra, names],
  )
  const table = useReactTable({ data: services, columns, getCoreRowModel: getCoreRowModel() })
  const onNew = () => void navigate({ to: "/s/$id/catalog/new", params: { id: store.id } })

  return (
    <>
      <StoreHeader
        title="Catálogo"
        subtitle={
          catalog.data
            ? `${services.length} ${services.length === 1 ? "servicio" : "servicios"}`
            : "Lo que ofreces, con su precio y lo que dura."
        }
        primary={
          canEdit
            ? { label: "Nuevo servicio", icon: <Plus aria-hidden />, onClick: onNew }
            : undefined
        }
      />
      {catalog.isPending ? (
        <DataTableSkeleton dense columnCount={7} rowCount={4} label="Cargando el catálogo" />
      ) : null}
      {catalog.isError ? (
        <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
      ) : null}
      {drafts.data && drafts.data.length > 0 ? (
        <DraftList drafts={drafts.data} storeId={store.id} unnamed="Servicio nuevo" />
      ) : null}
      {catalog.data && services.length === 0 ? (
        <EmptyState
          icon={Scissors}
          title="Todavía no ofreces servicios"
          description={
            canEdit
              ? "Crea tu primer servicio con su precio y lo que dura. Con eso tu clienta ya puede agendar."
              : "Cuando el dueño o un administrador agregue servicios, aparecen aquí."
          }
          actionLabel={canEdit ? "Nuevo servicio" : undefined}
          onAction={canEdit ? onNew : undefined}
        />
      ) : null}
      {services.length > 0 ? (
        <DataTable
          dense
          table={table}
          isFetching={catalog.isFetching}
          onRowClick={(item) =>
            void navigate({
              to: "/s/$id/catalog/$productId",
              params: { id: store.id, productId: item.id },
              state: FROM_LIST as object,
            })
          }
        />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------- Nuevo servicio */

/** Lo que valen el nombre, el precio y la duración escritos; null si está bien. */
export function newServiceProblems(
  value: { name: string; price: string; duration: string },
  currency: string,
): Partial<Record<"name" | "price" | "duration", string>> {
  const problems: Partial<Record<"name" | "price" | "duration", string>> = {}
  if (!value.name.trim()) problems.name = "Escribe el nombre del servicio"
  const cents = readMoney(value.price, currency)
  if (cents === null) problems.price = "Escribe el precio, por ejemplo 45 o 45.50"
  const minutes = readMinutes(value.duration)
  if (minutes === null) problems.duration = "Escribe cuánto dura, por ejemplo 45 o 1 h 30"
  else if (minutes < 5 || minutes > 480 || minutes % 5 !== 0)
    problems.duration = "La duración va de 5 en 5 minutos, hasta 8 horas"
  return problems
}

/* ---------------------------------------------------------------------- la ficha */

export type Section = "service" | "photos" | "staff" | "places"

export const SECTION_TITLES: Record<Section, { title: string; description: string }> = {
  service: {
    title: "Cambiar el servicio",
    description:
      "Nombre, precio, duración y descripción. El precio y la duración nuevos valen para las citas que se agenden desde ahora.",
  },
  photos: {
    title: "Fotos del servicio",
    description: "La primera es la que ve tu clienta en la lista.",
  },
  staff: {
    title: "Cambiar quién atiende",
    description: "Tu clienta solo ve horas de quienes atienden este servicio.",
  },
  places: {
    title: "Dónde se atiende",
    description:
      "Con más de un lugar, tu clienta elige al agendar. A domicilio se le pide su dirección.",
  },
}

export function Card({
  title,
  onChange,
  changeLabel = "Cambiar",
  children,
}: {
  title: string
  onChange?: () => void
  /** «Completar» mientras la tarjeta está vacía; «Cambiar» después. */
  changeLabel?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className="elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {onChange ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`${changeLabel}: ${title}`}
            className="shrink-0 max-sm:min-h-11"
            onClick={onChange}
          >
            {changeLabel}
          </Button>
        ) : null}
      </div>
      <div className="text-sm">{children}</div>
    </section>
  )
}

export function ServicePage() {
  const { store } = useStoreContext()
  const { productId } = useParams({ strict: false }) as { productId: string }
  const canEdit = store.permissions.includes("settings")
  const services = useServices(store.id)
  const attendants = useAttendants(store.id, store.permissions.includes("team.view"))
  const media = useServiceMedia(store.id, productId)
  const [open, setOpen] = useState<Section | null>(null)
  const service = services.data?.find((s) => s.id === productId)
  const names = useMemo(
    () => new Map((attendants.data ?? []).map((m) => [m.userId, m.name])),
    [attendants.data],
  )
  const queryClient = useQueryClient()
  const sale = useMutation({
    mutationFn: (onSale: boolean) =>
      api(`/api/stores/${store.id}/services/${productId}`, { method: "PATCH", body: { onSale } }),
    onSuccess: async (_, onSale) => {
      await refreshService(queryClient, store.id)
      toast.success(onSale ? "Se vuelve a ofrecer" : "Ya no se vende: no se puede agendar")
    },
    onError: (error) => toast.error(error.message),
  })

  if (services.isPending)
    return (
      <SkeletonRegion className="flex flex-col gap-4">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-40 w-full" />
      </SkeletonRegion>
    )
  if (services.isError)
    return <ErrorState error={services.error} onRetry={() => void services.refetch()} />
  if (!service)
    return (
      <EmptyState
        icon={Scissors}
        title="Ese servicio ya no está en el catálogo"
        description="Puede que lo hayan quitado. Mira el catálogo para elegir otro."
      />
    )
  const stopped = service.status === "discontinued"
  const photos = media.data ?? []

  return (
    <>
      <CatalogCrumbs current={service.name} />
      <StoreHeader
        title={service.name}
        subtitle={`${money(service.listPriceCents, store.currency)} · ${durationText(service.durationMinutes)}`}
        secondary={
          canEdit
            ? {
                label: stopped ? "Volver a ofrecer" : "Ya no se vende",
                icon: <Ban aria-hidden />,
                onClick: () => sale.mutate(stopped),
                disabled: sale.isPending,
              }
            : undefined
        }
      />
      {stopped ? (
        <PageNotice tone="aviso" label="Ya no se vende">
          Este servicio no sale en tu vitrina ni se puede agendar. Las citas que ya tiene siguen
          igual.
        </PageNotice>
      ) : null}
      <div className="@container">
        <div className="grid gap-4 @2xl:grid-cols-2">
          <Card title="Servicio" onChange={canEdit ? () => setOpen("service") : undefined}>
            <dl className="flex flex-col gap-1.5">
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Nombre</dt>
                <dd className="font-semibold">{service.name}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Precio</dt>
                <dd className="font-semibold tabular-nums">
                  {money(service.listPriceCents, store.currency)}
                </dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted-foreground">Duración</dt>
                <dd className="font-semibold tabular-nums">
                  {durationText(service.durationMinutes)}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 pt-1">
                <dt className="text-muted-foreground">Descripción</dt>
                <dd className="whitespace-pre-line break-words">
                  {service.description || (
                    <span className="text-muted-foreground">Sin descripción.</span>
                  )}
                </dd>
              </div>
            </dl>
          </Card>
          <Card title="Fotos" onChange={canEdit ? () => setOpen("photos") : undefined}>
            {photos.length === 0 ? (
              <p className="text-muted-foreground">Sin fotos todavía.</p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Fotos del servicio">
                {photos.slice(0, 6).map((photo) => (
                  <li key={photo.id}>
                    <Photo storeId={store.id} photoId={photo.id} alt="" className="size-16" />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Quién atiende" onChange={canEdit ? () => setOpen("staff") : undefined}>
            <p className="font-medium">{staffText(service.staff, names)}</p>
          </Card>
          <Card title="Dónde se atiende" onChange={canEdit ? () => setOpen("places") : undefined}>
            <p className="font-medium">{placesText(service.places)}</p>
          </Card>
          <Card title="Así lo ve tu clienta">
            <ServicePreviewCard
              look={{
                name: service.name,
                price: money(service.listPriceCents, store.currency),
                duration: durationText(service.durationMinutes),
                description: service.description,
                photo: photos[0] ? (
                  <Photo
                    storeId={store.id}
                    photoId={photos[0].id}
                    alt=""
                    className="size-full object-cover"
                  />
                ) : null,
                storeName: store.name,
              }}
              note="Así se ve en tu vitrina, con lo guardado."
            />
          </Card>
        </div>
      </div>
      {open && open !== "photos" ? (
        <ServiceDrawer
          section={open}
          service={service}
          attendants={(attendants.data ?? []).filter((m) => m.attends)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === "photos" ? (
        <PhotosDrawer productId={productId} photos={photos} onClose={() => setOpen(null)} />
      ) : null}
    </>
  )
}

function refreshService(queryClient: ReturnType<typeof useQueryClient>, storeId: string) {
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: SERVICES_KEY(storeId) }),
    queryClient.invalidateQueries({ queryKey: CATALOG_KEY(storeId) }),
    queryClient.invalidateQueries({ queryKey: ["servicio-fotos", storeId] }),
  ])
}

export interface ServiceDrawerValue {
  name: string
  description: string
  price: string
  duration: string
  staff: string[]
  places: string[]
}

/**
 * Qué se guarda en cada cajón: solo viaja lo que esa tarjeta cambia. Con `onSave` no se guarda en
 * el servidor: devuelve lo escrito (el borrador de «Nuevo servicio» usa los mismos cajones).
 */
export function ServiceDrawer({
  section,
  service,
  attendants,
  onSave,
  onClose,
}: {
  section: Exclude<Section, "photos">
  service: Pick<
    ServiceRow,
    "name" | "description" | "listPriceCents" | "durationMinutes" | "staff" | "places"
  > & { id?: string }
  attendants: Attendant[]
  onSave?: (value: ServiceDrawerValue) => void
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const id = useId()
  const form = useAppForm({
    defaultValues: {
      name: service.name,
      description: service.description,
      price: service.listPriceCents ? moneyInput(service.listPriceCents, store.currency) : "",
      duration: service.durationMinutes ? durationText(service.durationMinutes) : "",
      staff: service.staff,
      places: service.places as string[],
    },
    onSubmit: async ({ value }) => {
      if (onSave) {
        onSave(value)
        onClose()
        return
      }
      const body =
        section === "service"
          ? {
              name: value.name.trim(),
              description: value.description.trim(),
              listPriceCents: readMoney(value.price, store.currency),
              durationMinutes: readMinutes(value.duration),
            }
          : section === "staff"
            ? { staff: value.staff }
            : { places: value.places }
      await api(`/api/stores/${store.id}/services/${service.id}`, { method: "PATCH", body })
      await refreshService(queryClient, store.id)
      toast.success("Guardado")
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { listPriceCents: "price", durationMinutes: "duration" },
  })
  const problems = (name: "name" | "price" | "duration") => ({
    onChange: ({ value }: { value: string }) => {
      const found = newServiceProblems(
        {
          name: name === "name" ? value : "ok",
          price: name === "price" ? value : "1",
          duration: name === "duration" ? value : "5",
        },
        store.currency,
      )
      return found[name]
    },
  })
  const { title, description } = SECTION_TITLES[section]
  return (
    <FormDrawer
      {...surface}
      open
      title={onSave && section === "service" ? "El servicio" : title}
      description={
        onSave && section === "service"
          ? "Nombre, precio, duración y descripción. Lo ve tu clienta al agendar."
          : description
      }
      submitLabel={onSave ? "Listo" : "Guardar"}
      onClose={onClose}
    >
      <div className="flex flex-col gap-5 max-sm:[&_input]:h-11">
        {section === "service" ? (
          <>
            <form.AppField name="name" validators={problems("name")}>
              {(field) => (
                <field.TextField label="Nombre del servicio" id={`${id}-name`} maxLength={120} />
              )}
            </form.AppField>
            <form.AppField name="description">
              {(field) => (
                <field.TextareaField
                  label="Descripción"
                  id={`${id}-description`}
                  maxLength={2000}
                  rows={5}
                  description="Lo que incluye, para quién es. Sofi lo usa para responder."
                />
              )}
            </form.AppField>
          </>
        ) : null}
        {section === "service" ? (
          <form.AppField name="price" validators={problems("price")}>
            {(field) => (
              <field.Control label="Precio" id={`${id}-price`}>
                {(control) => (
                  <MoneyInput
                    control={control}
                    currency={store.currency}
                    value={field.state.value}
                    onChange={field.handleChange}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
        ) : null}
        {section === "service" ? (
          <form.AppField name="duration" validators={problems("duration")}>
            {(field) => (
              <field.TextField
                label="Duración"
                id={`${id}-duration`}
                placeholder="45 min"
                description="De 5 en 5 minutos: 45, 1 h 30."
              />
            )}
          </form.AppField>
        ) : null}
        {section === "staff" ? (
          <form.AppField name="staff">
            {(field) => (
              <field.Group legend="Quién lo atiende">
                {() => (
                  <div className="flex flex-col gap-2">
                    <p className="text-sm text-muted-foreground">
                      Sin elegir a nadie, lo atiende todo el equipo que atiende.
                    </p>
                    {attendants.length === 0 ? (
                      <p className="text-sm">
                        Todavía nadie del equipo está marcado como que atiende.
                      </p>
                    ) : (
                      attendants.map((member) => {
                        const checked = field.state.value.includes(member.userId)
                        return (
                          <label
                            key={member.userId}
                            className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 sm:min-h-10"
                          >
                            <input
                              type="checkbox"
                              className="size-4 accent-primary"
                              checked={checked}
                              onChange={() =>
                                field.handleChange(
                                  checked
                                    ? field.state.value.filter((u) => u !== member.userId)
                                    : [...field.state.value, member.userId],
                                )
                              }
                            />
                            <span className="text-sm font-medium">{member.name}</span>
                          </label>
                        )
                      })
                    )}
                  </div>
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
        {section === "places" ? (
          <form.AppField name="places">
            {(field) => (
              <field.Group legend="Dónde se atiende">
                {() => (
                  <div className="flex flex-col gap-2">
                    {(Object.keys(PLACE_WORDS) as (keyof typeof PLACE_WORDS)[]).map((place) => {
                      const checked = field.state.value.includes(place)
                      return (
                        <label
                          key={place}
                          className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border px-3 sm:min-h-10"
                        >
                          <input
                            type="checkbox"
                            className="size-4 accent-primary"
                            checked={checked}
                            onChange={() =>
                              field.handleChange(
                                checked
                                  ? field.state.value.filter((p) => p !== place)
                                  : [...field.state.value, place],
                              )
                            }
                          />
                          <span className="text-sm font-medium">{PLACE_WORDS[place]}</span>
                        </label>
                      )
                    })}
                    <p className="text-sm text-muted-foreground">
                      El traslado no se suma a la cita: si lo necesitas, bloquea ese tiempo en la
                      Agenda.
                    </p>
                  </div>
                )}
              </field.Group>
            )}
          </form.AppField>
        ) : null}
      </div>
    </FormDrawer>
  )
}

/* ------------------------------------------------------------------------ fotos */

function useServiceMedia(storeId: string, productId: string) {
  return useQuery({
    queryKey: ["servicio-fotos", storeId, productId],
    queryFn: () =>
      api<{ photos: { id: string }[] }>(`/api/stores/${storeId}/products/${productId}/media`).then(
        (r) => r.photos,
      ),
    retry: false,
  })
}

function PhotosDrawer({
  productId,
  photos,
  onClose,
}: {
  productId: string
  photos: { id: string }[]
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  const form = useAppForm({ defaultValues: {}, onSubmit: async () => onClose() })
  const surface = useFormSurface(form)
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const file of files)
        await api(`/api/stores/${store.id}/products/${productId}/photos`, {
          method: "POST",
          raw: { type: file.type || "image/jpeg", data: file },
        })
    },
    onSettled: () => refreshService(queryClient, store.id),
    onError: (error) => toast.error(error.message),
  })
  const remove = useMutation({
    mutationFn: (photoId: string) =>
      api(`/api/stores/${store.id}/photos/${photoId}`, { method: "DELETE" }),
    onSettled: () => refreshService(queryClient, store.id),
    onError: (error) => toast.error(error.message),
  })
  return (
    <FormDrawer
      {...surface}
      open
      title={SECTION_TITLES.photos.title}
      description={SECTION_TITLES.photos.description}
      submitLabel="Listo"
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <input
          ref={input}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ""
            if (files.length > 0) upload.mutate(files)
          }}
        />
        <Button
          type="button"
          variant="outline"
          className={cn("self-start max-sm:min-h-11")}
          disabled={upload.isPending}
          onClick={() => input.current?.click()}
        >
          <Camera aria-hidden />
          {upload.isPending ? "Subiendo…" : "Agregar fotos"}
        </Button>
        {photos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Sin fotos todavía.</p>
        ) : (
          <ul className="grid grid-cols-3 gap-3" aria-label="Fotos del servicio">
            {photos.map((photo, index) => (
              <li key={photo.id} className="relative">
                <Photo
                  storeId={store.id}
                  photoId={photo.id}
                  alt=""
                  className="aspect-square w-full"
                />
                {index === 0 ? (
                  <Badge className="absolute bottom-1 left-1" variant="secondary">
                    Principal
                  </Badge>
                ) : null}
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  aria-label="Quitar esta foto"
                  className="absolute top-1 right-1 size-8 max-sm:size-11"
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(photo.id)}
                >
                  <X aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormDrawer>
  )
}
