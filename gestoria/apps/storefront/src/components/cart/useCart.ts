import type { AddressApi } from "@gestoria/app/address/field"
import { useCallback, useEffect, useRef, useState } from "react"
import { leaveArrival, onArrival, openArrival } from "../../lib/arrival"
import {
  addLine,
  type CartDelivery,
  type CartLineInput,
  type CartPreviewQuote,
  type CartView,
  countOf,
  linesOf,
  type PaymentOption,
  samePayment,
  totalOf,
} from "../../lib/cart"
import { type CartState, EVENTS, type PersonDetail } from "../../lib/events"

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

async function ask<T>(path: string, body?: unknown): Promise<T> {
  let response: Response
  let data: { error?: { code?: string; message?: string; fields?: Record<string, string> } }
  try {
    response = await fetch(
      path,
      body === undefined
        ? { cache: "no-store" }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    )
    data = await response.json()
  } catch {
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

/** Buscar su dirección: con el carrito, que es lo que pone el tope (`apps/api/src/places.ts`). */
export const cartPlaces: AddressApi = {
  search: (text) => ask("/api/cart/places", { text }),
  at: (input) => ask("/api/cart/places", input),
}

const available = (view: CartView | null) =>
  linesOf(view?.cart ?? null).filter(
    (l) =>
      view!.cart.lines.find((x) => x.variantId === l.variantId)?.problem?.code !== "unavailable",
  )

/**
 * El carrito de este navegador. Los cambios van uno detrás de otro, cada uno sobre la última
 * versión; si algo falla se vuelve a leer, así la pantalla muestra lo que de verdad quedó. Avisa a
 * la página lo que lleva (`cartState`).
 */
export function useCart(link: string) {
  const [view, setView] = useState<CartView | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const latest = useRef<CartView | null>(null)
  const lastProblem = useRef<Problem | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)

  const keep = useCallback((next: CartView | null) => {
    latest.current = next
    setView(next)
    setLoaded(true)
  }, [])

  const tell = useCallback(
    (how: PersonDetail["how"]) =>
      window.dispatchEvent(
        new CustomEvent<PersonDetail>(EVENTS.person, { detail: { store: link, how } }),
      ),
    [link],
  )

  const read = useCallback(async () => {
    const data = await ask<(CartView | { cart: null }) & { expired?: boolean }>("/api/cart")
    keep(data.cart ? (data as CartView) : null)
    if (data.expired) tell("expired")
  }, [keep, tell])

  const enqueue = useCallback(<T>(job: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(job)
    queue.current = next.catch(() => {})
    return next
  }, [])

  const refresh = useCallback(
    () =>
      enqueue(() =>
        read()
          .then(() => {
            setProblem((p) => (p?.code === LOST.code ? null : p))
          })
          .catch((error: Problem) => {
            lastProblem.current = error
            setProblem(error)
          }),
      ),
    [enqueue, read],
  )

  /** `true` si quedó hecho. Lo que no se pudo queda dicho y no se reintenta solo. */
  const change = useCallback(
    (label: string, job: () => Promise<void>) => {
      waiting.current += 1
      setBusy(label)
      lastProblem.current = null
      setProblem(null)
      return enqueue(async () => {
        try {
          await job()
          return true
        } catch (error) {
          await read().catch(() => {})
          lastProblem.current = error as Problem
          setProblem(error as Problem)
          return false
        } finally {
          waiting.current -= 1
          if (!waiting.current) setBusy(null)
        }
      })
    },
    [enqueue, read],
  )

  const put = useCallback(
    async (action: string, body: object) => {
      const current = latest.current
      if (!current) throw LOST
      keep(await ask<CartView>(`/api/cart/${action}`, { version: current.cart.version, ...body }))
    },
    [keep],
  )

  const add = useCallback(
    (line: CartLineInput) =>
      change("Agregando a tu pedido…", async () => {
        if (!latest.current) await read()
        if (!latest.current) {
          keep(await ask<CartView>("/api/cart", { lines: [line] }))
          return
        }
        // Si había un pedido por pagar que se puede dejar, primero vuelve a editar? No: el servidor
        // rechaza ORDER_OPEN para no anular un pedido sin permiso; se muestra el carrito.
        const send = () => put("lines", { lines: addLine(available(latest.current), line) })
        try {
          await send()
        } catch (error) {
          if ((error as Problem).code !== "CART_CHANGED") throw error
          await read()
          await send()
        }
      }),
    [change, keep, put, read],
  )

  const edit = useCallback(
    (next: (lines: CartLineInput[]) => CartLineInput[]) =>
      change("Guardando tu pedido…", () =>
        put("lines", { lines: next(available(latest.current)) }),
      ),
    [change, put],
  )

  const saveDelivery = useCallback(
    (delivery: CartDelivery) => change("Calculando el total…", () => put("delivery", delivery)),
    [change, put],
  )

  const order = useCallback(
    (review: CartView, payment: PaymentOption, paysWithCents: number | null) => {
      const seen = review.cart
      return change("Confirmando tu pedido…", async () => {
        if (!seen.quote || !samePayment(review, latest.current))
          throw {
            code: "CART_CHANGED",
            message: "Cambió tu pedido. Revisa el total.",
            fields: {},
          } satisfies Problem
        await put("orders", {
          paymentMethodId: payment.id,
          paysWithCents,
          seenTotalCents: seen.quote.totalCents,
          seenAdvanceCents:
            payment.collection === "on_delivery" ? seen.quote.onDeliveryAdvanceCents : null,
        })
      })
    },
    [change, put],
  )

  const abandon = useCallback(
    (orderId: string) =>
      change("Liberando el pedido…", async () => {
        keep(await ask<CartView>("/api/cart/abandon", { orderId }))
      }),
    [change, keep],
  )

  const quoteDelivery = useCallback(
    async (choice: {
      deliveryMethodId: string
      zone: string | null
      district: string | null
    }): Promise<CartPreviewQuote | null> => {
      if (!latest.current) return null
      try {
        const res = await ask<{ quote: CartPreviewQuote | null }>("/api/cart/quote", choice)
        return res.quote
      } catch {
        return null
      }
    },
    [],
  )

  // Va en la misma fila que los cambios: si su primer toque es «Comprar ahora», primero se sabe de
  // quién es la compra y después se agrega ahí.
  useEffect(() => {
    let stop = () => {}
    const open = (token: string) =>
      enqueue(async () => {
        const result = await openArrival(token)
        if (result === "unavailable") {
          tell("offline")
          return false
        }
        await read().catch(() => {})
        // Volvió a tocar un botón que ya usó aquí: la sesión sigue y no hay nada que decirle.
        if (result === "open") tell("open")
        else if (!latest.current?.cart.person) tell("expired")
        return true
      })
    stop = onArrival(open)
    return () => stop()
  }, [enqueue, read, tell])

  const leave = useCallback(
    () =>
      enqueue(async () => {
        if (!(await leaveArrival())) return false
        await read().catch(() => {})
        tell("left")
        return true
      }),
    [enqueue, read, tell],
  )

  useEffect(() => {
    void refresh()
    const back = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    window.addEventListener("pageshow", back)
    document.addEventListener("visibilitychange", back)
    return () => {
      window.removeEventListener("pageshow", back)
      document.removeEventListener("visibilitychange", back)
    }
  }, [refresh])

  const count = countOf(view?.cart ?? null)
  const totalCents = totalOf(view?.cart ?? null)
  useEffect(() => {
    if (!loaded) return
    const tell = () =>
      window.dispatchEvent(
        new CustomEvent<CartState>(EVENTS.cartState, {
          detail: { store: link, count, totalCents },
        }),
      )
    const ready = (event: Event) => {
      if ((event as CustomEvent<{ store?: string }>).detail?.store === link) tell()
    }
    window.addEventListener(EVENTS.ready, ready)
    tell()
    return () => window.removeEventListener(EVENTS.ready, ready)
  }, [link, loaded, count, totalCents])

  return {
    view,
    loaded,
    busy,
    problem,
    lastProblem,
    leave,
    clearProblem: useCallback(() => {
      lastProblem.current = null
      setProblem(null)
    }, []),
    latest,
    refresh,
    add,
    edit,
    saveDelivery,
    quoteDelivery,
    order,
    abandon,
  }
}

export type CartStore = ReturnType<typeof useCart>
