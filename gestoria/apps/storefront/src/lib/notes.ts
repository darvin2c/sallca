/**
 * Lo que una página le deja dicho a la siguiente en este navegador: «Agregué Zapatilla urbana negra,
 * talla 38, a tu pedido». Es un aviso para quien compra, no un mensaje de la conversación.
 */
const key = (link: string) => `gestoria-note:${link}`

export function leaveNote(link: string, text: string) {
  try {
    sessionStorage.setItem(key(link), text)
  } catch {
    // Sin almacenamiento, lo agregado se ve igual en «Volver al pedido».
  }
}

/** Se lee una sola vez. */
export function takeNote(link: string): string | null {
  try {
    const text = sessionStorage.getItem(key(link))
    sessionStorage.removeItem(key(link))
    return text
  } catch {
    return null
  }
}

/**
 * La lista de la que vino (la portada con sus filtros o una promoción), para volver ahí después de
 * agregar; sin ella, la portada.
 */
export function listPath(referrer: string, origin: string): string {
  try {
    const from = new URL(referrer)
    from.searchParams.delete("cart")
    if (from.origin === origin && (from.pathname === "/" || from.pathname.startsWith("/promo/")))
      return `${from.pathname}${from.search}`
  } catch {
    // Sin página anterior.
  }
  return "/"
}
