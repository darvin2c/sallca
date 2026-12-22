/**
 * El Tablero de Clientes (ADR 0264, antes «Embudo»): las ventas abiertas y las altas, una tarjeta
 * por cliente en la columna de su etapa. Ninguna se arrastra ni se mueve a mano: la columna la pone
 * el hecho y la calcula el servidor. Lo ya decidido o pagado en 30 días va en su cajón.
 */
import { cn } from "@shared/ui"
import { AgentMark, DetailDrawer, EmptyState, ErrorState, ViewTabs } from "@shared/ui-patterns"
import { useIsMobile } from "@shared/ui/hooks/use-mobile"
import { useQuery } from "@tanstack/react-query"
import * as React from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import { ProductMark } from "../product"
import { ClientBoardSkeleton } from "../skeletons/clients"
import { daysWords, dueWords, limaDay, STAGE_WORDS, TASK_WORDS, type TaskKind } from "./sale-words"

const person = z.object({ userId: z.string(), name: z.string() }).nullable()
const base = { clientId: z.string(), name: z.string(), product: z.string(), owner: person }

const saleBoardSchema = z.object({
  columns: z.array(
    z.object({
      key: z.string(),
      cards: z.array(
        z.object({
          ...base,
          nextStep: z
            .object({ kind: z.string(), title: z.string(), dueOn: z.string() })
            .nullable(),
          daysInStage: z.number(),
          signals: z.array(z.object({ code: z.string(), words: z.string() })),
          decision: z.enum(["entro", "no_por_ahora", "perdido"]).nullable(),
        }),
      ),
    }),
  ),
})
// El paso y a quién le toca se leen como texto: una clave nueva del servidor no rompe la pantalla.
const altaBoardSchema = z.object({
  columns: z.array(
    z.object({
      key: z.string(),
      cards: z.array(
        z.object({
          ...base,
          missing: z.object({ step: z.string(), words: z.string() }).nullable(),
          who: z.object({ kind: z.string(), person }).nullable(),
          daysInAlta: z.number(),
          stuck: z.object({ days: z.number(), words: z.string() }).nullable(),
        }),
      ),
    }),
  ),
})
export type AltaCard = z.infer<typeof altaBoardSchema>["columns"][number]["cards"][number]

const SALE_COLUMNS = ["contacto", "presentacion_agendada", "presentacion_hecha", "propuesta"] as const
const ALTA_COLUMN_WORDS: Record<string, string> = {
  bienvenida: "Bienvenida",
  sus_datos: "Sus datos",
  arranque: "Arranque",
  primer_pago: "Primer pago",
}
const DECISION_WORDS = { entro: "Entró", no_por_ahora: "No por ahora", perdido: "Perdido" } as const

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
/** «Falta informar cómo quedó»; sin nada que falte, que está completa. */
export const altaMissingWords = (card: Pick<AltaCard, "missing">) =>
  card.missing ? upper(card.missing.words) : "No le falta ningún paso"
/** A quién le toca: «Espera al cliente», «Espera a Meta» o «Nos toca: Ana». */
export function altaWhoWords(card: Pick<AltaCard, "who" | "owner">): string {
  if (card.who?.kind === "clinica") return "Espera al cliente"
  if (card.who?.kind === "meta") return "Espera a Meta"
  if (card.who?.kind === "nosotros")
    return card.who.person ? `Nos toca: ${card.who.person.name}` : "Nos toca: falta responsable"
  return card.owner?.name ?? "Sin responsable"
}

/** Las altas por columna: el tablero, y en la lista lo que le falta a cada una. */
export function useAltaBoard(enabled: boolean) {
  return useQuery({
    queryKey: ["admin", "clients", "pipeline-alta"],
    enabled,
    queryFn: async () =>
      altaBoardSchema.parse(await api<unknown>("/api/admin/clients/pipeline/alta")).columns,
  })
}

interface BoardCard {
  id: string
  name: string
  product: string
  days: number
  /** Lo que sigue, o lo que falta. */
  what: string
  tone: "late" | "missing" | null
  kairos: string | null
  who: string
}
interface BoardColumn {
  key: string
  title: string
  cards: BoardCard[]
}

