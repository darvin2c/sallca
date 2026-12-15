import {
  Avatar,
  AvatarBadge,
  AvatarFallback,
  Badge,
  Button,
  cn,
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
} from "@shared/ui"
import { Suggestion, Suggestions } from "@shared/ui/components/ai-elements/suggestion"
import {
  ConfirmDialog,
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
  MapPin,
  MessageCircle,
  PanelRight,
  Search,
  Send,
  X,
} from "lucide-react"
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { AnnotateCartContext, CartCaja, type CartToAnnotate } from "./inbox-cart"
import {
  ChannelIcon,
  type Chat,
  channels,
  type Draft,
  type Group,
  groupOf,
  groups,
  initials,
  outsideWindowOf,
  untilWords,
  whenShort,
} from "./inbox-chat"
import { OrderPanelColumn, OrderSheet } from "./inbox-order"
import { type PanelRequest, ReviewPaymentContext } from "./inbox-panel"
import { AnswerQuestion, linesOf, useWaitingQuestions, type WaitingLine } from "./inbox-questions"
import { ReplyForm, TemplatesDrawer } from "./inbox-reply"
import { ReplyingTo, replyExtras } from "./inbox-replying"
import { CustomerPanel } from "./inbox-side"
import { messageDomId, Thread, type ThreadMark } from "./inbox-thread"
import { api } from "./lib/api"
import { dispatchSearch } from "./lib/dispatch"
import { taskOf } from "./lib/my-turn"
import { STEP } from "./lib/order-steps"
import { dayName, storeToday } from "./lib/orders"
import type { ConversationView } from "./lib/sofi"
import { money } from "./lib/store"
import { useOrderDrawer, useOrderDrawerInPage } from "./order/drawer"
import type { OrderDraft } from "./orders"
import { Caja, OpenCajaContext } from "./sell"
import { SofiOrb } from "./storefront/sofi-orb"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Las pantallas desde las que «Abrir el chat» llega aquí (`?from=`), con su nombre y su dirección
 * (para volver aunque la Bandeja se haya abierto sin historial, desde un enlace).
 */
const BACK_TO: Record<string, { name: string; to: string }> = {
  dispatch: { name: "Despachos", to: "/s/$id/dispatch" },
  orders: { name: "Pedidos", to: "/s/$id/orders" },
  customers: { name: "Clientes", to: "/s/$id/customers" },
  cash: { name: "Caja", to: "/s/$id/cash" },
  home: { name: "Inicio", to: "/s/$id" },
}

