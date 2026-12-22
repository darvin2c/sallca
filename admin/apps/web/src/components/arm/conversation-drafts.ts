/**
 * Lo escrito sin enviar en cada conversación (ADR 0264): pasar a otra no lo pierde ni pregunta, y al
 * volver sigue ahí. Vive en la memoria de la pestaña: al salir de la administración no queda nada.
 */
import { useDraftSaved } from "@shared/ui-patterns"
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

/**
 * Dentro del cajón de la conversación: guarda lo que se escribe y le dice a su cajón que ya está
 * guardado, para que pasar a otra no pregunte «¿Salir sin guardar?».
 */
export function KeepReply({
  id,
  form,
  start = "",
}: {
  id: string
  form: {
    state: { values: ReplyDraft }
    store: { subscribe: (listener: () => void) => { unsubscribe: () => void } | (() => void) }
  }
  start?: string
}): null {
  const saved = useDraftSaved()
  useEffect(() => {
    const stop = form.store.subscribe(() => {
      keepReply(id, form.state.values, start)
      saved(true)
    })
    return typeof stop === "function" ? stop : () => stop.unsubscribe()
  }, [id, form, start, saved])
  return null
}
