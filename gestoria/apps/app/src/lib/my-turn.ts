import { ANSWER, actionName, appointmentName } from "./action-words"
import { type Appointment, clockOf, dayOf, whenWords } from "./appointments"
import { type CardToDo, firstName } from "./home"
import { dayName, type OrderDetail } from "./orders"
import { addressChange, type ReturnCase } from "./return-cases"

/**
 * Lo que toca hacer con un pedido, dicho una sola vez para Inicio, «Te toca · N» de Pedidos, la
 * fila de la lista, la página del pedido y su cajón (lienzo de Pedidos, tableros 4 y 6). Qué toca
 * y a quién lo decide el servidor (`toDoIn` y `orderToDoIn` de `apps/api/src/inicio.ts`); aquí
 * solo se dice con palabras y se elige qué abre su botón. Ningún botón actúa: todos abren el
 * cajón «pedido + lo que toca», donde se confirma.
 */

/** Lo que se hace en el cajón del pedido: lo que toca o una corrección del ⋯. */
export type OrderAction =
  | "confirm"
  | "pack"
  | "courier"
  | "shipped"
  | "shipping"
  | "delivered"
  | "not_delivered"
  | "reschedule"
  | "notify"
  | "change"
  | "cancel"
  /** «Deshacer la venta»: una venta de la caja «Vender», el mismo día. */
  | "undo_sale"
  | "undo"
  | "proof"
  | "link"
  /** Pedir un cambio o una devolución de un pedido entregado (el ⋯). */
  | "request_return"
  /** Lo que toca en un cambio o una devolución (`?case=`): el mismo nombre que su paso. */
  | "approve"
  | "decide"
  | "receive"
  | "review"
  | "refund"
  /** «Anotar la devolución»: el dinero que sobra de un pedido sin caso (un pago doble). */
  | "money_refund"
  /** La factura de la clienta: copiar sus datos, subir el PDF o corregirla. */
  | "invoice"
  /** «Pide factura» (el ⋯): anotar los datos de la factura que pidió. */
  | "invoice_request"
  /** «Volver a boleta»: se quita la factura anotada (el ⋯). */
  | "invoice_drop"
  /** Un reclamo (`?topic=`): su historia y «Cerrar el tema». */
  | "topic"
  /** El pago contra entrega: con cuánto paga (el vuelto) y perdonar el cargo del viaje. */
  | "pays_with"
  | "waive"
  /** «Revisé el pago con tarjeta»: lo que se vio en CulqiPanel de un cobro en duda (el ⋯). */
  | "settle_card"

export const ORDER_ACTIONS: readonly OrderAction[] = [
  "confirm",
  "pack",
  "courier",
  "shipped",
  "shipping",
  "delivered",
  "not_delivered",
  "reschedule",
  "notify",
  "change",
  "cancel",
  "undo_sale",
  "undo",
  "proof",
  "link",
  "request_return",
  "approve",
  "decide",
  "receive",
  "review",
  "refund",
  "money_refund",
  "invoice",
  "invoice_request",
  "invoice_drop",
  "topic",
  "pays_with",
  "waive",
  "settle_card",
]

/**
 * Lo que se hace con una cita (tienda de servicios): los nombres salen de `APPOINTMENT_WORDS`
 * (`action-words.ts`); desde la Agenda, la Bandeja y Ventas se dice y se confirma igual.
 */
export type AppointmentAction =
  | "book"
  | "move"
  | "cancel"
  | "arrived"
  | "attended"
  | "no_show"
  | "confirm_attendance"
  | "address"
  | "block"

export const APPOINTMENT_ACTIONS: readonly AppointmentAction[] = [
  "book",
  "move",
  "cancel",
  "arrived",
  "attended",
  "no_show",
  "confirm_attendance",
  "address",
  "block",
]

export interface Task {
  /** La frase de «Te toca: …», entera. */
  text: string
  /** El texto de su único botón. */
  button: string
  /** Lo que abre el botón en el cajón; null: solo abre el pedido (no hay nada que confirmar). */
  action: OrderAction | null
}

