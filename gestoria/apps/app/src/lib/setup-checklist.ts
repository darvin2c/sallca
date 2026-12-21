import type { SetupFacts, SetupStep, SetupStepRow } from "./home"
import { listText } from "./home"

/**
 * «Lo que falta»: la única lista de la tienda (ADR 0260). Los pasos, su estado y su cuenta los dice
 * el servidor (`setupSteps` de `apps/api/src/onboarding.ts`); aquí van solo sus palabras y a dónde
 * lleva cada uno. La usan igual el menú, «Tu tienda» de la Bandeja y Ajustes: no hay otra.
 */

const PATHS = {
  details: "/settings/details",
  catalog: "/catalog",
  payments: "/settings/payment-methods",
  deliveries: "/settings/delivery",
  /** Con servicios, el mismo paso lleva al horario de atención. */
  schedule: "/settings/schedule",
  chats: "/settings/integrations",
  sofi: "/sofi",
} as const

export interface SetupItem {
  id: SetupStep
  state: "hecho" | "falta" | "saltado"
  title: string
  /** Cómo va, con lo guardado; si falta, qué falta de verdad. */
  detail: string
  action: { label: string; path: string }
  /** Las páginas donde el menú lo resalta. */
  activePaths: readonly string[]
  /** La línea de ayuda de la página al llegar desde la lista. */
  hint: string
  /** Se puede decir «No la uso». */
  skippable: boolean
}

const CHAT_NAMES = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger" } as const

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

type Words = Pick<SetupItem, "title" | "detail" | "action" | "hint"> & { activePaths?: string[] }

function wordsOf(step: Exclude<SetupStep, "team">, done: boolean, facts: SetupFacts): Words {
  const go = (label: string, path: string) => ({ label: done ? "Ver" : label, path })
  switch (step) {
    case "details":
      return {
        title: "El país de tu tienda",
        detail: "Con su hora se cuentan «hoy» y los reportes; con el país, el plan.",
        action: go("Completar", PATHS.details),
        hint: "elige el país de tu tienda.",
      }
    case "catalog":
      if (facts.sells === "services")
        return {
          title: "Tu catálogo de servicios",
          detail: done
            ? plural(facts.productsWithStock, "servicio a la venta", "servicios a la venta")
            : "Con su precio y cuánto dura.",
          action: go("Ir al catálogo", PATHS.catalog),
          hint: "agrega un servicio con su precio y su duración: Sofi ya puede agendarlo.",
        }
      return {
        title: "Tu catálogo con stock",
        detail: done
          ? plural(facts.productsWithStock, "producto a la venta", "productos a la venta")
          : "Con su precio y su stock, o «Por encargo».",
        action: go("Ir al catálogo", PATHS.catalog),
        hint: "agrega un producto con su precio y su stock: Sofi ya puede venderlo.",
      }
    case "payments": {
      if (facts.sells === "services")
        return {
          title: "Cómo te pagan",
          detail: done
            ? listText(facts.payments)
            : "Billetera, transferencia o efectivo en el local.",
          action: go("Agregar un medio", PATHS.payments),
          hint: "elige cómo te pagan: billetera, transferencia o efectivo en el local.",
        }
      // Efectivo o POS sin ningún lugar que acepte pago al recibir: lo que falta es dónde.
      const where = !done && facts.payments.length > 0
      return {
        title: "Cómo te pagan",
        detail: done
          ? listText(facts.payments)
          : where && facts.deliveries.length === 0
            ? `Tienes ${listText(facts.payments)}, que se cobra al entregar, y todavía no dices cómo entregas.`
            : where
              ? `Tienes ${listText(facts.payments)}, pero ninguna zona ni el recojo acepta pago al recibir. Elige dónde, o agrega otro medio.`
              : "Billetera, transferencia, efectivo o POS.",
        action: where
          ? { label: "Elegir dónde", path: PATHS.deliveries }
          : go("Agregar un medio", PATHS.payments),
        activePaths: where ? [PATHS.deliveries] : [PATHS.payments],
        hint: where
          ? "elige en «Reglas» en qué zonas aceptas pago al recibir, o en el recojo en tienda."
          : "elige cómo te pagan: billetera, transferencia, efectivo o POS.",
      }
    }
    case "deliveries":
      if (facts.sells === "services")
        return {
          title: "Horario de atención",
          detail: done
            ? "Tu local y quien atiende tienen horario."
            : facts.schedule === "no_staff"
              ? "El local tiene horario, pero nadie atiende todavía: marca quién atiende y su horario."
              : "Cuándo atiende el local y quién atiende, para ofrecer horas libres.",
          action: go(
            facts.schedule === "no_staff" ? "Elegir quién atiende" : "Poner horario",
            PATHS.schedule,
          ),
          hint: "pon el horario del local y el de quien atiende: así se ofrecen horas libres.",
        }
      return {
        title: "Cómo entregas",
        detail: done
          ? listText(facts.deliveries)
          : "Tu reparto, el recojo en tienda o la agencia, con su precio.",
        action: go("Agregar una forma", PATHS.deliveries),
        hint: "elige cómo entregas: tu reparto, el recojo en tienda o la agencia.",
      }
    case "chats": {
      const lost = facts.lostChats.map((chat) => CHAT_NAMES[chat])
      return {
        title: "Conecta un chat",
        detail: done
          ? "Tus chats llegan a la Bandeja."
          : lost.length > 0
            ? `${listText(lost)} se ${lost.length === 1 ? "desconectó" : "desconectaron"}: los mensajes no están llegando.`
            : "WhatsApp, Instagram o Messenger: con uno basta.",
        action: go(
          lost.length > 0 ? "Volver a conectar" : "Conectar",
          !done && facts.lostChats.length === 1
            ? `${PATHS.chats}/${facts.lostChats[0]}`
            : PATHS.chats,
        ),
        hint: "conecta WhatsApp, Instagram o Messenger para que tus chats lleguen a la Bandeja.",
      }
    }
    case "sofi":
      return {
        title: "Enciende a Sofi",
        detail: done
          ? "Atiende tus chats."
          : facts.sofi === "stopped"
            ? "Está encendida, pero tu plan la detuvo."
            : facts.triedSofi
              ? "Ya la probaste: enciéndela para que atienda."
              : "Pruébala como una clienta y enciéndela para que atienda.",
        action: go(facts.sofi === "stopped" ? "Ver por qué" : "Ir a Sofi", PATHS.sofi),
        hint: "pruébala como una clienta y enciéndela para que atienda tus chats.",
      }
  }
}

