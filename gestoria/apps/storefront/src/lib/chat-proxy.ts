/**
 * El chat con Sofi pasa por el mismo dominio de la tienda: la clave del carrito o la sesión del
 * chat privado quedan en sus cookies y solo este servidor las manda a la API
 * (`apps/api/src/storefront-messages.ts`).
 */
import type { APIContext } from "astro"
import { type CartKey, cartKeyOf, readHeldCart, save } from "./cart-proxy"
import { API_ORIGIN, withVisitor } from "./origin"
import { CHAT_SECRET, dropSession, readSession, saveSession } from "./private-chat"
import { storeOf } from "./store"

/** Con 1000 caracteres alcanza de sobra. */
const MAX_BODY = 8_000

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: HEADERS })
const failed = (status: number, code: string, message: string) =>
  reply(status, { error: { code, message } })
const noStore = () => failed(404, "NOT_FOUND", "No encontramos esa tienda.")
const unavailable = () =>
  failed(503, "UNAVAILABLE", "No pudimos hablar con la tienda. Vuelve a intentarlo.")

type Context = Pick<APIContext, "request" | "url" | "cookies">

async function call(send: typeof fetch, path: string, key: string, body?: string) {
  const response = await send(new URL(path, API_ORIGIN), {
    method: body === undefined ? "GET" : "POST",
    headers: {
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    ...(body === undefined ? {} : { body }),
    // Workers no admite «error»: un desvío llega como respuesta que no es buena.
    redirect: "manual",
  })
  const data = (await response.json()) as {
    key?: string
    cart?: { id: string }
    error?: { code?: string }
  }
  return { response, data }
}

/** Solo desde las páginas de esta misma tienda; devuelve el cuerpo o por qué no. */
async function bodyOf(context: Context): Promise<string | Response> {
  if (context.request.headers.get("origin") !== context.url.origin)
    return failed(403, "FORBIDDEN", "Escribe desde la web de la tienda.")
  if (!context.request.headers.get("content-type")?.startsWith("application/json"))
    return failed(415, "VALIDATION_ERROR", "El mensaje no se pudo leer")
  const body = await context.request.text()
  if (body.length > MAX_BODY)
    return failed(413, "VALIDATION_ERROR", "El mensaje es demasiado grande")
  return body
}

/** Lo hablado desde este navegador sin cuenta. Sin carrito todavía, nada. */
export async function readWebChat(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const empty = () => reply(200, { status: "ready", whatsapp: false, messages: [] })
  const held = readHeldCart(context, local)
  if (!held) return empty()
  try {
    const { response, data } = await call(
      send,
      `/public/stores/${link}/carts/${held.id}/messages`,
      held.key,
    )
    // El carrito ya no existe: lo olvida quien lo lee (`cart-proxy.ts`) o el próximo envío.
    if (response.status === 404 && data.error?.code === "NOT_FOUND") return empty()
    return reply(response.status, data)
  } catch {
    return unavailable()
  }
}

/**
 * Un mensaje (`messages`) o «Seguir por WhatsApp» (`whatsapp`) con el carrito de este navegador; si
 * no tiene o ya no existe, abre uno.
 */
export async function writeWebChat(
  context: Context,
  action: "messages" | "whatsapp",
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const body = await bodyOf(context)
  if (typeof body !== "string") return body
  // Quien llegó desde su WhatsApp abre su chat tal cual, sin mensaje escrito.
  const session = action === "whatsapp" ? readSession(context, local) : null
  if (session)
    try {
      const { response, data } = await call(
        send,
        `/public/stores/${link}/chat/whatsapp`,
        session,
        "{}",
      )
      if (response.status !== 401) return reply(response.status, data)
      dropSession(context, local)
    } catch {
      return unavailable()
    }
  const post = (cart: CartKey) =>
    call(send, `/public/stores/${link}/carts/${cart.id}/${action}`, cart.key, body)
  try {
    let held = readHeldCart(context, local)
    let sent = held ? await post(held) : null
    if (!sent || (sent.response.status === 404 && sent.data.error?.code === "NOT_FOUND")) {
      const opened = await call(send, `/public/stores/${link}/carts`, "", "{}")
      if (!opened.response.ok) return reply(opened.response.status, opened.data)
      held = cartKeyOf(`${opened.data.cart?.id}.${opened.data.key}`)
      if (!held) return unavailable()
      // Antes de enviar: si el envío se corta, el reintento usa el mismo carrito.
      save(context, held, local)
      sent = await post(held)
    } else if (sent.response.ok) save(context, held!, local)
    return reply(sent.response.status, sent.data)
  } catch {
    return unavailable()
  }
}

/** Un mensaje en la conversación privada de este navegador. */
export async function writePrivateChat(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const body = await bodyOf(context)
  if (typeof body !== "string") return body
  const ended = () => failed(401, "CHAT_SESSION_ENDED", "Tu acceso a la conversación terminó.")
  const session = readSession(context, local)
  if (!session) return ended()
  try {
    const { response, data } = await call(
      send,
      `/public/stores/${link}/chat/messages`,
      session,
      body,
    )
    if (response.status === 401) dropSession(context, local)
    return reply(response.status, data)
  } catch {
    return unavailable()
  }
}

/**
 * La conversación privada de este navegador, para el panel de Sofi en la tienda: la misma de
 * WhatsApp si canjeó el enlace personal. Sin sesión, `{ private: false }`: el panel conversa como web.
 */
export async function readPrivateChat(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const none = () => reply(200, { private: false })
  const session = readSession(context, local)
  if (!session) return none()
  try {
    const { response, data } = await call(send, `/public/stores/${link}/chat/history`, session)
    if (response.status === 401) {
      dropSession(context, local)
      return reply(200, { private: false, expired: true })
    }
    return response.ok ? reply(200, { private: true, ...data }) : reply(response.status, data)
  } catch {
    return unavailable()
  }
}

/**
 * Canjea el enlace de «Ver en la tienda» con el primer toque de la clienta en la página (abrirla o
 * previsualizarla no lo gasta). Lo que este navegador ya llevaba elegido viaja con él: queda en la
 * misma compra.
 */
export async function openPersonalLink(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const body = await bodyOf(context)
  if (typeof body !== "string") return body
  const spent = () => failed(410, "CHAT_LINK_SPENT", "Este enlace ya se usó o venció.")
  let token: unknown
  try {
    token = (JSON.parse(body) as { token?: unknown } | null)?.token
  } catch {
    return spent()
  }
  if (typeof token !== "string" || !CHAT_SECRET.test(token)) return spent()
  try {
    const { response, data } = await call(
      send,
      `/public/stores/${link}/chat/sessions`,
      "",
      JSON.stringify({ token, cart: readHeldCart(context, local) }),
    )
    if (!response.ok) return reply(response.status, data)
    const { session, maxAgeSeconds } = data as { session?: string; maxAgeSeconds?: number }
    if (!session || !CHAT_SECRET.test(session) || !maxAgeSeconds) return unavailable()
    saveSession(context, session, maxAgeSeconds, local)
    return reply(200, { open: true })
  } catch {
    return unavailable()
  }
}

/**
 * «No soy yo»: la sesión termina también en el servidor y lo que este navegador había sumado vuelve
 * a su carrito. Si no se pudo hablar con la tienda, sigue abierta para volver a intentarlo.
 */
export async function leavePersonalLink(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return noStore()
  const body = await bodyOf(context)
  if (typeof body !== "string") return body
  const session = readSession(context, local)
  if (session)
    try {
      const { response, data } = await call(
        send,
        `/public/stores/${link}/chat/leave`,
        session,
        JSON.stringify({ cart: readHeldCart(context, local) }),
      )
      if (!response.ok) return reply(response.status, data)
    } catch {
      return unavailable()
    }
  dropSession(context, local)
  return reply(200, { open: false })
}
