import { Button, toast } from "@shared/ui"
import { PageNotice, submitForm, useAppForm, useFormSubmitError } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { Check, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { CATALOG_KEY, CatalogCrumbs } from "./catalog"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { isImageFile, MAX_PHOTOS, preparePhoto } from "./lib/media"
import { PLACE_WORDS, readMinutes, SERVICES_KEY } from "./lib/services"
import { readMoney } from "./lib/store"
import { Card } from "./new-product"
import { AddTile, PhotoFrame, PhotoGrid } from "./product/photo-parts"
import { newServiceProblems } from "./services"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Nuevo servicio»: la misma página que «Nuevo producto» (`catalog/new`, con su «Borrador»), con lo
 * de un servicio: nombre, precio, duración, quién atiende, dónde, descripción y fotos. «Crear
 * servicio» lo crea de una vez y sube las fotos.
 *
 * El borrador del producto vive en el servidor (una carga de un solo producto, `bulk-loads.ts`) y
 * no sabe de duración ni de quién atiende; el de un servicio se guarda en este navegador (el texto,
 * no las fotos) hasta que se cree.
 */

interface Draft {
  name: string
  price: string
  duration: string
  description: string
  staff: string[]
}

const EMPTY: Draft = { name: "", price: "", duration: "", description: "", staff: [] }
const draftKey = (storeId: string) => `servicio-borrador:${storeId}`

function readDraft(storeId: string): Draft {
  try {
    const raw = window.localStorage.getItem(draftKey(storeId))
    return raw ? { ...EMPTY, ...(JSON.parse(raw) as Partial<Draft>) } : EMPTY
  } catch {
    return EMPTY
  }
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
  const [saved, setSaved] = useState(false)
  const [photos, setPhotos] = useState<Queued[]>([])
  const input = useRef<HTMLInputElement>(null)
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
    defaultValues: readDraft(store.id),
    onSubmit: async ({ value }) => {
      const created = await api<{ id: string }>(`/api/stores/${store.id}/services`, {
        method: "POST",
        body: {
          name: value.name.trim(),
          description: value.description.trim(),
          listPriceCents: readMoney(value.price, store.currency),
          durationMinutes: readMinutes(value.duration),
          staff: value.staff,
        },
      })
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
      window.localStorage.removeItem(draftKey(store.id))
      await Promise.all([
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
  const check = (key: "name" | "price" | "duration") => ({
    onChange: ({ fieldApi }: { fieldApi: { form: { state: { values: never } } } }) =>
      newServiceProblems(fieldApi.form.state.values, store.currency)[key],
  })
  useEffect(() => {
    const id = window.setTimeout(() => {
      try {
        if (empty && draft.staff.length === 0) window.localStorage.removeItem(draftKey(store.id))
        else window.localStorage.setItem(draftKey(store.id), JSON.stringify(draft))
        setSaved(!empty)
      } catch {
        setSaved(false)
      }
    }, 600)
    return () => window.clearTimeout(id)
  }, [draft, empty, store.id])
  // Las copias locales se sueltan al salir de la página, no en cada cambio (siguen a la vista).
  const live = useRef<Queued[]>([])
  live.current = photos
  useEffect(
    () => () => {
      for (const p of live.current) URL.revokeObjectURL(p.url)
    },
    [],
  )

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
            {saved ? <span>Borrador guardado</span> : null}
          </span>
        }
        primary={{
          label: "Crear servicio",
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
        <div className="grid items-start gap-4 @3xl:grid-cols-2">
          <div className="flex flex-col gap-4">
            <Card title="Servicio">
              <form.AppField name="name" validators={check("name") as never}>
                {(field) => (
                  <field.TextField
                    label="Nombre del servicio"
                    id="servicio-nombre"
                    maxLength={120}
                    placeholder="Corte y brushing"
                  />
                )}
              </form.AppField>
              <div className="grid gap-4 sm:grid-cols-2">
                <form.AppField name="price" validators={check("price") as never}>
                  {(field) => (
                    <field.Control label="Precio" id="servicio-precio">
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
                <form.AppField name="duration" validators={check("duration") as never}>
                  {(field) => (
                    <field.TextField
                      label="Duración"
                      id="servicio-duracion"
                      placeholder="45 min"
                      description="De 5 en 5 minutos: 45, 1 h 30."
                    />
                  )}
                </form.AppField>
              </div>
              <form.AppField name="description">
                {(field) => (
                  <field.TextareaField
                    label="Descripción"
                    id="servicio-descripcion"
                    maxLength={2000}
                    rows={4}
                    description="Lo que incluye, para quién es. Sofi lo usa para responder."
                  />
                )}
              </form.AppField>
            </Card>
            <Card title="Fotos">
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
                  setPhotos((now) => [
                    ...now,
                    ...files.slice(0, Math.max(0, MAX_PHOTOS - now.length)).map((file) => ({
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
                        className="absolute top-1 right-1 size-7"
                        onClick={() => setPhotos((now) => now.filter((p) => p.key !== photo.key))}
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
            </Card>
          </div>
          <div className="flex flex-col gap-4">
            <Card title="Quién atiende">
              {team.data && team.data.length > 0 ? (
                <form.AppField name="staff">
                  {(field) => (
                    <field.Group legend="Quién lo atiende">
                      {() => (
                        <div className="flex flex-col gap-2">
                          <p className="text-sm text-muted-foreground">
                            Sin elegir a nadie, lo atiende todo el equipo que atiende.
                          </p>
                          {(team.data ?? []).map((member) => {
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
                          })}
                        </div>
                      )}
                    </field.Group>
                  )}
                </form.AppField>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Lo atiende todo el equipo que atiende.
                </p>
              )}
            </Card>
            <Card title="Dónde se atiende">
              <p className="text-sm font-medium">{PLACE_WORDS.local}</p>
              <p className="text-sm text-muted-foreground">
                Es un dato del servicio: las citas se agendan en el local.
              </p>
            </Card>
            <p className="text-sm text-muted-foreground">
              <Link to="/s/$id/catalog" params={{ id: store.id }} className="underline">
                Volver al Catálogo
              </Link>{" "}
              deja el borrador guardado en este navegador.
            </p>
          </div>
        </div>
      </div>
    </>
  )
}
