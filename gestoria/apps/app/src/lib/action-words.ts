import type { AppointmentAction, OrderAction } from "./my-turn"

/**
 * Cada acción del pedido se dice siempre igual, se haga desde donde se haga: la Bandeja (fila, chat,
 * «Te toca» del panel), el ⋯, «Tu tienda», Entregas o la página del pedido. `name` es el texto del
 * botón que la abre, el título de su ventana y el botón que la confirma; `done`, lo que dice al
 * terminar. Lo propio de cada pedido (montos, el día, la agencia) va en la descripción de la
 * ventana, no en su nombre. Ninguna pantalla escribe estos textos por su cuenta
 * (`action-words.test.ts` lo vigila).
 */
export const ACTION_WORDS = {
  confirm: { name: "Confirmar el pago", done: "Pago confirmado" },
  settle_card: { name: "Revisar el pago con tarjeta", done: "Pago con tarjeta revisado" },
  proof: { name: "Anotar un pago", done: "Pago anotado: queda por confirmar" },
  // El enlace para pagar en línea (la pasarela); el de su pedido, para verlo, es un atajo del chat.
  link: { name: "Enviarle el enlace de pago", done: "Enlace de pago enviado por su chat" },
  undo: {
    name: "Deshacer la confirmación",
    done: "Confirmación deshecha: el pago queda por confirmar",
  },
  pack: { name: "Empacar", done: "Empacado" },
  courier: { name: "Elegir repartidor", done: "Repartidor elegido" },
  reschedule: { name: "Cambiar el día", done: "Día cambiado" },
  shipped: { name: "Salió", done: "Salió: va en camino" },
  shipping: { name: "Agencia y N.º de envío", done: "Envío anotado" },
  delivered: { name: "Entregar", done: "Entregado" },
  not_delivered: { name: "No se entregó", done: "Anotado: no se entregó" },
  notify: { name: "Avisarle desde tu WhatsApp", done: "Aviso anotado" },
  pays_with: { name: "Anotar con cuánto paga", done: "Anotado con cuánto paga" },
  waive: { name: "Perdonar el cargo del viaje", done: "Cargo perdonado" },
  change: { name: "Cambiar el pedido", done: "Pedido cambiado" },
  cancel: { name: "Anular el pedido", done: "Pedido anulado" },
  undo_sale: { name: "Deshacer la venta", done: "Venta deshecha" },
  request_return: {
    name: "Pedir un cambio o una devolución",
    done: "Pedido el cambio o la devolución",
  },
  money_refund: { name: "Anotar la devolución", done: "Devolución anotada" },
  invoice: { name: "Facturar", done: "Factura anotada" },
  invoice_request: { name: "Pide factura", done: "Factura anotada" },
  invoice_drop: { name: "Volver a boleta", done: "Vuelve a boleta" },
  topic: { name: "Ver el reclamo", done: "Reclamo cerrado" },
  // Los pasos de un cambio o una devolución: su nombre lo da el servidor con el paso del caso.
  approve: { name: "Aprobar", done: "Aprobado" },
  decide: { name: "Decidir", done: "Decidido" },
  receive: { name: "Ya llegó", done: "Anotado: ya está en la tienda" },
  review: { name: "Revisar lo que volvió", done: "Revisión guardada" },
  refund: { name: "Devolverle el dinero", done: "Dinero devuelto" },
} as const satisfies Record<OrderAction, { name: string; done: string }>

export const actionName = (action: OrderAction) => ACTION_WORDS[action].name
export const actionDone = (action: OrderAction) => ACTION_WORDS[action].done

/**
 * Las acciones de una cita (tienda de servicios), dichas igual desde la Agenda, la Bandeja y Ventas:
 * `name` es el texto del botón, el título de su ventana y su confirmación; `done`, lo que dice al
 * terminar. «Confirmar el pago» de una venta de servicio es la de siempre (`ACTION_WORDS.confirm`).
 */
export const APPOINTMENT_WORDS = {
  book: { name: "Agendar cita", done: "Cita agendada" },
  move: { name: "Cambiar la hora", done: "Hora cambiada" },
  cancel: { name: "Cancelar cita", done: "Cita cancelada" },
  arrived: { name: "Llegó", done: "Anotado: llegó" },
  attended: { name: "Atendida", done: "Cita atendida" },
  no_show: { name: "No vino", done: "Anotado: no vino" },
  confirm_attendance: { name: "Confirmar asistencia", done: "Asistencia confirmada" },
  address: { name: "Cambiar la dirección", done: "Dirección guardada" },
  block: { name: "Bloquear", done: "Horario bloqueado" },
} as const satisfies Record<AppointmentAction, { name: string; done: string }>

export const appointmentName = (action: AppointmentAction) => APPOINTMENT_WORDS[action].name
export const appointmentDone = (action: AppointmentAction) => APPOINTMENT_WORDS[action].done

/** Los atajos del «+» del chat: cada uno escribe en su chat y dice lo mismo al terminar. */
export const CHAT_SHORTCUTS = {
  payment: { name: "Pedirle el pago", done: "Listo: le pediste el pago por su chat" },
  location: { name: "Pedirle la ubicación", done: "Listo: le pediste la ubicación por su chat" },
  order: {
    name: "Enviarle el enlace de su pedido",
    done: "Listo: le enviaste el enlace de su pedido",
  },
} as const

/** Lo que Sofi no supo, desde donde se abra (el chat, «Te toca», «Tu tienda»): siempre «Responder». */
export const ANSWER = "Responder"
/** Otro pedido igual al último de la clienta: en su ficha y en la Bandeja. */
export const REPEAT = "Repetir el último"
/** Escribirle desde tu WhatsApp (fuera de gestorIA); en la app, su chat se abre en la Bandeja. */
export const WRITE_WHATSAPP = "Escribirle por WhatsApp"
/** Dos fichas que parecen de la misma persona: se miran lado a lado y lo decide la persona. */
export const SAME_PERSON = "¿Es la misma clienta?"
export const COMPARE = "Ver si es la misma"

/** Vender, desde donde se abra (el «+» del chat, Pedidos, Clientas, la ficha): siempre «Vender». */
export const SELL = "Vender"
