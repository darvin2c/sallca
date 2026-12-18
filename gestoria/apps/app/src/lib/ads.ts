/**
 * Anuncios: cómo está cada promoción en Meta, con palabras. Los números salen del servidor
 * (`promotionAdsView`), de lo último que Meta contó; aquí solo se dicen.
 */
export type AdNetwork = "facebook" | "instagram"
export type AdPostState = "draft" | "scheduled" | "sending" | "published" | "unknown" | "failed"
export type AdState = "draft" | "in_review" | "active" | "paused" | "rejected" | "ended" | "unknown"

export interface AdAvailability {
  connected: boolean
  facebookPublish: boolean
  instagramPublish: boolean
  ads: boolean
  adAccountId: string | null
  /** Lo que falta dar en Meta: «publicar en tu página», «usar tu cuenta de anuncios»… */
  missing: string[]
}

export interface PromotionAdRow {
  promotionId: string
  posts: { network: AdNetwork; state: AdPostState }[]
  /** Cuántas veces la vieron, según Meta; null si no se sabe. */
  viewed: number | null
  ad: {
    state: AdState
    budgetCents: number
    currency: string
    spendCents: number | null
    spendCurrency: string | null
    clicks: number | null
    /** Null para quien no ve Reportes. */
    soldCents: number | null
  } | null
}

export interface AdsView {
  availability: AdAvailability
  promotions: PromotionAdRow[]
}

export const NETWORK: Record<AdNetwork, string> = { facebook: "Facebook", instagram: "Instagram" }
export const POST_STATE: Record<AdPostState, string> = {
  draft: "Borrador",
  scheduled: "Programada",
  sending: "Enviando…",
  published: "Publicada",
  unknown: "En duda",
  failed: "No salió",
}
export const AD_STATE: Record<
  AdState,
  { label: string; tone: "success" | "warning" | "destructive" | "secondary" }
> = {
  draft: { label: "Borrador", tone: "secondary" },
  in_review: { label: "En revisión", tone: "warning" },
  active: { label: "Activo", tone: "success" },
  paused: { label: "Pausado", tone: "secondary" },
  rejected: { label: "Rechazado", tone: "destructive" },
  ended: { label: "Terminado", tone: "secondary" },
  unknown: { label: "En duda", tone: "warning" },
}

const count = new Intl.NumberFormat("es-PE")

/** Lo que pide una mirada va antes que lo que sigue su curso. */
const FIRST: readonly AdPostState[] = ["unknown", "failed", "sending", "scheduled", "draft"]

/**
 * Dónde está publicada: las redes en las que ya salió y, debajo, cuántas la vieron o la red que
 * todavía no salió. Null si no se publicó ni se preparó nada.
 */
export function publishedIn(
  row: Pick<PromotionAdRow, "posts" | "viewed">,
): { where: string; note: string | null } | null {
  const out = new Set(row.posts.filter((p) => p.state === "published").map((p) => p.network))
  const pending = FIRST.flatMap((state) =>
    row.posts.filter((p) => p.state === state && !out.has(p.network)),
  )[0]
  const pendingNote = pending
    ? `${NETWORK[pending.network]}: ${POST_STATE[pending.state].toLowerCase()}`
    : null
  if (out.size === 0)
    return pending
      ? { where: POST_STATE[pending.state], note: `En ${NETWORK[pending.network]}` }
      : null
  const where = (["facebook", "instagram"] as const)
    .filter((n) => out.has(n))
    .map((n) => NETWORK[n])
    .join(" e ")
  return {
    where,
    note: pendingNote ?? (row.viewed === null ? null : `La vieron ${count.format(row.viewed)}`),
  }
}

/** Lo que falta para publicar o anunciar, con su salida; null si no falta nada. */
export function adsNotice(
  can: AdAvailability,
): { title: string; detail: string; action: string } | null {
  if (!can.connected)
    return {
      title: "Conecta tu página para publicar y anunciar desde aquí.",
      detail: "Mientras tanto, copia el texto y descarga la imagen de cada promoción.",
      action: "Conectar en Integraciones",
    }
  if (can.missing.length === 0) return null
  if (can.missing.length === 3)
    return {
      title: "Falta el permiso de publicar y de anunciar.",
      detail: "Tu conexión de hoy solo es para mensajes.",
      action: "Dar permiso en Integraciones",
    }
  return {
    title: `Falta el permiso de ${can.missing.join(" y de ")}.`,
    detail: "Lo demás ya funciona.",
    action: "Dar permiso en Integraciones",
  }
}

/** «310 lo tocaron», «1 lo tocó». */
export const touchedText = (clicks: number) =>
  clicks === 1 ? "1 lo tocó" : `${count.format(clicks)} lo tocaron`
