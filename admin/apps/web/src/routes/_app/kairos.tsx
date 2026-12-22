import { Button, toast } from "@shared/ui"
import {
  EmptyState,
  ErrorState,
  PageHeader,
  PageShell,
  SkeletonRegion,
  submitErrorMessage,
} from "@shared/ui-patterns"
import { useInfiniteQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { createFileRoute, Link } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"
import { dayOf, useAgenda } from "../../components/agenda/agenda-api"
import { addDays, limaDay, nearDay } from "../../components/agenda/agenda-words"
import { EventDetail } from "../../components/agenda/event-detail"
import { EventRow } from "../../components/agenda/week"
import { momentWords } from "../../components/arm/chat-api"
import { ClientName, invalidateArm } from "../../components/arm/hoy-links"
import { useInbox } from "../../components/arm/inbox-api"
import { KairosSellsSwitch } from "../../components/arm/kairos-sells"
import { HomeSkeleton } from "../../components/skeletons/home"
import { KAIROS_TITLE, KairosDoneSkeleton, KairosPageSkeleton } from "../../components/skeletons/kairos"
import { api } from "../../lib/api"
import { useIsAdmin } from "../../lib/session"

export const Route = createFileRoute("/_app/kairos")({
  pendingComponent: KairosPageSkeleton,
  component: KairosPage,
})

/**
 * Kairós (ADR 0264), nuestro vendedor: si está prendido, las presentaciones que consiguió y lo que
 * hizo solo, con Deshacer cuando se puede. Lo que espera un sí se decide en Hoy, y sus
 * conversaciones están en la Bandeja.
 */

const undoSchema = z
  .object({
    kind: z.string(),
    taskId: z.string().optional(),
    clientId: z.string().optional(),
    field: z.string().optional(),
  })
  .nullable()
const doneMemberSchema = z.object({
  id: z.string(),
  words: z.string(),
  clientId: z.string().nullable(),
  clientName: z.string().nullable(),
  undo: undoSchema,
})
const doneSchema = z.object({
  items: z.array(
    doneMemberSchema.extend({
      at: z.string(),
      // Lo repetido de una pasada, en una frase; cada ficha con su Deshacer.
      members: z.array(doneMemberSchema).optional(),
    }),
  ),
  nextBefore: z.string().nullable().optional(),
})
type DoneEntry = z.infer<typeof doneSchema>["items"][number]
type DoneMember = z.infer<typeof doneMemberSchema>
const DONE_PAGE = 50

/** Hasta cuándo se miran las presentaciones que consiguió. */
const AHEAD_DAYS = 45

function KairosPage() {
  const isAdmin = useIsAdmin()
  const [openId, setOpenId] = useState<string | null>(null)
  const today = limaDay()
  const agenda = useAgenda(today, addDays(today, AHEAD_DAYS))
  const inbox = useInbox({ estado: "kairos", limit: 1 }, { enabled: isAdmin })
  const talking = inbox.data?.counts.kairos ?? 0
  const won = (agenda.data?.events ?? []).filter(
    (event) => event.bookedBy === "Kairós" && event.status === "abierta",
  )
  return (
    <PageShell className="flex flex-col gap-7">
      <PageHeader title={KAIROS_TITLE} />
      {isAdmin ? <KairosSellsSwitch /> : null}
      <section aria-labelledby="kairos-consiguio" className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="kairos-consiguio" className="text-base font-semibold">
            Presentaciones que consiguió{" "}
            {agenda.data ? (
              <span className="font-normal text-muted-foreground tabular-nums">{won.length}</span>
            ) : null}
          </h2>
          {talking ? (
            <Button
              size="sm"
              variant="outline"
              className="max-md:h-11"
              render={<Link to="/inbox" search={{ vista: "kairos" }} />}
            >
              Ver sus conversaciones · {talking}
            </Button>
          ) : null}
        </div>
        {agenda.isPending ? (
          <SkeletonRegion message="Consultando sus presentaciones…">
            <HomeSkeleton rows={2} />
          </SkeletonRegion>
        ) : agenda.isError && !agenda.data ? (
          <ErrorState error={agenda.error} onRetry={() => void agenda.refetch()} />
        ) : won.length ? (
          <ul className="divide-y rounded-2xl border bg-card">
            {won.map((event) => (
              <EventRow
                key={event.id}
                event={event}
                when={event.startsAt ? nearDay(dayOf(event.startsAt), today, addDays(today, 1)) : ""}
                onOpen={(next) => setOpenId(next.id)}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border bg-card p-4 text-sm text-muted-foreground">
            Ninguna por venir.
          </p>
        )}
      </section>
      <section aria-labelledby="kairos-hizo" className="flex flex-col gap-2.5">
        <h2 id="kairos-hizo" className="text-base font-semibold">
          Lo que hizo
        </h2>
        <KairosDone />
      </section>
      <EventDetail
        event={won.find((event) => event.id === openId) ?? null}
        onClose={() => setOpenId(null)}
      />
    </PageShell>
  )
}

/** Lo último arriba, con «Cargar más». */
function KairosDone() {
  const done = useInfiniteQuery({
    queryKey: ["admin", "kairos", "done"],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      doneSchema.parse(
        await api<unknown>(
          `/api/admin/kairos/done?limit=${DONE_PAGE}${pageParam ? `&before=${encodeURIComponent(pageParam)}` : ""}`,
        ),
      ),
    // Agrupar acorta la página: la siguiente la dice el servidor, no el largo.
    getNextPageParam: (last) => last.nextBefore ?? null,
  })
  if (done.isPending)
    return (
      <SkeletonRegion message="Consultando lo que hizo Kairós…">
        <KairosDoneSkeleton />
      </SkeletonRegion>
    )
  if (done.isError) return <ErrorState error={done.error} onRetry={() => void done.refetch()} />
  const entries = done.data.pages.flatMap((page) => page.items)
  if (entries.length === 0)
    return (
      <EmptyState
        title="Kairós todavía no hizo nada solo"
      />
    )
  return (
    <div className="flex flex-col gap-3">
      <ul className="divide-y rounded-2xl border bg-card">
        {entries.map((entry) => (
          <DoneRow key={entry.id} entry={entry} />
        ))}
      </ul>
      {done.hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="self-start max-md:h-11"
          disabled={done.isFetchingNextPage}
          onClick={() => void done.fetchNextPage()}
        >
          {done.isFetchingNextPage ? "Cargando…" : "Cargar más"}
        </Button>
      ) : null}
    </div>
  )
}

const DoneWhen = ({ at }: { at: string }) => (
  <span className="w-24 shrink-0 pt-0.5 text-xs text-muted-foreground max-sm:w-full">
    {momentWords(at)}
  </span>
)

/** Una frase de lo que hizo, con su cliente y Deshacer si todavía se puede. */
function DoneRow({ entry }: { entry: DoneEntry }) {
  const [open, setOpen] = useState(false)
  const members = entry.members ?? []
  if (members.length > 1)
    return (
      <li className="flex flex-wrap items-start gap-3 p-4">
        <DoneWhen at={entry.at} />
        <div className="min-w-0 flex-1 basis-56 space-y-2">
          <p className="text-sm [overflow-wrap:anywhere]">{entry.words}</p>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="-ml-2"
            aria-expanded={open}
            aria-controls={`hizo-${entry.id}`}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? "Ocultar" : `Ver las ${members.length}`}
          </Button>
          {open ? (
            <ul id={`hizo-${entry.id}`} className="divide-y rounded-lg border">
              {members.map((member) => (
                <DoneMemberRow key={member.id} member={member} />
              ))}
            </ul>
          ) : null}
        </div>
      </li>
    )
  return <DoneSingleRow entry={entry} />
}

/** Una ficha de un grupo: su frase, su cliente y su Deshacer. */
function DoneMemberRow({ member }: { member: DoneMember }) {
  const { canUndo, undo } = useDoneUndo(member)
  return (
    <li className="flex flex-wrap items-center gap-3 p-3">
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm [overflow-wrap:anywhere]">{member.words}</p>
        {member.clientId && member.clientName ? (
          <p className="text-xs text-muted-foreground">
            <ClientName clientId={member.clientId} tab="historial">
              {member.clientName}
            </ClientName>
          </p>
        ) : null}
      </div>
      {canUndo ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={undo.isPending}
          onClick={() => undo.mutate()}
        >
          Deshacer
        </Button>
      ) : null}
    </li>
  )
}

/** Deshacer lo que hizo Kairós con la operación de siempre: cancelar la tarea o vaciar el dato. */
function useDoneUndo(entry: DoneMember) {
  const queryClient = useQueryClient()
  const undo = useMutation({
    mutationFn: async () => {
      const how = entry.undo
      if (how?.kind === "cancelar_tarea" && how.taskId)
        return api(`/api/admin/clients/tasks/${how.taskId}/cancel`, {
          method: "POST",
          body: JSON.stringify({}),
        })
      if (how?.kind === "vaciar_dato" && how.clientId && how.field)
        return api(`/api/admin/clients/${how.clientId}`, {
          method: "PATCH",
          body: JSON.stringify({ [how.field]: null }),
        })
      throw new Error("Esto ya no se puede deshacer")
    },
    onSuccess: () => {
      invalidateArm(queryClient, entry.clientId ?? entry.undo?.clientId)
      toast.success("Deshecho")
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const canUndo =
    (entry.undo?.kind === "cancelar_tarea" && Boolean(entry.undo.taskId)) ||
    (entry.undo?.kind === "vaciar_dato" && Boolean(entry.undo.clientId && entry.undo.field))
  return { canUndo, undo }
}

function DoneSingleRow({ entry }: { entry: DoneEntry }) {
  const { canUndo, undo } = useDoneUndo(entry)
  return (
    <li className="flex flex-wrap items-start gap-3 p-4">
      <DoneWhen at={entry.at} />
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-sm [overflow-wrap:anywhere]">{entry.words}</p>
        {entry.clientId && entry.clientName ? (
          <p className="text-xs text-muted-foreground">
            <ClientName clientId={entry.clientId} tab="historial">
              {entry.clientName}
            </ClientName>
          </p>
        ) : null}
      </div>
      {canUndo ? (
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={undo.isPending}
          onClick={() => undo.mutate()}
        >
          Deshacer
        </Button>
      ) : null}
    </li>
  )
}
