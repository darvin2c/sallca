/**
 * Lo primero de una conversación de la Bandeja (ADR 0264): de qué app hablan, de quién es y su
 * presentación, o el botón para agendarla. Vale igual para un chat y para un correo.
 */
import { Button } from "@shared/ui"
import { CalendarPlus } from "lucide-react"
import type { ReactNode } from "react"
import { cap, limaDay, longDay } from "../agenda/agenda-words"
import { firstName, timeOf } from "../agenda/agenda-api"
import { ClientName } from "./hoy-links"
import { CLIENT_PHASE_WORDS, type ClientPhase } from "./inbox-api"
import { useClientTasks } from "./sale-api"

export interface OpenPresentation {
  taskId: string
  dueOn: string
}

export function ConversationTop({
  app,
  client,
  onWhose,
  attendedBy,
  onBook,
  onPresentation,
}: {
  app: ReactNode
  client: { id: string; name: string; phase: string | null } | null
  /** «¿De quién es?» o cambiarlo; nulo si no se puede decidir aquí. */
  onWhose: (() => void) | null
  attendedBy: ReactNode
  onBook: () => void
  onPresentation: (open: OpenPresentation) => void
}) {
  const tasks = useClientTasks(client?.id ?? "", "abierta", client !== null)
  const next = tasks.data?.find((task) => task.kind === "presentacion")
  // A quien ya tiene su app no se le vende: su presentación, si la hay, se ve igual.
  const sells = !client || client.phase === "por_vender"
  return (
    <div className="flex flex-col gap-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        {app}
        {client ? (
          <span className="[overflow-wrap:anywhere]">
            <ClientName clientId={client.id} tab="historial">
              {client.name}
            </ClientName>
            {client.phase && client.phase in CLIENT_PHASE_WORDS ? (
              <span className="text-muted-foreground">
                {" "}
                · {CLIENT_PHASE_WORDS[client.phase as ClientPhase]}
              </span>
            ) : null}
          </span>
        ) : null}
        {onWhose ? (
          <Button
            size="sm"
            variant={client ? "link" : "outline"}
            className={client ? "h-auto p-0 max-sm:min-h-11" : "max-sm:h-11"}
            onClick={onWhose}
          >
            {client ? "Cambiar" : "¿De quién es?"}
          </Button>
        ) : null}
        {attendedBy ? (
          <span className="ml-auto flex items-center gap-2 text-muted-foreground">{attendedBy}</span>
        ) : null}
      </div>
      {next ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p>
            {next.dueAt
              ? `${cap(longDay(limaDay(new Date(next.dueAt))))}, ${timeOf(next.dueAt)}`
              : "Presentación sin hora"}
            {next.assignee ? (
              <span className="block text-muted-foreground">
                Presenta {firstName(next.assignee.name)}
              </span>
            ) : null}
          </p>
          <Button
            size="sm"
            variant="outline"
            className="max-sm:h-11"
            onClick={() => onPresentation({ taskId: next.id, dueOn: next.dueOn })}
          >
            Ver presentación
          </Button>
        </div>
      ) : sells ? (
        <Button size="sm" variant="outline" className="self-start max-sm:h-11" onClick={onBook}>
          <CalendarPlus aria-hidden />
          Agendar presentación
        </Button>
      ) : null}
    </div>
  )
}
