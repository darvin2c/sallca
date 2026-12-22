/**
 * El marco del esqueleto de una pantalla de la administración, mientras llega su
 * código: el mismo `PageShell` y el mismo `PageHeader`, con su título real. Aquí
 * también están las piezas que comparten: líneas con el alto de cada tamaño de
 * letra, para que nada salte al llegar el texto.
 */
import { cn, Skeleton } from "@shared/ui"
import { PageHeader, PageShell, SkeletonRegion } from "@shared/ui-patterns"
import type { ComponentProps, ReactNode } from "react"

type HeaderProps = ComponentProps<typeof PageHeader>

export function PageLoading({
  title,
  subtitle,
  primary,
  secondary,
  menu,
  className = "flex flex-col gap-6",
  bodyClassName = "flex flex-col gap-6",
  children,
}: {
  title: string
  subtitle?: HeaderProps["subtitle"]
  primary?: HeaderProps["primary"]
  secondary?: HeaderProps["secondary"]
  menu?: HeaderProps["menu"]
  /** Las mismas clases del `PageShell` de la pantalla. */
  className?: string
  /** El mismo espacio entre bloques que la pantalla. */
  bodyClassName?: string
  children: ReactNode
}) {
  return (
    <PageShell className={className}>
      <PageHeader title={title} subtitle={subtitle} primary={primary} secondary={secondary} menu={menu} />
      <SkeletonRegion message={`Cargando ${title}…`} className={bodyClassName}>
        {children}
      </SkeletonRegion>
    </PageShell>
  )
}

/** Una línea de letra base (24 px de alto). */
export function TextBase({ className }: { className?: string }) {
  return <Skeleton className={cn("my-1 h-4 max-w-full", className)} />
}

/** Una línea de `text-sm` (20 px de alto). */
export function TextSm({ className }: { className?: string }) {
  return <Skeleton className={cn("my-0.5 h-4 max-w-full", className)} />
}

/** Una línea de `text-xs` (16 px de alto). */
export function TextXs({ className }: { className?: string }) {
  return <Skeleton className={cn("my-0.5 h-3 max-w-full", className)} />
}

/** Un `Input` o el disparador de un `Select`. */
export function ControlSkeleton({ className }: { className?: string }) {
  return <Skeleton className={cn("h-9 rounded-3xl", className)} />
}

/**
 * La fila de las listas de Cobros y Comisiones: nombre y detalle, a veces un
 * importe y sus botones. Las mismas clases, así que en el teléfono se parte igual.
 */
export function RowSkeleton({ value = false, actions = [] }: { value?: boolean; actions?: string[] }) {
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border p-4">
      <div className="min-w-0 flex-1 basis-56">
        <TextSm className="w-48" />
        <TextXs className="w-64" />
      </div>
      {value ? <TextSm className="w-16" /> : null}
      {actions.length > 0 ? (
        <div className="flex gap-2">
          {actions.map((width, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: botones de relleno, siempre los mismos.
            <Skeleton key={index} className={cn("h-8 rounded-3xl", width)} />
          ))}
        </div>
      ) : null}
    </li>
  )
}
