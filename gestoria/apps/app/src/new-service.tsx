import { Button, toast } from "@shared/ui"
import {
  FormDrawer,
  LoadingState,
  PageNotice,
  submitForm,
  useAppForm,
  useFormSubmitError,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate, useSearch } from "@tanstack/react-router"
import { Check, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { CATALOG_KEY, CatalogCrumbs, DRAFTS_KEY } from "./catalog"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { isImageFile, MAX_PHOTOS, preparePhoto } from "./lib/media"
import {
  durationText,
  placesText,
  readMinutes,
  SERVICES_KEY,
  type ServicePlace,
  staffText,
} from "./lib/services"
import { money, moneyInput, readMoney } from "./lib/store"
import { AddTile, PhotoFrame, PhotoGrid } from "./product/photo-parts"
import { ServicePreviewCard } from "./product/service-preview"
import {
  Card,
  newServiceProblems,
  SECTION_TITLES,
  type Section,
  ServiceDrawer,
  type ServiceDrawerValue,
} from "./services"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Nuevo servicio»: una página con tarjetas como la ficha del servicio (Servicio, Fotos, Quién
 * atiende, Dónde se atiende), cada una con «Completar» o «Cambiar» que abre su cajón (los mismos
 * de la ficha, `ServiceDrawer`), y «Así lo ve tu clienta» con lo escrito hasta ahora. Nunca hay un
 * formulario abierto en la página. «Crear servicio» lo crea de una vez y sube las fotos.
 *
 * El borrador vive en el servidor, como el de un producto (una carga de uno solo, `bulk-loads.ts`):
 * se sigue desde el Catálogo en cualquier equipo. Guarda el texto; las fotos se suben al crearlo.
 */

interface Draft {
  name: string
  price: string
  duration: string
  description: string
  staff: string[]
  places: string[]
}

const EMPTY: Draft = {
  name: "",
  price: "",
  duration: "",
  description: "",
  staff: [],
  places: ["local"],
}

interface Handle {
  loadId: string
  itemId: string
}

/** Lo que llega de un borrador guardado (`GET …/imports/:loadId`). */
interface SavedDraft {
  load: { state: string }
  items: {
    id: string
    name: string
    description: string
    listPriceCents: number | null
    draft?: { service?: { durationMinutes: number | null; staff: string[]; places: string[] } }
  }[]
}

interface Queued {
  key: string
  file: File
  url: string
}

export function NewServicePage() {
  const { store } = useStoreContext()
  const canCreate = store.permissions.includes("settings")
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const { draft: draftId } = useSearch({ strict: false }) as { draft?: string }
  const [saved, setSaved] = useState<"idle" | "saved" | "failed">("idle")
  const [opening, setOpening] = useState(Boolean(draftId))
  const [openFailed, setOpenFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const handle = useRef<Promise<Handle> | null>(null)
  const saving = useRef<Promise<unknown>>(Promise.resolve())
  const [photos, setPhotos] = useState<Queued[]>([])
  const [open, setOpen] = useState<Section | null>(null)
  const team = useQuery({
    queryKey: ["agenda-equipo", store.id],
    enabled: store.permissions.includes("team.view"),
    retry: false,
    queryFn: () =>
      api<{ members: { userId: string; name: string; attends: boolean }[] }>(
        `/api/stores/${store.id}/schedule`,
      ).then((r) => r.members.filter((m) => m.attends)),
  })
  const form = useAppForm({
    defaultValues: EMPTY,
    onSubmit: async ({ value }) => {
      const problems = newServiceProblems(value, store.currency)
      const first = Object.values(problems)[0]
      if (first) {
        setOpen("service")
        throw new Error(`Falta completar el servicio: ${first.toLowerCase()}.`)
      }
      // Lo que se esté guardando termina antes: el borrador se cierra con lo creado.
      await saving.current
      const opened = await handle.current?.catch(() => null)
      const created = await api<{ id: string }>(`/api/stores/${store.id}/services`, {
        method: "POST",
        body: {
          name: value.name.trim(),
          description: value.description.trim(),
          listPriceCents: readMoney(value.price, store.currency),
          durationMinutes: readMinutes(value.duration),
          staff: value.staff,
          places: value.places,
          ...(opened ? { draftId: opened.loadId } : {}),
        },
      })
      lastSaved.current = JSON.stringify(value)
      let failed = 0
      for (const photo of photos) {
        try {
          const blob = await preparePhoto(photo.file)
          await api(`/api/stores/${store.id}/products/${created.id}/photos`, {
            method: "POST",
            raw: { type: blob.type || "image/jpeg", data: blob },
          })
        } catch {
          failed += 1
        }
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: DRAFTS_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: SERVICES_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
      ])
      if (failed > 0) toast.error("El servicio se creó, pero no se subieron todas las fotos")
      else toast.success("Servicio creado")
      void navigate({
        to: "/s/$id/catalog/$productId",
        params: { id: store.id, productId: created.id },
      })
    },
  })
  const formError = useFormSubmitError(form)
  const creating = useStore(form.store, (state) => state.isSubmitting)
  const draft = useStore(form.store, (state) => state.values)
  const empty = !draft.name && !draft.price && !draft.duration && !draft.description
  // Seguir un borrador: se lee una vez, al abrir.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir con un borrador
  useEffect(() => {
    if (!draftId) return
    let left = false
    api<SavedDraft>(`/api/stores/${store.id}/imports/${draftId}`)
      .then(({ load, items }) => {
        if (left) return
        const item = items[0]
        if (load.state !== "open" || !item || items.length !== 1)
          throw new Error("El borrador ya no está abierto")
        const service = item.draft?.service
        handle.current = Promise.resolve({ loadId: draftId, itemId: item.id })
        const values: Draft = {
          name: item.name,
          price: moneyInput(item.listPriceCents, store.currency),
          duration: service?.durationMinutes ? String(service.durationMinutes) : "",
          description: item.description,
          staff: service?.staff ?? [],
          places: service?.places.length ? service.places : EMPTY.places,
        }
        lastSaved.current = JSON.stringify(values)
        form.reset(values)
        setOpening(false)
      })
      .catch(() => {
        if (left) return
        setOpenFailed(true)
        setOpening(false)
      })
    return () => {
      left = true
    }
  }, [])
  // Guardar solo, sin espera: los cambios llegan juntos, al cerrar un cajón. El borrador se abre con
  // lo primero que se escribe.
  const lastSaved = useRef("")
  // biome-ignore lint/correctness/useExhaustiveDependencies: `attempt` vuelve a guardar tras un fallo
  useEffect(() => {
    if (opening || openFailed || creating) return
    const snapshot = JSON.stringify(draft)
    if (snapshot === lastSaved.current || (empty && !handle.current)) return
    // De a uno y en orden: un guardado lento no pisa al siguiente.
    saving.current = saving.current.then(async () => {
      if (snapshot === lastSaved.current) return
      try {
        handle.current ??= api<Handle>(`/api/stores/${store.id}/product-drafts`, {
          method: "POST",
        }).catch((error) => {
          handle.current = null
          throw error
        })
        const { loadId, itemId } = await handle.current
        await api(`/api/stores/${store.id}/imports/${loadId}/products/${itemId}`, {
          method: "PATCH",
          body: {
            name: draft.name.trim(),
            description: draft.description.trim(),
            listPriceCents: readMoney(draft.price, store.currency),
            draft: {
              service: {
                durationMinutes: readMinutes(draft.duration),
                staff: draft.staff,
                places: draft.places,
              },
            },
          },
        })
        lastSaved.current = snapshot
        setSaved("saved")
        void queryClient.invalidateQueries({ queryKey: DRAFTS_KEY(store.id) })
      } catch {
        setSaved("failed")
      }
    })
  }, [draft, empty, opening, openFailed, creating, attempt, store.id, store.currency, queryClient])
  // Las copias locales se sueltan al salir de la página, no en cada cambio (siguen a la vista).
  const live = useRef<Queued[]>([])
  live.current = photos
  useEffect(
    () => () => {
      for (const p of live.current) URL.revokeObjectURL(p.url)
    },
    [],
  )

  const attendants = team.data ?? []
  const names = new Map(attendants.map((m) => [m.userId, m.name]))
  const cents = readMoney(draft.price, store.currency)
  const minutes = readMinutes(draft.duration)
  const set = (value: ServiceDrawerValue) => {
    for (const key of Object.keys(value) as (keyof ServiceDrawerValue)[])
      form.setFieldValue(key, value[key] as never)
  }
  const filled = draft.name.trim() !== ""
  const back = <CatalogCrumbs current="Nuevo servicio" />
  if (!canCreate)
    return (
      <>
        {back}
        <StoreHeader title="Nuevo servicio" />
        <PageNotice tone="aviso" label="Solo el Dueño y el Administrador">
          Crear servicios le toca al Dueño y al Administrador. Puedes ver el catálogo.
        </PageNotice>
      </>
    )
  if (openFailed)
    return (
      <>
        {back}
        <StoreHeader title="Nuevo servicio" />
        <PageNotice tone="alarma" label="No se abrió el borrador">
          Puede que ya se haya creado el servicio, que el borrador se haya borrado o que falte
          conexión. Búscalo en el Catálogo o empieza uno nuevo.
        </PageNotice>
        <div className="flex flex-wrap gap-2">
          <Button render={<Link to="/s/$id/catalog" params={{ id: store.id }} />}>
            Ver el Catálogo
          </Button>
          <Button
            variant="outline"
            render={<Link to="/s/$id/catalog/new" params={{ id: store.id }} search={{}} />}
          >
            Empezar uno nuevo
          </Button>
        </div>
      </>
    )
  if (opening)
    return (
      <>
        {back}
        <LoadingState message="Abriendo el borrador" />
      </>
    )
  return (
    <>
      {back}
      <StoreHeader
        title="Nuevo servicio"
        subtitle={
          <span role="status" className="inline-flex items-center gap-1.5">
            <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
              Borrador
            </span>
            {saved === "saved" ? <span>Borrador guardado</span> : null}
            {saved === "failed" ? (
              <>
                <span>No se pudo guardar el borrador</span>
                <Button
                  size="sm"
                  variant="link"
                  className="touch:min-h-11"
                  onClick={() => setAttempt((n) => n + 1)}
                >
                  Reintentar
                </Button>
              </>
            ) : null}
          </span>
        }
        primary={{
          label: creating ? "Creando…" : "Crear servicio",
          icon: <Check aria-hidden />,
          onClick: () => void submitForm(form),
          disabled: creating,
        }}
      />
      {formError ? (
        <PageNotice tone="alarma" label="No se creó">
          {formError}
        </PageNotice>
      ) : null}
      <div className="@container">
        <div className="grid items-start gap-4 @2xl:grid-cols-2">
          <Card
            title="Servicio"
            changeLabel={filled ? "Cambiar" : "Completar"}
            onChange={() => setOpen("service")}
          >
            {filled ? (
              <dl className="flex flex-col gap-1.5">
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Nombre</dt>
                  <dd className="font-semibold">{draft.name.trim()}</dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Precio</dt>
                  <dd className="font-semibold tabular-nums">
                    {cents != null ? money(cents, store.currency) : "Falta"}
                  </dd>
                </div>
                <div className="flex justify-between gap-3">
                  <dt className="text-muted-foreground">Duración</dt>
                  <dd className="font-semibold tabular-nums">
                    {minutes != null ? durationText(minutes) : "Falta"}
                  </dd>
                </div>
                <div className="flex flex-col gap-0.5 pt-1">
                  <dt className="text-muted-foreground">Descripción</dt>
                  <dd className="whitespace-pre-line break-words">
                    {draft.description.trim() || (
                      <span className="text-muted-foreground">Sin descripción.</span>
                    )}
                  </dd>
                </div>
              </dl>
            ) : (
              <p className="text-muted-foreground">Nombre, precio, duración y descripción.</p>
            )}
          </Card>
          <Card
            title="Fotos"
            changeLabel={photos.length > 0 ? "Cambiar" : "Completar"}
            onChange={() => setOpen("photos")}
          >
            {photos.length === 0 ? (
              <p className="text-muted-foreground">Sin fotos todavía.</p>
            ) : (
              <ul className="flex flex-wrap gap-2" aria-label="Fotos del servicio">
                {photos.slice(0, 6).map((photo) => (
                  <li key={photo.key}>
                    {/* biome-ignore lint/performance/noImgElement: copia local de la foto elegida */}
                    <img src={photo.url} alt="" className="size-16 rounded-lg object-cover" />
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card title="Quién atiende" changeLabel="Cambiar" onChange={() => setOpen("staff")}>
            <p className="font-medium">{staffText(draft.staff, names)}</p>
          </Card>
          <Card title="Dónde se atiende" changeLabel="Cambiar" onChange={() => setOpen("places")}>
            <p className="font-medium">{placesText(draft.places as ServicePlace[])}</p>
          </Card>
          <Card title="Así lo ve tu clienta">
            <ServicePreviewCard
              look={{
                name: draft.name,
                price: cents != null ? money(cents, store.currency) : "",
                duration: minutes != null ? durationText(minutes) : "",
                description: draft.description,
                photo: photos[0] ? (
                  // biome-ignore lint/performance/noImgElement: copia local de la foto elegida
                  <img src={photos[0].url} alt="" className="size-full object-cover" />
                ) : null,
                storeName: store.name,
              }}
              note="Con lo que hay escrito ahora. Aún es un borrador: no está en tu vitrina hasta que lo crees."
            />
          </Card>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        <Link to="/s/$id/catalog" params={{ id: store.id }} className="underline">
          Volver al Catálogo
        </Link>{" "}
        deja el borrador guardado ahí, para seguirlo desde cualquier equipo.
        {photos.length > 0 ? " Las fotos se suben al crear el servicio." : null}
      </p>
      {open && open !== "photos" ? (
        <ServiceDrawer
          section={open}
          service={{
            name: draft.name,
            description: draft.description,
            listPriceCents: cents ?? 0,
            durationMinutes: minutes ?? 0,
            staff: draft.staff,
            places: draft.places as ServicePlace[],
          }}
          attendants={attendants}
          onSave={set}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {open === "photos" ? (
        <QueuedPhotosDrawer photos={photos} onChange={setPhotos} onClose={() => setOpen(null)} />
      ) : null}
    </>
  )
}

/** Las fotos de un servicio que todavía no existe: se ven aquí y se suben al crearlo. */
function QueuedPhotosDrawer({
  photos,
  onChange,
  onClose,
}: {
  photos: Queued[]
  onChange: (next: Queued[]) => void
  onClose: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const form = useAppForm({ defaultValues: {}, onSubmit: async () => onClose() })
  const surface = useFormSurface(form)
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
            const files = [...(e.target.files ?? [])].filter(isImageFile)
            e.target.value = ""
            onChange([
              ...photos,
              ...files.slice(0, Math.max(0, MAX_PHOTOS - photos.length)).map((file) => ({
                key: crypto.randomUUID(),
                file,
                url: URL.createObjectURL(file),
              })),
            ])
          }}
        />
        <PhotoGrid aria-label="Fotos del servicio">
          {photos.map((photo, index) => (
            <div key={photo.key} className="flex flex-col gap-1">
              <PhotoFrame cover={index === 0}>
                {/* biome-ignore lint/performance/noImgElement: copia local de la foto elegida */}
                <img src={photo.url} alt="" className="size-full object-cover" />
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  aria-label="Quitar esta foto"
                  className="absolute top-1 right-1 size-7 max-sm:size-11"
                  onClick={() => onChange(photos.filter((p) => p.key !== photo.key))}
                >
                  <X aria-hidden />
                </Button>
              </PhotoFrame>
              <span className="h-5" aria-hidden />
            </div>
          ))}
          {photos.length < MAX_PHOTOS ? (
            <AddTile label="Agregar fotos" onClick={() => input.current?.click()} />
          ) : null}
        </PhotoGrid>
      </div>
    </FormDrawer>
  )
}
