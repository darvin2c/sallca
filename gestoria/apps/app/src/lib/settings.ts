import { type AnyTaxRegime, REGIMES, TAX_COUNTRY } from "../../../api/src/store-rules"
import type { MyStore } from "./api"
import type { SetupFacts, SetupStep, SetupStepRow } from "./home"
import { STATUS_WORDS } from "./plan"
import { policySummary, type ReturnMoney } from "./return-policy"
import { daysWords, openingWords, payTimingWords } from "./schedule"
import { type SetupItem, setupItems, setupProgress } from "./setup-checklist"
import {
  type DeliveryCost,
  type DeliveryType,
  money,
  type PaymentCollection,
  type PaymentTypeCode,
} from "./store"

/**
 * Ajustes, al pie del menú (lienzo «gestorIA · Ajustes, de nuevo», tablero 3): abre con
 * «Lo que falta» y sigue en grupos con nombres de tarea (tu tienda, vender, conexiones, tu equipo,
 * para ti, tu cuenta). Cada apartado lo ve quien puede cambiarlo (`needs`, de
 * `apps/api/src/permissions.ts`): Ventas no ve lo que no puede tocar. Soporte de gestorIA, que solo
 * mira, ve lo que su permiso deja leer (`support`), sin cambiar nada.
 *
 * Los nombres son los títulos de cada página y los de la guía de la Ayuda (`HELP_SCREENS`).
 */
export type ConfigSectionId =
  | "falta"
  | "datos"
  | "marca"
  | "sofi"
  | "pagos"
  | "entregas"
  | "horario"
  | "politica"
  | "integraciones"
  | "equipo"
  | "avisos"
  | "plan"

export interface ConfigSection {
  id: ConfigSectionId
  label: string
  /** Dentro de la tienda; Sofi se abre desde «Tus agentes». */
  path: string
  needs: string
  /** Soporte lo mira (lo lee con `store.view` o `team.view`). */
  support: boolean
  /** Solo la ve una tienda de este tipo; sin él, la ven todas. */
  only?: "products" | "services"
}

export interface ConfigGroup {
  label: string
  items: ConfigSection[]
}

export const CONFIG_PATH = "/settings"

/**
 * Donde abre Ajustes: lo que falta para vender y cómo está cada parte. Es la raíz: así el
 * menú marca Ajustes en cualquiera de sus partes. «Datos de la tienda», que estaba aquí,
 * pasó a `/settings/details`.
 */
export const CONFIG_HOME_PATH = CONFIG_PATH

const SECTIONS: Record<ConfigSectionId, ConfigSection> = {
  falta: {
    id: "falta",
    label: "Lo que falta",
    path: CONFIG_HOME_PATH,
    needs: "settings",
    support: true,
  },
  datos: {
    id: "datos",
    label: "Datos de la tienda",
    path: `${CONFIG_PATH}/details`,
    needs: "settings",
    support: true,
  },
  marca: {
    id: "marca",
    label: "Tu marca",
    path: `${CONFIG_PATH}/brand`,
    needs: "settings",
    support: true,
  },
  // Sofi va en el menú, en «Tus agentes», no en los grupos de Ajustes: aquí queda su acceso para el
  // resumen y el buscador.
  sofi: {
    id: "sofi",
    label: "Sofi",
    path: "/sofi",
    needs: "settings",
    support: false,
  },
  pagos: {
    id: "pagos",
    label: "Cobros",
    path: `${CONFIG_PATH}/payment-methods`,
    needs: "payments.view",
    support: true,
  },
  entregas: {
    id: "entregas",
    label: "Formas de entrega",
    path: `${CONFIG_PATH}/delivery`,
    needs: "settings",
    support: true,
    only: "products",
  },
  // Con servicios, el horario de atención ocupa el lugar de «Formas de entrega».
  horario: {
    id: "horario",
    label: "Horario de atención",
    path: `${CONFIG_PATH}/schedule`,
    needs: "settings",
    support: true,
    only: "services",
  },
  // La política de cambios y devoluciones (lienzo de Pedidos, tablero 11): Sofi la sigue.
  politica: {
    id: "politica",
    label: "Cambios y devoluciones",
    path: `${CONFIG_PATH}/returns`,
    needs: "settings",
    support: false,
  },
  // Las cuentas que conecta la tienda, agrupadas en chats y cobro en línea.
  integraciones: {
    id: "integraciones",
    label: "Integraciones",
    path: `${CONFIG_PATH}/integrations`,
    needs: "settings",
    support: false,
  },
  equipo: {
    id: "equipo",
    label: "Equipo y repartidores",
    path: `${CONFIG_PATH}/team`,
    needs: "team.manage",
    support: true,
  },
  // Lo de cada persona (tablero 15): todo el equipo elige qué le llega al celular.
  avisos: {
    id: "avisos",
    label: "Avisos al celular",
    path: `${CONFIG_PATH}/notifications`,
    needs: "notices.receive",
    support: false,
  },
  plan: {
    id: "plan",
    label: "Plan y pagos",
    path: `${CONFIG_PATH}/plan`,
    needs: "plan",
    support: false,
  },
}

/**
 * Integraciones (chats, cobros y envíos) es su propia parte: llegó con el WhatsApp de la tienda
 * (B2), con su ruta en `src/routes/` y su pregunta en la Ayuda. Instagram y Messenger entran ahí.
 */
export const INTEGRATIONS_READY = true

/**
 * «Lo que falta» va arriba, sola. `SectionNav` todavía no tiene entradas sueltas antes de los
 * grupos (las suyas van al final): por eso va en un grupo propio, «Resumen».
 */
