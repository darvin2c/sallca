/**
 * Una fila de «Te esperan» y todo lo de ese cliente al lado (ADR 0264). La fila resuelve lo primero
 * con su botón; al lado está lo demás, cada cosa con lo que se puede hacer.
 */
import { Button, buttonVariants, cn, toast } from "@shared/ui"
import { DatePickerButton, DetailDrawer, submitErrorMessage } from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Bot, CircleHelp, Eye, ListTodo, type LucideIcon, MessageSquare } from "lucide-react"
import type { ReactNode } from "react"
import { api } from "../../lib/api"
import { limaDayWords } from "../../lib/invitation-words"
import { ProductMark } from "../product"
import { UnknownReportActions } from "../unknown-report-actions"
import type { ConversationTarget } from "./conversation-drawer"
import { invalidateArm, OpenClientButton } from "./hoy-links"
import { KairosItemCard } from "./kairos-items"
import type { TodayTask, WaitItem, WaitKind, WaitRow } from "./today-rows"

const ICON: Record<WaitKind, [LucideIcon, string]> = {
  responder: [MessageSquare, "Por responder"],
  kairos: [Bot, "Kairós"],
  tarea: [ListTodo, "Tarea"],
  soporte: [CircleHelp, "Soporte"],
  vigilar: [Eye, "Para vigilar"],
}

export interface WaitActions {
  onOpen: (row: WaitRow) => void
  onConversation: (target: ConversationTarget) => void
}

function useDoneTask() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (task: TodayTask) =>
      api(`/api/admin/clients/tasks/${task.id}/done`, { method: "POST", body: "{}" }),
    onSuccess: (_, task) => {
      invalidateArm(queryClient, task.clientId)
      toast.success(`${task.doneLabel ?? "Hecho"}: ${task.title}`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
}

/** El botón de lo que se resuelve con un toque; lo de Kairós se lee antes, al lado. */
function ItemAction({
  row,
  item,
  onConversation,
  onReview,
}: {
  row: WaitRow
  item: WaitItem
  onConversation: WaitActions["onConversation"]
  /** Donde hay que leer algo antes de decidir. Sin esto, ya se está leyendo. */
  onReview?: () => void
}) {
  const done = useDoneTask()
  if (item.kind === "tarea") {
    if (item.task.report && onReview)
      return (
        <Button size="sm" variant="outline" onClick={onReview}>
          Revisar
        </Button>
      )
    return (
      <Button
        size="sm"
        variant="outline"
        disabled={done.isPending}
        onClick={() => done.mutate(item.task)}
      >
        {item.task.doneLabel ?? "Hecho"}
      </Button>
    )
  }
  if (item.kind === "kairos")
    return onReview ? (
      <Button size="sm" variant="outline" onClick={onReview}>
        Revisar
      </Button>
    ) : null
  if (item.kind === "soporte")
    return (
      <Button size="sm" variant="outline" render={<Link to="/support" search={{ caso: item.caseId }} />}>
        Abrir caso
      </Button>
    )
  if (item.kind === "responder") {
    const talk = item.conversation
    if (talk)
      return (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            onConversation(
              talk.kind === "chat"
                ? { kind: "chat", chatId: talk.id }
                : { kind: "correo", emailId: talk.id },
            )
          }
        >
          Responder
        </Button>
      )
    if (row.clientId)
      return <OpenClientButton clientId={row.clientId} tab="venta" label="Responder" />
    // Su dirección busca de qué cliente es y abre su ficha.
    const { requestId } = item as Extract<WaitItem, { conversation: null }>
    return (
      <Button
        size="sm"
        variant="outline"
        render={
          <Link
            to="/waitlist"
            search={{ solicitud: requestId }}
          />
        }
      >
        Responder
      </Button>
    )
  }
  return row.clientId ? (
    <OpenClientButton clientId={row.clientId} tab={item.tab} label="Ver ficha" />
  ) : null
}

const When = ({ item }: { item: WaitItem }) => (
  <span className={item.late ? "text-destructive" : "text-muted-foreground"}>{item.when}</span>
)