interface BoardProps {
  /** La app elegida; sin ella, todas. */
  product: string | undefined
  query: string
  openId: string | null
  onOpen: (clientId: string) => void
  /** El cajón de lo que ya se decidió o pagó. */
  ended: boolean
  onEnded: (open: boolean) => void
}

const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
const fits = (card: { name: string; product: string }, { product, query }: BoardProps) =>
  (!product || card.product === product) && fold(card.name).includes(fold(query.trim()))

export function SaleBoard({ owner, ...props }: BoardProps & { owner: string | undefined }) {
  const board = useQuery({
    queryKey: ["admin", "clients", "pipeline", owner ?? null],
    queryFn: async () =>
      saleBoardSchema.parse(
        await api<unknown>(
          `/api/admin/clients/pipeline${owner ? `?owner=${encodeURIComponent(owner)}` : ""}`,
        ),
      ).columns,
    placeholderData: (previous) => previous,
  })
  const today = limaDay()
  const cardsOf = (key: string) =>
    (board.data?.find((column) => column.key === key)?.cards ?? []).filter((card) =>
      fits(card, props),
    )
  return (
    <Board
      {...props}
      label="Ventas por etapa"
      query_={board}
      columns={SALE_COLUMNS.map((key) => ({
        key,
        title: STAGE_WORDS[key],
        cards: cardsOf(key).map((card) => {
          const late = card.nextStep ? card.nextStep.dueOn < today : false
          return {
            id: card.clientId,
            name: card.name,
            product: card.product,
            days: card.daysInStage,
            what: card.nextStep
              ? `${upper(dueWords(card.nextStep.dueOn, null, today))}${late ? ", vencida" : ""} · ${TASK_WORDS[card.nextStep.kind as TaskKind] ?? "Tarea"}`
              : "Sin próximo paso",
            tone: late ? "late" : card.nextStep ? null : "missing",
            kairos: card.signals[0]?.words ?? null,
            who: card.owner?.name ?? "Sin responsable",
          }
        }),
      }))}
      endedTitle="Decidieron"
      endedCards={cardsOf("decidio").map((card) => ({
        id: card.clientId,
        name: card.name,
        product: card.product,
        group: DECISION_WORDS[card.decision ?? "perdido"],
      }))}
    />
  )
}

export function AltaBoard(props: BoardProps) {
  const board = useAltaBoard(true)
  const cards = (key: string) =>
    (board.data?.find((column) => column.key === key)?.cards ?? []).filter((card) =>
      fits(card, props),
    )
  return (
    <Board
      {...props}
      label="Altas por lo que les falta"
      query_={board}
      // Soporte no recibe «Primer pago»: se pintan solo las columnas que llegan.
      columns={(board.data ?? [])
        .filter((column) => column.key in ALTA_COLUMN_WORDS)
        .map((column) => ({
          key: column.key,
          title: ALTA_COLUMN_WORDS[column.key] as string,
          cards: cards(column.key).map((card) => ({
            id: card.clientId,
            name: card.name,
            product: card.product,
            days: card.daysInAlta,
            what: altaMissingWords(card),
            tone: card.stuck ? "missing" : null,
            kairos: card.stuck ? card.stuck.words : null,
            who: altaWhoWords(card),
          })),
        }))}
      endedTitle="Pagaron"
      endedCards={cards("pago").map((card) => ({
        id: card.clientId,
        name: card.name,
        product: card.product,
        group: "Pagó",
      }))}
    />
  )
}

