/**
 * Las correcciones a mano de un pedido (decisión 27), según su paso y lo que puede quien mira. Van
 * en el ⋯ de la página y del cajón, y en el panel de la Bandeja; cada una abre su acción en el cajón.
 */
import { actionName } from "../lib/action-words"
import type { OrderAction } from "../lib/my-turn"
import { NOT_SHIPPED, type OrderDetail, storeToday } from "../lib/orders"

export interface Correction {
  action: OrderAction
  label: string
}

/**
 * Las correcciones a mano (decisión 27), según el paso del pedido y lo que puede quien mira: van en
 * el ⋯ de la página y del cajón, y cada una abre su acción en el cajón. El servidor las vuelve a
 * comprobar al confirmar.
 */
export function correctionsOf(
  order: OrderDetail,
  can: (permission: string) => boolean,
  /** La hora de la tienda: «Deshacer la venta» es solo del mismo día. */
  timeZone?: string,
) {
  const out: Correction[] = []
  // El nombre de cada acción es el del diccionario (`action-words.ts`): el mismo en el botón de
  // «Te toca», el título de su ventana y su botón de confirmar.
  const add = (action: OrderAction, when: boolean, label: string = actionName(action)) => {
    if (when) out.push({ action, label })
  }
  const notShipped = NOT_SHIPPED.includes(order.state)
  const going = order.state === "to_ship" || order.state === "on_the_way"
  // Un pedido que no se entregó y vuelve con quien lo llevaba: no sale, no se empaca ni se entrega
  // hasta que se pase a otro día («Cambiar el día» es su botón de «Te toca»).
  const returning = order.step === "returning"
  // Salió, se entregó y se avisa que va en camino se ofrecen una vez empacado (o ya en camino): un
  // pedido por empacar solo se empaca, se pasa de día o de repartidor. El servidor no lo exige;
  // es lo que tiene sentido ofrecer en el ⋯.
  const ready =
    order.state === "on_the_way" || (order.state === "to_ship" && Boolean(order.packedAt))
  const pickup = order.deliveryType === "OnSitePickup"
  const parcel = order.deliveryType === "ParcelService"
  const deliveries = can("deliveries")
  const exchange = order.exchangeOf !== null
  // Lo vendido hoy en la caja «Vender» (se cobró y se lo llevó en un paso): se deshace entero, con
  // su motivo. Lo de otro día va por Cambios y devoluciones.
  add(
    "undo_sale",
    order.channel === "counter" &&
      order.state === "delivered" &&
      timeZone !== undefined &&
      storeToday(timeZone, new Date(order.createdAt)) === storeToday(timeZone) &&
      can("payments.confirm"),
  )
  add("change", notShipped && !exchange && can("sales.handle"))
  // Entregado no se corrige: se pide un cambio o una devolución, con la política de la tienda.
  add(
    "request_return",
    order.state === "delivered" &&
      !exchange &&
      !order.test &&
      order.returnable.length > 0 &&
      can("sales.handle"),
  )
  add("reschedule", notShipped && deliveries)
  add("courier", going && !returning && !pickup && !parcel && deliveries)
  add("pack", order.state === "to_ship" && !order.packedAt && !returning && deliveries)
  add(
    "shipped",
    order.state === "to_ship" && Boolean(order.packedAt) && !returning && !pickup && deliveries,
  )
  add("shipping", order.state === "on_the_way" && parcel && deliveries)
  add("delivered", ready && !returning && deliveries)
  add("not_delivered", order.state === "on_the_way" && deliveries)
  add("notify", ready && !returning && deliveries)
  add("link", order.state === "to_pay" && order.linkConnected)
  add(
    "proof",
    order.state !== "cancelled" &&
      order.state !== "delivered" &&
      order.balance.dueCents > 0 &&
      can("sales.handle"),
  )
  // La factura de la clienta (lienzo de pasarelas, tablero 14): pedirla si la tienda la da y, con la
  // pendiente, corregirla o volver a boleta.
  const invoicing = !order.test && order.state !== "cancelled" && can("sales.handle")
  add("invoice_request", invoicing && order.issuesInvoices && !order.invoice)
  add("invoice_request", invoicing && order.invoice?.status === "pending", "Corregir la factura")
  add("invoice_drop", invoicing && order.invoice?.status === "pending")
  // Un pedido con dinero devuelto ya no se anula; uno con un pago, solo quien confirma pagos.
  add(
    "cancel",
    !["delivered", "cancelled"].includes(order.state) &&
      order.refunds.length === 0 &&
      (!order.moneyIn || can("payments.confirm")),
  )
  // Culqi no dijo si el pago con tarjeta entró: quien confirma pagos dice lo que vio en CulqiPanel.
  add("settle_card", order.cardInDoubt !== null && can("payments.confirm"))
  // Una venta de servicio no se entrega ni se corrige como un pedido: lo de su cita (cancelar, otra
  // hora) va en su ⋯ y en su pie; aquí solo queda lo del dinero y la factura.
  if (order.service)
    return out.filter((c) =>
      ["link", "proof", "settle_card", "invoice_request", "invoice_drop"].includes(c.action),
    )
  return out
}

/**
 * Lo que va en el ⋯ de «Te toca»: las correcciones sin lo que ya tiene su botón. La acción de
 * «Te toca» (`task`) no se repite, y «Cambiar el pedido» ya está en el pie del cajón.
 */
export function menuCorrectionsOf(
  corrections: Correction[],
  task: OrderAction | null | undefined,
): Correction[] {
  // «Cambiar el día» ya elige a quién lo lleva (y el día): «Elegir repartidor» sería otra puerta a lo mismo.
  const moves = corrections.some((c) => c.action === "reschedule") || task === "reschedule"
  return corrections.filter(
    (c) => c.action !== task && c.action !== "change" && !(moves && c.action === "courier"),
  )
}
