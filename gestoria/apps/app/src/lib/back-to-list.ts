import type { AnyRouter } from "@tanstack/react-router"
import type { MouseEvent } from "react"

/**
 * Lo que una lista (Clientes, Catálogo) deja al abrir algo suyo: volver es un paso atrás, y la lista
 * queda donde la dejaste (`useKeepPlace`, en `order/drawer.tsx`, repone el lugar de cada paso). Pedidos usa la suya
 * (`fromOrdersList`), que también cuenta.
 */
export const FROM_LIST = { fromList: true }

export const cameFromList = (state: unknown) => {
  const s = state as { fromList?: unknown; fromOrdersList?: unknown } | undefined
  return s?.fromList === true || s?.fromOrdersList === true
}

/** El clic de «volver a la lista»: si se vino de ella, un paso atrás; si no (se entró directo), el enlace. */
export function backToList(router: AnyRouter) {
  return (event: MouseEvent) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    if (!cameFromList(router.state.location.state)) return
    event.preventDefault()
    router.history.back()
  }
}