export const CONFIG_GROUPS: readonly ConfigGroup[] = [
  { label: "Resumen", items: [SECTIONS.falta] },
  { label: "Tu tienda", items: [SECTIONS.datos, SECTIONS.marca] },
  {
    label: "Vender",
    items: [SECTIONS.pagos, SECTIONS.entregas, SECTIONS.horario, SECTIONS.politica],
  },
  { label: "Conexiones", items: INTEGRATIONS_READY ? [SECTIONS.integraciones] : [] },
  { label: "Tu equipo", items: [SECTIONS.equipo] },
  { label: "Para ti", items: [SECTIONS.avisos] },
  { label: "Tu cuenta gestorIA", items: [SECTIONS.plan] },
]

type Seat = Pick<MyStore, "role" | "permissions"> & Partial<Pick<MyStore, "sells">>

/** Si la parte es de otro tipo de tienda (las entregas no son de una tienda de servicios). */
function isOtherKind(store: Seat, section: ConfigSection): boolean {
  return section.only !== undefined && section.only !== (store.sells ?? "products")
}

export function seesSection(store: Seat, section: ConfigSection): boolean {
  if (isOtherKind(store, section)) return false
  return store.permissions.includes(section.needs) || (store.role === "support" && section.support)
}

/** Con servicios, «Equipo y repartidores» es «Equipo»: nadie reparte. */
function labelFor(store: Seat, section: ConfigSection): string {
  return section.id === "equipo" && store.sells === "services" ? "Equipo" : section.label
}

/** Los grupos con lo que ve quien está; sin los que quedan vacíos. */
export function configGroupsFor(store: Seat): ConfigGroup[] {
  return CONFIG_GROUPS.map((group) => ({
    ...group,
    items: group.items
      .filter((item) => seesSection(store, item))
      .map((item) => ({ ...item, label: labelFor(store, item) })),
  })).filter((group) => group.items.length > 0)
}

/** Donde abre Ajustes para quien está: «Lo que falta» o, si no la ve, lo primero suyo. */
export function configEntryFor(store: Seat): ConfigSection | null {
  return configGroupsFor(store)[0]?.items[0] ?? null
}

/**
 * Lo que se le dice a quien abre por su dirección una parte que no ve, según quién es y qué pide
 * la parte. Repite quién cambia cada cosa de `permissions.ts` (la pantalla solo recibe los permisos
 * propios): si cambia la matriz, cambia aquí.
 */
export function notYoursText(
  store: Seat,
  section: ConfigSection | null,
): { title: string; description: string } {
  if (!section)
    return {
      title: "Esta parte no está en Ajustes",
      description: "Puede que la dirección esté mal escrita. Elige lo que buscas en Ajustes.",
    }
  if (isOtherKind(store, section))
    return {
      title: "Esta parte no está en Ajustes",
      description: "Tu tienda no la usa. Elige lo que buscas en Ajustes.",
    }
  if (store.role === "support")
    return {
      title: "Soporte de gestorIA no mira esta parte",
      description:
        "Mientras la tienda te deja entrar, miras lo que está en Ajustes, sin cambiar nada.",
    }
  if (section.needs === "plan")
    return {
      title: "El plan y los pagos los ve el Dueño",
      description: "Si algo del plan hay que pagar o cambiar, pídeselo al Dueño de la tienda.",
    }
  return {
    title: "Esto lo cambian el Dueño y el Administrador",
    description:
      "Tu rol atiende y vende con lo que ya está configurado. Si algo hay que cambiar, pídeselo a ellos.",
  }
}

/** A quien no configura la tienda (Ventas), por qué solo ve lo suyo. Repite la misma matriz. */
export const ONLY_YOURS_TEXT =
  "Aquí ves tus avisos y puedes mirar Cobros. Los datos de la tienda, los cobros, las entregas y el equipo los cambian el Dueño y el Administrador."

/** El apartado de una ruta de la tienda (`/settings/brand`), o null si no es uno. */
export function configSectionOf(path: string): ConfigSection | null {
  const sectionPath =
    path === "/settings/integrations/mercado-pago" ||
    path === "/settings/integrations/culqi" ||
    path === "/settings/integrations/izipay" ||
    path === "/settings/integrations/niubiz" ||
    path === "/settings/integrations/tax" ||
    path === "/settings/integrations/whatsapp" ||
    path === "/settings/integrations/whatsapp/profile" ||
    path === "/settings/integrations/whatsapp/notices" ||
    path === "/settings/integrations/instagram" ||
    path === "/settings/integrations/messenger" ||
    /^\/settings\/integrations\/(whatsapp|instagram|messenger)\/own-app$/.test(path)
      ? SECTIONS.integraciones.path
      : path
  return (
    CONFIG_GROUPS.flatMap((group) => group.items).find((item) => item.path === sectionPath) ?? null
  )
}

export function sectionById(id: ConfigSectionId): ConfigSection {
  return SECTIONS[id]
}

/*
 * «Lo que falta para vender» (tablero 3): lo que manda el servidor
 * (`GET /api/stores/:id/settings/summary`), con lo guardado en cada apartado, y las
 * palabras de la pantalla. Nada se marca a mano.
 */

