/**
 * Una conversación de la administración por WhatsApp, Instagram o Messenger
 * (`GET /api/admin/chats/:id`): sus mensajes por día, lo que le respondimos
 * con su estado, sus archivos (solo Administración, con «Es la carga de
 * datos», el mismo diálogo de Documentos) y la respuesta.
 *
 * Responder: texto libre solo dentro de las 24 h desde su último mensaje (lo
 * dice el servidor con `freeUntil`); después, en WhatsApp, «Retomar con la
 * plantilla», y en Instagram o Messenger, un correo o un WhatsApp. Sale una
 * sola vez: si no se sabe si salió queda «No se sabe si salió» con «¿Salió?»,
 * nunca se reenvía solo. Lo abren la tarjeta de Hoy, el Historial de la ficha
 * y «Escribir por WhatsApp» (Contactos, Venta, «Escribir»).
 *
 * Kairós (con «Kairós responde solo en los chats» prendido): mientras atiende
 * la conversación lo dice arriba y la respuesta a mano espera a «Lo atiendo
 * yo», que lo pausa solo aquí; «Devolver a Kairós» lo reanuda. Lo que escribió
 * va con su nombre y con en qué se basó, y si se la pasó al equipo se dice por qué.
 *
 * Es la misma en la Bandeja, en Hoy y en la ficha: se abre al lado, con el
 * editor de respuesta de toda la administración (el formato, el largo de cada
 * canal y los archivos de Documentos, cada uno en su propio mensaje). Pasar a
 * otra conversación no pierde lo escrito. Es solo de Administración.
 */
import { Button, toast } from "@shared/ui"
import {
  AgentMark,
  common,
  ErrorState,
  FormDrawer,
  LoadingState,
  PageNotice,
  SubmitButton,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Paperclip } from "lucide-react"
import { useState } from "react"
import { z } from "zod"
import { useAdminUserId, useIsAdmin } from "../../lib/session"
import { BookingDrawer } from "../agenda/booking-drawer"
import { PresentationDetail } from "../agenda/event-detail"
import { ChatAppChange } from "./chat-app"
import { supportTime } from "../../lib/support-words"
import {
  assignChatTo,
  CHAT_CHANNEL_WORDS,
  type ChatDetail,
  type ChatEntry,
  ChatSendError,
  chatFileState,
  chatFileTypeWords,
  chatKey,
  chatSubtitle,
  chatTitle,
  entriesByDay,
  freeWindowWords,
  isUnsettled,
  kairosChatState,
  openChatOutcome,
  openChatWith,
  pauseKairos,
  replyHelpWords,
  resumeKairos,
  sendChatReply,
  sendChatRetomar,
  sentLineWords,
  useChat,
  waMeHref,
} from "./chat-api"
import {
  ChatOwnerDrawer,
  type ChatOwnerSubject,
  newClientFromChat,
  useNotClinic,
} from "./chat-owner-drawer"
import { useMarkCarga } from "./client-files-tab"
import { KeepReply, keptReply } from "./conversation-drafts"
import { ConversationTop, type OpenPresentation } from "./conversation-top"
import { invalidateArm } from "./hoy-links"
import { settleConversation, unsettleConversation } from "./inbox-api"
import { ReplyEditor, replyTextProblem } from "./reply-editor"
import { ReplyFiles } from "./reply-files"
import { resolveOutreach, useClientSale } from "./sale-api"
import { WriteDrawer } from "./write-drawer"

export interface ChatDrawerProps {
  chatId: string
  open: boolean
  onClose: () => void
  /** El texto con que empieza la respuesta («Escribir» por WhatsApp lo trae puesto). */
  draft?: string
  /**
   * «Enviar la propuesta» por WhatsApp: la primera respuesta que sale la lleva
   * (queda enviada como por correo); el PDF no va por WhatsApp.
   */
  proposalId?: string | null
  /**
   * Abre directo «¿De quién es?»: «Escribir por WhatsApp» encontró que ese
   * celular ya escribió sin decir de quién es (409 `CHAT_UNASSIGNED`).
   */
  decide?: boolean
}

