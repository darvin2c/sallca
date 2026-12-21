import { Badge, cn } from "@shared/ui"
import { EmptyState, ErrorState, LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useParams } from "@tanstack/react-router"
import { ChevronLeft, ChevronRight, Target } from "lucide-react"
import type { ReactNode } from "react"
import { AD_STATE, type AdsView, adsNotice, publishedIn, touchedText } from "./lib/ads"
import { api } from "./lib/api"
import { daysWindow, flashWindow, type PromoState, promoSummary } from "./lib/promotions"
import { money } from "./lib/store"
import { Photo } from "./parts"
import { PromotionMeta } from "./promotion-meta"
import { StateBadge, usePromotions } from "./promotions"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Anuncios (Meta Ads; lienzo «gestorIA: el menú y las pantallas»): todas las promociones con dónde
 * se publicaron, su anuncio, lo que gastó y lo que vendió, sin abrirlas una por una. Abrir una lleva
 * a «Publicar y anunciar en Meta», la misma parte que está al final de su promoción. Solo para quien
 * puede anunciar (`settings`): el servidor lo exige igual.
 */

const ORDER: Record<PromoState, number> = { active: 0, scheduled: 1, ended: 2 }
const COLUMNS = "md:grid-cols-[3rem_2fr_1.7fr_1.2fr_1.3fr_1.3fr_1rem]"

function NotYours() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <>
      <StoreHeader title="Anuncios" />
      <EmptyState
        icon={Target}
        title="Anuncios es del Dueño y del Administrador"
        description="Publicar y anunciar una promoción usa la cuenta de Meta de la tienda."
        actionLabel="Ir a Promociones"
        onAction={() => void navigate({ to: "/s/$id/promotions", params: { id: store.id } })}
      />
    </>
  )
}

