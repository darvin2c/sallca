/**
 * Soporte › Ariadna (ADR 0263): cómo le va a nuestra agente de soporte en la Ayuda de cada app, qué
 * falta en su guía, dónde falla más y los videos que muestra. Son cuentas y lo que la gente envió:
 * lo demás que se pregunta no se guarda.
 */
import { Button, toast } from "@shared/ui"
import { ErrorState, SkeletonRegion, submitErrorMessage } from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import { supportDay } from "../../lib/support-words"
import { HomeSkeleton } from "../skeletons/home"
import { SupportHelpVideos } from "../support-help-videos"

const statRows = z.array(z.object({ name: z.string(), total: z.number() }))
const statsPayload = z.object({
  days: z.number(),
  asked: z.number(),
  unanswered: z.number(),
  notHelpful: z.number(),
  unansweredByScreen: statRows,
  notHelpfulByTopic: statRows,
})
const gapsPayload = z.array(
  z.object({ caseId: z.string(), question: z.string(), markedAt: z.string(), markedByName: z.string() }),
)
const repeatedPayload = z.array(
  z.object({ dedupeKey: z.string(), question: z.string(), openCases: z.number(), organizations: z.number() }),
)

const get = async <T,>(path: string, schema: z.ZodType<T>): Promise<T> =>
  schema.parse(await api<unknown>(`/api/admin/support/${path}`))

export function AriadnaView({ onCase }: { onCase: (caseId: string) => void }) {
  const queryClient = useQueryClient()
  const stats = useQuery({
    queryKey: ["admin-support-help-stats"],
    queryFn: () => get("help-stats", statsPayload),
  })
  const gaps = useQuery({
    queryKey: ["admin-support-guide-gaps"],
    queryFn: () => get("knowledge/guide-gaps", gapsPayload),
  })
  const repeated = useQuery({
    queryKey: ["admin-support-knowledge"],
    queryFn: () => get("knowledge", repeatedPayload),
    select: (rows) => rows.filter((row) => row.openCases > 1),
  })
  const mark = useMutation({
    mutationFn: ({ caseId, on }: { caseId: string; on: boolean }) =>
      api(`/api/admin/support/cases/${encodeURIComponent(caseId)}/guide-gap`, { method: on ? "PUT" : "DELETE" }),
    onSuccess: (_data, { caseId, on }) => {
      void queryClient.invalidateQueries({ queryKey: ["admin-support-guide-gaps"] })
      void queryClient.invalidateQueries({ queryKey: ["admin-support-case"] })
      if (!on)
        toast.success("Quitado de lo que falta en la guía", {
          action: { label: "Deshacer", onClick: () => mark.mutate({ caseId, on: true }) },
        })
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })

  if (stats.isPending || gaps.isPending || repeated.isPending)
    return (
      <SkeletonRegion message="Cargando cómo le va a Ariadna…">
        <HomeSkeleton rows={4} />
      </SkeletonRegion>
    )
  const failed = [stats, gaps, repeated].find((query) => query.isError && !query.data)
  if (failed || !stats.data || !gaps.data || !repeated.data)
    return (
      <ErrorState
        title="No pude cargar cómo le va a Ariadna"
        error={failed?.error}
        onRetry={() => void Promise.all([stats.refetch(), gaps.refetch(), repeated.refetch()])}
      />
    )
  const missing = gaps.data.length + repeated.data.length
  return (
    <div className="flex flex-col gap-7">
      <p>
        Ariadna responde en la Ayuda de cada app, con la guía. En {stats.data.days} días le preguntaron{" "}
        {stats.data.asked} {stats.data.asked === 1 ? "vez" : "veces"}: <b>{stats.data.unanswered} no supo</b> y{" "}
        <b>{stats.data.notHelpful} no sirvieron</b>.
      </p>

      <Section title="Falta en la guía" count={missing}>
        {missing === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nada por ahora. Se marca desde un caso, en «Datos y acceso».
          </p>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {gaps.data.map((gap) => (
              <li key={gap.caseId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
                <button
                  type="button"
                  className="min-w-0 flex-1 basis-56 text-left outline-none focus-visible:underline max-md:min-h-11"
                  onClick={() => onCase(gap.caseId)}
                >
                  <span className="block font-semibold [overflow-wrap:anywhere]">{gap.question}</span>
                  <span className="block text-sm text-muted-foreground">
                    Marcada por {gap.markedByName} el {supportDay(gap.markedAt)}
                  </span>
                </button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="max-md:h-11"
                  disabled={mark.isPending}
                  aria-label={`Ya está en la guía: ${gap.question}`}
                  onClick={() => mark.mutate({ caseId: gap.caseId, on: false })}
                >
                  Ya está
                </Button>
              </li>
            ))}
            {repeated.data.map((row) => (
              <li key={row.dedupeKey} className="px-3.5 py-2.5">
                <p className="font-semibold [overflow-wrap:anywhere]">{row.question}</p>
                <p className="text-sm text-muted-foreground">
                  La preguntaron {row.openCases} veces
                  {row.organizations > 1 ? `, en ${row.organizations} cuentas` : ""}, sin resolver
                </p>
              </li>
            ))}
          </ul>
        )}
      </Section>

      {stats.data.unansweredByScreen.length + stats.data.notHelpfulByTopic.length > 0 ? (
        <Section title="Dónde falla más">
          <div className="grid gap-x-10 gap-y-5 rounded-2xl border bg-card p-4 text-sm sm:grid-cols-2">
            <Counts title="No supo, por pantalla" rows={stats.data.unansweredByScreen} />
            <Counts title="No sirvió, por tema" rows={stats.data.notHelpfulByTopic} />
          </div>
        </Section>
      ) : null}

      <SupportHelpVideos />
    </div>
  )
}

function Section({ title, count, children }: { title: string; count?: number; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="font-heading text-base font-semibold">
        {title} {count ? <span className="font-normal text-muted-foreground">{count}</span> : null}
      </h2>
      {children}
    </section>
  )
}

function Counts({ title, rows }: { title: string; rows: z.infer<typeof statRows> }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">Ninguna.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rows.map((row) => (
            <li key={row.name} className="flex justify-between gap-3">
              <span className="min-w-0">{row.name}</span>
              <span className="text-muted-foreground tabular-nums">{row.total}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
