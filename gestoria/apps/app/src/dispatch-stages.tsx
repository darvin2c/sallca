import type { ReactNode } from "react"
import { NothingHere, StopCard, StopRow, whoOf } from "./dispatch-card"
import { BoardColumn, ColumnsFrame } from "./dispatch-columns"
import { type Delivery, type Stage, stageColumns } from "./lib/dispatch"

/**
 * «Etapas» (prototipo r5 de Despachos): «Te toca en entregas» → «Por empacar» → «Listas para salir»
 * → «En camino» → «Entregadas». Cada pedido va una sola vez: si algo te toca, en la primera, con su
 * etapa a la vista; las otras columnas no la repiten ni la nombran. Aquí no se arrastra: el día y
 * quién lo lleva se cambian en «Repartidores», en la semana o con «Cambiar el día» del cajón.
 */
export function StagesBoard({
  deliveries,
  counts,
  wide,
  split = false,
}: {
  deliveries: Delivery[]
  /** Cuántas hay en cada columna, contadas en el servidor (la lista puede venir cortada). */
  counts: Record<Stage, number>
  wide: boolean
  /** El pedido abierto al lado: tres columnas enteras. */
  split?: boolean
}) {
  const columns = stageColumns(deliveries)
  return (
    <ColumnsFrame wide={wide} split={split} labels={columns.map((c) => c.title)}>
      {columns.map((column) => (
        <BoardColumn
          key={column.key}
          title={column.title}
          count={counts[column.key]}
          fill={wide}
          // Cada una toma su parte del ancho, nunca menos de 248 px (el prototipo).
          className="flex-[1_0_248px]"
        >
          {column.deliveries.length === 0 ? (
            <NothingHere />
          ) : column.key === "done" ? (
            <ul className="flex flex-col divide-y">
              {column.deliveries.map((d) => (
                <StopRow key={`${d.id}/${d.day}`} d={d} sub={whoOf(d)} dense />
              ))}
            </ul>
          ) : (
            // «Por empacar», en el orden de las franjas (lo de la mañana primero).
            <BySlot deliveries={column.deliveries} sort={column.key === "pack"} />
          )}
        </BoardColumn>
      ))}
    </ColumnsFrame>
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

/**
 * Una columna larga (más de 10) por franja («10–13 h 2»), en el orden del día y con la franja fija
 * arriba al bajar; lo que no tiene franja, al final. Con pocas, las tarjetas en su orden.
 */
export function BySlot({
  deliveries,
  drag = false,
  sort = false,
}: {
  deliveries: Delivery[]
  drag?: boolean
  /** Con pocas, también en el orden de las franjas (si no, el del servidor). */
  sort?: boolean
}) {
  // Por hora de inicio; «Sin franja» al final.
  const sorted = deliveries.toSorted((a, b) => (a.slot?.start ?? 1440) - (b.slot?.start ?? 1440))
  if (deliveries.length <= 10) return <Cards deliveries={sort ? sorted : deliveries} drag={drag} />
  const groups = Map.groupBy(sorted, (d) => d.slot?.label ?? "Sin franja")
  const parts: ReactNode[] = []
  for (const [label, list] of groups)
    parts.push(
      <div key={label} className="flex flex-col gap-2">
        <h3 className="sticky -top-2 z-[2] bg-[color-mix(in_oklab,var(--color-muted)_30%,var(--color-background))] px-1 pt-2 pb-1 text-xs font-bold">
          {label} <span className="font-medium text-muted-foreground">{list.length}</span>
        </h3>
        <Cards deliveries={list} drag={drag} />
      </div>,
    )
  return <>{parts}</>
}