const APPOINTMENT_MOVE = appointmentName("move")
const APPOINTMENT_ARRIVED = appointmentName("arrived")
const APPOINTMENT_ATTENDED = appointmentName("attended")

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** Lo que toca hacer con ese pedido (o ese reclamo), en una frase, con su botón. */
export function taskOf(item: CardToDo, money: (cents: number) => string, today: string): Task {
  // «mié, 9 dic» sin el punto de la abreviatura: va en medio o al final de una frase («… dic..»).
  const day = (date: string | null) => (date ? dayName(date, today).replace(/\.$/, "") : "hoy")
  switch (item.kind) {
    case "payment": {
      const who = first(item.customer)
      // Si la captura dice justo lo que falta, no se repiten las cifras (como el prototipo); si
      // no, se dicen las dos para mirarlas antes de abrir.
      const exact = item.amountCents === item.totalCents - item.confirmedCents
      // Lo que espera hace más de 30 minutos se dice primero: nadie lo revisó todavía.
      const late = item.late && !item.atDoor ? "Espera hace más de 30 minutos. " : ""
      // D15: pagó a un precio de relámpago cuando el pedido ya venció. Nada se acepta ni se cobra solo.
      if (item.expired)
        return {
          text:
            late +
            `${who} pagó ${money(item.amountCents)} por un pedido que venció: acéptalo a ese precio o devuélvelo.`,
          button: actionName("confirm"),
          action: "confirm",
        }
      return {
        text:
          late +
          (item.byLink
            ? `${who} pagó ${money(item.amountCents)} en línea y no coincide con el pedido: revísalo.`
            : item.atDoor
              ? `${first(item.atDoor)} está en la puerta de ${who}: confirma el ${item.method} de ${money(item.amountCents)}.`
              : exact
                ? `Confirma el ${item.method} de ${who}${item.confirmedCents > 0 ? " por lo que faltaba" : ""}: mira tu app y confirma lo que llegó.`
                : `Confirma el ${item.method} de ${who}: la captura dice ${money(item.amountCents)} y el pedido es ${money(item.totalCents)}${item.confirmedCents > 0 ? `; ya pagó ${money(item.confirmedCents)}` : ""}.`),
        button: actionName("confirm"),
        action: "confirm",
      }
    }
    case "pack":
      return {
        text:
          item.deliveryType === "OnSitePickup"
            ? `Empácalo: ${first(item.customer)} lo recoge en la tienda.`
            : item.deliveryType === "ParcelService"
              ? `Empácalo para ${item.agency ?? "la agencia"}.`
              : `Empácalo: sale ${day(item.deliverOn)}${item.slot ? ` de ${item.slot}` : ""}${item.courier ? ` con ${item.courier}` : ""}.`,
        button: actionName("pack"),
        action: "pack",
      }
    case "shipping":
      return {
        text: `Déjalo en ${item.agency ?? "la agencia"} y anota su número de envío.`,
        button: actionName("shipped"),
        action: "shipped",
      }
    case "courier":
      return {
        text: `Sale ${day(item.deliverOn)}${item.zone ? ` a ${item.zone}` : ""}${item.slot ? `, ${item.slot}` : ""}, y gestorIA no encontró un repartidor libre: otro repartidor, otra franja u otro día.`,
        button: actionName("courier"),
        action: "courier",
      }
    case "not_delivered":
      return {
        text: `No se entregó${item.reason ? ` («${item.reason}»)` : ""}${item.deliverOn ? `: sale ${day(item.deliverOn)}` : ""}. Elige cuándo va.`,
        button: actionName("reschedule"),
        action: "reschedule",
      }
    case "holiday":
      return {
        text: `Quedó en un feriado (${item.holiday}): pásalo a otro día. El primero que repartes es ${day(item.openDay)}.`,
        button: actionName("reschedule"),
        action: "reschedule",
      }
    case "refund_due":
      return {
        text: item.cancelled
          ? `Se anuló con ${money(item.cents)} pagado: devuélveselo a ${first(item.customer)} y anota con qué.`
          : `${first(item.customer)} pagó ${money(item.cents)} de más: devuélveselo y anota con qué.`,
        button: actionName("money_refund"),
        action: "money_refund",
      }
    case "invoice":
      return {
        text: "Falta facturar: copia sus datos, factura en tu sistema y sube el PDF.",
        button: actionName("invoice"),
        action: "invoice",
      }
    case "stock":
      if (item.unpaid)
        return {
          text: `Ya no alcanza el stock: ${(item.soldOut ?? []).join(" y ")}. El aviso no le llegó a ${first(item.customer)}: escríbele antes de que pague, o cámbialo por otro.`,
          button: actionName("change"),
          action: "change",
        }
      return {
        text: "No alcanza el stock de lo que lleva: registra la entrada en el Catálogo, cámbialo o anúlalo antes de que salga.",
        button: "Ver el pedido",
        action: null,
      }
    // La línea del caso la arma el servidor con la política (`cardText`); su botón, también.
    case "return_case":
      return { text: item.text, button: item.label, action: item.step }
    case "topic":
      // Lo que Sofi no supo se responde en su chat (y se le enseña): no es un reclamo.
      if (item.question)
        return {
          text: `Sofi no supo${item.customer ? ` qué decirle a ${first(item.customer)}` : ""}: «${item.reason.replace(/^Sofi no lo sabe:\s*/, "")}». Respóndele en su chat.`,
          button: ANSWER,
          action: null,
        }
      if (item.address)
        return {
          text: `${item.customer ? first(item.customer) : "La clienta"} mandó otra ubicación. ${addressChange(item.reason) ?? ""}`,
          button: actionName("change"),
          action: "change",
        }
      return {
        text: `Reclamo${item.customer ? ` de ${first(item.customer)}` : ""}${item.number ? ` (pedido ${item.number})` : ""}: ${item.reason.replace(/\.$/, "")}.${item.said ? ` «${item.said}»` : ""} Míralo y ciérralo con lo que se resolvió.`,
        button: actionName("topic"),
        action: "topic",
      }
  }
}

