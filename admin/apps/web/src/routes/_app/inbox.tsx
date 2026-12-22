import { cn } from "@shared/ui"
import {
  EmptyState,
  ErrorState,
  PageHeader,
  PageNotice,
  PageShell,
  SkeletonRegion,
  ViewTabs,
} from "@shared/ui-patterns"
import { createFileRoute, Link } from "@tanstack/react-router"
import { AtSign, Mail, MessageCircle, MessagesSquare, Paperclip } from "lucide-react"
import { momentWords } from "../../components/arm/chat-api"
import { AdsToTie } from "../../components/arm/chat-app"
import { ConversationDrawer } from "../../components/arm/conversation-drawer"
import {
  INBOX_CHANNEL_WORDS,
  type InboxItem,
  inboxItemPath,
  inboxTargetOf,
  useInbox,
} from "../../components/arm/inbox-api"
import { isLateAnswer } from "../../components/arm/today-rows"
import { AppFilter, ProductMark } from "../../components/product"
import { HomeSkeleton } from "../../components/skeletons/home"
import { appKeyOf } from "../../lib/list-search"
import { useIsAdmin } from "../../lib/session"

/*
 * La Bandeja (ADR 0196 y 0264): lo que nos escriben desde fuera de la app, una conversación por
 * persona y canal. Lo que te toca, lo que atiende Kairós y lo respondido; la conversación se abre al
 * lado (`?c=chat:<id>` o `?c=correo:<id>`), la misma de Hoy y de la ficha. Solo Administración:
 * Soporte sigue en su cola.
 */

interface InboxSearch {
  /** Sin valor: «Te toca». */
  vista?: "kairos" | "respondida" | undefined
  app?: string | undefined
  c?: string | undefined
}

export const Route = createFileRoute("/_app/inbox")({
  validateSearch: (search: Record<string, unknown>): InboxSearch => ({
    vista: search.vista === "kairos" || search.vista === "respondida" ? search.vista : undefined,
    app: appKeyOf(search.app),
    c: inboxTargetOf(typeof search.c === "string" ? search.c : undefined)
      ? String(search.c)
      : undefined,
  }),
  component: InboxPage,
})

const CHANNEL_ICON = {
  correo: Mail,
  whatsapp: MessageCircle,
  instagram: AtSign,
  messenger: MessagesSquare,
} as const

function InboxPage() {
  const isAdmin = useIsAdmin()
  if (!isAdmin)
    return (
      <PageShell className="flex flex-col gap-5">
        <PageHeader title="Bandeja" />
        <PageNotice tone="aviso" label="La Bandeja es de Administración">
          Lo que nos escriben por correo, WhatsApp, Instagram o Messenger lo atiende Administración.
          Lo tuyo está en <Link to="/support">Soporte</Link>.
        </PageNotice>
      </PageShell>
    )
  return <Inbox />
}

const appOf = (item: InboxItem) =>
  item.client?.product ?? (item.kind === "chat" ? item.app?.product : item.emailApp) ?? null

/** Cuántas trae cada vista: lo de antes está en la ficha de cada cliente. */
const LIMIT = 100

function Inbox() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const view = search.vista ?? "te_toca"
  const inbox = useInbox({ estado: view, limit: LIMIT })
  const counts = inbox.data?.counts
  const target = inboxTargetOf(search.c)
  const items = (inbox.data?.items ?? [])
    .filter((item) => !search.app || appOf(item) === search.app)
    .sort((a, b) => Number(isLate(b)) - Number(isLate(a)))
  const setSearch = (next: Partial<InboxSearch>, replace = true) =>
    void navigate({ search: (prev) => ({ ...prev, ...next }), replace })

  return (
    <PageShell className="flex flex-col gap-5">
      <PageHeader title="Bandeja" />
      <div className="flex flex-wrap items-center gap-2">
        <ViewTabs
          label="Qué conversaciones ver"
          value={view}
          onValueChange={(next) =>
            setSearch({ vista: next === "te_toca" ? undefined : (next as "kairos" | "respondida") })
          }
          options={[
            { value: "te_toca", label: "Te toca", ...(counts ? { count: counts.teToca } : {}) },
            { value: "kairos", label: "Con Kairós", ...(counts ? { count: counts.kairos } : {}) },
            { value: "respondida", label: "Respondidas" },
          ]}
        />
        <AppFilter value={search.app} onChange={(app) => setSearch({ app })} />
      </div>
      <AdsToTie />
      {inbox.isPending ? (
        <SkeletonRegion message="Cargando la Bandeja…">
          <HomeSkeleton rows={6} />
        </SkeletonRegion>
      ) : inbox.isError && !inbox.data ? (
        <ErrorState
          title="No pude cargar la Bandeja"
          error={inbox.error}
          onRetry={() => void inbox.refetch()}
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={search.app ? "Nada de esta app" : view === "te_toca" ? "Nada te espera" : "Nada aquí"}
          {...(search.app
            ? { actionLabel: "Ver todas las apps", onAction: () => setSearch({ app: undefined }) }
            : {})}
        />
      ) : (
        <>
          <ul className="flex flex-col divide-y overflow-hidden rounded-2xl border bg-card">
            {items.map((item) => (
              <InboxRow
                key={`${item.kind}:${item.id}`}
                item={item}
                selected={search.c === inboxItemPath(item)}
                onOpen={() => setSearch({ c: inboxItemPath(item) }, false)}
              />
            ))}
          </ul>
          {(inbox.data?.items.length ?? 0) >= LIMIT ? (
            <p className="text-sm text-muted-foreground">
              Se ven las {LIMIT} más recientes. Lo de antes está en la ficha de cada cliente.
            </p>
          ) : null}
        </>
      )}
      <ConversationDrawer
        target={target}
        open={target !== null}
        onClose={() => setSearch({ c: undefined }, false)}
      />
    </PageShell>
  )
}

const isLate = (item: InboxItem) => item.state === "te_toca" && isLateAnswer(item.lastInboundAt)

function InboxRow({
  item,
  selected,
  onOpen,
}: {
  item: InboxItem
  selected: boolean
  onOpen: () => void
}) {
  const Icon = CHANNEL_ICON[item.channel]
  const app = appOf(item)
  const text =
    item.subject ??
    item.preview ??
    (item.attachments > 1 ? `Mandó ${item.attachments} archivos` : "Mandó un archivo")
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className={cn(
          "flex w-full min-w-0 flex-col gap-0.5 px-3.5 py-3 text-left transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
          selected && "bg-muted",
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="min-w-0 truncate font-semibold">{item.who.name ?? item.who.address}</span>
          {app ? <ProductMark product={app} /> : null}
          <span
            className={cn(
              "ml-auto shrink-0 text-xs",
              isLate(item) ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {momentWords(item.lastInboundAt)}
          </span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-sm">
          {item.attachments > 0 ? (
            <Paperclip aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
          ) : null}
          <span className="truncate">{text}</span>
        </span>
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <Icon aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">
            {[
              INBOX_CHANNEL_WORDS[item.channel],
              item.client?.name ?? "Todavía no es cliente",
              item.stateWhy,
              item.attendedBy ? `Lo atiende ${item.attendedBy.name.trim().split(/\s+/)[0]}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </button>
    </li>
  )
}