/** Los pasos de la lista, en su orden, con sus palabras. Los que no se pueden hacer aún no vienen. */
export function setupItems(steps: readonly SetupStepRow[], facts: SetupFacts): SetupItem[] {
  return steps.flatMap(({ step, state, sells, skippable }): SetupItem[] => {
    if (!sells || state === "pronto" || step === "team") return []
    const words = wordsOf(step, state === "hecho", facts)
    return [
      {
        ...words,
        id: step,
        state,
        detail: state === "saltado" ? "Dijiste que no la usas por ahora." : words.detail,
        activePaths: words.activePaths ?? [
          step === "deliveries" && facts.sells === "services" ? PATHS.schedule : PATHS[step],
        ],
        skippable,
      },
    ]
  })
}

/** «3 de 5»: lo hecho o saltado de lo que se cuenta. La misma cuenta en todas partes. */
export function setupProgress(items: readonly { state: SetupItem["state"] }[]): {
  done: number
  total: number
  left: number
} {
  const left = items.filter((item) => item.state === "falta").length
  return { done: items.length - left, total: items.length, left }
}

/** Comprueba si la ruta actual dentro de la tienda (`/catalog`, `/settings/details`) es la del paso. */
export function isSetupItemActive(item: SetupItem, insidePath: string): boolean {
  if (item.state !== "falta") return false
  return item.activePaths.some(
    (prefix) => insidePath === prefix || insidePath.startsWith(`${prefix}/`),
  )
}

/* ------------------------------------------- Preferencia de comprimido/abierto por persona */
const COLLAPSED_PREFIX = "gestoria.lo-que-falta.comprimido"
const READY_TOAST_PREFIX = "gestoria.lo-que-falta.lista-vista"

/** Nace en una línea: abierta empuja a Sofi y Argos fuera de la vista del menú. */
export function readChecklistCollapsed(userId: string): boolean {
  try {
    return window.localStorage.getItem(`${COLLAPSED_PREFIX}.${userId}`) !== "0"
  } catch {
    return true
  }
}

export function saveChecklistCollapsed(userId: string, collapsed: boolean): void {
  try {
    window.localStorage.setItem(`${COLLAPSED_PREFIX}.${userId}`, collapsed ? "1" : "0")
  } catch {
    // Sin almacenamiento, sigue funcionando en memoria.
  }
}

export function wasReadyToastShown(userId: string, storeId: string): boolean {
  try {
    return window.localStorage.getItem(`${READY_TOAST_PREFIX}.${userId}.${storeId}`) === "1"
  } catch {
    return false
  }
}

export function markReadyToastShown(userId: string, storeId: string): void {
  try {
    window.localStorage.setItem(`${READY_TOAST_PREFIX}.${userId}.${storeId}`, "1")
  } catch {
    // Nada que guardar.
  }
}