export function WaitListRow({
  row,
  lead,
  active,
  onOpen,
  onConversation,
}: WaitActions & { row: WaitRow; lead: WaitItem; active: boolean }) {
  const [Icon, name] = ICON[lead.kind]
  const more = row.items.length - 1
  return (
    <li className={cn("flex items-center gap-3 px-3.5 py-3", active && "bg-muted")}>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground max-md:hidden" />
      <button
        type="button"
        onClick={() => onOpen(row)}
        className="flex min-h-11 min-w-0 flex-1 flex-col justify-center text-left outline-none focus-visible:underline"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-x-2">
          <span className="max-w-full truncate font-semibold">{row.name}</span>
          {row.product ? <ProductMark product={row.product} /> : null}
        </span>
        <span className="truncate text-sm">
          <span className="sr-only">{name}: </span>
          {lead.title}
        </span>
        <span className="text-xs">
          <When item={lead} />
          {more ? (
            <span className="text-muted-foreground">
              {" "}
              · y {more} {more === 1 ? "cosa" : "cosas"} más
            </span>
          ) : null}
        </span>
      </button>
      <ItemAction
        row={row}
        item={lead}
        onConversation={onConversation}
        onReview={() => onOpen(row)}
      />
    </li>
  )
}

function TaskMove({ task, today }: { task: TodayTask; today: string }) {
  const queryClient = useQueryClient()
  const move = useMutation({
    mutationFn: (dueOn: string) =>
      api(`/api/admin/clients/tasks/${task.id}/move`, {
        method: "POST",
        body: JSON.stringify({ dueOn }),
      }),
    onSuccess: (_, dueOn) => {
      invalidateArm(queryClient, task.clientId)
      toast.success(`Pasó al ${limaDayWords(dueOn)}`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  return (
    <DatePickerButton
      size="sm"
      value={task.dueOn}
      min={today}
      align="end"
      disabled={move.isPending}
      aria-label={`Mover «${task.title}» a otro día`}
      onChange={(day) => {
        if (day && day !== task.dueOn) move.mutate(day)
      }}
    >
      Mover
    </DatePickerButton>
  )
}

export function WaitDetail({
  row,
  today,
  isAdmin,
  onClose,
  onConversation,
}: {
  row: WaitRow
  today: string
  isAdmin: boolean
  onClose: () => void
  onConversation: WaitActions["onConversation"]
}) {
  const block = (item: WaitItem): ReactNode => {
    if (item.kind === "kairos")
      return (
        <ul key={item.key}>
          <KairosItemCard item={item.item} isAdmin={isAdmin} now={new Date()} />
        </ul>
      )
    const [Icon, name] = ICON[item.kind]
    const report = item.kind === "tarea" && isAdmin ? item.task.report : undefined
    return (
      <section key={item.key} className="flex flex-col gap-2 text-sm">
        <div className="flex items-start gap-2">
          <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <span className="sr-only">{name}: </span>
            <p className="font-medium">{item.title}</p>
            <p>
              <When item={item} />
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 pl-6">
          {report ? (
            // La tarea se cierra sola cuando el informe queda enviado.
            <UnknownReportActions {...report} size="sm" />
          ) : (
            <ItemAction row={row} item={item} onConversation={onConversation} />
          )}
          {item.kind === "tarea" ? <TaskMove task={item.task} today={today} /> : null}
        </div>
      </section>
    )
  }
  return (
    <DetailDrawer
      open
      onClose={onClose}
      title={row.name}
      headerContent={row.product ? <ProductMark product={row.product} /> : null}
      actions={
        row.clientId ? (
          <Link
            to="/clients/$clientId"
            params={{ clientId: row.clientId }}
            className={buttonVariants({ variant: "outline" })}
          >
            Abrir ficha
          </Link>
        ) : null
      }
    >
      <div className="flex flex-col gap-6">{row.items.map(block)}</div>
    </DetailDrawer>
  )
}
