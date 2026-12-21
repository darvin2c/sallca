/**
 * El paso que ve la tienda en cada pedido (lienzo de Pedidos, tablero 5): lo calcula el servidor
 * (`apps/api/src/order-steps.ts`); aquí solo su nombre, su tono y su orden, en un solo lugar para Pedidos,
 * Despachos, Inicio, la ficha de la clienta y la prueba de Sofi. La pantalla no lo calcula.
 */
export type OrderStep =
  | "to_pay"
  | "to_confirm"
  | "paid"
  | "preparing"
  | "to_ship"
  | "on_the_way"
  | "delivered"
  | "cancelled"
  | "not_delivered"
  /** Del cambio o la devolución con la política: el viaje que recoge y lo que ya volvió. */
  | "to_pick_up"
  | "picked_up"
  /** No lo quiso recibir o no pagó en la puerta: vuelve con quien lo llevaba y, en Caja, ya está. */
  | "returning"
  | "at_store"

/** Un paso del camino (sin las salidas): lo que dibujan los pasos a lo ancho. */
export type PathStep = Exclude<OrderStep, "cancelled" | "not_delivered">

/** El camino normal, en orden. Las salidas («No se entregó», «Anulado») van aparte. */
export const PATH: PathStep[] = [
  "to_pay",
  "to_confirm",
  "paid",
  "preparing",
  "to_ship",
  "on_the_way",
  "delivered",
]

export const STEP: Record<
  OrderStep,
  {
    label: string
    short: string
    tone: "warning" | "soft" | "success" | "secondary" | "outline" | "destructive"
  }
> = {
  to_pay: { label: "Por pagar", short: "Por pagar", tone: "secondary" },
  to_confirm: { label: "Pago por confirmar", short: "Por confirmar", tone: "warning" },
  paid: { label: "Pagado", short: "Pagado", tone: "success" },
  preparing: { label: "Preparando", short: "Preparando", tone: "soft" },
  to_ship: { label: "Por salir", short: "Por salir", tone: "soft" },
  on_the_way: { label: "En camino", short: "En camino", tone: "soft" },
  delivered: { label: "Entregado", short: "Entregado", tone: "success" },
  cancelled: { label: "Anulado", short: "Anulado", tone: "outline" },
  not_delivered: { label: "No se entregó", short: "No se entregó", tone: "warning" },
  to_pick_up: { label: "Por recoger", short: "Por recoger", tone: "soft" },
  picked_up: { label: "Recogido", short: "Recogido", tone: "success" },
  returning: { label: "Vuelve a la tienda", short: "Vuelve", tone: "destructive" },
  at_store: { label: "De vuelta en la tienda", short: "En la tienda", tone: "secondary" },
}

/**
 * Cómo se llama el paso en una venta de servicio (los pasos son los mismos; el servidor los dice en
 * `serviceStepsOf`): «Por cobrar» · «Pago por confirmar» · «Pagada» · «Atendida» · «Anulada».
 */
export const SERVICE_STEP_LABEL: Partial<Record<OrderStep, string>> = {
  to_pay: "Por cobrar",
  to_confirm: "Pago por confirmar",
  paid: "Pagada",
  delivered: "Atendida",
  cancelled: "Anulada",
}

export const stepLabel = (step: OrderStep, service = false) =>
  (service && SERVICE_STEP_LABEL[step]) || STEP[step].label

/** Los pasos de una venta de servicio, en orden; «Anulada» sale aparte (el servidor: `serviceStepsOf`). */
export const SERVICE_PATH = ["to_pay", "to_confirm", "paid", "delivered"] as const

/** El camino de una venta de servicio con lo hecho, lo de ahora y lo que falta (o lo que no pasó). */
export function serviceSteps(step: OrderStep) {
  const at = SERVICE_PATH.findIndex((s) => s === step)
  const cancelled = step === "cancelled"
  return [...SERVICE_PATH, ...(cancelled ? (["cancelled"] as const) : [])].map((key) => ({
    step: key as OrderStep,
    label: stepLabel(key, true),
    status: cancelled
      ? key === "cancelled"
        ? ("current" as const)
        : ("skipped" as const)
      : key === step
        ? ("current" as const)
        : SERVICE_PATH.indexOf(key as (typeof SERVICE_PATH)[number]) < at
          ? ("done" as const)
          : ("todo" as const),
  }))
}