export interface ConfigOverview {
  steps: SetupStepRow[]
  facts: SetupFacts
  /** Qué vende la tienda. */
  sells?: "products" | "services"
  /** Solo con servicios: su horario, quién atiende y cuándo le pagan. */
  schedule?: {
    openingHours: { days: number[]; from: string; to: string } | null
    holidays: number
    /** Cuántas personas atienden, y cuántas de ellas tienen su horario. */
    attending: number
    withHours: number
    staffChoice: "client" | "store"
    payTiming: "at_store" | "advance" | "upfront"
    advancePercent: number | null
  } | null
  /** El país y cómo dijo que paga sus impuestos; null en el régimen: no lo ha dicho. */
  fiscal: { country: string | null; taxRegime: AnyTaxRegime | null }
  brand: {
    publicName: string | null
    brandColor: string | null
    logo: boolean
    link: string | null
  }
  catalog: { products: number; withStock: number }
  /** Los medios con que se cobra: un link de pago sin pasarela no viene (no cobra). */
  payments: { name: string; typeCode: PaymentTypeCode; collection: PaymentCollection }[]
  /** La pasarela del link de pago: con qué, en qué modo y si sirve (sin cuenta ni llaves). */
  paymentLink: {
    provider: "mercadopago" | "culqi" | "izipay" | "niubiz"
    mode: "test" | "live"
    state: "conectada" | "vencida" | "sin_permiso"
  } | null
  deliveries: {
    name: string
    type: DeliveryType
    cost: DeliveryCost
    zones: number
    /** Cuántos distritos (UBIGEO) tienen sus zonas. */
    districts: number
    /** Sus zonas son anillos de km (donde no hay distritos que usar). */
    byKm?: boolean
    acceptsPayOnDelivery: boolean
  }[]
  /** El punto de despacho: puesto, por confirmar (la plaza de su distrito) o sin poner. */
  shipPoint?: "set" | "to_confirm" | "missing"
  slots: number
  /** La política de cambios y devoluciones: si Sofi ya la usa, el cambio y la devolución. */
  returnPolicy: {
    saved: boolean
    exchanges: boolean
    exchangeDays: number
    returns: boolean
    returnDays: number
    returnMoney: ReturnMoney
  }
  team: {
    members: number
    invitations: number
    /** Los repartidores que no son del equipo (nombres externos). */
    couriers: string[]
    /** Las personas del equipo, por su nombre. */
    names: string[]
    /** Pedidos de soporte para mirar la tienda, sin responder. */
    supportAsks: number
  }
  /** Null para soporte: no mira Sofi. */
  /** `toReview`: lo que gestorIA propone de la horma de un producto, en «Lo que aprendió». */
  sofi: { enabled: boolean; tried: boolean; toAnswer: number; toReview: number } | null
  /** El WhatsApp de la tienda: su número, o null si no está conectado. Null para soporte. */
  whatsapp: { displayNumber: string | null; lost: boolean } | null
  /** Solo para quien ve el plan; null si todavía no se sabe nada de él. */
  plan: {
    name: string | null
    status: keyof typeof STATUS_WORDS | null
    creditLeftCents: number | null
    currency: string | null
    /** Hay un cobro del plan por pagar (pendiente o pagado en parte). */
    toPay: boolean
  } | null
}

export const PROVIDER_NAMES: Record<
  NonNullable<ConfigOverview["paymentLink"]>["provider"],
  string
> = {
  mercadopago: "Mercado Pago",
  culqi: "Culqi",
  izipay: "Izipay",
  niubiz: "Niubiz",
}

/** «Yape», «Yape y Plin», «Yape, Plin y BCP». */
export function listText(names: readonly string[]): string {
  if (names.length <= 1) return names.join("")
  return `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`
}

