/**
 * «Además», al final de Hoy: las colas y avisos de la plataforma que no son de un cliente de «Te
 * esperan» ni llevan número en el menú. Solo sale lo que tiene algo.
 */
import { Button } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import { Link, type LinkProps } from "@tanstack/react-router"
import { z } from "zod"
import { api } from "../../lib/api"

const overviewSchema = z.object({
  items: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      count: z.number().int().nonnegative(),
      description: z.string(),
    }),
  ),
})
export type Queue = z.infer<typeof overviewSchema>["items"][number]

/** Dónde se resuelve cada una; `null` es un aviso sin nada que abrir. Una cola nueva del servidor sale sin enlace. */
const QUEUE_LINKS: Record<string, { label: string; link: LinkProps } | null> = {
  payments: { label: "Ver en Cobros", link: { to: "/billing" } },
  overdue: { label: "Ver en Cobros", link: { to: "/billing" } },
  commissions: { label: "Ver en Comisiones", link: { to: "/commissions" } },
  onboarding: { label: "Ver en Clientes", link: { to: "/clients", search: { vista: "en_alta" } } },
  recovery: { label: "Ver en Usuarios", link: { to: "/support", search: { pestana: "usuarios" } } },
  "address-suggestions": null,
  backup: null,
}

/** Ya se ven en «Te esperan» o con su número en el menú; lo que espera al cliente no nos toca. */
const SHOWN_ELSEWHERE = new Set(["waitlist", "support-open", "support-waiting", "complaints"])

export const queuesToShow = (items: Queue[]) =>
  items.filter((item) => item.count > 0 && !SHOWN_ELSEWHERE.has(item.key))

export function TodayQueues() {
  // La misma lectura que el número de Soporte del menú: una sola vez por pantalla.
  const queues = useQuery({
    queryKey: ["admin", "overview", "nav"],
    queryFn: async () => api<unknown>("/api/admin/overview"),
    select: (data) => queuesToShow(overviewSchema.parse(data).items),
    staleTime: 60_000,
  })
  if (queues.isError && !queues.data)
    return (
      <p role="alert" className="flex flex-wrap items-center justify-between gap-2 text-sm text-destructive">
        No pude consultar los cobros y avisos pendientes.
        <Button size="sm" variant="outline" className="max-md:h-11" onClick={() => void queues.refetch()}>
          Reintentar
        </Button>
      </p>
    )
  if (!queues.data?.length) return null
  return (
    <section aria-labelledby="hoy-ademas" className="flex flex-col gap-2.5">
      <h2 id="hoy-ademas" className="text-base font-semibold">
        Además
      </h2>
      <ul className="divide-y rounded-2xl border bg-card">
        {queues.data.map((item) => {
          const go = QUEUE_LINKS[item.key]
          return (
            <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5">
              <div className="min-w-0 flex-1 basis-56">
                <p>
                  {item.label}
                  {go ? <span className="text-muted-foreground tabular-nums"> {item.count}</span> : null}
                </p>
                <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{item.description}</p>
              </div>
              {go ? (
                <Button size="sm" variant="outline" className="max-md:h-11" render={<Link {...go.link} />}>
                  {go.label}
                </Button>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