function Board({
  label,
  query_: board,
  columns,
  openId,
  onOpen,
  ended,
  onEnded,
  endedTitle,
  endedCards,
}: BoardProps & {
  label: string
  query_: { isPending: boolean; isError: boolean; error: Error | null; data?: unknown; refetch: () => unknown }
  columns: BoardColumn[]
  endedTitle: string
  endedCards: Array<{ id: string; name: string; product: string; group: string }>
}) {
  const mobile = useIsMobile()
  const [stage, setStage] = React.useState<string | null>(null)
  if (board.isPending) return <ClientBoardSkeleton />
  if (board.isError && !board.data)
    return (
      <ErrorState
        title="No pude cargar el tablero"
        error={board.error}
        onRetry={() => void board.refetch()}
      />
    )
  const shown = columns.find((column) => column.key === stage) ?? columns[0]
  return (
    <>
      {mobile && shown ? (
        <div className="flex flex-col gap-3">
          <ViewTabs
            label="Etapa"
            value={shown.key}
            options={columns.map((column) => ({
              value: column.key,
              label: column.title,
              count: column.cards.length,
            }))}
            onValueChange={setStage}
          />
          <Column column={shown} openId={openId} onOpen={onOpen} />
        </div>
      ) : (
        <section
          aria-label={label}
          className="@container grid grid-cols-[repeat(auto-fit,minmax(13.5rem,1fr))] items-start gap-4"
        >
          {columns.map((column) => (
            <div key={column.key} className="flex min-w-0 flex-col gap-2">
              <h2 className="px-0.5 py-1 text-sm font-medium">
                {column.title}{" "}
                <span className="text-muted-foreground tabular-nums">{column.cards.length}</span>
              </h2>
              <Column column={column} openId={openId} onOpen={onOpen} />
            </div>
          ))}
        </section>
      )}
      <DetailDrawer
        open={ended}
        onClose={() => onEnded(false)}
        title={endedTitle}
        description="En los últimos 30 días"
      >
        {endedCards.length === 0 ? (
          <EmptyState title="Ninguno en 30 días" description="Aquí queda lo que se cierre." />
        ) : (
          <div className="flex flex-col gap-5">
            {[...new Set(endedCards.map((card) => card.group))].map((group) => {
              const cards = endedCards.filter((card) => card.group === group)
              return (
                <section key={group} className="flex flex-col gap-1">
                  <h3 className="text-sm font-semibold">
                    {group} <span className="text-muted-foreground">{cards.length}</span>
                  </h3>
                  <ul>
                    {cards.map((card) => (
                      <li key={card.id}>
                        <button
                          type="button"
                          onClick={() => onOpen(card.id)}
                          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-2 text-left text-sm hover:bg-muted"
                        >
                          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                            {card.name}
                          </span>
                          <ProductMark product={card.product} />
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )
            })}
          </div>
        )}
      </DetailDrawer>
    </>
  )
}

function Column({
  column,
  openId,
  onOpen,
}: {
  column: BoardColumn
  openId: string | null
  onOpen: (id: string) => void
}) {
  if (column.cards.length === 0)
    return <p className="px-0.5 text-sm text-muted-foreground">Ninguna ahora.</p>
  return (
    <ul aria-label={column.title} className="flex flex-col gap-2">
      {column.cards.map((card) => (
        <li key={card.id}>
          <button
            type="button"
            onClick={() => onOpen(card.id)}
            aria-current={openId === card.id || undefined}
            className={cn(
              "flex w-full flex-col gap-1.5 rounded-2xl border bg-card px-3.5 py-3 text-left text-sm outline-none hover:border-muted-foreground focus-visible:ring-2 focus-visible:ring-ring",
              openId === card.id && "border-foreground ring-1 ring-foreground",
            )}
          >
            <span className="flex items-baseline gap-2">
              <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">
                {card.name}
              </span>
              <span className="shrink-0 text-xs text-muted-foreground">{daysWords(card.days)}</span>
            </span>
            <span
              className={
                card.tone === "late"
                  ? "text-destructive"
                  : card.tone === "missing"
                    ? "text-warning"
                    : ""
              }
            >
              {card.what}
            </span>
            {card.kairos ? <KairosSays words={card.kairos} /> : null}
            <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
              <ProductMark product={card.product} />
              <span className="ml-auto text-xs text-muted-foreground">{card.who}</span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

/** Lo que marca Kairós, en palabras y con su nombre. */
export function KairosSays({ words }: { words: string }) {
  return (
    <span className="flex items-start gap-1.5 text-xs text-muted-foreground">
      <AgentMark size="sm" className="mt-px size-5 rounded-md [&>svg]:size-3" />
      <span className="min-w-0">
        <span className="font-medium text-foreground">Kairós: </span>
        {words}
      </span>
    </span>
  )
}
