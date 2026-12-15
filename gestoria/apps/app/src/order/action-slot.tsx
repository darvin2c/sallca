import { createContext, type ReactNode, useContext, useEffect, useState } from "react"

/**
 * Dónde va la caja de la acción cuando el pedido está al lado (Despachos, en escritorio): una caja
 * propia, a la izquierda de la del pedido, cada una con su cierre. La pantalla pone
 * `ActionSlotProvider` y, en su fila, `<ActionSlot />` justo antes de la columna del pedido. Sin
 * ese lugar (Pedidos, Inicio, la Bandeja, el celular), la acción abre en su cajón encima.
 */
const ActionSlotContext = createContext<{
  slot: HTMLElement | null
  setSlot: (slot: HTMLElement | null) => void
  /** El lugar va pegado al cajón del pedido (encima de la pantalla), no en la fila de la página. */
  floating?: boolean
} | null>(null)

export function ActionSlotProvider({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  return (
    <ActionSlotContext.Provider value={{ slot, setSlot }}>{children}</ActionSlotContext.Provider>
  )
}

/** El lugar de la caja de la acción, en la fila del pedido. */
export function ActionSlot() {
  const context = useContext(ActionSlotContext)
  return <div ref={context?.setSlot} className="contents" />
}

/** El lugar, si la pantalla lo puso y ya está montado. */
export function useActionSlot(): HTMLElement | null {
  return useContext(ActionSlotContext)?.slot ?? null
}

/** Si el lugar va pegado al cajón del pedido que abre encima de la pantalla. */
export function useActionSlotFloating(): boolean {
  return Boolean(useContext(ActionSlotContext)?.floating)
}

/**
 * Con el pedido encima de la pantalla (Pedidos, Inicio, la Bandeja, la Semana o una ventana
 * angosta), la acción va en su propio cajón a la IZQUIERDA del cajón del pedido: uno al lado del
 * otro, sin montarse. El lugar se pone dentro del cajón del pedido (`FloatingActionSlot`), así el
 * foco y los toques siguen siendo del mismo cajón, pero se dibuja afuera, a su lado.
 */
export function FloatingActionSlotProvider({
  active,
  children,
}: {
  /** Si el pedido va encima y caben los dos cajones; si no, sigue el lugar de la página (o ninguno). */
  active: boolean
  children: ReactNode
}) {
  const page = useContext(ActionSlotContext)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  // Siempre el mismo árbol: cambiar de ancho no vuelve a armar el pedido ni su acción (lo escrito
  // se conserva); solo cambia adónde va la caja.
  return (
    <ActionSlotContext.Provider value={active ? { slot, setSlot, floating: true } : page}>
      {children}
    </ActionSlotContext.Provider>
  )
}

/**
 * El lugar, dentro del cajón del pedido. Ese cajón se mueve con `transform`, así que `fixed` se
 * mide contra él: queda a su izquierda, del mismo alto, y ningún scroll de adentro lo recorta.
 */
export function FloatingActionSlot() {
  const context = useContext(ActionSlotContext)
  return (
    <div
      ref={context?.setSlot}
      className="fixed inset-y-0 right-[calc(100%+0.75rem)] flex w-[28rem] empty:hidden"
    />
  )
}

/** Hay espacio para dos cajones lado a lado encima de la pantalla (el pedido y la acción). */
export const PAIR_FITS = "(min-width: 64rem)"

/**
 * La fila de las dos cajas: [la acción] [el pedido], cada una su propio cajón (bordes redondeados,
 * sombra, su ×), una al lado de la otra con aire entre las dos; ninguna se monta sobre la otra.
 */
export const DRAWER_PAIR =
  // La misma cara del cajón de la app (`DrawerContent`: rounded-4xl, borde, fondo y sombra), pero
  // en su lugar de la fila: no flota sobre la pantalla ni tapa nada.
  "gap-3 [&>div>aside]:static [&>div>aside]:h-full [&>div>aside]:overflow-hidden [&>div>aside]:rounded-4xl [&>div>aside]:border [&>div>aside]:border-popover [&>div>aside]:bg-popover [&>div>aside]:text-popover-foreground [&>div>aside]:shadow-xl dark:[&>div>aside]:border-border"

/** Si la ventana cumple `query` (y sigue al cambiar de ancho). */
/**
 * Celular, para decidir dónde va la caja de la acción: como `useIsMobile`, pero un cambio de un
 * instante no la mueve (moverla la vuelve a armar y pierde lo escrito).
 */
export function useNarrow(): boolean {
  return useMediaQuery("(max-width: 767px)")
}

export function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() =>
    typeof window === "undefined" ? false : matchMedia(query).matches,
  )
  useEffect(() => {
    const list = matchMedia(query)
    setMatches(list.matches)
    // Un cambio que dura un instante (una captura de pantalla entera, el teclado del celular) no
    // mueve las cajas: solo cuenta si sigue así un momento después.
    let wait = 0
    const change = () => {
      clearTimeout(wait)
      wait = window.setTimeout(() => setMatches(matchMedia(query).matches), 250)
    }
    list.addEventListener("change", change)
    return () => {
      clearTimeout(wait)
      list.removeEventListener("change", change)
    }
  }, [query])
  return matches
}