/**
 * Dónde se quedó Despachos, dicho corto: «Repartidores, hoy». Sale de su dirección (`view`, `show`,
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

export function InboxPage() {
  const { store, meId } = useStoreContext()
  if (!store.permissions.includes("sales.handle"))
    return <EmptyState icon={MessageCircle} title="Tu rol no tiene acceso a los chats" />
  return <Inbox key={store.id + meId} />
}

function Inbox() {
  const { store, meId } = useStoreContext()
  const base = `/api/stores/${store.id}`
  const client = useQueryClient()
  const listKey = ["inbox", store.id, meId]
  const [group, setGroup] = useState<Group>("Te esperan")
  const [query, setQuery] = useState("")
  // «Abrir el chat» desde un pedido (Despachos, Pedidos, Inicio): llega con su chat y de dónde
  // viene, y «Volver a…» deja aquella pantalla como estaba (es el paso de atrás del historial).
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const router = useRouter()
  const backTo = typeof raw.from === "string" ? BACK_TO[raw.from] : undefined
  const backSearch = typeof raw.back === "string" ? raw.back : ""
  const backWords =
    backTo && raw.from === "dispatch" ? dispatchWords(backSearch, store.timeZone) : null
  const [selected, select] = useState<string | null>(() =>
    typeof raw.chat === "string" ? raw.chat : null,
  )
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
  // «Ya está resuelto» desmarca sin escribirle: se confirma para que un clic sin querer no lo pierda.
  const [resolving, setResolving] = useState<{ chatId: string; messageId: string } | null>(null)
  // «Que Sofi lo sepa para todas»: va marcada al responder lo que Sofi no supo.
  const [teach, setTeach] = useState(true)
  const [replying, setReplying] = useState<{
    chatId: string
    messageId: string
    text: string
  } | null>(null)
  const introKey = `inbox-intro:${store.id}:${meId}`
  const [intro, showIntro] = useState(() => {
    try {
      return localStorage.getItem(introKey) !== "seen"
    } catch {
      // Con el almacenamiento bloqueado la Bandeja abre igual.
      return true
    }
  })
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
  const rowsOf = (g: Group) =>
    firstOfCustomer((list.data?.chats ?? []).filter((row) => groupOf(row) === g && matches(row)))
  // «Te toca en entregas»: los chats cuyo pedido espera algo de quien mira, de cualquier pestaña
  // salvo cerradas. Lo que toca lo dice el servidor (`order.toDo`, el mismo dato de Despachos).
  const [onlyToDo, setOnlyToDo] = useState(false)
  const toDoRows = firstOfCustomer(
    (list.data?.chats ?? []).filter(
      (row) =>
        row.order?.toDo &&
        (list.data?.toDoOrderIds ? list.data.toDoOrderIds.includes(row.order.id) : !row.closedAt) &&
        matches(row),
    ),
  )
  // La cifra es la de Despachos (la dice el servidor); las que no tienen chat se dicen aparte.
  const toDoCount = list.data?.toDoCount ?? toDoRows.length
  const withoutChat = list.data?.toDoWithoutChat ?? 0
  const attentions = onlyToDo ? toDoRows : rowsOf(group)
  const today = storeToday(store.timeZone)
  // Con búsqueda, lo que coincide en las otras pestañas se avisa con un atajo a cada una.
  const elsewhere =
    needle && !onlyToDo
      ? groups
          .filter((g) => g !== group)
          .map((g) => ({ group: g, count: rowsOf(g).length }))
          .filter((g) => g.count > 0)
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
    onSuccess: (_, input) => refresh(input.chatId),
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
  const frame = useFillHeight()
  // En la Bandeja el menú queda en íconos: el espacio es del chat. Al salir vuelve como estaba.
  useIconSidebarWhileMounted()
  const desktop = useMediaQuery("(min-width: 1024px)")
  // Lista, chat (28 rem como mínimo) y ficha entran juntos desde ~1400 px; si no, la ficha se abre encima.
  const sideFits = useMediaQuery("(min-width: 1400px)")
  const [sideShown, setSideShown] = useState(() => readSideShown())
  const sideInline = desktop && sideFits && sideShown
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
    sendable.length === 1 ? sendable[0]!.number : sendable.length > 1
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
  // «¿Dan boleta?» ya cierra la frase: el punto va solo si le falta.
  const sentence = (text: string) => (/[.?!…]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)
  const topicMarks: ThreadMark[] = (thread.data?.topics ?? []).map((topic) => ({
    id: topic.id,
    at: topic.createdAt,
    anchor: topic.messageId ?? undefined,
    active: Boolean(topic.messageId && replying?.messageId === topic.messageId),
    ...(topic.messageId && canAnswer(topic.messageId)
      ? { onAnswer: () => replyTo(topic.messageId!) }
      : {}),
    ...(topic.messageId && chat
      ? {
          onResolve: () => {
            const source = messages.find((m) => m.id === topic.messageId)?.sourceChatId ?? chat.id
            setResolving({ chatId: source, messageId: topic.messageId! })
          },
        }
      : {}),
    text: (
      <>
        <b className="font-semibold">Para ti.</b> {sentence(topic.reason)}{" "}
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
  const sideTitle = chat?.name ? `Ficha de ${chat.name.split(" ")[0]}` : "Clienta y pedido"
  const chatsColumn = (
    <aside
      aria-label="Chats"
      // Los chats van sobre el fondo del costado, sin tarjetas: la conversación es la zona blanca.
      className={cn("flex h-full min-h-0 min-w-0 flex-col", chat && "max-lg:hidden")}
    >
      <div className="flex flex-col gap-2 p-2 pb-1">
        <Tabs value={group} onValueChange={(next) => setGroup(next as Group)}>
          {/* Las tres caben siempre a lo ancho de la lista: no hay pestañas escondidas. Si la
              lista se angosta (la Ayuda abierta), el nombre baja de línea en vez de montarse. */}
          <TabsList aria-label="Chats" className="grid h-auto w-full grid-cols-3">
            {groups.map((g) => {
              const count = list.data ? rowsOf(g).length : null
              return (
                <TabsTrigger
                  key={g}
                  value={g}
                  className="h-auto min-h-11 min-w-0 gap-1 px-1 py-1 text-[13px] leading-tight whitespace-normal text-balance sm:min-h-9"
                >
                  {g}
                  {count ? <span className="tabular-nums opacity-80"> {count}</span> : null}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
        <Button
          type="button"
          size="sm"
          variant={onlyToDo ? "default" : "outline"}
          aria-pressed={onlyToDo}
          className="min-h-11 w-fit sm:min-h-8"
          onClick={() => setOnlyToDo((now) => !now)}
        >
          Te toca en entregas
          <span className="tabular-nums"> · {toDoCount}</span>
        </Button>
        <InputGroup>
          <InputGroupAddon>
            <Search aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="search"
            aria-label="Buscar chats"
            placeholder="Buscar nombre, teléfono, producto o pedido"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </InputGroup>
      </div>
      {intro && (
        // Una línea: quién es Sofi y qué hace el equipo, sin ocupar la lista.
        <section
          aria-labelledby="sofi-intro"
          className="mx-2 mb-1 flex items-center gap-2 rounded-lg bg-agent-soft px-2.5 py-1.5 text-xs"
        >
          <SofiOrb size={20} mood="happy" />
          <p id="sofi-intro" className="min-w-0 flex-1 text-muted-foreground">
            <span className="font-semibold text-foreground">Sofi</span> responde y anota pedidos; tu
            equipo confirma los pagos.
          </p>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Entendido, ocultar"
            title="Entendido"
            className="max-sm:size-11"
            onClick={() => {
              showIntro(false)
              try {
                localStorage.setItem(introKey, "seen")
              } catch {
                // Sin almacenamiento vuelve a salir la próxima vez.
              }
            }}
          >
            <X className="size-3.5" aria-hidden />
          </Button>
        </section>
      )}
      <ScrollArea className="min-h-0 flex-1">
        {list.isPending ? (
          <LoadingState message="Cargando chats" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : attentions.length || (onlyToDo && withoutChat > 0) ? (
          <ul className="flex flex-col p-1.5">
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
                <ElsewhereNote groups={elsewhere} onPick={setGroup} />
              </li>
            ) : null}
            {onlyToDo && withoutChat > 0 ? (
              <li>
                <Link
                  className="flex min-h-11 items-center justify-center px-3 text-sm font-medium text-primary hover:underline"
                  to="/s/$id/dispatch"
                  params={{ id: store.id }}
                >
                  {withoutChat} más sin chat: míralas en Despachos ›
                </Link>
              </li>
            ) : null}
          </ul>
        ) : (
          <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
            <MessageCircle className="size-6" aria-hidden />
            {elsewhere.length ? <ElsewhereNote groups={elsewhere} onPick={setGroup} /> : null}
            <p>
              {needle
                ? elsewhere.length
                  ? `En «${group}» ningún chat coincide con «${needle}».`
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
            Volver a {backTo.name}
            {backWords ? (
              <span className="font-normal text-muted-foreground"> · {backWords}</span>
            ) : null}
          </Button>
        ) : null}
        <Avatar size="lg" className="max-sm:hidden">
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
        <div className="flex gap-2 max-sm:order-last max-sm:w-full">
          <Button
            disabled={action.isPending}
            size="sm"
            variant={taking ? "default" : "outline"}
            className="min-h-11 max-sm:flex-1 sm:min-h-8"
            onClick={() => action.mutate({ chatId: chat.id, action: taking ? "take" : "return" })}
          >
            {taking ? "Atender yo" : "Devolver a Sofi"}
          </Button>
          {!chat.closedAt && (
            <Button
              disabled={action.isPending}
              variant="ghost"
              size="sm"
              className="min-h-11 max-sm:flex-1 max-sm:border sm:min-h-8"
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
            <span className="max-sm:sr-only">{sideTitle}</span>
          </Button>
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
          />
        </AnnotateCartContext.Provider>
      </ReviewPaymentContext.Provider>
      <div className="flex flex-col gap-2 border-t bg-card p-2 sm:p-3">
        {picked ? (
          <AnswerQuestion
            line={picked}
            asked={(() => {
              const anchor = marks.find((m) => m.id === picked.ids.join())?.anchor
              const message = thread.data?.messages.find((m) => m.id === anchor)
              return message
                ? {
                    who: chat.name ?? "La clienta",
                    text: message.text,
                    at: message.createdAt,
                  }
                : undefined
            })()}
            onClose={() => setAnswering(null)}
          />
        ) : (
          <>
            {replyingHere ? (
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
                className="flex min-h-11 items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-left text-sm outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
                onClick={() => goTo(waitingMarks[0]?.anchor)}
              >
                <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-warning" />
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
              <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-sm">
                <p className="min-w-0 flex-1 text-pretty">
                  {chat.channel === "web"
                    ? "Escribió en el chat de tu tienda en línea: desde aquí no se le responde. La conversación sigue por tu WhatsApp."
                    : chat.accountConnected
                      ? `Este chat es solo historial: no trae con qué responderle por ${channels[chat.channel]}. Cuando vuelva a escribir, le respondes desde aquí.`
                      : `La cuenta de ${channels[chat.channel]} por la que te escribió ya no está conectada a la tienda: lo que escribas no le llegaría.${store.permissions.includes("settings") ? " Vuelve a conectarla para responderle desde aquí." : " Avísale al dueño para que la vuelva a conectar."}`}
                </p>
                {chat.channel !== "web" &&
                !chat.accountConnected &&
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
            {canWrite && outsideWindow ? (
              <div className="flex flex-wrap items-center justify-end gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
                <p className="min-w-[min(100%,16rem)] flex-1 text-pretty">
                  {chat.channel === "whatsapp"
                    ? "Pasaron 24 horas desde su último mensaje. Elige un mensaje aprobado para escribirle."
                    : "Pasaron 24 horas desde su último mensaje. Podrás responder cuando la clienta vuelva a escribir."}
                </p>
                {chat.channel === "whatsapp" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="min-h-11 bg-background sm:min-h-8"
                    onClick={() => setTemplates(true)}
                  >
                    Elegir mensaje aprobado
                  </Button>
                ) : null}
              </div>
            ) : null}
            {canWrite && !outsideWindow ? (
              <fieldset aria-label="Atajos" className="m-0 min-w-0 border-0 p-0">
                <Suggestions>
                  {/* Le manda a la clienta el enlace de la página de su pedido: solo si este chat tiene uno. */}
                  {orderToSend ? (
                    <Suggestion
                      suggestion="Enviarle el enlace de su pedido"
                      disabled={shortcut.isPending}
                      className="min-h-11 sm:min-h-8"
                      onClick={() => shortcut.mutate({ chatId: chat.id, kind: "order" })}
                    >
                      <Send className="size-3.5" aria-hidden />
                      {orderToSend === true
                        ? "Enviarle el enlace de su pedido"
                        : `Enviarle el enlace de su pedido ${orderToSend}`}
                    </Suggestion>
                  ) : null}
                  {toCharge ? (
                    <Suggestion
                      suggestion="Pedirle el pago"
                      disabled={shortcut.isPending}
                      className="min-h-11 sm:min-h-8"
                      onClick={() =>
                        shortcut.mutate({ chatId: chat.id, kind: "payment", orderId: toCharge.id })
                      }
                    >
                      <Banknote className="size-3.5" aria-hidden />
                      {sendable.length > 1
                        ? `Pedirle el pago del pedido ${toCharge.number}`
                        : "Pedirle el pago"}
                    </Suggestion>
                  ) : null}
                  {chat.channel === "whatsapp" ? (
                    <Suggestion
                      suggestion="Pedir ubicación"
                      disabled={shortcut.isPending}
                      className="min-h-11 sm:min-h-8"
                      onClick={() => shortcut.mutate({ chatId: chat.id, kind: "location" })}
                    >
                      <MapPin className="size-3.5" aria-hidden />
                      Pedir ubicación
                    </Suggestion>
                  ) : null}
                </Suggestions>
              </fieldset>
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
                needsTemplate={!!needsTemplate}
                onDraft={(draft) => setDrafts((old) => ({ ...old, [chat.id]: draft }))}
                send={(input) =>
                  reply.mutateAsync({
                    ...input,
                    ...replyExtras(replyingHere, teachable, teach),
                  })
                }
                busy={reply.isPending || upload.isPending}
                header={
                  <>
                    <span className="inline-flex items-center gap-1">
                      Responder por
                      {related.length > 1 ? (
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
                      ) : (
                        <b className="font-semibold text-foreground">{channels[chat.channel]}</b>
                      )}
                    </span>
                    {chat.lastCustomerAt && !outsideWindow ? (
                      <span>· Puedes escribirle hasta {untilWords(chat.lastCustomerAt)}</span>
                    ) : null}
                    {drafts[chat.id]?.template ? (
                      <span className="font-medium text-primary">· Mensaje aprobado</span>
                    ) : null}
                  </>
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
                {...(chat.channel === "whatsapp" ? { onTemplates: () => setTemplates(true) } : {})}
              />
            ) : null}
          </>
        )}
      </div>
      <ConfirmDialog
        open={resolving !== null}
        title="¿Ya está resuelto?"
        description="El mensaje deja de estar marcado y no se le escribe nada a la clienta. Si quieres responderle, usa «Responder»."
        confirmLabel="Sí, ya está resuelto"
        pending={action.isPending}
        onConfirm={() => {
          if (!resolving) return
          action.mutate(
            { ...resolving, action: "resolve" },
            { onSettled: () => setResolving(null) },
          )
        }}
        onClose={() => setResolving(null)}
      />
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
  ) : (
    <div className="hidden h-full min-h-0 flex-col items-center justify-center gap-3 bg-canvas/60 p-8 text-center lg:flex">
      <SofiOrb size={56} />
      <p className="font-medium">Elige un chat para atenderlo.</p>
      <p className="max-w-xs text-sm text-muted-foreground">
        En «Te esperan» están los chats con un mensaje para ti; en «Sofi atiende», los que lleva
        ella sola.
      </p>
    </div>
  )
  // El pedido que se ve: el abierto o el del chat. Sin pedido, la ficha de la clienta, como siempre.
  const shownOrderId = urlOrder ?? chat?.order?.id ?? null
  const showOrder = Boolean(chat && shownOrderId && sideTab === "order")
  const customerSide = (
    <ScrollArea className="min-h-0 flex-1">
      <div className="p-4">
        {side ?? (
          <p className="pt-8 text-center text-sm text-muted-foreground">
            Aquí verás a la clienta y sus pedidos.
          </p>
        )}
      </div>
    </ScrollArea>
  )
  const sideTabs =
    chat && shownOrderId ? (
      <Tabs
        value={sideTab}
        onValueChange={(next) => setSideTab(next as "order" | "customer")}
        className="border-b p-2"
      >
        <TabsList aria-label="Pedido y clienta" className="grid h-auto w-full grid-cols-2">
          <TabsTrigger value="order" className="min-h-11 sm:min-h-9">
            Pedido
          </TabsTrigger>
          <TabsTrigger value="customer" className="min-h-11 sm:min-h-9">
            Clienta
          </TabsTrigger>
        </TabsList>
      </Tabs>
    ) : null
  const sideColumn = (
    <aside aria-label="Clienta y pedido" className="flex h-full min-h-0 flex-col">
      {sideTabs}
      {showOrder && shownOrderId ? (
        <OrderPanelColumn key={shownOrderId} orderId={shownOrderId} />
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
  const openCaja = chat
    ? (request: { draft: OrderDraft; onCreated: (orderId: string) => void }) => {
        setAnnotating(null)
        setSheet(false)
        setOrdering({ ...request, threadId: chat.id })
      }
    : null

  return (
    <OpenCajaContext.Provider value={openCaja}>
      <div className={cn(chat && "max-lg:hidden")}>
        <StoreHeader title="Bandeja" />
      </div>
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
        ref={frame}
        className={cn(
          "min-h-[30rem] overflow-hidden rounded-2xl border bg-card shadow-xs",
          "lg:h-[calc(100dvh_-_var(--inbox-top,8.5rem)_-_1.5rem)]",
          desktop ? "flex" : "grid",
          // En el teléfono el chat abierto ocupa la pantalla, con la caja de respuesta abajo.
          chat
            ? "max-lg:h-[calc(100dvh_-_var(--inbox-top,5rem)_-_0.75rem)]"
            : "max-lg:min-h-[60dvh]",
        )}
      >
        {desktop && caja ? (
          // Armando un pedido: el chat a la izquierda, sin taparlo, y la caja al lado (tablero 11).
          <div className="flex min-h-0 min-w-0 flex-1">
            <div className="flex w-[26rem] shrink-0 flex-col border-r">{chatColumn}</div>
            <div className="min-w-0 flex-1">{caja}</div>
          </div>
        ) : desktop ? (
          // Tres paneles que se ensanchan arrastrando su borde (o con las flechas); el ancho se recuerda.
          <ResizablePanelGroup
            orientation="horizontal"
            className="min-h-0 flex-1"
            defaultLayout={layout.saved}
            onLayoutChanged={layout.save}
          >
            <ResizablePanel id="chats" defaultSize="20rem" minSize="17rem" maxSize="32rem">
              {chatsColumn}
            </ResizablePanel>
            <ResizableHandle withHandle className="w-px bg-border" />
            <ResizablePanel id="chat" minSize="28rem" className="flex min-h-0 min-w-0 flex-col">
              {chatColumn}
            </ResizablePanel>
            {sideInline ? (
              <>
                <ResizableHandle withHandle className="w-px bg-border" />
                <ResizablePanel id="ficha" defaultSize="22rem" minSize="18rem" maxSize="36rem">
                  {sideColumn}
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
        <OrderSheet
          key={shownOrderId}
          orderId={shownOrderId}
          onCustomer={() => setSideTab("customer")}
          onBack={() => {
            setSheet(false)
            if (urlOrder) orderDrawer.reset()
          }}
        />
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
  /** El día de la tienda, para decir la acción del pedido como en Despachos. */
  today: string
  onOpen: () => void
}) {
  const paid = chat.pendingPaymentCents ?? 0
  // «0049 · Vuelve a la tienda · Pasar a…»: la etapa y lo que toca son los del servidor (`order`).
  const order = chat.order
  const task = order?.toDo ? taskOf(order.toDo, (cents) => money(cents, currency), today) : null
  const waiting = groupOf(chat) === "Te esperan"
  return (
    <button
      type="button"
      aria-current={current}
      onClick={onOpen}
      className="flex w-full items-start gap-3 rounded-xl p-2.5 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring aria-current:bg-muted"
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
          <time dateTime={chat.updatedAt} className="shrink-0 text-xs text-muted-foreground">
            {whenShort(chat.updatedAt)}
          </time>
        </span>
        <span
          className={cn(
            "line-clamp-2 text-xs",
            marked || paid || (waiting && chat.reason)
              ? "font-medium text-warning"
              : "text-muted-foreground",
          )}
        >
          {channels[chat.channel]} ·{" "}
          {marked
            ? marked === 1
              ? "1 mensaje para ti"
              : `${marked} mensajes para ti`
            : paid
              ? `Pago por confirmar · ${money(paid, currency)}`
              : (chat.reason ?? chat.assignedTo ?? groupOf(chat))}
        </span>
        {order ? (
          <span className="flex min-w-0 items-center gap-1.5 text-xs">
            <span className="shrink-0 tabular-nums text-muted-foreground">{order.number}</span>
            <Badge variant={STEP[order.step].tone} className="shrink-0">
              {STEP[order.step].label}
            </Badge>
            {task ? (
              <span className="truncate font-semibold text-primary">{task.button}</span>
            ) : null}
          </span>
        ) : null}
        {draft ? (
          <span className="truncate text-sm">
            <span className="font-medium text-primary">Borrador · </span>
            {draft}
          </span>
        ) : chat.preview ? (
          <span className="truncate text-sm text-muted-foreground">{chat.preview}</span>
        ) : null}
      </span>
    </button>
  )
}

/**
 * La Bandeja ocupa lo que queda de la pantalla, debajo de lo que tenga arriba (el aviso de que
 * WhatsApp se cayó): así la conversación y la caja de respuesta siempre se ven enteras.
 */
/** «Hay 1 más en Cerradas · Ver»: lo que la búsqueda halló en otra pestaña. */
function ElsewhereNote({
  groups: found,
  onPick,
}: {
  groups: { group: Group; count: number }[]
  onPick: (group: Group) => void
}) {
  return (
    <p className="flex flex-wrap items-center justify-center gap-x-2 px-3 py-2 text-sm text-muted-foreground">
      {found.map((g) => (
        <span key={g.group}>
          Hay {g.count} más en «{g.group}» ·{" "}
          <Button
            variant="link"
            size="sm"
            className="min-h-11 px-0 sm:min-h-8"
            onClick={() => onPick(g.group)}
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

function useFillHeight() {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const measure = () => {
      const top = `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`
      if (el.style.getPropertyValue("--inbox-top") !== top) el.style.setProperty("--inbox-top", top)
    }
    measure()
    // Lo de arriba cambia de alto (se abre la respuesta a Sofi, llega un aviso): se mide de nuevo.
    const observer = new ResizeObserver(measure)
    observer.observe(document.body)
    window.addEventListener("resize", measure)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [])
  return ref
}