export function ChatDrawer(props: ChatDrawerProps) {
  if (!props.open) return null
  return <ChatSurface key={props.chatId} {...props} />
}

type Aside =
  | { kind: "ninguno" }
  | { kind: "mover" }
  | { kind: "decidir" }
  | { kind: "agendar" }
  | { kind: "presentacion"; open: OpenPresentation }
  | { kind: "correo"; clientId: string; contactId: string | null }
  | { kind: "otro-chat"; chatId: string; decide?: boolean }

function ChatSurface({
  chatId,
  onClose,
  draft = "",
  proposalId = null,
  decide = false,
}: ChatDrawerProps) {
  const queryClient = useQueryClient()
  const chat = useChat(chatId)
  const [aside, setAside] = useState<Aside>(decide ? { kind: "decidir" } : { kind: "ninguno" })
  const refresh = (clientId: string | null | undefined) => {
    void queryClient.invalidateQueries({ queryKey: chatKey(chatId) })
    invalidateArm(queryClient, clientId)
    // Sin cliente, Hoy también cambia (lo que espera decidir o responder).
    if (clientId) invalidateArm(queryClient, null)
  }

  if (!chat.data) {
    return (
      <FormDrawer
        open
        onClose={onClose}
        title="Conversación"
        onSubmit={(event) => event.preventDefault()}
        isLoading={chat.isPending}
        hideSubmit
        cancelLabel={common.actions.close}
      >
        {chat.isError ? (
          <ErrorState
            title="No pude abrir la conversación"
            error={chat.error}
            onRetry={() => void chat.refetch()}
          />
        ) : (
          <LoadingState message="Abriendo la conversación…" />
        )}
      </FormDrawer>
    )
  }
  const data = chat.data

  if (aside.kind === "otro-chat")
    return (
      <ChatSurface
        key={aside.chatId}
        open
        chatId={aside.chatId}
        decide={aside.decide}
        onClose={onClose}
      />
    )
  const back = () => setAside({ kind: "ninguno" })
  if (aside.kind === "agendar") {
    const { person = "", reach = "" } = newClientFromChat(subjectOf(data))
    return (
      <BookingDrawer
        booking={{
          chatId: data.id,
          ...(data.client
            ? {
                client: { ...data.client, contact: data.contact?.name ?? null },
                lockClient: true,
              }
            : { draft: { person, reach, product: data.app?.product ?? "" } }),
        }}
        onClose={back}
      />
    )
  }
  if (aside.kind === "presentacion") return <PresentationDetail {...aside.open} onClose={back} />
  // Lo de al lado reemplaza a la conversación (un cajón a la vez); lo escrito la espera.
  const asideDrawer =
    aside.kind === "correo" ? (
      <WriteDrawer
        open
        clientId={aside.clientId}
        channel="correo"
        contactId={aside.contactId}
        onClose={back}
      />
    ) : aside.kind === "mover" || aside.kind === "decidir" ? (
      <ChatOwnerDrawer
        mode={aside.kind === "mover" ? "mover" : "decidir"}
        currentClientId={data.client?.id ?? null}
        subject={subjectOf(data)}
        onAssign={async (input) => {
          await assignChatTo(data.id, input)
          refresh(data.client?.id)
          invalidateArm(queryClient, input.clientId)
          toast.success("Listo: sus mensajes quedan en esa ficha")
        }}
        onClose={back}
      />
    ) : null
  return (
    asideDrawer ?? (
      <Conversation
        chat={data}
        draft={draft}
        proposalId={proposalId}
        onClose={onClose}
        onAside={setAside}
        onChanged={() => refresh(data.client?.id)}
      />
    )
  )
}

const subjectOf = (chat: ChatDetail): ChatOwnerSubject => ({
  chatId: chat.id,
  channel: chat.channel,
  address: chat.address,
  displayName: chat.displayName,
  lastBody: lastInbound(chat)?.body ?? null,
  receivedAt: chat.lastInboundAt,
  suggestion: chat.suggestion,
})

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

