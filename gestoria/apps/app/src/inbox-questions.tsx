
import { toast } from "@shared/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { useStoreContext } from "./stores"

/*
 * Lo que Sofi no supo (lienzo «La Bandeja con AI Elements», tablero 06; antes, «La ficha del
 * producto y la vitrina», tablero 08): la pregunta que la ficha del producto no responde queda
 * marcada dentro del chat de cada persona que la hizo, y Sofi sigue atendiendo ese chat. Se
 * responde ahí mismo, sin ir a buscar el producto: Sofi se lo escribe a cada persona, en su chat, y
 * queda en la ficha del producto para la próxima. Ventas la propone para la ficha; la guarda quien
 * cambia la ficha. Pasadas 2 horas sin respuesta, Sofi avisa que el dato sigue pendiente (lo hace
 * el servidor).
 */

export type QuestionAsker = {
  conversationId: string
  customer: string | null
  channel: string
  /** Si lo atiende una persona del equipo, Sofi no le dice la respuesta: se la dices tú. */
  handler: "sofi" | "person"
  askedAt: string
  /** El mensaje en que lo preguntó: ahí va la marca. Null en las de antes. */
  messageId?: string | null
}

export type WaitingLine = {
  productId: string
  product: string
  question: string
  ids: string[]
  people: number
  askers: QuestionAsker[]
}

const CHANNELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  web: "Tienda en línea",
}

/** Siempre se nombra a quien preguntó; sin nombre, se dice por dónde escribió. */
export function askerName(asker: Pick<QuestionAsker, "customer" | "channel">): string {
  return (
    asker.customer?.trim() || `Cliente sin nombre de ${CHANNELS[asker.channel] ?? asker.channel}`
  )
}

/** «Mónica Díaz», «Mónica Díaz y Luis Paredes», «Mónica Díaz, Luis Paredes y Ana Ruiz». */
export function namesOf(askers: Pick<QuestionAsker, "customer" | "channel">[]): string {
  const names = askers.map(askerName)
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names.at(-1)}` : (names[0] ?? "")
}

export const WAITING_KEY = (storeId: string) => ["sofi-espera", storeId]

/** Lo que Sofi espera en toda la tienda: la lista marca cada chat y cada chat, sus preguntas. */
export function useWaitingQuestions(storeId: string) {
  const waiting = useQuery({
    queryKey: WAITING_KEY(storeId),
    queryFn: () => api<{ lines: WaitingLine[] }>(`/api/stores/${storeId}/questions/waiting`),
    refetchInterval: 15_000,
  })
  return waiting.data?.lines ?? []
}

/** Las preguntas de un chat, con lo que preguntó esa persona primero. */
export function linesOf(lines: WaitingLine[], chatId: string) {
  return lines.filter((line) => line.askers.some((asker) => asker.conversationId === chatId))
}

/** «N preguntas para ti», sobre la caja del chat (como «temas por atender» en las clínicas). */
export function ChatQuestions({
  chatId,
  lines,
  onPick,
}: {
  chatId: string
  lines: WaitingLine[]
  onPick: (line: WaitingLine) => void
}) {
  // Un atajo corto: lo que explica la pregunta está en su mensaje, en el chat.
  return (
    <section aria-label="Preguntas para ti" className="flex flex-col gap-1">
      {lines.map((line) => {
        const others = line.askers.filter((asker) => asker.conversationId !== chatId)
        return (
          <button
            key={line.ids.join()}
            type="button"
            onClick={() => onPick(line)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl bg-muted px-3 py-1.5 text-left text-[13px] outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
          >
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold">Pregunta para ti:</b> «{line.question}» · {line.product}
              {others.length ? (
                <span className="text-muted-foreground"> · también {namesOf(others)}</span>
              ) : null}
            </span>
            <span className="shrink-0 font-medium text-primary">Responder</span>
          </button>
        )
      })}
    </section>
  )
}

/**
 * Lo que pasa con la respuesta a lo que la ficha no dice, en una línea sobre la caja del chat: queda
 * en la ficha y Sofi se la escribe a quien ella atiende; a quien atiende el equipo se la dices tú.
 */
export function answerNote(line: WaitingLine, chatId: string, editor: boolean): string {
  const sofi = line.askers.filter((asker) => asker.handler === "sofi")
  const team = line.askers.filter(
    (asker) => asker.handler === "person" && asker.conversationId !== chatId,
  )
  return [
    editor
      ? `Queda en la ficha de ${line.product}: la próxima vez Sofi responde sola.`
      : `La propones para la ficha de ${line.product}; la guarda el Dueño o un Administrador.`,
    sofi.length ? `Sofi se la envía a ${namesOf(sofi)}, en su chat.` : null,
    team.length
      ? `${namesOf(team)} ${team.length > 1 ? "están" : "está"} con el equipo: díselo tú en su chat.`
      : null,
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * Responder lo que la ficha no dice desde la caja del chat: la misma forma que cualquier respuesta.
 * Queda en la ficha y Sofi se la escribe a quien atiende; si este chat lo atiende el equipo, la
 * respuesta sale además aquí, citando su pregunta.
 */
export function useAnswerQuestion(onDone: () => void) {
  const { store } = useStoreContext()
  const client = useQueryClient()
  const editor = store.permissions.includes("settings")
  return useMutation({
    mutationFn: (input: { line: WaitingLine; answer: string }) => {
      const answer = input.answer.trim()
      if (answer.length > 1000) throw new Error("Máximo 1000 caracteres")
      return api<{ told: number }>(`/api/stores/${store.id}/questions/answer`, {
        method: "POST",
        body: { ids: input.line.ids, answer, save: true, tell: true },
      })
    },
    onSuccess: async () => {
      toast.success(
        editor ? "Respondido. Queda en la ficha." : "Respondido. Queda propuesta para la ficha.",
      )
      onDone()
      await client.invalidateQueries({ queryKey: WAITING_KEY(store.id) })
      void client.invalidateQueries({ queryKey: HOME_KEY(store.id) })
    },
  })
}
