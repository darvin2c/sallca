/**
 * Llegar desde WhatsApp: el botón «Ver en la tienda» trae la clave tras «#». Se quita de la dirección
 * al cargar (no queda en el historial ni en un enlace copiado) y se canjea con el primer toque.
 */
const TOKEN = /^#([A-Za-z0-9_-]{43})$/

export type Arrival = "open" | "spent" | "unavailable"

/**
 * Llama `open` con el primer toque o la primera tecla. Si no se pudo (`false`, sin señal), espera el
 * siguiente toque: la clave ya no está en la dirección y no hay otra forma de volver a intentarlo.
 * Devuelve cómo dejar de esperar.
 */
export function onArrival(open: (token: string) => Promise<boolean>): () => void {
  const token = TOKEN.exec(window.location.hash)?.[1]
  if (!token) return () => {}
  window.history.replaceState(
    window.history.state,
    "",
    `${window.location.pathname}${window.location.search}`,
  )
  let ended = false
  const listen = () => {
    window.addEventListener("pointerdown", touched, true)
    window.addEventListener("keydown", touched, true)
  }
  const pause = () => {
    window.removeEventListener("pointerdown", touched, true)
    window.removeEventListener("keydown", touched, true)
  }
  const touched = (event: Event) => {
    if (!event.isTrusted) return
    pause()
    void open(token).then((done) => {
      if (!done && !ended) listen()
    })
  }
  listen()
  return () => {
    ended = true
    pause()
  }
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
