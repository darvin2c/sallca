/**
 * Llegar desde WhatsApp: el botón «Ver en la tienda» trae la clave tras «#». Se quita de la dirección
 * al cargar (no queda en el historial ni en un enlace copiado) y se canjea con el primer toque.
 */
const TOKEN = /^#([A-Za-z0-9_-]{43})$/

export type Arrival = "open" | "spent" | "unavailable"

/** Llama `open` una vez, con el primer toque o la primera tecla. Devuelve cómo dejar de esperar. */
export function onArrival(open: (token: string) => void): () => void {
  const token = TOKEN.exec(window.location.hash)?.[1]
  if (!token) return () => {}
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}`,
  )
  const stop = () => {
    window.removeEventListener("pointerdown", touched, true)
    window.removeEventListener("keydown", touched, true)
  }
  const touched = (event: Event) => {
    if (!event.isTrusted) return
    stop()
    open(token)
  }
  window.addEventListener("pointerdown", touched, true)
  window.addEventListener("keydown", touched, true)
  return stop
}

const post = (path: string, body: object) =>
  fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

export async function openArrival(token: string): Promise<Arrival> {
  try {
    const response = await post("/api/chat/open", { token })
    return response.ok ? "open" : response.status === 410 ? "spent" : "unavailable"
  } catch {
    return "unavailable"
  }
}

export async function leaveArrival(): Promise<boolean> {
  try {
    return (await post("/api/chat/leave", {})).ok
  } catch {
    return false
  }
}

/** «+51987654321» se escribe como lo escribe ella: «987654321». */
export const localPhone = (phone: string | null | undefined) =>
  phone?.replace(/^\+51(9\d{8})$/, "$1") ?? ""