/** Un dato con su detalle debajo; en el celular, con el nombre de su columna delante. */
function Cell({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) {
  return (
    <span className="flex gap-2 text-sm md:flex-col md:gap-0">
      <span className="w-24 shrink-0 text-muted-foreground md:hidden">{label}</span>
      <span className="flex min-w-0 flex-col">
        <span>{children}</span>
        {note ? <span className="text-muted-foreground">{note}</span> : null}
      </span>
    </span>
  )
}

export function AdsPage() {
  const { store } = useStoreContext()
  if (!store.permissions.includes("settings")) return <NotYours />
  return <AdsList />
}

function AdsList() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const { list } = usePromotions()
  const ads = useQuery({
    queryKey: ["anuncios", store.id],
    queryFn: () => api<AdsView>(`/api/stores/${store.id}/meta/promotions`),
  })
  // Con la lista ya a la vista, un corte de red al actualizar no la borra.
  const failed = list.isError && !list.data ? list : ads.isError && !ads.data ? ads : null
  const adOf = new Map((ads.data?.promotions ?? []).map((row) => [row.promotionId, row]))
  // Una terminada que nunca se publicó ya no se puede anunciar: no ocupa la lista.
  const rows = (list.data ?? [])
    .filter((p) => {
      const row = adOf.get(p.id)
      return p.state !== "ended" || Boolean(row?.ad || row?.posts.length)
    })
    .sort((a, b) => ORDER[a.state] - ORDER[b.state])
  const notice = ads.data ? adsNotice(ads.data.availability) : null
  const none = <span className="text-muted-foreground">—</span>
  return (
    <>
      <StoreHeader title="Anuncios" />
      {failed ? (
        <ErrorState error={failed.error} onRetry={() => void failed.refetch()} />
      ) : list.isPending || ads.isPending ? (
        <LoadingState message="Cargando anuncios" />
      ) : (
        <>
          {notice ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-card px-4 py-2 text-sm">
              <p className="min-w-0 flex-1 basis-60">
                <strong className="font-semibold">{notice.title}</strong>{" "}
                <span className="text-muted-foreground">{notice.detail}</span>
              </p>
              <Link
                to="/s/$storeId/settings/integrations"
                params={{ storeId: store.id }}
                className="inline-flex min-h-11 items-center rounded-md font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:min-h-6"
              >
                {notice.action} ›
              </Link>
            </div>
          ) : null}
          {rows.length === 0 ? (
            <EmptyState
              icon={Target}
              title="Todavía no hay qué anunciar"
              description="Se anuncia una promoción: crea la primera y aparece aquí."
              actionLabel="Ir a Promociones"
              onAction={() => void navigate({ to: "/s/$id/promotions", params: { id: store.id } })}
            />
          ) : (
            <div className="overflow-hidden rounded-xl border bg-card">
              <div
                aria-hidden
                className={cn(
                  "hidden gap-4 border-b bg-muted/40 px-4 py-2 text-xs font-medium text-muted-foreground md:grid",
                  COLUMNS,
                )}
              >
                <span />
                <span>Promoción</span>
                <span>Publicada en</span>
                <span>Anuncio</span>
                <span>Gastó</span>
                <span>Vendió</span>
                <span />
              </div>
              <ul className="divide-y" aria-label="Promociones y sus anuncios">
                {rows.map((promo) => {
                  const row = adOf.get(promo.id)
                  const where = row ? publishedIn(row) : null
                  const ad = row?.ad ?? null
                  return (
                    <li key={promo.id}>
                      <Link
                        to="/s/$id/ads/$promotionId"
                        params={{ id: store.id, promotionId: promo.id }}
                        className={cn(
                          "grid gap-2 px-4 py-3 hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset md:items-center md:gap-4",
                          COLUMNS,
                        )}
                      >
                        <Photo
                          storeId={store.id}
                          photoId={promo.items[0]?.photoId ?? null}
                          alt=""
                          className="hidden size-12 rounded-md md:block"
                        />
                        <span className="flex min-w-0 flex-col">
                          <strong className="text-sm font-semibold">{promo.name}</strong>
                          <span className="text-sm text-muted-foreground">
                            {promoSummary(promo, store.currency)}
                            {promo.state === "scheduled"
                              ? " · Programada"
                              : promo.state === "ended"
                                ? " · Terminada"
                                : ""}
                          </span>
                        </span>
                        <Cell label="Publicada en" note={where?.note}>
                          {where?.where ?? (
                            <span className="text-muted-foreground">Sin publicar</span>
                          )}
                        </Cell>
                        <Cell label="Anuncio">
                          {ad ? (
                            <Badge variant={AD_STATE[ad.state].tone}>
                              {AD_STATE[ad.state].label}
                            </Badge>
                          ) : (
                            <span className="text-muted-foreground">Sin anuncio</span>
                          )}
                        </Cell>
                        {/* Sin anuncio no hay gasto ni venta que contar: en el celular, sobra. */}
                        <span className={ad ? "contents" : "hidden md:contents"}>
                          <Cell
                            label="Gastó"
                            note={ad ? `de ${money(ad.budgetCents, ad.currency)}` : null}
                          >
                            {!ad
                              ? none
                              : ad.spendCents === null
                                ? "Sin dato aún"
                                : money(ad.spendCents, ad.spendCurrency ?? ad.currency)}
                          </Cell>
                          <Cell
                            label="Vendió"
                            note={ad && ad.clicks !== null ? touchedText(ad.clicks) : null}
                          >
                            {!ad || ad.soldCents === null
                              ? none
                              : money(ad.soldCents, store.currency)}
                          </Cell>
                        </span>
                        <ChevronRight
                          aria-hidden
                          className="hidden size-4 text-muted-foreground md:block"
                        />
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
          {rows.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              Toca una para publicarla, crear su anuncio o ver su resultado. Lo gastado lo cobra
              Meta en tu cuenta de anuncios.
            </p>
          ) : null}
        </>
      )}
    </>
  )
}

/** Una promoción en Meta: publicarla, su anuncio y su balance, sin bajar por toda su ficha. */
export function AdPage() {
  const { store } = useStoreContext()
  if (!store.permissions.includes("settings")) return <NotYours />
  return <AdDetail />
}

function AdDetail() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const { promotionId } = useParams({ strict: false }) as { promotionId: string }
  const { list, clock } = usePromotions()
  const promo = list.data?.find((p) => p.id === promotionId)
  const now = clock()
  if (list.isPending) return <LoadingState message="Cargando el anuncio" />
  if (list.isError) return <ErrorState error={list.error} onRetry={() => void list.refetch()} />
  if (!promo)
    return (
      <>
        <StoreHeader title="Anuncios" />
        <EmptyState
          icon={Target}
          title="Esa promoción ya no está"
          actionLabel="Ver los anuncios"
          onAction={() => void navigate({ to: "/s/$id/ads", params: { id: store.id } })}
        />
      </>
    )
  const link =
    "inline-flex w-fit items-center gap-1 rounded-md text-sm text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 max-md:min-h-11"
  return (
    <>
      <StoreHeader
        title={promo.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StateBadge promo={promo} now={now} />
            <span>
              {promoSummary(promo, store.currency)} ·{" "}
              {promo.flash
                ? flashWindow(promo, store.timeZone, now)
                : daysWindow(promo, store.timeZone)}
            </span>
          </span>
        }
      />
      <div className="-mt-1 flex flex-wrap items-center justify-between gap-x-4">
        <Link to="/s/$id/ads" params={{ id: store.id }} data-back-link="" className={link}>
          <ChevronLeft aria-hidden className="size-4" />
          Anuncios
        </Link>
        <Link
          to="/s/$id/promotions"
          params={{ id: store.id }}
          search={{ id: promo.id }}
          className={link}
        >
          Ver la promoción
          <ChevronRight aria-hidden className="size-4" />
        </Link>
      </div>
      <PromotionMeta promotionId={promo.id} />
    </>
  )
}
