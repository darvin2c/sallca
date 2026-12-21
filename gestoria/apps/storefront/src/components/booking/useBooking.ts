import type { Availability } from "@gestoria/app/booking"
import { useCallback, useEffect, useState } from "react"
import { leaveArrival, onArrival, openArrival } from "../../lib/arrival"
import { EVENTS, type PersonDetail } from "../../lib/events"

export interface Person {
  name: string | null
  phone: string | null
}

/**
 * De quién es la reserva: quien llegó desde su chat de WhatsApp ya está reconocida («Compras como
 * …»); sin ese enlace, nadie (se piden nombre y celular). Es el mismo acceso que usa el carrito de
 * una tienda de productos (`useCart`): canjea el enlace con el primer toque, avisa a Sofi de quién
 * es la compra y deja salir con «No soy yo».
 */
export function usePerson(link: string) {
  const [person, setPerson] = useState<Person | null>(null)
  const [loaded, setLoaded] = useState(false)

  const tell = useCallback(
    (how: PersonDetail["how"]) =>
      window.dispatchEvent(
        new CustomEvent<PersonDetail>(EVENTS.person, { detail: { store: link, how } }),
      ),
    [link],
  )

  const read = useCallback(async () => {
    try {
      const response = await fetch("/api/cart", { cache: "no-store" })
      const data = (await response.json()) as {
        cart: { person: Person | null } | null
        expired?: boolean
      }
      setPerson(data.cart?.person ?? null)
      if (data.expired) tell("expired")
      return data
    } catch {
      return null
    } finally {
      setLoaded(true)
    }
  }, [tell])

  useEffect(() => {
    const open = async (token: string) => {
      const result = await openArrival(token)
      if (result === "unavailable") {
        tell("offline")
        return false
      }
      const data = await read()
      if (result === "open") tell("open")
      else if (!data?.cart?.person) tell("expired")
      return true
    }
    return onArrival(open)
  }, [read, tell])

  useEffect(() => {
    void read()
    const back = () => {
      if (document.visibilityState === "visible") void read()
    }
    window.addEventListener("pageshow", back)
    document.addEventListener("visibilitychange", back)
    return () => {
      window.removeEventListener("pageshow", back)
      document.removeEventListener("visibilitychange", back)
    }
  }, [read])

  /** «No soy yo»: el enlace lo abrió otra persona; la sesión termina y se piden sus datos. */
  const leave = useCallback(async () => {
    if (!(await leaveArrival())) return false
    await read()
    tell("left")
    return true
  }, [read, tell])

  return { person, loaded, leave }
}

export interface Problem {
  code: string
  message: string
  fields: Record<string, string>
}

const LOST: Problem = {
  code: "UNAVAILABLE",
  message: "No pudimos hablar con la tienda. Revisa tu conexión y vuelve a intentarlo.",
  fields: {},
}

/** Una llamada a las rutas de la vitrina: lo que sale mal llega como `Problem`, nunca como excepción suelta. */
export async function ask<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  let data: { error?: { code?: string; message?: string; fields?: Record<string, string> } }
  try {
    response = await fetch(
      path,
      body === undefined
        ? { cache: "no-store", signal }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal,
          },
    )
    data = await response.json()
  } catch (error) {
    if ((error as { name?: string }).name === "AbortError") throw error
    throw LOST
  }
  if (!response.ok)
    throw {
      code: data.error?.code ?? LOST.code,
      message: data.error?.message ?? LOST.message,
      fields: data.error?.fields ?? {},
    } satisfies Problem
  return data as T
}

export const isProblem = (error: unknown): error is Problem =>
  typeof error === "object" && error !== null && "code" in error && "message" in error

/** Las horas libres de un servicio entre dos días, siempre al momento. */
export const loadAvailability = (
  query: { productId: string; from: string; to: string; staff: string | null },
  signal: AbortSignal,
) => {
  const params = new URLSearchParams({ productId: query.productId, from: query.from, to: query.to })
  if (query.staff) params.set("staff", query.staff)
  return ask<Availability>(`/api/booking/availability?${params}`, undefined, signal)
}
