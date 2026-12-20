import type { APIRoute } from "astro"
import { openPersonalLink } from "../../../lib/chat-proxy"

export const prerender = false

export const POST: APIRoute = (context) => openPersonalLink(context, import.meta.env.DEV)
