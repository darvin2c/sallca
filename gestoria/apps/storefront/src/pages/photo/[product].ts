import { coverPhoto, type Showcase } from "@gestoria/app/storefront/lib"
import type { APIRoute } from "astro"
import { load } from "../../lib/api"
import { API_ORIGIN, withVisitor } from "../../lib/origin"
import { storeOf } from "../../lib/store"

/**
 * El enlace compartido usa la portada. El pedido pide la foto de su color.
 * Ambas direcciones llevan al enlace firmado de ahora.
 */
export const GET: APIRoute = async ({ params, url, redirect, request }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const slug = params.product ?? ""
  if (!link || !/^[a-z0-9-]{1,80}$/.test(slug)) return new Response(null, { status: 404 })
  const result = await load<Showcase["media"]>(
    API_ORIGIN,
    `/storefront/${link}/${slug}/media`,
    withVisitor(fetch, request),
  )
  if (result.status !== "ok")
    return new Response(null, { status: result.status === "missing" ? 404 : 503 })
  const color = url.searchParams.get("color")
  const photo = coverPhoto(result.data, color)
  if (!photo) return new Response(null, { status: 404 })
  return redirect(color ? photo.thumbnail : photo.storefront, 302)
}
