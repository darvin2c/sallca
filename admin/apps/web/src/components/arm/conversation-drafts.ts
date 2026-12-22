/**
 * Lo escrito sin enviar en cada conversación (ADR 0263): pasar a otra no lo pierde ni pregunta, y al
 * volver sigue ahí. Vive en la memoria de la pestaña: al salir de la administración no queda nada.
 */
import { useEffect } from "react"

export interface ReplyDraft {
  body: string
  fileIds: string[]
}

const kept = new Map<string, ReplyDraft>()
const warn = (event: BeforeUnloadEvent) => event.preventDefault()

export const keptReply = (key: string): ReplyDraft | undefined => kept.get(key)

/** `start`: con lo que se abrió (el borrador de Kairós); sin cambiarlo no hay nada que guardar. */
export function keepReply(key: string, value: ReplyDraft, start = ""): void {
  if ((value.body.trim() && value.body !== start) || value.fileIds.length) kept.set(key, value)
  else kept.delete(key)
  // Recargar o cerrar la pestaña sí lo pierde: lo pregunta el navegador.
  if (kept.size) window.addEventListener("beforeunload", warn)
  else window.removeEventListener("beforeunload", warn)
}

export function useKeepReply(
  key: string,
  form: {
    state: { values: ReplyDraft }
    store: { subscribe: (listener: () => void) => { unsubscribe: () => void } | (() => void) }
  },
  start = "",
): void {
  useEffect(() => {
    const stop = form.store.subscribe(() => keepReply(key, form.state.values, start))
    return typeof stop === "function" ? stop : () => stop.unsubscribe()
  }, [key, form, start])
}
