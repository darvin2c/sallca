import { Button, ScrollArea } from "@shared/ui"
import { Link, useSearch } from "@tanstack/react-router"
import { ChevronLeft, ExternalLink } from "lucide-react"
import { useEffect, useRef } from "react"
import { orderDrawerSearch, parseDestination, useOrderDrawer, useOrderPanel } from "./order/drawer"
import { useStoreContext } from "./stores"

/**
 * El pedido del chat, en la Bandeja: la MISMA pieza que el cajón de Despachos (`useOrderPanel`,
 * `order/drawer.tsx`): encabezado, «Te toca» con su botón, la entrega, «Cómo va» y, al pie, «Ver en
 * Despachos» y «Cambiar el pedido». Aquí no hay otra versión del pedido ni otra cuenta de lo que
 * toca: todo lo dice el servidor.
 *
 * Lo que se abre (`?action=`, `?destination=`…) va en la dirección, como en el cajón. Terminar o
 * volver deja el pedido a la vista, no cierra nada.
 */
export function useChatOrder(orderId: string) {
  const search = orderDrawerSearch(useSearch({ strict: false }) as Record<string, unknown>)
  const drawer = useOrderDrawer()
  // Solo vale lo de la dirección si es de este pedido.
  const mine = search.order === orderId
  return useOrderPanel({
    orderId,
    action: mine ? search.action : undefined,
    paymentId: mine ? search.payment : undefined,
    caseId: mine ? search.case : undefined,
    topicId: mine ? search.topic : undefined,
    chargeId: mine ? search.charge : undefined,
    next: mine ? search.next : undefined,
    destination: mine ? parseDestination(search.destination) : undefined,
    onClose: () => drawer.switchTo(orderId, undefined),
    inChat: true,
  })
}

/** Al lado del chat (escritorio): el cuerpo se desplaza y el pie queda abajo. */
export function OrderPanelColumn({ orderId }: { orderId: string }) {
  const panel = useChatOrder(orderId)
  return (
    <div className="flex h-full min-h-0 flex-col">
      {panel.sheet}
      {/* Sobre el fondo de la Bandeja: cada parte del pedido es su tarjeta. */}
      <ScrollArea className="min-h-0 flex-1">
        <div className="pt-3 pr-3">{panel.body}</div>
      </ScrollArea>
      <div className="pt-3">{panel.footer}</div>
    </div>
  )
}

/**
 * En el celular (y donde la ficha no cabe al lado): hoja a pantalla completa con «‹ Volver». Tapa
 * la barra de abajo y deja su pie por encima del borde del teléfono.
 */
export function OrderSheet({
  orderId,
  onBack,
  onCustomer,
}: {
  orderId: string
  onBack: () => void
  /** «Ver clienta»: su ficha en lugar del pedido. */
  onCustomer?: () => void
}) {
  const { store } = useStoreContext()
  const panel = useChatOrder(orderId)
  const root = useRef<HTMLDivElement>(null)
  // Se abre con el foco dentro, para que «Escape» y el teclado funcionen sin buscar la hoja.
  useEffect(() => {
    root.current?.focus()
  }, [])
  return (
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-label={panel.order ? `Pedido ${panel.order.number}` : "Pedido"}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") onBack()
      }}
      className="fixed inset-0 z-50 flex flex-col bg-background outline-none sm:left-auto sm:w-[28rem] sm:border-l sm:shadow-xl"
    >
      <header className="grid min-h-14 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b px-2">
        <Button
          variant="ghost"
          className="min-h-11 justify-self-start text-primary"
          onClick={onBack}
        >
          <ChevronLeft aria-hidden />
          Volver
        </Button>
        <h2 className="text-sm font-medium text-muted-foreground">
          {panel.order ? `Pedido ${panel.order.number}` : "Pedido"}
        </h2>
        <span className="flex items-center gap-1 justify-self-end">
          {onCustomer ? (
            <Button variant="ghost" className="min-h-11" onClick={onCustomer}>
              Ver clienta
            </Button>
          ) : null}
          {panel.order ? (
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label="Ver la página del pedido"
              render={
                <Link
                  to="/s/$id/orders/$orderId"
                  params={{ id: store.id, orderId: panel.order.id }}
                />
              }
            >
              <ExternalLink aria-hidden />
            </Button>
          ) : null}
        </span>
      </header>
      {panel.sheet}
      <div className="min-h-0 flex-1 overflow-y-auto p-4">{panel.body}</div>
      <div className="border-t bg-background p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {panel.footer}
      </div>
    </div>
  )
}