/** «Yape y Plin con captura»; el nombre que ya lo dice («Efectivo al recibir») no lo repite. */
function namesWith(names: readonly string[], how: string): string | null {
  const says = (name: string) => name.toLowerCase().includes(how)
  const plain = names.filter((name) => !says(name))
  const parts = [plain.length > 0 ? `${listText(plain)} ${how}` : null, ...names.filter(says)]
  return parts.filter(Boolean).join(" · ") || null
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`
}

/**
 * Lo que ayuda a vender más sin frenar la venta (Tu marca, el RUC, el pago en línea), con su botón.
 * Va aparte y nunca se cuenta como falta; lo que frena la venta es `SetupItem`.
 */
export interface ToDoItem {
  id: "marca" | "fiscal" | "link"
  /** «opcional»: todavía no está, pero no frena la venta. */
  state: "hecho" | "opcional"
  title: string
  /** Cómo está, en una línea. */
  detail: string
  /** Lo que lo resuelve: su botón, con la ruta dentro de la tienda. */
  action: { label: string; path: string }
}

/**
 * Lo que falta para vender, en su orden (`selling`), y lo que ayuda a vender más (`more`): lo hecho
 * queda con su ✓ y lo pendiente, con su botón. El estado de lo que frena la venta es el del paso
 * del servidor: el mismo que ve Inicio.
 */
export function toDoItems(
  overview: ConfigOverview,
  store: Pick<MyStore, "name">,
): { selling: SetupItem[]; more: ToDoItem[] } {
  // Lo que falta para vender es la misma lista del menú y la Bandeja.
  const selling = setupItems(overview.steps, overview.facts)
  const more: ToDoItem[] = []
  const { logo, brandColor } = overview.brand
  more.push({
    id: "marca",
    state: logo && brandColor ? "hecho" : "opcional",
    title: "Tu marca: logo y color",
    detail:
      logo && brandColor
        ? `Así te ven tus clientes${overview.brand.publicName ? `: ${overview.brand.publicName}` : `: ${store.name}`}.`
        : !logo && !brandColor
          ? "Sin logo y con el color de gestorIA."
          : !logo
            ? "Falta tu logo."
            : "Falta el color de tu marca.",
    action: { label: logo && brandColor ? "Ver" : "Completar", path: SECTIONS.marca.path },
  })
  // El RUC es opcional y solo de Perú: «Todavía no tengo RUC» ya es una respuesta.
  const { country: at, taxRegime } = overview.fiscal
  if (at === TAX_COUNTRY)
    more.push({
      id: "fiscal",
      state: taxRegime ? "hecho" : "opcional",
      title: "Pon tu RUC o di que aún no lo tienes",
      detail: !taxRegime
        ? "No frena tus ventas. Con él, tus reportes separan el IGV si tu régimen lo cobra."
        : taxRegime === "no_ruc"
          ? "Dijiste que todavía no tienes RUC."
          : `Con RUC, en ${REGIMES[taxRegime].label}.`,
      action: { label: taxRegime ? "Ver" : "Completar", path: SECTIONS.datos.path },
    })
  const byCapture = overview.payments.filter((p) => p.collection === "proof").map((p) => p.name)
  const gateway = overview.paymentLink
  const charging = gateway?.state === "conectada" && gateway.mode === "live"
  // No frena la venta: aunque esté a medias (en prueba o sin permiso) va en «Para vender más».
  more.push({
    id: "link",
    state: charging ? "hecho" : "opcional",
    title: "Cobrar en línea",
    detail: !gateway
      ? byCapture.length > 0
        ? `El pago se confirma solo. Ya cobras con ${listText(byCapture)} por captura.`
        : "El pago se confirma solo, sin revisar capturas."
      : gateway.state !== "conectada"
        ? `${PROVIDER_NAMES[gateway.provider]} ya no deja cobrar: vuelve a conectarlo.`
        : gateway.mode === "test"
          ? `${PROVIDER_NAMES[gateway.provider]} en modo prueba: prueba con S/ 1 y pasa a cobrar de verdad.`
          : `Con ${PROVIDER_NAMES[gateway.provider]}: el pago se confirma solo.`,
    action: {
      label: charging ? "Ver" : gateway ? "Terminar" : "Conectar pasarela",
      path:
        gateway?.provider === "culqi"
          ? "/settings/integrations/culqi"
          : gateway?.provider === "izipay"
            ? "/settings/integrations/izipay"
            : gateway?.provider === "niubiz"
              ? "/settings/integrations/niubiz"
              : "/settings/integrations/mercado-pago",
    },
  })
  return { selling, more }
}

/** «Para vender te faltan 2 cosas», con la misma cuenta del menú y la Bandeja. */
export function toDoTitle(items: readonly SetupItem[]): string {
  const { left } = setupProgress(items)
  if (left === 0) return "Tienes todo para vender"
  return left === 1 ? "Para vender te falta 1 cosa" : `Para vender te faltan ${left} cosas`
}

/** Cómo está una parte, en una línea, y si tiene algo pendiente (su punto naranja). */
export interface ConfigLine {
  id: ConfigSectionId
  summary: string
  status: string
  pending: boolean
}

const DELIVERY_SHORT: Partial<Record<DeliveryType, string>> = {
  OnSitePickup: "recojo en tienda",
}

/** La línea de cada parte que ve quien está, con lo guardado en ella. */
export function configLines(
  overview: ConfigOverview,
  store: Pick<MyStore, "name" | "country" | "currency">,
): Partial<Record<ConfigSectionId, ConfigLine>> {
  const lines: Partial<Record<ConfigSectionId, ConfigLine>> = {}
  const { taxRegime } = overview.fiscal
  const taxes =
    store.country !== TAX_COUNTRY || !taxRegime
      ? null
      : taxRegime === "no_ruc"
        ? "Sin RUC"
        : REGIMES[taxRegime].label
  lines.datos = {
    id: "datos",
    summary: [store.name, taxes, shortCurrency(store.currency)].filter(Boolean).join(" · "),
    status: store.country ? "Listo" : "Falta el país",
    pending: !store.country,
  }
  const { brand } = overview
  lines.marca = {
    id: "marca",
    summary: [
      brand.publicName ?? store.name,
      brand.logo ? "con logo" : "sin logo",
      brand.link ? `link ${brand.link}` : null,
    ]
      .filter(Boolean)
      .join(" · "),
    status:
      brand.logo && brand.brandColor
        ? "Lista"
        : !brand.logo && !brand.brandColor
          ? "Sin logo ni color"
          : !brand.logo
            ? "Sin logo"
            : "Sin color",
    // Tu marca no frena la venta: dice cómo está, sin punto.
    pending: false,
  }
  if (overview.sofi) {
    const step = overview.steps.find((s) => s.step === "sofi")?.state
    const skipped = step === "saltado"
    const onOff =
      overview.facts.sofi === "stopped"
        ? "Detenida por tu plan"
        : overview.sofi.enabled
          ? "Encendida"
          : "Apagada"
    const toAnswer = overview.sofi.toAnswer
    const toReview = overview.sofi.toReview
    const pending = step === "falta" || toAnswer > 0 || toReview > 0
    lines.sofi = {
      id: "sofi",
      // Lo pendiente va en el estado, junto a su punto: «● Apagada», como en «Lo que falta», o lo
      // que espera en «Lo que aprendió» (las preguntas primero; después, lo que propone gestorIA).
      summary: skipped
        ? "No la usas por ahora"
        : overview.sofi.tried
          ? "Ya la probaste"
          : "Sin probar",
      status:
        step === "falta"
          ? onOff
          : toAnswer > 0
            ? `${toAnswer === 1 ? "Una pregunta" : `${toAnswer} preguntas`} por responder`
            : toReview > 0
              ? `${toReview === 1 ? "Una propuesta" : `${toReview} propuestas`} por revisar`
              : onOff,
      pending,
    }
  }
  const byCollection = (collection: PaymentCollection) =>
    overview.payments.filter((p) => p.collection === collection).map((p) => p.name)
  const capture = byCollection("proof")
  const onDelivery = byCollection("on_delivery")
  const paymentParts = [
    namesWith(capture, "con captura"),
    namesWith(onDelivery, "al recibir"),
  ].filter(Boolean)
  // Como en «Lo que falta»: solo con efectivo o POS hace falta un lugar que acepte pago al recibir.
  const paymentsMissing = overview.steps.some((s) => s.step === "payments" && s.state === "falta")
  const timing = overview.schedule
    ? `Te pagan: ${payTimingWords(overview.schedule.payTiming, overview.schedule.advancePercent).toLowerCase()}`
    : null
  lines.pagos = {
    id: "pagos",
    summary: [paymentParts.length > 0 ? paymentParts.join(" · ") : "Sin medios de pago", timing]
      .filter(Boolean)
      .join(" · "),
    status:
      overview.payments.length === 0
        ? "Falta"
        : paymentsMissing
          ? "Falta dónde"
          : !overview.paymentLink
            ? "Sin pasarela"
            : overview.paymentLink.state !== "conectada"
              ? `${PROVIDER_NAMES[overview.paymentLink.provider]}: Se cayó`
              : overview.paymentLink.mode === "test"
                ? `${PROVIDER_NAMES[overview.paymentLink.provider]} en prueba`
                : `Con ${PROVIDER_NAMES[overview.paymentLink.provider]}`,
    // Sin pasarela se vende igual (con captura o al recibir): el punto, sin forma de cobrar o con
    // la pasarela a medias (en prueba o sin permiso).
    pending:
      paymentsMissing ||
      (overview.paymentLink !== null &&
        (overview.paymentLink.state !== "conectada" || overview.paymentLink.mode !== "live")),
  }
  const zones = overview.deliveries.reduce((sum, d) => sum + d.zones, 0)
  const districts = overview.deliveries.reduce((sum, d) => sum + (d.districts ?? 0), 0)
  const ownFleet = overview.deliveries.some((d) => d.type === "DeliveryModeOwnFleet")
  const ringZones = overview.deliveries.filter((d) => d.byKm).reduce((sum, d) => sum + d.zones, 0)
  const toConfirm = overview.shipPoint === "to_confirm"
  const zonesStatus =
    districts > 0
      ? `${plural(districts, "distrito", "distritos")} en ${plural(zones, "zona", "zonas")}`
      : ringZones > 0
        ? `${plural(ringZones, "zona", "zonas")} por distancia`
        : zones > 0
          ? `${plural(zones, "zona", "zonas")} sin distritos`
          : ownFleet
            ? "Sin zonas"
            : "Al día"
  lines.entregas = {
    id: "entregas",
    summary:
      overview.deliveries.length > 0
        ? overview.deliveries
            .map((d, index) => {
              const name = DELIVERY_SHORT[d.type] ?? d.name
              return index === 0 ? name.charAt(0).toUpperCase() + name.slice(1) : name
            })
            .join(" · ")
        : "Sin formas de entrega",
    status:
      overview.deliveries.length === 0
        ? "Falta"
        : toConfirm && ownFleet
          ? `${zonesStatus} · punto por confirmar`
          : zonesStatus,
    // El punto por confirmar no frena la venta: se avisa con su punto.
    pending: overview.deliveries.length === 0 || (toConfirm && ownFleet),
  }
  if (overview.schedule) {
    const { schedule } = overview
    const without = schedule.attending - schedule.withHours
    lines.horario = {
      id: "horario",
      summary: [
        schedule.openingHours ? openingWords(schedule.openingHours) : "Sin horario del local",
        plural(schedule.attending, "persona atiende", "personas atienden"),
        schedule.holidays > 0 ? plural(schedule.holidays, "feriado", "feriados") : null,
      ]
        .filter(Boolean)
        .join(" · "),
      status: !schedule.openingHours
        ? "Falta"
        : schedule.attending === 0
          ? "Nadie atiende"
          : without > 0
            ? `${plural(without, "persona sin horario", "personas sin horario")}`
            : "Al día",
      // Sin horario del local o sin quien atienda no hay horas que ofrecer: se avisa con su punto.
      pending: !schedule.openingHours || schedule.attending === 0 || without > 0,
    }
  }
  const policy = overview.returnPolicy
  lines.politica = {
    id: "politica",
    summary: policySummary(policy),
    // Hasta «Usar esta política», Sofi no promete cambios ni devoluciones: va en «Lo que falta».
    status: policy.saved ? "Sofi la usa" : "Por elegir",
    pending: !policy.saved,
  }
  const { team } = overview
  lines.equipo = {
    id: "equipo",
    summary: [
      plural(team.members, "persona", "personas"),
      overview.schedule ? plural(overview.schedule.attending, "atiende", "atienden") : null,
      team.invitations > 0
        ? plural(team.invitations, "invitación por aceptar", "invitaciones por aceptar")
        : null,
      team.couriers.length > 0
        ? `${listText(team.couriers)} ${team.couriers.length === 1 ? "reparte" : "reparten"}`
        : null,
    ]
      .filter(Boolean)
      .join(" · "),
    status: team.supportAsks > 0 ? "Soporte pide mirar" : "Al día",
    pending: team.supportAsks > 0,
  }
  if (overview.whatsapp) {
    const { displayNumber: number, lost } = overview.whatsapp
    lines.integraciones = {
      id: "integraciones",
      summary: [
        number
          ? `WhatsApp ${number}: ${lost ? "Se desconectó" : "Conectado"}`
          : "WhatsApp: Sin conectar",
        overview.paymentLink
          ? `Mercado Pago: ${overview.paymentLink.state !== "conectada" ? "Se cayó" : overview.paymentLink.mode === "test" ? "Modo prueba" : "Conectado"}`
          : "Mercado Pago: Sin conectar",
      ].join(" · "),
      // Sin WhatsApp se vende igual: sin punto. Si se cayó, los mensajes no llegan: se avisa.
      status: lost ? "WhatsApp se desconectó" : "Chats y cobro en línea",
      pending: lost,
    }
  }
  if (overview.plan) {
    const { plan } = overview
    const late = plan.status === "grace" || plan.status === "restricted" || plan.status === "paused"
    lines.plan = {
      id: "plan",
      summary: [
        plan.name ? `Plan ${plan.name}` : "Sin plan todavía",
        plan.creditLeftCents !== null && plan.currency
          ? `te quedan ${money(plan.creditLeftCents, plan.currency)} de saldo`
          : null,
      ]
        .filter(Boolean)
        .join(" · "),
      // Un cobro por pagar lleva su punto aunque la cuenta siga activa.
      status: plan.toPay && !late ? "Por pagar" : plan.status ? STATUS_WORDS[plan.status] : "—",
      pending: late || plan.toPay,
    }
  }
  return lines
}

/** Las monedas como se dicen en la calle («Soles», «Dólares»); las demás, por su nombre. */
const SHORT_CURRENCIES: Record<string, string> = {
  PEN: "Soles",
  USD: "Dólares",
  EUR: "Euros",
  BOB: "Bolivianos",
}

export function shortCurrency(code: string): string {
  const short = SHORT_CURRENCIES[code]
  if (short) return short
  try {
    const name = new Intl.DisplayNames(["es"], { type: "currency" }).of(code) ?? code
    return name.charAt(0).toUpperCase() + name.slice(1)
  } catch {
    return code
  }
}

/*
 * El buscador de Ajustes (tablero 3): no es el de Ctrl+K. Encuentra cada parte por lo que
 * hay dentro, con las palabras de quien vende («yape», «shalom», «envío gratis»), y los nombres
 * que la tienda guardó (sus medios, sus formas de entrega, su equipo y sus repartidores). Cada
 * resultado dice dónde está y lleva ahí.
 */

export interface SearchEntry {
  /** Lo que se ve en el resultado. */
  text: string
  section: ConfigSectionId
  path?: string
  /** Las palabras con que se encuentra, además de las de `text`. */
  terms: readonly string[]
}

/** Lo que hay dentro de cada parte, con las palabras con que se busca. Solo lo que existe hoy. */
export const SEARCH_INDEX: readonly SearchEntry[] = [
  {
    text: "WhatsApp de la tienda",
    section: "integraciones",
    path: "/settings/integrations/whatsapp",
    terms: ["whatsapp", "número", "numero", "meta", "chat", "conectar"],
  },
  { text: "Nombre de la tienda", section: "datos", terms: ["nombre", "tienda"] },
  { text: "País de tu tienda", section: "datos", terms: ["país", "pais", "impuesto"] },
  {
    text: "Hora de la tienda",
    section: "datos",
    terms: ["hora", "horario", "zona horaria", "hoy", "mañana"],
  },
  { text: "Moneda", section: "datos", terms: ["moneda", "soles", "dólares", "cambiar moneda"] },
  {
    text: "RUC, razón social y dirección fiscal",
    section: "datos",
    terms: ["ruc", "razón social", "dirección fiscal", "sunat", "empresa"],
  },
  {
    text: "IGV y régimen",
    section: "datos",
    terms: ["igv", "impuesto", "impuestos", "régimen", "nuevo rus", "rer", "mype"],
  },
  {
    text: "WhatsApp de ventas, correo y redes",
    section: "datos",
    terms: ["whatsapp", "correo", "instagram", "tiktok", "facebook", "redes", "contacto"],
  },
  {
    text: "Letras del número de pedido",
    section: "datos",
    terms: ["número de pedido", "numero", "letras", "prefijo", "pedido"],
  },
  {
    text: "Horas de separado",
    section: "datos",
    terms: ["separado", "separar", "reserva", "apartado", "vence", "por pagar"],
  },
  { text: "Logo y portada", section: "marca", terms: ["logo", "portada", "foto", "imagen"] },
  { text: "Color de tu marca", section: "marca", terms: ["color", "colores"] },
  {
    text: "Nombre que ve la clienta",
    section: "marca",
    terms: ["nombre", "marca", "cliente", "clienta"],
  },
  { text: "Tu link", section: "marca", terms: ["link", "enlace", "url", "dirección", "dominio"] },
  { text: "Encender o apagar a Sofi", section: "sofi", terms: ["sofi", "vendedora", "apagar"] },
  {
    text: "Cómo habla Sofi",
    section: "sofi",
    terms: ["tono", "trato", "usted", "emojis", "presenta", "habla"],
  },
  {
    text: "Qué ofrece Sofi para cerrar",
    section: "sofi",
    terms: ["oferta", "descuento", "rebaja", "envío gratis", "regalo", "negociar"],
  },
  {
    text: "Cuándo te deja un mensaje y tu horario",
    section: "sofi",
    terms: [
      "horario",
      "persona",
      "pasa",
      "pasar el chat",
      "molesta",
      "fuera de horario",
      "domingo",
    ],
  },
  {
    text: "Lo que sabe Sofi",
    section: "sofi",
    terms: ["preguntas", "respuestas", "cambios", "talla", "cuidados", "saber"],
  },
  {
    text: "Lo que aprendió Sofi",
    section: "sofi",
    terms: ["aprendió", "no supo", "preguntas sin respuesta", "responder"],
  },
  { text: "Probar a Sofi", section: "sofi", terms: ["probar", "prueba", "conversación"] },
  {
    text: "Seguimientos de Argos",
    section: "sofi",
    terms: ["argos", "seguimiento", "recordar", "gracias", "recordatorio"],
  },
  {
    text: "Yape, Plin y transferencias",
    section: "pagos",
    terms: ["yape", "plin", "transferencia", "banco", "cuenta", "cci", "qr", "número"],
  },
  {
    text: "Cobrar en línea",
    section: "integraciones",
    path: "/settings/integrations/mercado-pago",
    terms: ["link", "link de pago", "pasarela", "mercado pago", "tarjeta", "yape", "enlace"],
  },
  {
    text: "Probar Mercado Pago con S/ 1",
    section: "integraciones",
    path: "/settings/integrations/mercado-pago",
    terms: ["prueba", "probar", "modo prueba", "cobrar de verdad", "claves", "reconectar"],
  },
  {
    text: "Quién confirma un pago con captura",
    section: "pagos",
    terms: ["captura", "comprobante", "voucher", "confirmar", "yape"],
  },
  {
    text: "Efectivo y pago al recibir",
    section: "pagos",
    terms: ["efectivo", "contraentrega", "al recibir", "puerta"],
  },
  {
    text: "Tu política de pago al recibir",
    section: "pagos",
    terms: [
      "contraentrega",
      "contra entrega",
      "al recibir",
      "monto máximo",
      "tope",
      "adelanto",
      "adelantar",
      "compras anteriores",
      "zonas",
      "vuelto",
    ],
  },
  {
    text: "Quién paga el viaje si no lo recibe o no paga",
    section: "entregas",
    terms: ["viaje", "viaje fallido", "no lo recibe", "no quiso", "no pagó", "cargo", "saldo"],
  },
  {
    text: "Reparto propio y zonas",
    section: "entregas",
    terms: [
      "reparto",
      "delivery",
      "zona",
      "zonas",
      "distrito",
      "motorizado",
      "envío",
      "envio",
      "propuesta",
      "cercanía",
    ],
  },
  {
    text: "Mapa de tus distritos",
    section: "entregas",
    terms: ["mapa", "distrito", "distritos", "lima", "callao", "arequipa", "ubigeo", "km"],
  },
  {
    text: "Desde dónde despachas",
    section: "entregas",
    terms: ["punto de despacho", "mi ubicación", "dirección de la tienda", "almacén", "despacho"],
  },
  {
    text: "Probar una dirección",
    section: "entregas",
    terms: ["link", "google maps", "ubicación", "cuánto le cobro", "coordenadas"],
  },
  {
    text: "Si la clienta no está",
    section: "entregas",
    terms: ["no estaba", "viaje fallido", "reprogramar", "no contestó", "volver a llevar"],
  },
  {
    text: "Hora de corte y días de entrega",
    section: "entregas",
    terms: ["corte", "hoy", "mañana", "días fijos", "plazo", "cuándo llega"],
  },
  { text: "Recojo en tienda", section: "entregas", terms: ["recojo", "recoger", "tienda"] },
  {
    text: "Envío por agencia",
    section: "entregas",
    terms: ["agencia", "shalom", "olva", "marvisur", "provincia", "envío", "envio"],
  },
  {
    text: "Envío gratis y descuento del envío",
    section: "entregas",
    terms: ["envío gratis", "envio gratis", "gratis", "descuento", "negociar"],
  },
  {
    text: "Pago al recibir por forma de entrega",
    section: "entregas",
    terms: ["contraentrega", "al recibir", "yape", "efectivo", "puerta"],
  },
  {
    text: "Franjas de entrega",
    section: "entregas",
    terms: ["franja", "horario", "hora de entrega", "turno"],
  },
  {
    text: "Feriados",
    section: "entregas",
    terms: ["feriado", "festivo", "no repartir", "día libre", "cerrado"],
  },
  {
    text: "Horario del local",
    section: "horario",
    terms: ["horario", "atención", "atencion", "días", "dias", "abre", "cierra", "hora", "local"],
  },
  {
    text: "Horario de cada persona que atiende",
    section: "horario",
    terms: ["horario", "persona", "profesional", "atiende", "turno", "días", "dias", "trabaja"],
  },
  {
    text: "Feriados del local",
    section: "horario",
    terms: ["feriado", "festivo", "no atender", "día libre", "dia libre", "cerrado"],
  },
  {
    text: "Bloqueos de horas",
    section: "horario",
    terms: [
      "bloqueo",
      "bloquear",
      "vacaciones",
      "descanso",
      "almuerzo",
      "no disponible",
      "reservado",
    ],
  },
  {
    text: "Quién atiende: la clienta elige o la tienda asigna",
    section: "equipo",
    terms: [
      "quién atiende",
      "quien atiende",
      "cualquiera",
      "elige",
      "asigna",
      "profesional",
      "atiende",
    ],
  },
  {
    text: "Cuándo te pagan: en el local, adelanto o todo antes",
    section: "pagos",
    terms: [
      "cuándo te pagan",
      "cuando te pagan",
      "adelanto",
      "porcentaje",
      "antes",
      "local",
      "cita",
      "reserva",
    ],
  },
  {
    text: "Qué vendes: productos o servicios",
    section: "datos",
    terms: [
      "qué vendes",
      "que vendes",
      "productos",
      "servicios",
      "agenda",
      "citas",
      "tipo de tienda",
    ],
  },
  {
    text: "Cupo por franja de cada repartidor",
    section: "equipo",
    terms: ["cupo", "franja llena", "máximo", "cuántas entregas", "repartidor"],
  },
  {
    text: "Política de cambios y devoluciones",
    section: "politica",
    terms: [
      "cambio",
      "cambios",
      "devolución",
      "devoluciones",
      "plazo",
      "garantía",
      "falla",
      "saldo a favor",
      "reembolso",
      "talla",
    ],
  },
  {
    text: "Quién paga el envío del cambio o un monto fijo por cambio",
    section: "politica",
    terms: ["envío", "recojo", "empresa de envíos", "devolver", "costo", "monto", "cobrar"],
  },
  {
    text: "Productos con otra regla de cambios",
    section: "politica",
    terms: [
      "ropa interior",
      "oferta",
      "liquidación",
      "cosmética",
      "sello",
      "categoría",
      "excepción",
    ],
  },
  {
    text: "Invitar a tu equipo",
    section: "equipo",
    terms: ["invitar", "invitación", "correo", "celular"],
  },
  {
    text: "Roles y permisos",
    section: "equipo",
    terms: ["rol", "dueño", "administrador", "ventas", "permiso", "quitar"],
  },
  {
    text: "Repartidores",
    section: "equipo",
    terms: ["repartidor", "reparte", "motorizado", "delivery", "pago por entrega", "pagarle"],
  },
  {
    text: "Soporte de gestorIA",
    section: "equipo",
    terms: ["soporte", "mirar", "dejar entrar", "acceso"],
  },
  {
    text: "Avisos al celular",
    section: "avisos",
    terms: ["avisos", "notificaciones", "celular", "instalar", "push"],
  },
  { text: "Tu plan", section: "plan", terms: ["plan", "precio", "suscripción"] },
  {
    text: "Lo que se te cobró y tus pagos",
    section: "plan",
    terms: ["cobro", "factura", "comprobante", "pagar", "recibo"],
  },
  {
    text: "Tu saldo y tu tope del mes",
    section: "plan",
    terms: ["saldo", "tope", "gasto", "crédito", "cuánto pago"],
  },
]

/** Los nombres que guardó la tienda, para encontrarlos también (sus medios, su equipo…). */
export function namesIndex(overview: ConfigOverview | undefined): SearchEntry[] {
  if (!overview) return []
  return [
    ...overview.payments.map((p) => ({ text: p.name, section: "pagos" as const, terms: [] })),
    ...overview.deliveries.map((d) => ({ text: d.name, section: "entregas" as const, terms: [] })),
    ...overview.team.couriers.map((name) => ({
      text: `${name} · repartidor`,
      section: "equipo" as const,
      terms: [name, "repartidor"],
    })),
    ...overview.team.names.map((name) => ({ text: name, section: "equipo" as const, terms: [] })),
  ]
}

/** Sin mayúsculas ni tildes: «Envío» y «envio» son lo mismo. */
export function fold(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
}

export interface SearchResult {
  text: string
  section: ConfigSection
}

/**
 * Lo que coincide con lo escrito, en las partes que ve quien está: cada palabra escrita tiene que
 * empezar alguna palabra del resultado o de sus términos. Primero lo que se llama igual y lo que empieza igual; después,
 * el resto en el orden de Ajustes. Sin repetir el mismo texto en la misma parte.
 */
export function searchConfig(
  query: string,
  store: Seat,
  entries: readonly SearchEntry[],
  limit = 8,
): SearchResult[] {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const scored: { entry: SearchEntry; score: number; order: number }[] = []
  entries.forEach((entry, order) => {
    const section = SECTIONS[entry.section]
    if (section.id === "integraciones" && !INTEGRATIONS_READY) return
    if (!seesSection(store, section)) return
    const text = fold(entry.text)
    const haystack = [text, ...entry.terms.map(fold), fold(section.label)].join(" ")
    const tokens = haystack.split(/[\s,·.()/]+/).filter(Boolean)
    const phrase = words.join(" ")
    const all = words.every((word) => tokens.some((token) => token.startsWith(word)))
    const inPhrase = haystack.includes(phrase)
    if (!all && !inPhrase) return
    const score =
      text === phrase
        ? 0
        : text.startsWith(phrase)
          ? 1
          : entry.terms.some((t) => fold(t) === phrase)
            ? 2
            : 3
    scored.push({ entry, score, order })
  })
  const seen = new Set<string>()
  return scored
    .sort((a, b) => a.score - b.score || a.order - b.order)
    .filter(({ entry }) => {
      const key = `${entry.section}|${fold(entry.text)}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, limit)
    .map(({ entry }) => ({
      text: entry.text,
      section: { ...SECTIONS[entry.section], ...(entry.path ? { path: entry.path } : {}) },
    }))
}