/** Lo que toca con la cita de una venta de servicio: su frase y su único botón. */
export interface ServiceTask {
  text: string
  button: string
  /** «confirm» es el de siempre (confirmar el pago de la venta); el resto, de la cita. */
  action: "confirm" | "arrived" | "attended" | "move"
}

/**
 * Lo que toca hacer con una cita, en una frase y con un solo botón, o null si no toca nada (entonces
 * `serviceFollowText` dice qué sigue). En una tienda de servicios no hay nada que empacar ni
 * entregar: confirmar un pago por confirmar; el día de la cita, antes de llegar, «Llegó»; ya en el
 * local, «Atendida». «Cambiar la hora» (un «No vino») la ofrece el pie de cada pantalla, no esta tarjeta. El sistema avisa; la persona decide.
 */
export function serviceTaskOf(
  appointment: Pick<
    Appointment,
    "state" | "startsAt" | "arrivedAt" | "customerName" | "staffName" | "balance" | "orderState"
  >,
  money: (cents: number) => string,
  now: Date,
  timeZone: string,
  /** Quien mira puede confirmar pagos (`payments.confirm`); si no, eso no le toca. */
  canConfirm = true,
): ServiceTask | null {
  const who = first(appointment.customerName)
  const open = appointment.state === "scheduled" && appointment.orderState !== "cancelled"
  if (appointment.state === "no_show")
    return {
      text: `${who} no vino a su cita. La venta sigue abierta${appointment.balance.dueCents > 0 ? ", pero ya no suma en «Falta cobrar»" : ""}: puedes darle otra hora.`,
      button: APPOINTMENT_MOVE,
      action: "move",
    }
  if (!open) return null
  if (canConfirm && appointment.balance.pendingCents > 0)
    return {
      text: `Confirma el pago de ${who}: tiene ${money(appointment.balance.pendingCents)} por confirmar.`,
      button: actionName("confirm"),
      action: "confirm",
    }
  if (appointment.arrivedAt)
    return {
      text: `${who} llegó a las ${clockOf(appointment.arrivedAt, timeZone)}. Cuando termine, anótala como atendida.`,
      button: APPOINTMENT_ATTENDED,
      action: "attended",
    }
  if (dayOf(appointment.startsAt, timeZone) === dayOf(now.toISOString(), timeZone)) {
    const start = clockOf(appointment.startsAt, timeZone)
    return {
      text:
        now.getTime() >= Date.parse(appointment.startsAt)
          ? `La cita de ${who} era a las ${start} con ${first(appointment.staffName)}. Anota cuando llegue.`
          : `La cita de ${who} es hoy a las ${start} con ${first(appointment.staffName)}. Anota cuando llegue.`,
      button: APPOINTMENT_ARRIVED,
      action: "arrived",
    }
  }
  return null
}

/** Lo que pasa con una cita que no le toca a quien mira: lo que sigue o cómo terminó. */
export function serviceFollowText(
  appointment: Pick<
    Appointment,
    "state" | "startsAt" | "customerName" | "staffName" | "attendance" | "cancelReason" | "balance"
  >,
  now: Date,
  timeZone: string,
  /** Con el dinero a la mano, una cita atendida dice si falta cobrar. */
  money?: (cents: number) => string,
): { label: string; text: string } {
  if (appointment.state === "cancelled")
    return {
      label: "Sigue solo",
      text: appointment.cancelReason
        ? `Cita cancelada: ${appointment.cancelReason}`
        : "Cita cancelada.",
    }
  if (appointment.state === "attended") {
    const owes = !appointment.balance.paid && appointment.balance.dueCents > 0
    return {
      label: "Sigue solo",
      text:
        owes && money
          ? `Cita atendida. Falta cobrar ${money(appointment.balance.dueCents)}.`
          : "Cita atendida.",
    }
  }
  const when = whenWords(appointment.startsAt, timeZone, now)
  const who = first(appointment.staffName)
  const attendance =
    appointment.attendance === "confirmed"
      ? "Su asistencia está confirmada."
      : "Su asistencia se confirma con el recordatorio."
  return {
    label: "Sigue solo",
    text: `${first(appointment.customerName)} tiene cita ${when} con ${who}. ${attendance}`,
  }
}

