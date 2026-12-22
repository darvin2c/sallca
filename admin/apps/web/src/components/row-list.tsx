/**
 * La lista de la administración (ADR 0264): una fila por cosa, con su nombre, su app y una línea. Se
 * toca y se abre al lado. La misma en Cobros, Comisiones, Equipo, Reclamos y Usuarios.
 */
import { cn } from "@shared/ui"
import type { ReactNode } from "react"
import { ProductMark } from "./product"

/** El nombre en la tabla de Clientes: se abre también con el teclado y en el celular lleva su app. */
export function NameCell({
  name,
  product,
  onOpen,
}: {
  name: string
  product: string
  onOpen: () => void
}) {
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-x-2">
      <button
        type="button"
        onClick={onOpen}
        className="text-left font-semibold outline-none [overflow-wrap:anywhere] focus-visible:underline"
      >
        {name}
      </button>
      <ProductMark product={product} className="md:hidden" />
    </span>
  )
}

export function RowList({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="divide-y overflow-hidden rounded-2xl border bg-card">
      {children}
    </ul>
  )
}

export function ListRow({
  title,
  leading,
  app,
  line,
  side,
  action,
  selected = false,
  onOpen,
}: {
  title: string
  /** Lo que va antes del nombre: la casilla para elegir varios. */
  leading?: ReactNode
  app?: string | null | undefined
  line?: ReactNode
  /** Lo que se lee a la derecha: un monto, una fecha. */
  side?: ReactNode
  /** Lo que se resuelve sin abrir. */
  action?: ReactNode
  selected?: boolean
  onOpen: () => void
}) {
  return (
    <li className={cn("flex flex-wrap items-center gap-x-3 px-3.5", selected && "bg-muted")}>
      {leading}
      <button
        type="button"
        onClick={onOpen}
        aria-current={selected ? "true" : undefined}
        className="flex min-h-14 min-w-0 flex-1 flex-wrap content-center items-center gap-x-3 gap-y-0.5 py-2.5 text-left outline-none focus-visible:underline"
      >
        <span className="min-w-[55%] flex-1">
          <span className="flex min-w-0 flex-wrap items-center gap-x-2">
            <span className="max-w-full truncate font-semibold">{title}</span>
            {app ? <ProductMark product={app} /> : null}
          </span>
          {line ? <span className="block text-sm text-muted-foreground">{line}</span> : null}
        </span>
        {side ? <span className="max-w-full shrink-0 text-sm tabular-nums">{side}</span> : null}
      </button>
      {action ? <span className="flex shrink-0 flex-wrap gap-2 py-2">{action}</span> : null}
    </li>
  )
}
