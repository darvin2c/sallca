import type { APIRoute } from "astro"
import { readAvailability } from "../../../lib/cart-proxy"

export const prerender = false

/** Las horas libres de un servicio, siempre al momento: nunca de la caché de la página. */
export const GET: APIRoute = (context) => readAvailability(context, import.meta.env.DEV)
