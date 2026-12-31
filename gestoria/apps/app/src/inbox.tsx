import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsList,
  TabsTrigger,
  toast,
} from "@shared/ui"
import {
  DetailDrawer,
  EmptyState,
  ErrorState,
  LoadingState,
  useIconSidebarWhileMounted,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useRouter, useSearch } from "@tanstack/react-router"
import {
  ArrowLeft,
  Banknote,
  ChevronLeft,
  EllipsisVertical,
  FileText,
  MapPin,
  MessageCircle,
  PanelRight,
  Pin,
  Search,
  Send,
  ShoppingCart,
  Store,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react"
import { orderChannelOf } from "./customer-sections"
import { StorePending, useStorePending } from "./home"
import { AppointmentColumn, AppointmentSheet, BookColumn } from "./inbox-appointment"
import { AnnotateCartContext, CartCaja, type CartToAnnotate } from "./inbox-cart"
import {
  ChannelIcon,
  type Chat,
  channels,
  type Draft,
  groupOf,
  initials,
  outsideWindowOf,
  untilWords,
  whenShort,
} from "./inbox-chat"
import { OrderPanelColumn, OrderSheet } from "./inbox-order"
import { type PanelRequest, ReviewPaymentContext } from "./inbox-panel"
import {
  answerNote,
  linesOf,
  useAnswerQuestion,
  useWaitingQuestions,
  type WaitingLine,
} from "./inbox-questions"
import { type ComposerAction, ReplyForm, TemplatesDrawer } from "./inbox-reply"
import { ReplyingTo, replyExtras } from "./inbox-replying"
import { CustomerPanel } from "./inbox-side"
import { messageDomId, PaymentBesideContext, Thread, type ThreadMark } from "./inbox-thread"
import { actionName, CHAT_SHORTCUTS, SELL } from "./lib/action-words"
import { api } from "./lib/api"
import { isServices } from "./lib/appointments"
import { dispatchSearch } from "./lib/dispatch"
import { fillHeight } from "./lib/fill-height"
import { taskOf } from "./lib/my-turn"
import { STEP, stepLabel } from "./lib/order-steps"
import { dayName, storeToday } from "./lib/orders"
import { addressChange } from "./lib/return-cases"
import type { ConversationView } from "./lib/sofi"
import { money } from "./lib/store"
import { useOrderDrawer, useOrderDrawerInPage } from "./order/drawer"
import type { OrderDraft } from "./orders"
import { Caja, OpenCajaContext } from "./sell"
import { useStoreChecklist } from "./setup-menu"
import { SofiOrb } from "./storefront/sofi-orb"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Las pantallas desde las que «Abrir el chat» llega aquí (`?from=`), con su nombre y su dirección
 * (para volver aunque la Bandeja se haya abierto sin historial, desde un enlace).
 */
const BACK_TO: Record<string, { name: string; to: string }> = {
  dispatch: { name: "Entregas", to: "/s/$id/dispatch" },
  orders: { name: "Pedidos", to: "/s/$id/orders" },
  customers: { name: "Clientes", to: "/s/$id/customers" },
  cash: { name: "Caja", to: "/s/$id/cash" },
  home: { name: "Bandeja", to: "/s/$id" },
}

/**
 * Dónde se quedó Entregas, dicho corto: «Repartidores, hoy». Sale de su dirección (`view`, `show`,
 * `day`; las viejas, `sort` y `center`, con `dispatchSearch`), la que se guarda en `?back=` al abrir
 * el chat desde un pedido.
 */
export function dispatchWords(search: string, timeZone: string): string | null {
  if (!search) return null
  const now = dispatchSearch(Object.fromEntries(new URLSearchParams(search)))
  const place =
    now.view === "week"
      ? "La semana"
      : now.show === "map"
        ? "Mapa"
        : now.show === "couriers"
          ? "Repartidores"
          : "Etapas"
  const day = now.day
  const today = storeToday(timeZone)
  return `${place}, ${day ? dayName(day, today).replace(/\.$/, "") : "hoy"}`
}

/** Cada columna de la Bandeja en la computadora: su tarjeta; entre ellas, el borde que se arrastra. */
const CARD = "h-full min-h-0 overflow-hidden bg-card"
const GAP = "w-px bg-border"

/** La fila «Tu tienda» de la lista: no es un chat, es lo de la tienda que no es de una clienta. */
const STORE_ROW = "tienda"
type View = "toca" | "todos"

export function InboxPage() {
  const { store, meId } = useStoreContext()
  if (!store.permissions.includes("sales.handle"))
    return (
      <EmptyState
        icon={MessageCircle}
        title="Tu rol no tiene acceso a los chats"
        description="Puedes mirar el Catálogo y los Ajustes de la tienda en el menú."
      />
    )
  return <Inbox key={store.id + meId} />
}

function Inbox() {
  const { store, meId } = useStoreContext()
  const base = `/api/stores/${store.id}`
  const client = useQueryClient()
  const listKey = ["inbox", store.id, meId]
  // Dos listas (lienzo de la Bandeja): lo que te toca y todos los chats.
  const [view, setView] = useState<View>("toca")
  const [query, setQuery] = useState("")
  // «Abrir el chat» desde un pedido (Entregas, Pedidos, Inicio): llega con su chat y de dónde
  // viene, y «Volver a…» deja aquella pantalla como estaba (es el paso de atrás del historial).
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const router = useRouter()
  const backTo = typeof raw.from === "string" ? BACK_TO[raw.from] : undefined
  const backSearch = typeof raw.back === "string" ? raw.back : ""
  const backWords =
    backTo && raw.from === "dispatch" ? dispatchWords(backSearch, store.timeZone) : null
  const [selected, select] = useState<string | null>(() =>
    typeof raw.chat === "string"
      ? raw.chat
      : raw.view === "store" || (typeof raw.order !== "string" && opensOnStore())
        ? STORE_ROW
        : null,
  )
  // Un `?chat=` nuevo con la Bandeja ya abierta (desde «Escribirle a» de un reclamo) abre ese chat.
  const urlChat = typeof raw.chat === "string" ? raw.chat : null
  useEffect(() => {
    if (urlChat) select(urlChat)
  }, [urlChat])
  const storePending = useStorePending()
  const setupLeft = useStoreChecklist(store, meId)?.progress.left ?? 0
  const [sheet, setSheet] = useState(false)
  // El pedido del costado: el que se abrió (`?order=`, desde la ficha o una acción) o el del chat.
  // El cajón del armazón se calla mientras tanto: el pedido se ve aquí, en la misma pieza.
  const urlOrder = typeof raw.order === "string" ? raw.order : null
  useOrderDrawerInPage(urlOrder !== null)
  const orderDrawer = useOrderDrawer()
  const [sideTab, setSideTab] = useState<"order" | "customer">("order")
  const [templates, setTemplates] = useState(false)
  const [files, setFiles] = useState<Record<string, { id: string; file: File }>>({})
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  // La pregunta de Sofi que se está respondiendo, en el chat donde se tocó.
  const [answering, setAnswering] = useState<{ chatId: string; line: WaitingLine } | null>(null)
  // El mensaje de la clienta que se está respondiendo: la respuesta sale citándolo.
  // «Que Sofi lo sepa para todas»: va marcada al responder lo que Sofi no supo.
  const [teach, setTeach] = useState(true)
  const [replying, setReplying] = useState<{
    chatId: string
    messageId: string
    text: string
  } | null>(null)
  const list = useQuery({
    queryKey: listKey,
    queryFn: () =>
      api<{
        chats: Chat[]
        connected: boolean
        whatsappLostAt?: string | null
        toDoCount?: number | null
        toDoWithoutChat?: number
        toDoOrderIds?: string[] | null
      }>(`${base}/inbox`),
    refetchInterval: 4000,
  })
  const chat = list.data?.chats.find((row) => row.id === selected)
  // Abierto en el teléfono: un chat o «Tu tienda» ocupan la pantalla.
  const opened = Boolean(chat) || selected === STORE_ROW
  // «+ Nueva venta»: la caja «Vender», para quien entrega y confirma pagos (como su entrada de antes).
  // En una tienda de servicios no hay caja de «Vender»: se agenda una cita.
  const services = isServices(store)
  const sells =
    !services &&
    store.permissions.includes("deliveries") &&
    store.permissions.includes("payments.confirm")
  const attachment = chat && files[chat.id]
  const refresh = async (chatId: string) => {
    await Promise.all([
      client.invalidateQueries({ queryKey: listKey }),
      client.invalidateQueries({ queryKey: ["inbox-thread", store.id, meId, chatId] }),
    ])
  }
  const upload = useMutation({
    mutationFn: async ({ chatId, id, file }: { chatId: string; id: string; file: File }) => {
      const form = new FormData()
      form.set("file", file)
      await api(`${base}/inbox/${chatId}/attachments/${id}`, { method: "POST", form })
    },
    onSuccess: async (_, input) => {
      // Ya salió: se quita, y un reintento del texto no lo vuelve a mandar.
      setFiles((previous) => {
        if (previous[input.chatId]?.id !== input.id) return previous
        const next = { ...previous }
        delete next[input.chatId]
        return next
      })
      await refresh(input.chatId)
    },
  })
  const outsideWindow = chat ? outsideWindowOf(chat) : false
  const needsTemplate =
    outsideWindow && (chat?.channel !== "whatsapp" || !drafts[chat.id]?.template)
  const related = chat?.customerId
    ? (list.data?.chats.filter((row) => row.customerId === chat.customerId) ?? [])
    : []
  // Una clienta, una fila: sus chats de otros canales se reúnen en el suyo.
  const firstOfCustomer = (rows: Chat[]) => {
    const seen = new Set<string>()
    return rows.filter((row) => {
      const key = row.customerId ?? row.id
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }
  // Buscar acota las tres pestañas a la vez. Busca el servidor (sin tildes, por nombre, teléfono,
  // lo escrito, el producto o el N.º de pedido); la lista de siempre sigue al día debajo.
  const needle = useDebounced(query.trim(), 250)
  const found = useQuery({
    queryKey: ["inbox-search", store.id, meId, needle],
    enabled: needle.length > 0,
    placeholderData: (previous) => previous,
    queryFn: async () =>
      new Set(
        (
          await api<{ chats: { id: string }[] }>(`${base}/inbox?q=${encodeURIComponent(needle)}`)
        ).chats.map((row) => row.id),
      ),
  })
  const matches = (row: Chat) => !needle || Boolean(found.data?.has(row.id))
  // «Te toca»: los chats con un mensaje para una persona o que atiende el equipo, y los de un pedido
  // que espera algo de quien mira (lo dice el servidor: `order.toDo`, el mismo dato de Entregas).
  // Un chat abierto entra con cualquier cosa por hacer en su pedido (pagos, empacar, un reclamo);
  // uno cerrado, solo si su pedido está en lo de hoy de Entregas.
  const toDoOf = (row: Chat) =>
    Boolean(row.order?.toDo && (!row.closedAt || list.data?.toDoOrderIds?.includes(row.order.id)))
  const inView = (row: Chat, v: View) => v === "todos" || groupOf(row) === "Te toca" || toDoOf(row)
  const rowsOf = (v: View) => {
    const rows = firstOfCustomer(
      (list.data?.chats ?? []).filter((row) => inView(row, v) && matches(row)),
    )
    // En «Todos», los cerrados van al final.
    return v === "todos"
      ? [...rows].sort((a, b) => Number(!!a.closedAt) - Number(!!b.closedAt))
      : rows
  }
  // Los pedidos sin chat (anotados en la tienda) se cuentan aparte: están en Entregas.
  const withoutChat = list.data?.toDoWithoutChat ?? 0
  const attentions = rowsOf(view)
  const today = storeToday(store.timeZone)
  // Con búsqueda en «Te toca», lo que solo coincide en «Todos» se avisa con un atajo.
  const elsewhere =
    needle && view === "toca"
      ? [{ view: "todos" as const, count: rowsOf("todos").length - attentions.length }].filter(
          (g) => g.count > 0,
        )
      : []
  const threadKey = ["inbox-thread", store.id, meId, selected]
  const thread = useQuery({
    queryKey: threadKey,
    enabled: Boolean(chat),
    refetchInterval: 4000,
    queryFn: async () =>
      (
        await api<{ conversation: ConversationView }>(
          `${base}/conversations/${selected}?history=linked`,
        )
      ).conversation,
  })
  // Los atajos (decisiones 8 y 12): el enlace de su pedido, pedirle el pago y, en WhatsApp, su
  // ubicación. Cada uno es una respuesta del equipo por el canal del chat.
  const shortcut = useMutation({
    mutationFn: (input: {
      chatId: string
      kind: "order" | "location" | "payment"
      orderId?: string
    }) =>
      api(`${base}/inbox/${input.chatId}/shortcut`, {
        method: "POST",
        body: {
          id: crypto.randomUUID(),
          kind: input.kind,
          ...(input.orderId ? { orderId: input.orderId } : {}),
        },
      }),
    onSuccess: (_, input) => {
      toast.success(CHAT_SHORTCUTS[input.kind].done)
      return refresh(input.chatId)
    },
  })
  const action = useMutation({
    mutationFn: (input: { chatId: string; action: string; messageId?: string }) =>
      api(`${base}/inbox/${input.chatId}`, { method: "POST", body: input }),
    onSuccess: (_, input) => refresh(input.chatId),
  })
  // La respuesta tiene su propia mutación: su error sale junto a «Responder», no en el aviso de «Atender yo».
  const reply = useMutation({
    mutationFn: (input: {
      chatId: string
      id: string
      text: string
      replyTo?: string
      teachSofi?: boolean
      template?: { name: string; language: string }
    }) =>
      api(`${base}/inbox/${input.chatId}`, { method: "POST", body: { action: "reply", ...input } }),
    onSuccess: async (_, input) => {
      // Solo se limpia si no se escribió nada más mientras salía: el `id` cambia con cada tecla.
      setDrafts((old) => {
        if (old[input.chatId]?.id !== input.id) return old
        const next = { ...old }
        delete next[input.chatId]
        return next
      })
      if (input.replyTo) setReplying((now) => (now?.messageId === input.replyTo ? null : now))
      await refresh(input.chatId)
    },
  })
  // Lo que la ficha no dice, respondido desde la caja: queda en la ficha y Sofi lo reparte.
  const answerQuestion = useAnswerQuestion(() => setAnswering(null))
  const open = (id: string) => {
    select(id)
    // Otro chat, su pedido: lo que se había abierto del anterior no pasa.
    if (urlOrder) orderDrawer.reset()
    setSideTab("order")
    setSheet(false)
    setAnnotating(null)
    setOrdering(null)
    action.reset()
  }
  // «Confirmar pago» bajo una captura: la ficha se abre (al costado o encima) en «Pedidos».
  const [panelRequest, setPanelRequest] = useState<PanelRequest | null>(null)
  // «Anotar este carrito» bajo un carrito de WhatsApp: el formulario del pedido con lo del carrito.
  const [annotating, setAnnotating] = useState<
    (CartToAnnotate & { customerId: string; threadId: string }) | null
  >(null)
  const closeAnnotating = useCallback(() => setAnnotating(null), [])
  // «Anotarle un pedido» o «Repetir pedido» desde la ficha: la caja al lado del chat (tablero 11).
  const [ordering, setOrdering] = useState<{
    draft: OrderDraft
    onCreated: (orderId: string) => void
    threadId: string
  } | null>(null)
  const closeOrdering = useCallback(() => setOrdering(null), [])
  const side =
    chat && thread.data ? (
      <CustomerPanel
        chat={chat}
        orders={thread.data.orders}
        base={base}
        busy={action.isPending}
        request={panelRequest}
        onUnlink={() => action.mutate({ chatId: chat.id, action: "unlink_customer" })}
        linked={() => {
          void list.refetch()
          void thread.refetch()
        }}
      />
    ) : null
  // En la Bandeja el menú queda en íconos: el espacio es del chat. Al salir vuelve como estaba.
  useIconSidebarWhileMounted()
  const desktop = useMediaQuery("(min-width: 1024px)")
  // Lista, chat (28 rem como mínimo) y ficha entran juntos desde ~1400 px; si no, la ficha se abre encima.
  const sideFits = useMediaQuery("(min-width: 1400px)")
  const [sideShown, setSideShown] = useState(() => readSideShown())
  // «Tu tienda» no es de una clienta: sin la columna de la ficha, ocupa ese ancho.
  const sideInline = desktop && sideFits && sideShown && selected !== STORE_ROW
  // El pago que ya se confirma en «Te toca», al lado: su mensaje en el chat no repite el botón.
  const selling = chat ? annotating?.threadId === chat.id || ordering?.threadId === chat.id : false
  const toDoBeside =
    sideInline && sideTab === "order" && !selling && (!urlOrder || urlOrder === chat?.order?.id)
      ? chat?.order?.toDo
      : null
  const paymentBeside = toDoBeside?.kind === "payment" ? toDoBeside.paymentId : null
  const layout = useSavedLayout(sideInline ? "gestoria:inbox:3" : "gestoria:inbox:2")
  const toggleSide = () => {
    const next = !sideShown
    setSideShown(next)
    writeSideShown(next)
  }
  const reviewPayment = (orderId: string) => {
    if (!chat) return
    setPanelRequest({ chatId: chat.id, orderId, n: Date.now() })
    setSideTab("customer")
    if (!(desktop && sideFits)) setSheet(true)
    else if (!sideShown) {
      setSideShown(true)
      writeSideShown(true)
    }
  }
  // Se abrió un pedido (desde la ficha o una acción): el costado lo muestra, donde esté la ficha.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando cambia el pedido abierto.
  useEffect(() => {
    if (!urlOrder) return
    setSideTab("order")
    if (!(desktop && sideFits)) setSheet(true)
    else if (!sideShown) {
      setSideShown(true)
      writeSideShown(true)
    }
  }, [urlOrder])
  const taking = !chat?.assignedToMe || Boolean(chat?.closedAt)
  const canWrite = Boolean(chat?.canReply && !chat.closedAt)
  // Lo que Sofi no supo: marcado en el chat de cada persona que preguntó, y en su fila de la lista.
  const waiting = useWaitingQuestions(store.id)
  const chatLines = chat ? linesOf(waiting, chat.id) : []
  const picked =
    chat && answering?.chatId === chat.id
      ? chatLines.find((line) => line.ids.join() === answering.line.ids.join())
      : undefined
  // La pregunta que se responde: la vista va a su mensaje, que queda resaltado.
  const goTo = (anchor?: string) => {
    if (anchor)
      requestAnimationFrame(() =>
        document
          .getElementById(messageDomId(anchor))
          ?.scrollIntoView({ block: "center", behavior: "smooth" }),
      )
  }
  const answer = (line: WaitingLine, anchor?: string) => {
    if (!chat) return
    setReplying(null)
    setAnswering({ chatId: chat.id, line })
    goTo(anchor)
  }
  const messages = thread.data?.messages ?? []
  // Responder lo que Sofi dejó: la respuesta sale por el chat de ese mensaje, citándolo.
  const replyTo = (messageId: string) => {
    const message = messages.find((m) => m.id === messageId)
    if (!message || !chat) return
    const source = message.sourceChatId ?? chat.id
    if (source !== chat.id) open(source)
    setAnswering(null)
    setTeach(true)
    setReplying({ chatId: source, messageId, text: message.text })
    goTo(messageId)
  }
  const replyingHere = replying && chat && replying.chatId === chat.id ? replying : null
  const anchorOf = (askedAt: string) => {
    // El último mensaje de la clienta antes de que Sofi marcara la pregunta: el que la hizo.
    const at = new Date(askedAt).getTime()
    return (thread.data?.messages ?? [])
      .filter((m) => m.author === "customer" && new Date(m.createdAt).getTime() <= at)
      .at(-1)?.id
  }
  const canAnswer = (messageId: string) => {
    const source = messages.find((m) => m.id === messageId)?.sourceChatId ?? chat?.id
    const row = list.data?.chats.find((c) => c.id === source)
    return Boolean(row?.canReply && !row.closedAt)
  }
  // El atajo manda el más reciente; con uno solo, se nombra.
  const sendable = (thread.data?.orders ?? []).filter(
    (o) => !o.test && o.state !== "cancelled" && (!chat || !o.chatId || o.chatId === chat.id),
  )
  const orderToSend: string | boolean =
    sendable.length === 1 ? sendable[0]?.number : sendable.length > 1
  // «Pedirle el pago»: el último pedido de este chat que todavía debe algo y no se cobra al recibir.
  const owing = sendable.filter(
    (o) => o.balance.dueCents > 0 && o.paymentCollection !== "on_delivery",
  )
  const toCharge = owing.at(-1)
  // Con casilla solo si el tema es de lo que Sofi no supo y la persona configura la tienda.
  const teachable = Boolean(
    replyingHere &&
      store.permissions.includes("settings") &&
      thread.data?.topics?.some((t) => t.messageId === replyingHere.messageId && t.teachable),
  )
  const NOT_KNOWN = "Sofi no lo sabe:"
  // «¿Dan boleta?» ya cierra la frase: el punto va solo si le falta.
  const sentence = (text: string) => (/[.?!…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)
  const topicMarks: ThreadMark[] = (thread.data?.topics ?? []).map((topic) => ({
    id: topic.id,
    at: topic.createdAt,
    anchor: topic.messageId ?? undefined,
    ...(topic.reason.startsWith(NOT_KNOWN)
      ? // Lo que Sofi no supo: «Responder», como en «Te toca» y «Tu tienda».
        {
          active: Boolean(topic.messageId && replying?.messageId === topic.messageId),
          ...(topic.messageId && canAnswer(topic.messageId)
            ? { onAnswer: () => replyTo(topic.messageId!) }
            : {}),
        }
      : addressChange(topic.reason) && topic.orderId
        ? // Mandó una ubicación de otra zona: se decide en «Cambiar el pedido», como en «Te toca».
          {
            active: false,
            openLabel: actionName("change"),
            onOpen: () => orderDrawer.open(topic.orderId!, "change"),
          }
        : // Un reclamo: el mismo botón de su «Te toca», que abre su ventana (ahí se resuelve y se
          // cierra). Para escribirle, la caja está debajo.
          {
            active: false,
            openLabel: actionName("topic"),
            onOpen: () => orderDrawer.openTopic(topic.id, topic.orderId),
          }),
    text: (
      <>
        <b className="font-semibold">
          {topic.reason.startsWith(NOT_KNOWN)
            ? "Pregunta para ti."
            : addressChange(topic.reason)
              ? "Cambio de dirección."
              : "Reclamo."}
        </b>{" "}
        {sentence(addressChange(topic.reason) ?? topic.reason.replace(/^Sofi no lo sabe:\s*/, ""))}{" "}
        {chat?.handler === "sofi" ? "Sofi sigue con lo demás." : "Este chat lo atiende el equipo."}
      </>
    ),
  }))
  const marks: ThreadMark[] = chat
    ? [
        ...topicMarks,
        ...chatLines.flatMap((line) => {
          const mine = line.askers.find((asker) => asker.conversationId === chat.id)
          if (!mine) return []
          // Lo que pasa después depende de quién atiende: Sofi sigue; si es el equipo, le toca a él.
          const next =
            mine.handler === "sofi" ? "Sofi sigue atendiendo." : "Este chat lo atiende el equipo."
          const anchor = mine.messageId ?? anchorOf(mine.askedAt)
          return [
            {
              id: line.ids.join(),
              at: mine.askedAt,
              anchor,
              active: picked?.ids.join() === line.ids.join(),
              onAnswer: () => answer(line, anchor),
              text: (
                <>
                  <b className="font-semibold">Pregunta para ti.</b> Sofi no tiene en la ficha de{" "}
                  {line.product} «{line.question}» y lo dejó para ti. {next}
                </>
              ),
            },
          ]
        }),
      ]
    : []
  // Lo que espera respuesta, en el orden del chat: la barra de arriba de la caja lleva al primero.
  const order = new Map(messages.map((m, i) => [m.id, i]))
  const waitingMarks = marks
    .filter((m) => m.anchor)
    .sort((a, b) => (order.get(a.anchor!) ?? 0) - (order.get(b.anchor!) ?? 0))
  // La pregunta de la ficha que se responde: su mensaje, citado sobre la caja.
  const pickedAnchor = picked ? marks.find((m) => m.id === picked.ids.join())?.anchor : undefined
  const pickedAsked = picked
    ? {
        text:
          messages.find((m) => m.id === pickedAnchor)?.text ??
          `«${picked.question}» · ${picked.product}`,
      }
    : null
  const answerHere = async (input: { chatId: string; id: string; text: string }) => {
    if (!picked) return
    await answerQuestion.mutateAsync({ line: picked, answer: input.text })
    // Si este chat lo atiende el equipo, Sofi no se lo dice: sale aquí, citando su pregunta.
    const mine = picked.askers.find((asker) => asker.conversationId === input.chatId)
    if (mine?.handler === "person")
      await reply.mutateAsync({ ...input, ...(pickedAnchor ? { replyTo: pickedAnchor } : {}) })
    else
      setDrafts((old) => {
        const next = { ...old }
        delete next[input.chatId]
        return next
      })
  }
  const openCajaFor = chat
    ? (request: { draft: OrderDraft; onCreated: (orderId: string) => void }) => {
        setAnnotating(null)
        setSheet(false)
        const sent = messages.findLast((m) => typeof m.locationUse === "object")?.whatsapp
        const location = sent?.kind === "location" ? sent.mapUrl : undefined
        setOrdering({ ...request, draft: { ...request.draft, location }, threadId: chat.id })
      }
    : null
  // El «+» de la caja (lienzo de la Bandeja): lo que antes eran atajos sueltos, en un solo lugar.
  const composerActions: ComposerAction[] = chat
    ? [
        ...(sells && chat.customerId && openCajaFor
          ? [
              {
                label: SELL,
                icon: <ShoppingCart className="size-4" aria-hidden />,
                onSelect: () =>
                  openCajaFor({
                    draft: {
                      customer: { id: chat.customerId!, name: chat.name ?? "Clienta", phone: null },
                      ...(chat.channel !== "web"
                        ? { channel: orderChannelOf(chat.channel), conversationId: chat.id }
                        : {}),
                    },
                    onCreated: () => void refresh(chat.id),
                  }),
              },
            ]
          : []),
        ...(!outsideWindow && toCharge
          ? [
              {
                label:
                  sendable.length > 1
                    ? `${CHAT_SHORTCUTS.payment.name} del pedido ${toCharge.number}`
                    : CHAT_SHORTCUTS.payment.name,
                icon: <Banknote className="size-4" aria-hidden />,
                disabled: shortcut.isPending,
                onSelect: () =>
                  shortcut.mutate({ chatId: chat.id, kind: "payment", orderId: toCharge.id }),
              },
            ]
          : []),
        ...(!outsideWindow && chat.channel === "whatsapp"
          ? [
              {
                label: CHAT_SHORTCUTS.location.name,
                icon: <MapPin className="size-4" aria-hidden />,
                disabled: shortcut.isPending,
                onSelect: () => shortcut.mutate({ chatId: chat.id, kind: "location" }),
              },
            ]
          : []),
        ...(!outsideWindow && orderToSend
          ? [
              {
                label:
                  orderToSend === true
                    ? CHAT_SHORTCUTS.order.name
                    : `${CHAT_SHORTCUTS.order.name} ${orderToSend}`,
                icon: <Send className="size-4" aria-hidden />,
                disabled: shortcut.isPending,
                onSelect: () => shortcut.mutate({ chatId: chat.id, kind: "order" }),
              },
            ]
          : []),
        ...(chat.channel === "whatsapp"
          ? [
              {
                label: "Mensaje aprobado",
                icon: <FileText className="size-4" aria-hidden />,
                onSelect: () => setTemplates(true),
              },
            ]
          : []),
      ]
    : []
  const sideTitle = chat?.name
    ? `Ficha de ${chat.name.split(" ")[0]}`
    : services
      ? "Clienta y cita"
      : "Clienta y pedido"
  const chatsColumn = (
    <aside
      aria-label="Chats"
      // Los chats van sobre el fondo del costado, sin tarjetas: la conversación es la zona blanca.
      className={cn("flex h-full min-h-0 min-w-0 flex-col", opened && "max-lg:hidden")}
    >
      {desktop ? (
        <div data-inbox="title">
          <StoreHeader title="Bandeja" />
        </div>
      ) : null}
      <div data-inbox="search" className="flex flex-col gap-2 p-2 pb-1">
        <div className="flex items-center gap-2">
          <InputGroup className="flex-1">
            <InputGroupAddon>
              <Search aria-hidden />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              aria-label="Buscar chats"
              placeholder={services ? "Buscar cliente o venta" : "Buscar cliente o pedido"}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </InputGroup>
          {sells ? (
            // Con su nombre: un «+» solo no dice qué agrega.
            <Button
              className="min-h-11 shrink-0 rounded-full sm:min-h-9"
              render={<Link to="/s/$id/sell" params={{ id: store.id }} />}
            >
              <ShoppingCart aria-hidden />
              Vender
            </Button>
          ) : null}
        </div>
        <Tabs value={view} onValueChange={(next) => setView(next as View)}>
          <TabsList aria-label="Chats" className="grid w-full grid-cols-2 content-center">
            <TabsTrigger value="toca" className="touch:min-h-11">
              Te toca
              {list.data ? (
                <span className="tabular-nums opacity-80"> · {rowsOf("toca").length}</span>
              ) : null}
            </TabsTrigger>
            <TabsTrigger value="todos" className="touch:min-h-11">
              Todos
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {/* Lo de la tienda que no es de una clienta (el efectivo, reponer, Argos…): su propia fila. */}
        <button
          type="button"
          data-inbox="store"
          aria-current={selected === STORE_ROW}
          onClick={() => open(STORE_ROW)}
          // En su tarjeta, como en el lienzo: no es una clienta más de la lista.
          className="flex w-full items-center gap-3 rounded-xl border p-2.5 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring aria-current:border-primary/25 aria-current:bg-primary-soft/60"
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary-soft-foreground">
            <Store className="size-5" aria-hidden />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <strong className="font-semibold">Tu tienda</strong>
            <span
              className={cn(
                "truncate text-xs",
                storePending.count || setupLeft
                  ? "font-semibold text-primary"
                  : "text-muted-foreground",
              )}
            >
              {storePending.count
                ? storePending.count === 1
                  ? "1 cosa de la tienda te toca"
                  : `${storePending.count} cosas de la tienda te tocan`
                : setupLeft
                  ? setupLeft === 1
                    ? "Para vender te falta 1 cosa"
                    : `Para vender te faltan ${setupLeft} cosas`
                  : "Todo al día"}
            </span>
          </span>
          <Pin className="inbox-pinned" aria-hidden />
        </button>
      </div>
      <ScrollArea className="min-h-0 flex-1">
        {list.isPending ? (
          <LoadingState message="Cargando chats" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : attentions.length || (view === "toca" && withoutChat > 0) ? (
          <ul className="flex flex-col gap-0.5 py-1.5 pr-3.5 pl-2">
            {attentions.map((row) => (
              <li key={row.id}>
                <ChatRow
                  chat={row}
                  current={row.id === selected}
                  draft={drafts[row.id]?.text}
                  waiting={row.marks ?? 0}
                  currency={store.currency}
                  today={today}
                  onOpen={() => open(row.id)}
                />
              </li>
            ))}
            {elsewhere.length ? (
              <li>
                <ElsewhereNote groups={elsewhere} onPick={setView} />
              </li>
            ) : null}
            {view === "toca" && withoutChat > 0 ? (
              <li>
                <Link
                  className="flex min-h-11 items-center justify-center px-3 text-sm font-medium text-primary hover:underline"
                  to="/s/$id/dispatch"
                  params={{ id: store.id }}
                >
                  {withoutChat} más sin chat: míralas en Entregas ›
                </Link>
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <MessageCircle className="size-6" aria-hidden />
            {elsewhere.length ? <ElsewhereNote groups={elsewhere} onPick={setView} /> : null}
            <p>
              {needle
                ? elsewhere.length
                  ? `En «Te toca» ningún chat coincide con «${needle}».`
                  : `Ningún chat coincide con «${needle}».`
                : list.data.chats.length || list.data.connected
                  ? "No hay chats en esta lista."
                  : "Todavía no hay un canal conectado."}
            </p>
            {!list.data.connected && store.permissions.includes("settings") && (
              <Link
                className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
                to="/s/$id/settings/integrations"
                params={{ id: store.id }}
              >
                Ir a Integraciones
              </Link>
            )}
          </div>
        )}
      </ScrollArea>
    </aside>
  )
  const chatColumn = chat ? (
    <section
      aria-label={`Chat con ${chat.name ?? "la clienta"}`}
      className="flex h-full min-h-0 min-w-0 flex-col bg-card"
    >
      <header className="flex flex-wrap items-center gap-2 border-b px-2 py-2 sm:flex-nowrap sm:px-3">
        <Button
          className="size-11 lg:hidden"
          size="icon"
          variant="ghost"
          aria-label="Volver a la lista"
          onClick={() => select(null)}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Button>
        {backTo ? (
          <Button
            className="min-h-11 sm:min-h-9"
            variant="outline"
            onClick={() =>
              router.history.canGoBack()
                ? router.history.back()
                : // Sin historial (un enlace): a la misma dirección, con su vista, su día, sus filtros y su pedido.
                  router.history.push(
                    `${backTo.to.replace("$id", store.id)}${backSearch ? `?${backSearch}` : ""}`,
                  )
            }
          >
            <ChevronLeft aria-hidden />
            Volver a {services && raw.from === "orders" ? "Ventas" : backTo.name}
            {backWords ? (
              <span className="font-normal text-muted-foreground"> · {backWords}</span>
            ) : null}
          </Button>
        ) : null}
        <Avatar size="lg" data-inbox="avatar">
          <AvatarFallback className="bg-primary/10 font-semibold text-primary">
            {initials(chat.name, chat.channel)}
          </AvatarFallback>
        </Avatar>
        <div className="mr-auto min-w-0 flex-1">
          <h2 className="truncate font-semibold leading-tight">
            {/* Su nombre lleva a su ficha, como en la Bandeja de las clínicas. */}
            {chat.customerId ? (
              <Link
                to="/s/$id/customers/$customerId"
                params={{ id: store.id, customerId: chat.customerId }}
                className="rounded-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {chat.name ?? "Clienta"}
              </Link>
            ) : (
              (chat.name ?? "Clienta")
            )}
          </h2>
          <p className="truncate text-xs text-muted-foreground">
            <ChannelIcon channel={chat.channel} className="mr-1 inline size-3.5 align-[-3px]" />
            {channels[chat.channel]} · {chat.assignedTo ?? groupOf(chat)}
          </p>
        </div>
        {/* En el teléfono, las acciones van en su fila: el nombre y el estado se leen enteros. */}
        <div className="flex gap-2">
          {/* Quién atiende se cambia en la caja de escribir; aquí, solo volver a abrir un chat
              cerrado (o uno que no se puede responder) y cerrarlo. */}
          {chat.closedAt || !canWrite ? (
            <Button
              disabled={action.isPending}
              size="sm"
              variant={taking ? "default" : "outline"}
              className="min-h-11 sm:min-h-8"
              onClick={() => action.mutate({ chatId: chat.id, action: taking ? "take" : "return" })}
            >
              {taking ? "Atender yo" : "Devolver a Sofi"}
            </Button>
          ) : null}
          {!chat.closedAt && (
            <Button
              disabled={action.isPending}
              variant="ghost"
              size="sm"
              className="desktop-only min-h-11 sm:min-h-8"
              onClick={() => action.mutate({ chatId: chat.id, action: "close" })}
            >
              Cerrar chat
            </Button>
          )}
        </div>
        {desktop && sideFits ? (
          // Para escribir con todo el ancho; vuelve con «Ver ficha» y se recuerda.
          // Con la ficha a la vista basta el ícono: el encabezado es del nombre de la clienta.
          <Button
            className={cn("min-h-11 sm:min-h-8", sideShown && "min-w-11 sm:min-w-8")}
            variant="outline"
            size={sideShown ? "icon" : "sm"}
            aria-label={sideShown ? "Ocultar ficha" : undefined}
            title={sideShown ? "Ocultar ficha" : undefined}
            aria-pressed={!sideShown}
            onClick={toggleSide}
          >
            <PanelRight className="size-4" aria-hidden />
            {sideShown ? null : "Ver ficha"}
          </Button>
        ) : (
          <Button
            className="min-h-11 min-w-11 sm:min-h-8"
            variant="outline"
            size="sm"
            onClick={() => setSheet(true)}
          >
            <PanelRight className="size-4" aria-hidden />
            {/* En el teléfono, corto y a la vista: ahí están su pedido, sus pasos y su ficha. */}
            <span aria-hidden className="sm:hidden">
              {services ? "Cita" : chat.order ? "Pedido" : "Ficha"}
            </span>
            <span className="max-sm:sr-only">{sideTitle}</span>
          </Button>
        )}
        {chat.closedAt ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon"
                  className="phone-only size-11"
                  aria-label="Más del chat"
                />
              }
            >
              <EllipsisVertical className="size-5" aria-hidden />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem
                className="min-h-11"
                disabled={action.isPending}
                onClick={() => action.mutate({ chatId: chat.id, action: "close" })}
              >
                Cerrar chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </header>
      {action.error && (
        <p role="alert" className="border-b bg-destructive/5 px-4 py-2 text-sm text-destructive">
          {action.error.message}
        </p>
      )}
      <ReviewPaymentContext.Provider value={reviewPayment}>
        <AnnotateCartContext.Provider
          value={((customerId) =>
            customerId
              ? (cart: CartToAnnotate) => {
                  setOrdering(null)
                  setSheet(false)
                  setAnnotating({ ...cart, customerId, threadId: chat.id })
                }
              : null)(chat.customerId)}
        >
          <PaymentBesideContext.Provider value={paymentBeside}>
            <Thread
              key={`thread-${chat.id}`}
              chat={chat}
              storeId={store.id}
              currency={store.currency}
              base={base}
              messages={thread.data?.messages}
              orders={thread.data?.orders}
              pending={thread.isPending}
              error={thread.error}
              retry={() => void thread.refetch()}
              marks={marks}
              services={store.sells === "services"}
            />
          </PaymentBesideContext.Provider>
        </AnnotateCartContext.Provider>
      </ReviewPaymentContext.Provider>
      <div className="flex flex-col gap-2 border-t bg-card p-2 sm:p-3">
        {/* Responder es una sola forma: lo que la ficha no dice también se responde en la caja. */}
        {
          <>
            {picked && pickedAsked ? (
              <ReplyingTo
                name={chat.name}
                channel={chat.channel}
                replying={pickedAsked}
                note={answerNote(picked, chat.id, store.permissions.includes("settings"))}
                teachable={false}
                teach={false}
                onTeach={() => undefined}
                onRemove={() => setAnswering(null)}
              />
            ) : replyingHere ? (
              <ReplyingTo
                name={chat.name}
                channel={chat.channel}
                replying={replyingHere}
                teachable={teachable}
                teach={teach}
                onTeach={setTeach}
                onRemove={() => setReplying(null)}
              />
            ) : waitingMarks.length ? (
              <button
                type="button"
                className="flex min-h-11 items-center gap-2 rounded-xl bg-muted px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
                onClick={() => goTo(waitingMarks[0]?.anchor)}
              >
                <span aria-hidden className="size-2 shrink-0 rounded-full bg-primary" />
                <span className="min-w-0 flex-1 font-medium">
                  {waitingMarks.length === 1
                    ? "1 mensaje espera tu respuesta"
                    : `${waitingMarks.length} mensajes esperan tu respuesta`}
                </span>
                <span className="shrink-0 font-medium text-primary">Ir al primero</span>
              </button>
            ) : null}
            {!chat.closedAt && !chat.canReply ? (
              // Un solo aviso, con su porqué y su salida (como la Bandeja de las clínicas).
              <div className="flex flex-wrap items-center gap-2 rounded-xl bg-muted px-3 py-2.5 text-sm">
                <p className="min-w-0 flex-1 text-pretty">
                  {chat.channel === "web"
                    ? "Escribió en el chat de tu tienda en línea: desde aquí no se le responde. La conversación sigue por tu WhatsApp."
                    : store.demo && !chat.accountConnected
                      ? `Chat de ejemplo de la tienda de demo: no hay un ${channels[chat.channel]} de verdad detrás, así que desde aquí no se le responde.`
                      : chat.accountConnected
                        ? `Este chat es solo historial: no trae con qué responderle por ${channels[chat.channel]}. Cuando vuelva a escribir, le respondes desde aquí.`
                        : `La cuenta de ${channels[chat.channel]} por la que te escribió ya no está conectada a la tienda: lo que escribas no le llegaría.${store.permissions.includes("settings") ? " Vuelve a conectarla para responderle desde aquí." : " Avísale al dueño para que la vuelva a conectar."}`}
                </p>
                {chat.channel !== "web" &&
                !chat.accountConnected &&
                !store.demo &&
                store.permissions.includes("settings") ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11 bg-background sm:min-h-8"
                    render={<Link to="/s/$id/settings/integrations" params={{ id: store.id }} />}
                  >
                    Conectar {channels[chat.channel]}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {chat.closedAt ? (
              <p className="rounded-xl bg-muted px-3 py-2.5 text-sm text-muted-foreground">
                Chat cerrado. Con «Atender yo» lo vuelves a abrir.
              </p>
            ) : null}
            {/* En WhatsApp lo dice la caja misma y al tocarla se elige el mensaje aprobado. */}
            {canWrite && outsideWindow && chat.channel !== "whatsapp" ? (
              <p className="rounded-xl bg-muted px-3 py-2 text-sm text-pretty">
                Pasaron 24 horas desde su último mensaje. Podrás responder cuando la clienta vuelva
                a escribir.
              </p>
            ) : null}
            {shortcut.isError && shortcut.variables.chatId === chat.id && (
              <p role="alert" className="px-1 text-sm text-destructive">
                {shortcut.error.message}
              </p>
            )}
            {canWrite ? (
              <ReplyForm
                key={`reply-${chat.id}`}
                chat={chat}
                draft={drafts[chat.id]}
                needsTemplate={!!needsTemplate && !picked}
                {...(chat.channel === "whatsapp" && !picked
                  ? { onNeedTemplate: () => setTemplates(true) }
                  : {})}
                onDraft={(draft) => setDrafts((old) => ({ ...old, [chat.id]: draft }))}
                send={(input) =>
                  picked
                    ? answerHere(input)
                    : reply.mutateAsync({
                        ...input,
                        ...replyExtras(replyingHere, teachable, teach),
                      })
                }
                busy={reply.isPending || upload.isPending || answerQuestion.isPending}
                // La línea de arriba de la caja, solo si hay algo que elegir o saber (lienzo de la
                // Bandeja): por cuál de sus canales sale, o que va un mensaje aprobado.
                header={
                  related.length > 1 || drafts[chat.id]?.template ? (
                    <>
                      {related.length > 1 ? (
                        <span className="inline-flex items-center gap-1">
                          Responder por
                          <Select
                            items={Object.fromEntries(
                              related.map((row) => [
                                row.id,
                                channels[row.channel] + (row.canReply ? "" : " · historial"),
                              ]),
                            )}
                            value={chat.id}
                            onValueChange={(next) => next && open(String(next))}
                          >
                            <SelectTrigger
                              size="sm"
                              aria-label="Canal de respuesta"
                              className="h-7 w-auto gap-1 border-none bg-transparent px-1.5 font-semibold text-foreground shadow-none hover:bg-muted"
                            >
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {related.map((row) => (
                                <SelectItem key={row.id} value={row.id} data-value={row.id}>
                                  {channels[row.channel]}
                                  {row.canReply ? "" : " · historial"}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </span>
                      ) : null}
                      {drafts[chat.id]?.template ? (
                        <span className="font-medium text-primary">Mensaje aprobado</span>
                      ) : null}
                    </>
                  ) : undefined
                }
                {...(!outsideWindow
                  ? {
                      file: attachment,
                      onPickFile: (file: File) => {
                        setFiles((previous) => ({
                          ...previous,
                          [chat.id]: { file, id: crypto.randomUUID() },
                        }))
                        upload.reset()
                      },
                      onRemoveFile: () =>
                        setFiles((previous) => {
                          const next = { ...previous }
                          delete next[chat.id]
                          return next
                        }),
                      uploadFile: () =>
                        attachment
                          ? upload.mutateAsync({ chatId: chat.id, ...attachment })
                          : Promise.resolve(),
                    }
                  : {})}
                actions={composerActions}
                handler={{
                  sofi: chat.handler === "sofi" && !chat.assignedToMe,
                  label:
                    chat.handler === "sofi" && !chat.assignedToMe
                      ? "Sofi atiende"
                      : chat.assignedToMe
                        ? "Atiendes tú"
                        : `Atiende ${chat.assignedTo ?? "el equipo"}`,
                  hint: taking
                    ? "Toca para atender yo: Sofi deja de responder en este chat"
                    : "Tocar para devolvérselo a Sofi",
                  busy: action.isPending,
                  onToggle: () =>
                    action.mutate({ chatId: chat.id, action: taking ? "take" : "return" }),
                }}
              />
            ) : null}
          </>
        }
      </div>
      {chat.channel === "whatsapp" && canWrite ? (
        <TemplatesDrawer
          key={`templates-${chat.id}`}
          path={`${base}/inbox/${chat.id}/templates`}
          open={templates}
          onClose={() => setTemplates(false)}
          choose={(text, name, language) =>
            setDrafts((old) => ({
              ...old,
              [chat.id]: { text, template: { name, language }, id: crypto.randomUUID() },
            }))
          }
        />
      ) : null}
    </section>
  ) : selected === STORE_ROW ? (
    <section aria-label="Tu tienda" className="flex h-full min-h-0 min-w-0 flex-col bg-card">
      <header className="flex items-center gap-2 border-b px-2 py-2 lg:hidden">
        <Button
          className="size-11"
          size="icon"
          variant="ghost"
          aria-label="Volver a la lista"
          onClick={() => select(null)}
        >
          <ArrowLeft className="size-5" aria-hidden />
        </Button>
        <strong className="font-semibold">Tu tienda</strong>
      </header>
      <ScrollArea className="min-h-0 flex-1">
        <div className="p-4 sm:p-6">
          <StorePending created={raw.created === 1 || raw.created === "1"} />
        </div>
      </ScrollArea>
    </section>
  ) : (
    <div className="hidden h-full min-h-0 flex-col items-center justify-center gap-3 bg-canvas/60 p-8 text-center lg:flex">
      <SofiOrb size={56} />
      <p className="font-medium">Elige un chat para atenderlo.</p>
      <p className="max-w-xs text-sm text-muted-foreground">
        En «Te toca» están los chats que esperan algo de ti; en «Todos», también los que Sofi lleva
        sola.
      </p>
    </div>
  )
  // El pedido que se ve: el abierto o el del chat. Sin pedido, la ficha de la clienta, como siempre.
  const shownOrderId = urlOrder ?? chat?.order?.id ?? null
  // Sin chat (en «Tu tienda»), el pedido que se abrió también se ve: un reclamo, un aviso de la tienda.
  const showOrder = Boolean(shownOrderId && sideTab === "order" && (chat || urlOrder))
  // Una clienta de una tienda de servicios sin cita: su pestaña «Cita» ofrece «Agendar cita».
  const showBook = Boolean(services && chat && !shownOrderId && sideTab === "order")
  const customerSide = (
    <ScrollArea className="min-h-0 flex-1">
      <div className={cn("p-4", desktop && "mt-3 mr-3 rounded-2xl border bg-card")}>
        {side ?? (
          <p className="pt-8 text-center text-sm text-muted-foreground">
            Aquí verás a la clienta y sus pedidos.
          </p>
        )}
      </div>
    </ScrollArea>
  )
  const sideTabs =
    chat && (shownOrderId || services) ? (
      <Tabs
        value={sideTab}
        onValueChange={(next) => setSideTab(next as "order" | "customer")}
        className={desktop ? "" : "border-b p-2"}
      >
        <TabsList
          aria-label={services ? "Cita y clienta" : "Pedido y clienta"}
          className="grid w-full grid-cols-2 content-center"
        >
          <TabsTrigger value="order" className="touch:min-h-11">
            {services ? "Cita" : "Pedido"}
          </TabsTrigger>
          <TabsTrigger value="customer" className="touch:min-h-11">
            Clienta
          </TabsTrigger>
        </TabsList>
      </Tabs>
    ) : null
  const sideColumn = (
    <aside
      aria-label={services ? "Clienta y cita" : "Clienta y pedido"}
      className="flex h-full min-h-0 flex-col"
    >
      {sideTabs}
      {showOrder && shownOrderId ? (
        services ? (
          <AppointmentColumn key={shownOrderId} orderId={shownOrderId} />
        ) : (
          <OrderPanelColumn key={shownOrderId} orderId={shownOrderId} />
        )
      ) : showBook && chat ? (
        <BookColumn chat={chat} />
      ) : (
        customerSide
      )}
    </aside>
  )

  // La caja de «Vender» al lado del chat: el carrito de WhatsApp o lo que se anota desde la ficha.
  const cajaClose = desktop ? "Cerrar" : "Volver al chat"
  const caja =
    chat && annotating?.threadId === chat.id ? (
      <CartCaja
        key={annotating.messageId}
        customerId={annotating.customerId}
        cart={annotating}
        onClose={closeAnnotating}
        closeLabel={cajaClose}
      />
    ) : chat && ordering?.threadId === chat.id ? (
      <Caja
        key={`${ordering.draft.customer.id}-${ordering.draft.number ?? "nuevo"}`}
        use={{
          kind: "order",
          draft: ordering.draft,
          onCreated: (orderId) => {
            setOrdering(null)
            ordering.onCreated(orderId)
          },
        }}
        onClose={closeOrdering}
        closeLabel={cajaClose}
      />
    ) : null
  const openCaja = openCajaFor

  return (
    <OpenCajaContext.Provider value={openCaja}>
      {desktop && !caja ? null : (
        <div data-inbox="title" className={cn(opened && "max-lg:hidden")}>
          <StoreHeader title="Bandeja" />
        </div>
      )}
      {list.data?.whatsappLostAt ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
        >
          <p>
            <b>WhatsApp está desconectado</b> desde {untilWords(list.data.whatsappLostAt, 0)}. Los
            chats nuevos no están llegando.
            {store.permissions.includes("settings") ? "" : " Avísale al dueño."}
          </p>
          {store.permissions.includes("settings") ? (
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
              to="/s/$id/settings/integrations/whatsapp"
              params={{ id: store.id }}
            >
              Volver a conectar
            </Link>
          ) : null}
        </div>
      ) : null}
      <div
        data-inbox="root"
        data-open={opened ? "" : undefined}
        ref={fillHeight}
        className={cn(
          // En la computadora, tres tarjetas sobre el fondo (lienzo de la Bandeja), separadas por
          // el borde que se arrastra; en el teléfono, una sola.
          "min-h-[30rem]",
          !desktop && "overflow-hidden rounded-2xl border bg-card shadow-xs",
          "lg:h-[calc(100dvh_-_var(--fill-top,8.5rem)_-_1.5rem)]",
          desktop ? "flex" : "grid",
          // En el teléfono el chat abierto ocupa la pantalla, con la caja de respuesta abajo.
          opened
            ? "max-lg:h-[calc(100dvh_-_var(--fill-top,5rem)_-_0.75rem)]"
            : "max-lg:min-h-[60dvh]",
        )}
      >
        {desktop && caja ? (
          // Armando un pedido: el chat a la izquierda, sin taparlo, y la caja al lado (tablero 11).
          <div className="flex min-h-0 min-w-0 flex-1">
            <div className="flex w-[26rem] shrink-0 flex-col overflow-hidden rounded-2xl border bg-card">
              {chatColumn}
            </div>
            <div className="w-3 shrink-0" />
            <div className="min-w-0 flex-1 overflow-hidden rounded-2xl border bg-card">{caja}</div>
          </div>
        ) : desktop ? (
          // Tres paneles que se ensanchan arrastrando su borde (o con las flechas); el ancho se recuerda.
          <ResizablePanelGroup
            orientation="horizontal"
            className="min-h-0 flex-1"
            defaultLayout={layout.saved}
            onLayoutChanged={layout.save}
          >
            <ResizablePanel id="chats" defaultSize="23rem" minSize="17rem" maxSize="32rem">
              <div className={CARD}>{chatsColumn}</div>
            </ResizablePanel>
            <ResizableHandle withHandle className={GAP} />
            <ResizablePanel id="chat" minSize="28rem" className="flex min-h-0 min-w-0 flex-col">
              <div className={CARD}>{chatColumn}</div>
            </ResizablePanel>
            {sideInline ? (
              <>
                <ResizableHandle withHandle className={GAP} />
                <ResizablePanel id="ficha" defaultSize="22rem" minSize="18rem" maxSize="36rem">
                  {/* Sin tarjeta propia: sus partes son tarjetas sobre el fondo (lienzo de la Bandeja). */}
                  <div className="h-full min-h-0 overflow-hidden">{sideColumn}</div>
                </ResizablePanel>
              </>
            ) : null}
          </ResizablePanelGroup>
        ) : (
          <>
            {chatsColumn}
            {chatColumn}
          </>
        )}
      </div>
      {sheet && !sideInline && showOrder && shownOrderId ? (
        // El pedido a pantalla completa con «‹ Volver»: tapa la barra de abajo (tablero del celular).
        services ? (
          <AppointmentSheet
            key={shownOrderId}
            orderId={shownOrderId}
            onCustomer={() => setSideTab("customer")}
            onBack={() => {
              setSheet(false)
              if (urlOrder) orderDrawer.reset()
            }}
          />
        ) : (
          <OrderSheet
            key={shownOrderId}
            orderId={shownOrderId}
            onCustomer={() => setSideTab("customer")}
            onBack={() => {
              setSheet(false)
              if (urlOrder) orderDrawer.reset()
            }}
          />
        )
      ) : null}
      {sheet && !sideInline && !showOrder && (
        <DetailDrawer
          open
          title={sideTitle}
          closeLabel="Volver al chat"
          // Encima del chat, no al costado: el espacio de la Bandeja es del chat (tablero 3).
          dock={false}
          onClose={() => setSheet(false)}
        >
          {side}
        </DetailDrawer>
      )}
      {/* En el teléfono la caja ocupa la pantalla, con «Volver al chat» arriba. */}
      {!desktop && caja ? <div className="fixed inset-0 z-50 bg-background">{caja}</div> : null}
    </OpenCajaContext.Provider>
  )
}

/**
 * En computadora la Bandeja abre en «Tu tienda», con lo que toca hoy, y no en un panel vacío que
 * pide elegir un chat. En el teléfono se ve primero la lista.
 */
const opensOnStore = () =>
  typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches

/** Un chat en la lista: quién, por dónde, por qué te espera y lo último que se dijo (o tu borrador). */
function ChatRow({
  chat,
  current,
  draft,
  waiting: marked,
  currency,
  today,
  onOpen,
}: {
  chat: Chat
  current: boolean
  draft: string | undefined
  /** Los mensajes de la clienta que esperan a una persona. */
  waiting: number
  currency: string
  /** El día de la tienda, para decir la acción del pedido como en Entregas. */
  today: string
  onOpen: () => void
}) {
  const services = isServices(useStoreContext().store)
  const paid = chat.pendingPaymentCents ?? 0
  // «0049 · Vuelve a la tienda · Pasar a…»: la etapa y lo que toca son los del servidor (`order`).
  const order = chat.order
  const task = order?.toDo ? taskOf(order.toDo, (cents) => money(cents, currency), today) : null
  const waiting = groupOf(chat) === "Te toca"
  const yours = Boolean(task || marked || paid || (waiting && chat.reason))
  // Debajo del nombre, una sola línea: lo que te toca o, si nada, el pedido y lo último que se dijo.
  // El canal ya lo dice su icono.
  const quiet = [
    !yours && order ? `${order.number} · ${stepLabel(order.step, services)}` : null,
    chat.closedAt ? "Cerrado" : null,
    !yours && chat.preview ? chat.preview : null,
  ]
    .filter(Boolean)
    .join(" · ")
  return (
    <button
      type="button"
      data-inbox="row"
      aria-current={current}
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-xl border border-transparent px-2.5 py-2 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring aria-current:border-primary/25 aria-current:bg-primary-soft/60"
    >
      <Avatar size="lg" className="mt-0.5">
        <AvatarFallback className="bg-muted font-semibold">
          {initials(chat.name, chat.channel)}
        </AvatarFallback>
        <AvatarBadge className="size-4! bg-background text-foreground [&>svg]:size-3!">
          <ChannelIcon channel={chat.channel} />
        </AvatarBadge>
      </Avatar>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <strong className="min-w-0 flex-1 truncate font-semibold">
            {chat.name ?? "Clienta"}
          </strong>
          {/* El canal se ve en su icono; para el lector de pantalla va detrás del nombre. */}
          <span className="sr-only">{channels[chat.channel]}</span>
          <time
            dateTime={chat.updatedAt}
            data-new={marked ? "" : undefined}
            className="shrink-0 text-xs text-muted-foreground"
          >
            {whenShort(chat.updatedAt)}
          </time>
        </span>
        {/* Una línea con lo que pasa (lienzo de la Bandeja): el paso del pedido y lo que te toca,
            o lo que espera de ti; si nada, lo último que se dijo. */}
        <span className="inbox-line">
          {task && order ? (
            <span
              data-tone={STEP[order.step].tone === "soft" ? "progress" : "pending"}
              className="truncate text-sm font-semibold text-primary"
            >
              {stepLabel(order.step, services)}: {task.button}
            </span>
          ) : marked || paid || (waiting && chat.reason) ? (
            <span
              data-tone={marked && !paid ? "new" : "pending"}
              className="truncate text-sm font-semibold text-primary"
            >
              {marked && !paid
                ? chat.preview ||
                  (marked === 1 ? "1 mensaje para ti" : `${marked} mensajes para ti`)
                : paid
                  ? `Pago por confirmar · ${money(paid, currency)}`
                  : chat.reason}
            </span>
          ) : quiet && !draft ? (
            <span className="truncate text-sm text-muted-foreground">{quiet}</span>
          ) : null}
          {marked ? (
            <span className="unread-count">
              {marked}
              <span className="sr-only">
                {marked === 1 ? " mensaje para ti" : " mensajes para ti"}
              </span>
            </span>
          ) : null}
        </span>
        {draft ? (
          <span className="truncate text-xs text-muted-foreground">
            <span className="font-medium text-primary">Borrador · </span>
            {draft}
          </span>
        ) : quiet && yours ? (
          <span className={cn("truncate text-muted-foreground", yours ? "text-xs" : "text-sm")}>
            {quiet}
          </span>
        ) : null}
      </span>
    </button>
  )
}

/**
 * La Bandeja ocupa lo que queda de la pantalla, debajo de lo que tenga arriba (el aviso de que
 * WhatsApp se cayó): así la conversación y la caja de respuesta siempre se ven enteras.
 */
/** «Hay 1 más en Todos · Ver»: lo que la búsqueda halló fuera de «Te toca». */
function ElsewhereNote({
  groups: found,
  onPick,
}: {
  groups: { view: View; count: number }[]
  onPick: (view: View) => void
}) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-2 px-3 py-2 text-sm text-muted-foreground">
      {found.map((g) => (
        <span key={g.view}>
          Hay {g.count} más en «Todos» ·{" "}
          <Button
            variant="link"
            size="sm"
            className="min-h-11 px-0 sm:min-h-8"
            onClick={() => onPick(g.view)}
          >
            Ver
          </Button>
        </span>
      ))}
    </p>
  )
}

function useDebounced<T>(value: T, ms: number) {
  const [current, setCurrent] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setCurrent(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return current
}

/** Si la ficha va al lado del chat (la persona puede ocultarla); se recuerda en esta computadora. */
const SIDE_KEY = "gestoria:inbox:side"
function readSideShown() {
  if (typeof window === "undefined") return true
  return window.localStorage.getItem(SIDE_KEY) !== "hidden"
}
function writeSideShown(shown: boolean) {
  window.localStorage.setItem(SIDE_KEY, shown ? "shown" : "hidden")
}

/** El ancho que la persona dejó a cada panel, en esta computadora (con o sin la ficha al lado). */
function useSavedLayout(key: string) {
  const read = (): Record<string, number> | undefined => {
    if (typeof window === "undefined") return undefined
    try {
      const raw = window.localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as Record<string, number>) : undefined
    } catch {
      return undefined
    }
  }
  return {
    saved: read(),
    save: (next: Record<string, number>) => window.localStorage.setItem(key, JSON.stringify(next)),
  }
}

function useMediaQuery(query: string) {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia(query)
      list.addEventListener("change", onChange)
      return () => list.removeEventListener("change", onChange)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}
