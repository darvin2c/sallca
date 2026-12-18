import {
  Button,
  buttonVariants,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  SidebarTrigger,
  useIsMobile,
  useSidebarOptional,
} from "@shared/ui"
import { MoreHorizontal } from "lucide-react"
import * as React from "react"
import { HeaderCompactProvider, useHeaderCompact, useHeaderFit, useHeaderUtilities } from "./header-utilities.js"

/**
 * Encabezado por página (ADR de la opción 1): una sola línea en todos los
 * anchos. Orden fijo: título (se recorta con puntos suspensivos), utilidades
 * globales, una acción principal y el menú ⋯ con lo demás.
 *
 * - Teléfono (<768 px): botones de 44 px solo con icono; «Ayuda» en ⋯.
 * - Desde 768 px: con icono y texto. Si la fila no cabe (panel lateral abierto,
 *   zoom), queda compacta: utilidades solo en íconos y «Ayuda» en ⋯.
 * - El contexto de la página (sede, fecha, recuento) no va en el encabezado: es
 *   una fila propia bajo él, en el contenido. Con `inline` va en la misma fila
 *   cuando cabe, y también las pestañas o el día de la página (`views`): menos
 *   alto antes de lo que se vino a hacer.
 *
 * El disparador del sidebar vive aquí solo en móvil (`md:hidden`), pegado al
 * título para no perder ancho.
 */

export interface PageHeaderPrimary {
  /** Nombre visible desde tableta y accesible en el teléfono. */
  label: string
  icon: React.ReactNode
  onClick?: () => void
  disabled?: boolean
  /** Un enlace (`<Link to=…>`) con el mismo estilo que el botón. */
  render?: React.ReactElement<{ className?: string; children?: React.ReactNode }>
}

export interface PageHeaderMenuItem {
  label: string
  icon?: React.ReactNode
  onSelect?: () => void
  disabled?: boolean
}

const PRIMARY_CLASS = "shrink-0 gap-2 max-md:size-11 max-md:rounded-full max-md:px-0"

/**
 * Disparador del menú lateral en el teléfono: icono grande y pegado al título.
 * Lleva encima lo que el menú cuenta, que plegado no se ve.
 */
export function MobileNavTrigger() {
  const attention = useHeaderUtilities()?.attention
  return (
    <span className="relative -ml-2.5 -mr-1.5 shrink-0 md:hidden">
      <SidebarTrigger className="size-11 [&_svg]:size-[26px]!" />
      {attention ? (
        <span className="pointer-events-none absolute top-0.5 right-0 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-xs font-semibold text-background ring-2 ring-canvas">
          {attention.count > 99 ? "99+" : attention.count}
          <span className="sr-only"> {attention.label}</span>
        </span>
      ) : null}
    </span>
  )
}

/**
 * El menú ⋯ del encabezado. Sin opciones de la página, solo aparece cuando la
 * fila está compacta (ahí recibe «Ayuda»).
 */
