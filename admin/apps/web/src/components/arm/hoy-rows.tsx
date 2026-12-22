import type { ReactNode, Ref } from "react"
import { ProductMark } from "../product"

/**
 * Las filas de Hoy: quién, su app, una línea y su botón.
 */

/** Una frase con su parte en rojo: el rojo es solo para lo vencido y lo de hoy. */
export interface Said {
  text: string
  urgent: boolean
}

/** Partes de una línea, separadas por «·», con su rojo donde toca (y la palabra lo dice). */
export function Line({ parts }: { parts: (string | Said | null | undefined)[] }) {
  const shown = parts.filter(
    (part): part is string | Said => part !== null && part !== undefined && part !== "",
  )
  return (
    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
      {shown.map((part, index) => {
        const said = typeof part === "string" ? { text: part, urgent: false } : part
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: las partes de una frase no cambian de lugar.
          <span key={index}>
            {index > 0 ? " · " : null}
            <span className={said.urgent ? "font-medium text-destructive" : undefined}>
              {said.text}
            </span>
          </span>
        )
      })}
    </p>
  )
}

/** Una fila con nombre: quién, una línea (o dos) y sus botones. */
export function HomeRow({
  name,
  product,
  children,
  action,
  rowRef,
}: {
  name: ReactNode
  product: string | null
  children: ReactNode
  action: ReactNode
  /** Para `useFocusOnLeave`: la fila que se va al cerrarla deja el foco en su vecina. */
  rowRef?: Ref<HTMLLIElement>
}) {
  return (
    <li ref={rowRef} className="flex flex-wrap items-center gap-3 p-4">
      <div className="min-w-0 flex-1 basis-60">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium [overflow-wrap:anywhere]">
          {name}
          {product ? <ProductMark product={product} /> : null}
        </p>
        {children}
      </div>
      {action ? <div className="flex flex-wrap items-center gap-2">{action}</div> : null}
    </li>
  )
}