/**
 * Lo que pasa ahora cuando no le toca a quien mira: lo primero de «Lo que falta», o cómo terminó.
 * «Sigue solo» si lo mueve gestorIA, Sofi, la pasarela, la clienta o el repartidor; si lo mueve
 * otra persona del equipo (un pago que confirma quien puede), «Falta».
 */
export function followText(
  order: Pick<OrderDetail, "step" | "missing" | "cancelReason"> &
    Partial<Pick<OrderDetail, "cases">> & {
      /** Quién lo entregó, para «Entregado por Kevin». */
      courierName?: string | null
      agency?: string | null
      /** Su franja, para «Kevin lo recoge de 14–18 h». */
      slot?: { label: string } | null
    },
  /** El caso del pedido, si ya se leyó: dice su paso siguiente con quién y cuándo. */
  kase?: Pick<ReturnCase, "id" | "state" | "way" | "path" | "agency" | "customer">,
): {
  label: string
  text: string
} {
  if (order.step === "cancelled")
    return {
      label: "Sigue solo",
      text: order.cancelReason ? `Anulado: ${order.cancelReason}` : "Anulado.",
    }
  // Un entregado con su cambio o devolución dice cómo va: lo que espera a una persona es «Falta»;
  // el recojo y lo terminado siguen solos.
  const open = order.cases?.[0]
  if (order.step === "delivered" && open) {
    const what = open.kind === "exchange" ? "el cambio" : "la devolución"
    if (open.state === "closed") return { label: "Sigue solo", text: `${what} terminó.` }
    if (open.state === "rejected") return { label: "Sigue solo", text: `${what} no se hizo.` }
    const next = kase?.id === open.id ? caseNextText(kase) : null
    return {
      label: open.state === "approved" ? "Sigue solo" : "Falta",
      text: next ?? `${open.stage}.`,
    }
  }
  if (order.step === "delivered") {
    const by = order.courierName ?? order.agency
    return { label: "Sigue solo", text: by ? `Entregado por ${by}.` : "Entregado." }
  }
  // Un recojo (lienzo de Despachos, decisión 17): lo hace quien lo lleva, en la puerta.
  if (order.step === "to_pick_up")
    return {
      label: "Sigue solo",
      text: `${order.courierName ?? "Quien lo lleve"} lo recoge${order.slot ? ` de ${order.slot.label}` : ""} y le toma una foto.`,
    }
  const next = order.missing[0]
  if (!next) return { label: "Sigue solo", text: "Avanza solo." }
  if (next.actor === "person") return { label: "Falta", text: `${next.name}: ${next.text}` }
  // Con quién lo hace delante («Kevin marca «Salió»…»), salvo que el texto ya lo diga; lo de
  // gestorIA a una hora, con su hora («el viernes 28 a las 8 a. m., gestorIA pasa a…»).
  const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
  const said = next.text.startsWith(first(next.name))
    ? next.text
    : `${next.name} ${lower(next.text)}`
  const when = next.actor === "gestoria" && next.at ? `${lower(next.when)}, ` : ""
  return { label: "Sigue solo", text: `${when}${said}` }
}

/**
 * El paso siguiente del caso, con quién y cuándo (`path`): «Kevin lo recoge el dom 29 nov; al
 * llegar, pasa a «Te toca» para revisarlo.». Null si no hay uno por hacer.
 */
export function caseNextText(
  kase: Pick<ReturnCase, "way" | "path" | "agency" | "customer">,
): string | null {
  const now = kase.path.find((p) => p.status === "current")
  const next = now?.next
  if (!now || !next) return null
  if (now.step === "returning") {
    if (kase.way === "store")
      return `${firstName(kase.customer.name)} lo trae a la tienda; al llegar, se anota con «Ya llegó».`
    if (kase.way === "agency")
      return `Vuelve por ${next.name} (${next.when.charAt(0).toLowerCase()}${next.when.slice(1)}); al llegar, se anota con «Ya llegó».`
    const when = next.when === "Su día" ? "su día" : `el ${next.when}`
    return `${next.name} lo recoge ${when}; al llegar, pasa a «Te toca» para revisarlo.`
  }
  return `${now.label}: ${next.name}, ${next.when.charAt(0).toLowerCase()}${next.when.slice(1)}.`
}