export function PageHeaderMenu({
  items = [],
  className,
}: {
  items?: PageHeaderMenuItem[]
  className?: string
}) {
  const utilities = useHeaderUtilities()
  const extra = utilities?.menuItems
  const compact = useHeaderCompact()
  const hasItems = items.length > 0
  if (!hasItems && !(extra && compact)) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon"
            aria-label="Más opciones"
            className={cn("size-9 shrink-0 rounded-full max-md:size-11", className)}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {items.map((item) => (
          <DropdownMenuItem key={item.label} disabled={item.disabled} onClick={item.onSelect}>
            {item.icon}
            {item.label}
          </DropdownMenuItem>
        ))}
        {hasItems && extra ? <DropdownMenuSeparator /> : null}
        {extra}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export interface PageHeaderProps {
  /** Título de la página. Es el `h1` del bloque, no un rótulo de sección. */
  title: string
  /**
   * Contexto de la página, en una fila propia bajo el encabezado: sede,
   * recuentos, fecha. Admite un control (el selector de sede).
   */
  subtitle?: React.ReactNode
  /** La acción principal de la página, con su icono. */
  primary?: PageHeaderPrimary
  /**
   * Una segunda acción a la vista, junto a la principal y con borde. En el
   * teléfono no cabe: pasa al menú ⋯.
   */
  secondary?: { label: string; icon: React.ReactNode; onClick?: () => void; disabled?: boolean }
  /** Lo demás que la página ofrece: va en el menú ⋯. */
  menu?: PageHeaderMenuItem[]
  /**
   * Todo en una fila: el contexto y `views` junto al título. Lo que no cabe (el teléfono, un panel
   * abierto al lado) baja a su propia fila. Apagado, la forma de siempre.
   */
  inline?: boolean
  /** Solo con `inline`: las pestañas de la página, junto al título. */
  views?: React.ReactNode
  /** Un periodo o un día no cambia de página, la acota: `"actions"` lo pone antes de las acciones. */
  viewsAt?: "title" | "actions"
  className?: string
}

export function PageHeader({
  title,
  subtitle,
  primary,
  secondary,
  menu,
  inline = false,
  views,
  viewsAt = "title",
  className,
}: PageHeaderProps): React.JSX.Element {
  const sidebar = useSidebarOptional()
  const utilities = useHeaderUtilities()
  const navTrigger = sidebar ? <MobileNavTrigger /> : null
  const isMobile = useIsMobile()
  const fit = useHeaderFit<HTMLHeadingElement, HTMLDivElement>(
    `${title}|${Boolean(primary)}|${Boolean(secondary)}|${inline}`,
  )
  const menuItems =
    secondary && isMobile
      ? [{ label: secondary.label, icon: secondary.icon, onSelect: secondary.onClick, disabled: secondary.disabled }, ...(menu ?? [])]
      : menu

  const primaryContent = primary ? (
    <>
      {primary.icon}
      <span className="max-md:sr-only">{primary.label}</span>
    </>
  ) : null

  // En su propia fila se lee entero; al lado del título, hasta dos líneas.
  const context = typeof subtitle === "string" ? <p className="min-w-0 @2xl/page-header:line-clamp-2">{subtitle}</p> : subtitle

  // Si no cabe, en su propia fila.
  const viewsRow = views ? (
    // En la fila del título no le suman alto: el título queda a la misma altura con pestañas y sin ellas.
    <div className="order-2 min-w-0 basis-full @5xl/page-header:order-none @5xl/page-header:-my-1 @5xl/page-header:shrink-0 @5xl/page-header:basis-auto">
      {views}
    </div>
  ) : null

  return (
    <HeaderCompactProvider value={isMobile || fit.compact}>
      <header
        className={cn(
          "@container/page-header flex min-w-0 items-center gap-2",
          inline ? "flex-wrap" : "flex-nowrap",
          className,
        )}
      >
        {navTrigger}
        <h1
          ref={fit.titleRef}
          className={cn(
            "min-w-0 flex-1 truncate text-[17px] font-bold tracking-tight text-foreground",
            inline ? "md:text-xl @2xl/page-header:flex-initial" : "md:text-2xl",
          )}
        >
          {title}
        </h1>
        {inline ? (
          <>
            {viewsAt === "title" ? viewsRow : null}
            {context ? (
              <div
                ref={fit.spareRef}
                className="order-1 flex min-w-0 basis-full flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground @2xl/page-header:order-none @2xl/page-header:flex-1 @2xl/page-header:basis-0"
              >
                {context}
              </div>
            ) : (
              // El hueco que empuja las acciones a la derecha.
              <div ref={fit.spareRef} className="hidden min-w-0 flex-1 @2xl/page-header:block" />
            )}
            {viewsAt === "actions" ? viewsRow : null}
          </>
        ) : null}
        <div ref={fit.actionsRef} className="flex shrink-0 items-center gap-1 md:gap-2">
          {utilities?.utilities}
          {secondary && !isMobile ? (
            <Button
              type="button"
              variant="outline"
              title={secondary.label}
              className="shrink-0 gap-2 @max-4xl/page-header:size-9 @max-4xl/page-header:rounded-full @max-4xl/page-header:px-0"
              onClick={secondary.onClick}
              disabled={secondary.disabled}
            >
              {secondary.icon}
              <span className="@max-4xl/page-header:sr-only">{secondary.label}</span>
            </Button>
          ) : null}
          {primary ? (
            primary.render ? (
              React.cloneElement(
                primary.render,
                { className: cn(buttonVariants(), PRIMARY_CLASS, primary.render.props.className) },
                primaryContent,
              )
            ) : (
              <Button type="button" className={PRIMARY_CLASS} onClick={primary.onClick} disabled={primary.disabled}>
                {primaryContent}
              </Button>
            )
          ) : null}
          <PageHeaderMenu items={menuItems} />
        </div>
      </header>
      {subtitle && !inline ? (
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm text-muted-foreground">
          {typeof subtitle === "string" ? <p className="min-w-0">{subtitle}</p> : subtitle}
        </div>
      ) : null}
    </HeaderCompactProvider>
  )
}
