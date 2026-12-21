import type { APIRoute } from "astro"
import { bookAppointment } from "../../../lib/cart-proxy"

export const prerender = false

export const POST: APIRoute = (context) => bookAppointment(context, import.meta.env.DEV)
