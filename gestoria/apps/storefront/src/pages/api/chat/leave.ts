import type { APIRoute } from "astro"
import { leavePersonalLink } from "../../../lib/chat-proxy"

export const prerender = false

export const POST: APIRoute = (context) => leavePersonalLink(context, import.meta.env.DEV)
