import type { APIContext } from "astro"

/**
 * La sesión de la conversación privada en el navegador de la clienta. El prefijo `__Host-` obliga
 * al navegador a guardarla solo para el dominio de su tienda (sin `Domain`), por HTTPS y en «/».
 */
export const CHAT_COOKIE = "__Host-gestoria_chat"

/** `lax`: llega al volver desde WhatsApp, pero no con un formulario de otra web. */
export const CHAT_COOKIE_OPTIONS = {
  path: "/",
  httpOnly: true,
  secure: true,
  sameSite: "lax",
} as const

/** El secreto del enlace y el de la sesión: 32 bytes en base64url. */
export const CHAT_SECRET = /^[A-Za-z0-9_-]{43}$/

const LOCAL_HTTP_COOKIE = "gestoria_chat"

type Context = Pick<APIContext, "url" | "cookies">

/** En la demo local (HTTP) el navegador no guarda una cookie `__Host-`. */
function jar(context: Context, local: boolean) {
  const http = local && context.url.protocol === "http:"
  return {
    name: http ? LOCAL_HTTP_COOKIE : CHAT_COOKIE,
    options: http ? { ...CHAT_COOKIE_OPTIONS, secure: false } : CHAT_COOKIE_OPTIONS,
  }
}

/** La sesión de este navegador, si tiene una con forma de sesión. */
export function readSession(context: Context, local = false): string | null {
  const value = context.cookies.get(jar(context, local).name)?.value
  return value && CHAT_SECRET.test(value) ? value : null
}

export function saveSession(context: Context, session: string, maxAge: number, local = false) {
  const { name, options } = jar(context, local)
  context.cookies.set(name, session, { ...options, maxAge })
}

export function dropSession(context: Context, local = false) {
  const { name, options } = jar(context, local)
  context.cookies.delete(name, options)
}