const lastInbound = (chat: ChatDetail) =>
  [...chat.entries].reverse().find((entry) => entry.kind === "entro") as
    | Extract<ChatEntry, { kind: "entro" }>
    | undefined

/** El resultado de un envío dicho en un aviso: salió, no salió o no se sabe. */
function announceSent(status: string, channel: string, files = 0) {
  const extra = files ? (files === 1 ? " con su archivo" : ` con sus ${files} archivos`) : ""
  if (status === "enviado") toast.success(`Salió por ${channel}${extra}`)
  else toast.warning(`No se sabe si salió por ${channel}: no se reintenta. Revísalo y di si salió.`)
}

function Conversation({
  chat,
  draft,
  proposalId,
  onClose,
  onAside,
  onChanged,
}: {
  chat: ChatDetail
  draft: string
  proposalId: string | null
  onClose: () => void
  onAside: (aside: Aside) => void
  onChanged: () => void
}) {
  const isAdmin = useIsAdmin()
  const myUserId = useAdminUserId()
  const channel = CHAT_CHANNEL_WORDS[chat.channel]
  const { undo } = useNotClinic()
  const kairos = kairosChatState(chat, myUserId)
  const takeOver = useMutation({
    mutationFn: (mine: boolean) => (mine ? pauseKairos(chat.id) : resumeKairos(chat.id)),
    onSuccess: (_data, mine) =>
      toast.success(
        mine
          ? kairos
            ? "Lo atiendes tú: Kairós no responde solo en esta conversación"
            : "Lo atiendes tú"
          : "Kairós vuelve a responder aquí lo que siga sin respuesta y lo que llegue",
      ),
    onError: (error) => toast.error(submitErrorMessage(error)),
    onSettled: onChanged,
  })
  const settle = useMutation({
    mutationFn: (on: boolean) =>
      on ? settleConversation("chat", chat.id) : unsettleConversation("chat", chat.id),
    onSuccess: (_data, on) =>
      toast.success(on ? "Listo: ya no espera respuesta" : "Vuelve a esperar respuesta"),
    onError: (error) => toast.error(submitErrorMessage(error)),
    onSettled: onChanged,
  })
  // Escribir a mano también es «Lo atiendo yo»: al enviar, el servidor pausa a Kairós aquí.
  // Mientras Kairós la atiende no se escribe: primero se le pide, con «Lo atiendo yo». Un mensaje
  // que ya viene preparado (la propuesta) se envía igual, y se dice qué pasa con Kairós.
  const kairosHasIt = kairos?.kind === "kairos" && !draft
  const canWrite = chat.canReplyFreely && !kairosHasIt
  // El mensaje preparado se guarda aparte: no tapa lo que estaba a medio escribir, ni al revés.
  const keepId = draft ? `${chat.id}:${proposalId ?? "preparado"}` : chat.id
  // La propuesta va con la primera respuesta que sale; después, lo que se escriba ya no la lleva.
  const [proposal, setProposal] = useState(proposalId)
  const schema = z
    .object({
      body: z.string(),
      fileIds: z.array(z.string()).max(5, "Adjunta como máximo 5 archivos"),
    })
    .superRefine((value, ctx) => {
      if (!value.body.trim() && value.fileIds.length === 0)
        ctx.addIssue({
          code: "custom",
          path: ["body"],
          message: "Escribe la respuesta o adjunta un archivo",
        })
      const problem = replyTextProblem(value.body, chat.channel, chat.rules)
      if (problem) ctx.addIssue({ code: "custom", path: ["body"], message: problem })
    })
  const form = useAppForm({
    defaultValues: keptReply(keepId) ?? { body: draft, fileIds: [] as string[] },
    validators: { onSubmit: schema },
    onSubmit: async ({ value, formApi }) => {
      const empty = { body: "", fileIds: [] as string[] }
      try {
        const sent = await sendChatReply(chat.id, {
          ...(value.body.trim() ? { body: value.body.trim() } : {}),
          ...(value.fileIds.length ? { fileIds: value.fileIds } : {}),
          ...(proposal ? { proposalId: proposal } : {}),
        })
        const notOut = sent.parts.filter((part) => part.status !== "enviado")
        if (notOut.length > 0)
          toast.warning(
            `No se sabe si salió ${notOut.map((part) => (part.kind === "texto" ? "el texto" : `«${part.filename ?? "un archivo"}»`)).join(", ")}: no se reintenta. Revísalo y di si salió.`,
          )
        else announceSent(sent.status, channel, value.fileIds.length)
        setProposal(null)
        formApi.reset(empty)
      } catch (error) {
        if (error instanceof ChatSendError) {
          // Lo que salió (o no se sabe si salió) no se vuelve a enviar: queda en el formulario solo
          // lo que no salió. El texto va primero y después cada archivo, en el orden elegido.
          const parts = error.parts
          const textPart = parts.find((part) => part.kind === "texto")
          const fileParts = parts.filter((part) => part.kind === "archivo")
          const somethingLeft = parts.some((part) => part.status !== "no_salio")
          if (error.outcome === "incierto" || somethingLeft) {
            const left = parts.length
              ? {
                  body: !textPart || textPart.status === "no_salio" ? value.body : "",
                  fileIds: value.fileIds.filter(
                    (_id, index) => !fileParts[index] || fileParts[index]?.status === "no_salio",
                  ),
                }
              : empty
            setProposal(null)
            formApi.reset(left)
            const pending = left.body.trim() || left.fileIds.length > 0
            const words = `${error.message}${pending ? " Lo que no salió quedó aquí para enviarlo de nuevo." : ""}`
            if (error.outcome === "incierto") toast.warning(words)
            else toast.error(words)
            return
          }
        }
        // No salió nada (o pasaron las 24 h): el texto queda para cambiarlo o enviarlo de otra forma.
        throw error
      } finally {
        onChanged()
      }
    },
  })
  const surface = useFormSurface(form)
  const retomar = useMutation({
    mutationFn: () => sendChatRetomar(chat.id),
    onSuccess: (sent) => announceSent(sent.status, channel),
    onError: (error) => {
      if (error instanceof ChatSendError && error.outcome === "incierto")
        toast.warning(error.message)
      else toast.error(submitErrorMessage(error))
    },
    onSettled: onChanged,
  })
  const openWhatsApp = useMutation({
    mutationFn: ({ clientId, contactId }: { clientId: string; contactId: string }) =>
      openChatWith(clientId, contactId),
    onSuccess: (opened) => onAside({ kind: "otro-chat", chatId: opened.id }),
    onError: (error) => {
      const outcome = openChatOutcome(error, isAdmin)
      if (outcome.kind === "decidir") {
        toast.info("Ese celular ya nos escribió: di primero de quién es")
        onAside({ kind: "otro-chat", chatId: outcome.chatId, decide: true })
        return
      }
      if (outcome.kind === "wa.me" && person?.phone) {
        if (outcome.message) toast.info(outcome.message)
        window.open(waMeHref(person.phone), "_blank", "noopener")
        return
      }
      toast.error(submitErrorMessage(error))
    },
  })
  // El correo y el celular de quien escribe, para seguir por otra vía fuera de las 24 h.
  const sale = useClientSale(chat.client?.id ?? "", Boolean(chat.client) && !chat.canReplyFreely)
  const person = sale.data?.contacts.find((row) => row.id && row.id === chat.contact?.id)
  const unsettled = chat.entries.filter((entry) => isUnsettled(entry, new Date())).length
  const attendedByMe = chat.attendedBy?.id === myUserId
  // Lo otro que se puede hacer en vez de responder: una sola cosa, la que toca.
  const later =
    kairos && kairos.kind !== "kairos" && kairos.canReturn
      ? { label: "Devolver a Kairós", run: () => takeOver.mutate(false) }
      : chat.state === "te_toca"
        ? { label: "No necesita respuesta", run: () => settle.mutate(true) }
        : chat.state === "respondida" && chat.settledAt
          ? { label: "Volver a «Te toca»", run: () => settle.mutate(false) }
          : null

  const content = (
    <div className="flex flex-col gap-5">
      <KeepReply id={keepId} form={form} start={draft} />
      <ConversationTop
        app={
          <ChatAppChange
            chatId={chat.id}
            app={chat.app}
            hasClient={Boolean(chat.client)}
            canChange={isAdmin}
          />
        }
        client={chat.client}
        onWhose={
          isAdmin && !chat.notClinicAt
            ? () => onAside({ kind: chat.client ? "mover" : "decidir" })
            : null
        }
        attendedBy={
          chat.attendedBy && !attendedByMe && kairos?.kind !== "kairos"
            ? `Lo atiende ${chat.attendedBy.name.trim().split(/\s+/)[0]}`
            : null
        }
        onBook={() => onAside({ kind: "agendar" })}
        onPresentation={(open) => onAside({ kind: "presentacion", open })}
      />

      {chat.client?.phase === "activo" ? (
        <p className="text-sm text-muted-foreground">
          Ya usa su app: si es una consulta de uso, la ayuda va por Soporte, dentro de su app.
        </p>
      ) : null}

      {chat.notClinicAt ? (
        <PageNotice
          tone="aviso"
          label="No es un cliente"
          action={
            isAdmin ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={undo.isPending}
                onClick={() => undo.mutate(chat.id)}
              >
                Deshacer
              </Button>
            ) : null
          }
        >
          Sus mensajes siguen llegando aquí, pero no esperan respuesta.
        </PageNotice>
      ) : null}

      {kairos?.kind === "paso" ? (
        <p className="text-sm text-warning">
          Kairós te la pasó{kairos.why ? `: ${lowerFirst(kairos.why)}` : ""}.
        </p>
      ) : null}

      <Messages chat={chat} onChanged={onChanged} />

      {isAdmin && chat.files.length > 0 ? <ChatFiles chat={chat} onChanged={onChanged} /> : null}

      {unsettled > 0 ? (
        <PageNotice tone="alarma" label="Antes de enviar otro">
          {unsettled === 1
            ? "Hay un mensaje del que no se sabe si salió. Revísalo arriba y di si salió antes de escribir otra vez."
            : `Hay ${unsettled} mensajes de los que no se sabe si salieron. Revísalos arriba antes de escribir otra vez.`}
        </PageNotice>
      ) : null}

      {kairosHasIt ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4 text-sm">
          <p className="text-muted-foreground">La atiende Kairós.</p>
          <Button
            type="button"
            className="max-sm:h-11"
            disabled={takeOver.isPending}
            onClick={() => takeOver.mutate(true)}
          >
            Lo atiendo yo
          </Button>
        </div>
      ) : (
      <section
        aria-labelledby={`chat-responder-${chat.id}`}
        className="flex flex-col gap-3 border-t pt-4"
      >
        <h3 id={`chat-responder-${chat.id}`} className="text-sm font-semibold">
          Responder por {channel}
        </h3>
        <p className="text-sm text-muted-foreground">{freeWindowWords(chat)}</p>
        {kairos?.kind === "kairos" ? (
          <p className="text-sm text-muted-foreground">
            La atiende Kairós. Al enviar, la atiendes tú y Kairós deja de responder.
          </p>
        ) : null}
        {chat.canReplyFreely ? (
          <>
            <form.AppField name="body">
              {(field) => (
                <field.Control label="Respuesta" hideLabel description={replyHelpWords(chat)}>
                  {(control) => (
                    <ReplyEditor
                      control={control.props}
                      value={field.state.value}
                      onChange={field.handleChange}
                      channel={chat.channel}
                      rules={chat.rules}
                      improve={{ chatId: chat.id }}
                      appended={chat.replySignature}
                      autoFocus={Boolean(draft)}
                      below={
                        chat.client ? (
                          <form.AppField name="fileIds">
                            {(files) => (
                              <files.Group legend="Adjuntos (opcional)">
                                {(attached) => (
                                  <ReplyFiles
                                    clientId={chat.client?.id ?? ""}
                                    isAdmin={isAdmin}
                                    rules={chat.rules}
                                    channelWords={channel}
                                    value={files.state.value}
                                    onChange={files.handleChange}
                                    control={attached}
                                  />
                                )}
                              </files.Group>
                            )}
                          </form.AppField>
                        ) : (
                          <p className="text-xs text-muted-foreground">
                            Para mandar archivos, primero di de quién es: los archivos salen de sus
                            Documentos.
                          </p>
                        )
                      }
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
            {proposal ? (
              <p className="text-xs text-muted-foreground">
                Va como el envío de la propuesta: queda enviada cuando salga. Por WhatsApp no va el
                PDF: si hace falta, envíalo por correo.
              </p>
            ) : null}
          </>
        ) : chat.channel === "whatsapp" ? (
          <div className="flex flex-col gap-2">
            <div>
              <SubmitButton
                type="button"
                pending={retomar.isPending}
                disabled={retomar.isPending}
                onClick={() => retomar.mutate()}
              >
                Retomar con la plantilla
              </SubmitButton>
            </div>
            <p className="text-xs text-muted-foreground">
              Sale la plantilla aprobada por WhatsApp, con tu nombre. Cuando responda, vuelve a
              poder escribirse con texto libre.
            </p>
          </div>
        ) : chat.client ? (
          <div className="flex flex-wrap gap-2">
            {person?.email ? (
              <Button
                type="button"
                variant="outline"
                onClick={() =>
                  chat.client &&
                  onAside({
                    kind: "correo",
                    clientId: chat.client.id,
                    contactId: person.id ?? null,
                  })
                }
              >
                Escribir un correo
              </Button>
            ) : null}
            {person?.phone && person.id ? (
              <Button
                type="button"
                variant="outline"
                disabled={openWhatsApp.isPending}
                onClick={() =>
                  chat.client &&
                  person.id &&
                  openWhatsApp.mutate({ clientId: chat.client.id, contactId: person.id })
                }
              >
                Escribir por WhatsApp
              </Button>
            ) : null}
            {!person?.email && !person?.phone ? (
              <p className="text-sm text-muted-foreground">
                {sale.isPending
                  ? "Buscando su correo y su celular…"
                  : "No tenemos su correo ni su celular: agrégalos en las personas de la ficha."}
              </p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            Sin cliente no tenemos otra forma de escribirle: primero di de quién es.
          </p>
        )}
        {later ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="self-start max-sm:h-11"
            disabled={takeOver.isPending || settle.isPending}
            onClick={later.run}
          >
            {later.label}
          </Button>
        ) : null}
      </section>
      )}
    </div>
  )

  return (
    <FormDrawer
      {...surface}
      // Lo escrito queda guardado en la pestaña: cerrarla no lo pierde.
      isDirty={false}
      open
      onClose={onClose}
      title={chatTitle(chat)}
      description={chatSubtitle(chat)}
      hideSubmit={!canWrite}
      submitLabel={`Enviar por ${channel}`}
      cancelLabel={common.actions.close}
    >
      {content}
    </FormDrawer>
  )
}

/** Los mensajes por día: lo que escribió a la izquierda y lo nuestro a la derecha. */
function Messages({ chat, onChanged }: { chat: ChatDetail; onChanged: () => void }) {
  const days = entriesByDay(chat.entries)
  if (days.length === 0)
    return <p className="text-sm text-muted-foreground">Todavía no hay mensajes.</p>
  return (
    <section aria-label="Mensajes" className="flex flex-col gap-4">
      {days.map((day) => (
        <div key={day.key} className="flex flex-col gap-2">
          <h3 className="text-center text-xs font-medium text-muted-foreground">{day.heading}</h3>
          <ol className="flex flex-col gap-2">
            {day.entries.map((entry) =>
              entry.kind === "entro" ? (
                <Inbound key={entry.id} entry={entry} />
              ) : (
                <Outbound key={entry.id} entry={entry} onChanged={onChanged} />
              ),
            )}
          </ol>
        </div>
      ))}
    </section>
  )
}

function Inbound({ entry }: { entry: Extract<ChatEntry, { kind: "entro" }> }) {
  return (
    <li className="mr-8 flex flex-col gap-1 self-start rounded-lg rounded-tl-none bg-muted p-3 text-sm sm:mr-16">
      {entry.body ? (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.body}</p>
      ) : null}
      {entry.media.length > 0 ? (
        <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <Paperclip aria-hidden className="size-3.5" />
          <span className="[overflow-wrap:anywhere]">
            {entry.media.map((item) => item.filename).join(" · ")}
          </span>
        </p>
      ) : entry.mediaCount > 0 ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Paperclip aria-hidden className="size-3.5" />
          {entry.mediaCount === 1 ? "1 archivo" : `${entry.mediaCount} archivos`} (los ve
          Administración)
        </p>
      ) : null}
      <span className="text-xs text-muted-foreground">{supportTime(entry.at)}</span>
    </li>
  )
}

function Outbound({
  entry,
  onChanged,
}: {
  entry: Extract<ChatEntry, { kind: "salio" }>
  onChanged: () => void
}) {
  const resolve = useMutation({
    mutationFn: (outcome: "salio" | "no_salio") => resolveOutreach(entry.id, outcome),
    onSuccess: (_data, outcome) => {
      toast.success(outcome === "salio" ? "Anotado: salió" : "Anotado: no salió")
      onChanged()
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const unsettled = isUnsettled(entry, new Date())
  return (
    <li className="ml-8 flex flex-col gap-1.5 self-end rounded-lg rounded-tr-none border bg-card p-3 text-sm sm:ml-16">
      {entry.template ? (
        <p className="text-xs font-medium text-muted-foreground">Plantilla para retomar</p>
      ) : null}
      {entry.files.length > 0 ? (
        <p className="flex flex-wrap items-center gap-1.5 [overflow-wrap:anywhere]">
          <Paperclip aria-hidden className="size-3.5 text-muted-foreground" />
          {entry.files.map((file) => file.filename).join(" · ")}
        </p>
      ) : (
        <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{entry.body}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        {entry.byKairos ? <AgentMark size="sm" className="size-4" /> : null}
        <span>{sentLineWords(entry)}</span>
      </div>
      {entry.status === "enviado" && entry.failedAt ? (
        <p className="text-xs text-destructive">
          WhatsApp dijo que no le llegó{entry.failedWhy ? `: ${entry.failedWhy}` : ""}. Vuelve a «Te
          toca».
        </p>
      ) : null}
      {entry.byKairos && entry.basis.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          <span className="font-medium">En qué se basó:</span> {entry.basis.join(" · ")}
        </p>
      ) : null}
      {unsettled ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">¿Salió?</span>
          <Button
            type="button"
            size="sm"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate("salio")}
          >
            Salió
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={resolve.isPending}
            onClick={() => resolve.mutate("no_salio")}
          >
            No salió
          </Button>
        </div>
      ) : null}
    </li>
  )
}

/** Los archivos que mandó, ya en Documentos; solo Administración marca la carga. */
function ChatFiles({ chat, onChanged }: { chat: ChatDetail; onChanged: () => void }) {
  const carga = useMarkCarga(chat.client?.id ?? null, onChanged)
  return (
    <section aria-labelledby="chat-archivos" className="flex flex-col gap-2">
      <h3 id="chat-archivos" className="text-sm font-semibold">
        Archivos
      </h3>
      <ul className="flex flex-col gap-2">
        {chat.files.map((file) => {
          const state = chatFileState(file)
          return (
            <li
              key={file.fileId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border p-3 text-sm"
            >
              <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-medium">
                {chatFileTypeWords(file.contentType, file.filename)}
              </span>
              <div className="min-w-0 flex-1 basis-40">
                <p className="font-medium [overflow-wrap:anywhere]">{file.filename}</p>
                <p className="text-xs text-muted-foreground">{state.words}</p>
              </div>
              {state.canMark ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    carga.ask({
                      fileId: file.fileId,
                      filename: file.filename,
                      cargaDeleteAfter: file.cargaDeleteAfter,
                      cargaDueNow: file.cargaDueNow,
                    })
                  }
                >
                  Es la carga de datos
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
      {carga.dialog}
    </section>
  )
}
