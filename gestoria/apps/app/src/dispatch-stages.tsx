import type { ReactNode } from "react"
import { NothingHere, StopCard, StopRow, whoOf } from "./dispatch-card"
import { BoardColumn, ColumnsFrame } from "./dispatch-columns"
import { type Delivery, type Stage, type StageColumn, stageColumns } from "./lib/dispatch"

/**
 * «Etapas» (prototipo r5 de Despachos): «Te toca en entregas» → «Por empacar» → «Listas para salir»
 * → «En camino» → «Entregadas». Cada pedido va una sola vez: si algo te toca, en la primera, con su
 * etapa a la vista, y su columna lo nombra («Y 1 más en Te toca: …»). Aquí no se arrastra: el día y
 * quién lo lleva se cambian en «Repartidores», en la semana o con «Pasar a…» del cajón.
 */
export function StagesBoard({
  deliveries,
  counts,
  wide,
}: {
  deliveries: Delivery[]
  /** Cuántas hay en cada columna, contadas en el servidor (la lista puede venir cortada). */
  counts: Record<Stage, number>
  wide: boolean
}) {
  const columns = stageColumns(deliveries)
  return (
    <ColumnsFrame wide={wide} fit labels={columns.map((c) => c.title)}>
      {columns.map((column) => (
        <BoardColumn
          key={column.key}
          title={column.title}
          count={counts[column.key]}
          fill={wide}
          below={<Elsewhere column={column} />}
          // Cada una toma su parte del ancho, nunca menos de 208 px: las cinco caben desde 1440.
          className="min-w-52 flex-1 basis-0"
        >
          {column.deliveries.length === 0 ? (
            <NothingHere />
          ) : column.key === "done" ? (
            <ul className="flex flex-col divide-y">
              {column.deliveries.map((d) => (
                <StopRow key={`${d.id}/${d.day}`} d={d} sub={whoOf(d)} dense />
              ))}
            </ul>
          ) : column.key === "pack" ? (
            <BySlot deliveries={column.deliveries} />
          ) : (
            <Cards deliveries={column.deliveries} />
          )}
        </BoardColumn>
      ))}
    </ColumnsFrame>
  )
}

/** «Y 1 más en Te toca: 0018 · Gabriela Ríos»: lo de esta etapa que está en la primera columna. */
export function Elsewhere({ column }: { column: Pick<StageColumn, "elsewhere"> }) {
  if (!column.elsewhere.length) return null
  const n = column.elsewhere.length
  return (
    <p className="text-xs text-muted-foreground">
      Y {n} más en Te toca:{" "}
      {column.elsewhere.map((d) => `${d.number} · ${d.customerName}`).join(", ")}
    </p>
  )
}

export function Cards({ deliveries, drag = false }: { deliveries: Delivery[]; drag?: boolean }) {
  return (
    <ul className="flex flex-col gap-2">
      {deliveries.map((d) => (
        <StopCard key={`${d.id}/${d.day}`} d={d} drag={drag} />
      ))}
    </ul>
  )
}

/** «Por empacar» por franja («10–13 h 2»), en el orden del día; lo que no tiene franja, al final. */
function BySlot({ deliveries }: { deliveries: Delivery[] }) {
  // Por hora de inicio; «Sin franja» al final.
  const sorted = deliveries.toSorted((a, b) => (a.slot?.start ?? 1440) - (b.slot?.start ?? 1440))
  const groups = Map.groupBy(sorted, (d) => d.slot?.label ?? "Sin franja")
  const parts: ReactNode[] = []
  for (const [label, list] of groups)
    parts.push(
      <div key={label} className="flex flex-col gap-2">
        <h3 className="px-1 pt-1 text-xs font-semibold">
          {label} <span className="font-normal text-muted-foreground">{list.length}</span>
        </h3>
        <Cards deliveries={list} />
      </div>,
    )
  return <>{parts}</>
}
