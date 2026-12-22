/*
 * Lo que la cola de soporte y la lista de espera leen de la dirección. Cada
 * clave va siempre, con `undefined` si su valor no sirve: TanStack Router junta
 * la búsqueda cruda de la dirección con la de la ruta (`{ ...cruda, ...ruta }`),
 * así que una clave que se omite deja pasar el valor crudo («?estado=todos») y
 * la pantalla lo mandaba a la API, que respondía 400.
 */

export interface SupportSearch {
  /** El caso abierto: lo usa también el enlace del aviso por correo. */
  caso?: string | undefined
  /** Los de una sola cuenta. */
  clinica?: string | undefined
  app?: string | undefined
  quien?: "mios" | "sin" | undefined
  /** Sin valor: los que nos toca responder. */
  estado?: "espera" | "resuelto" | undefined
  /** Sin valor: los casos. */
  pestana?: "ariadna" | "usuarios" | undefined
  /** Usuarios: lo que se busca, el estado de la cuenta y quién está abierto. */
  q?: string | undefined
  cuenta?: "activos" | "sin_verificar" | "bloqueados" | undefined
  usuario?: string | undefined
}

const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined =>
  typeof value === "string" && (values as readonly string[]).includes(value)
    ? (value as T)
    : undefined
/** Una app de Sallca por su clave: cualquiera, esté o no en este repositorio (ADR 0264). */
export const appKeyOf = (value: unknown): string | undefined =>
  typeof value === "string" && /^[a-z][a-z0-9-]{0,39}$/.test(value) ? value : undefined
const text = (value: unknown): string | undefined =>
  typeof value === "string" && value ? value : undefined

export function supportSearchOf(search: Record<string, unknown>): SupportSearch {
  return {
    caso: text(search.caso),
    clinica: text(search.clinica),
    app: appKeyOf(search.app),
    quien: oneOf(["mios", "sin"] as const, search.quien),
    estado: oneOf(["espera", "resuelto"] as const, search.estado),
    // «Conocimiento» es el nombre de antes de la pestaña de Ariadna.
    pestana:
      search.pestana === "conocimiento"
        ? "ariadna"
        : oneOf(["ariadna", "usuarios"] as const, search.pestana),
    // El navegador lee «?q=987» como número: se busca como texto.
    q: typeof search.q === "number" ? String(search.q) : text(search.q),
    cuenta: oneOf(["activos", "sin_verificar", "bloqueados"] as const, search.cuenta),
    usuario: text(search.usuario),
  }
}

/**
 * Las etapas las calcula el servidor al leer (nadie las mueve a mano): la
 * invitación que vence pasa sola a «Invitación vencida» y la clínica con un
 * pago confirmado, a «Paga».
 */
export const WAITLIST_STAGES = [
  "por_revisar",
  "invitada",
  "invitacion_vencida",
  "entro",
  "paga",
  "descartada",
] as const
export type WaitlistStageName = (typeof WAITLIST_STAGES)[number]
export type WaitlistStageFilter = WaitlistStageName | "todas"
export const WAITLIST_STAGE_FILTERS: readonly WaitlistStageFilter[] = [...WAITLIST_STAGES, "todas"]
export const isWaitlistStageFilter = (value: unknown): value is WaitlistStageFilter =>
  typeof value === "string" && (WAITLIST_STAGE_FILTERS as readonly string[]).includes(value)

export interface WaitlistSearch {
  /** Sin etapa: «Por revisar». */
  etapa?: WaitlistStageFilter | undefined
  producto?: string | undefined
  q?: string | undefined
  solicitud?: string | undefined
  /** El nombre de antes de `etapa`: se lee y no se vuelve a escribir. */
  estado?: undefined
}

export function waitlistSearchOf(search: Record<string, unknown>): WaitlistSearch {
  // `estado` es el nombre de antes: un enlace guardado con «?estado=entro» abre esa etapa.
  const etapa = isWaitlistStageFilter(search.etapa)
    ? search.etapa
    : isWaitlistStageFilter(search.estado)
      ? search.estado
      : undefined
  return {
    etapa: etapa === "por_revisar" ? undefined : etapa,
    producto: appKeyOf(search.producto),
    // Un enlace con «?q=987654321» llega como número: también es una búsqueda.
    q:
      (typeof search.q === "string" && search.q) || typeof search.q === "number"
        ? String(search.q)
        : undefined,
    solicitud: typeof search.solicitud === "string" ? search.solicitud : undefined,
    estado: undefined,
  }
}

/*
 * Clientes del ARM (`/clients`) y la ficha de un cliente (`/clients/<id>`).
 * Las mismas reglas: cada clave va siempre, con `undefined` si su valor no sirve.
 */

/**
 * Las vistas de la lista, por fase, como las cuenta el servidor (`CLIENT_VIEWS`, ADR 0196). Sin
 * vista: «Por vender». Las de antes siguen abriendo donde toca (`OLD_VIEWS`).
 */
export const CLIENT_LIST_VIEWS = ["por_vender", "en_alta", "activos", "no_entraron"] as const
export type ClientListView = (typeof CLIENT_LIST_VIEWS)[number]
const OLD_VIEWS: Record<string, ClientListView> = {
  con_cuenta: "en_alta",
  no_por_ahora: "no_entraron",
  perdidos: "no_entraron",
}
/** Las etapas que calcula el servidor (`CLIENT_STAGES`): nadie las mueve a mano. */
export const CLIENT_STAGE_NAMES = [
  "contacto",
  "presentacion_agendada",
  "presentacion_hecha",
  "propuesta",
  "entro",
  "no_por_ahora",
  "perdido",
] as const
export type ClientStageName = (typeof CLIENT_STAGE_NAMES)[number]
export const CLIENT_ORIGIN_NAMES = [
  "web",
  "referido",
  "evento",
  "whatsapp",
  "redes",
  "busqueda",
  "otro",
] as const
export type ClientOriginName = (typeof CLIENT_ORIGIN_NAMES)[number]

export interface ClientsSearch {
  vista?: ClientListView | undefined
  /** Sin valor: la lista. El tablero es de «Por vender» y «En alta». */
  ver?: "tablero" | undefined
  /** La app (`saas_app`). */
  producto?: string | undefined
  /** Un usuario del equipo, «mio» o «sin» (sin responsable). */
  responsable?: string | undefined
  q?: string | undefined
  /** Desde la 2: la 1 no se escribe. */
  pagina?: number | undefined
  /** El que está abierto al lado. */
  cliente?: string | undefined
}

const pageOf = (value: unknown): number | undefined => {
  const page =
    typeof value === "number" ? value : typeof value === "string" ? Number(value) : Number.NaN
  return Number.isInteger(page) && page > 1 && page <= 1000 ? page : undefined
}
const personKey = (value: unknown): string | undefined =>
  typeof value === "string" && /^[\w-]{1,120}$/.test(value) ? value : undefined

export function clientsSearchOf(search: Record<string, unknown>): ClientsSearch {
  const vista = OLD_VIEWS[String(search.vista)] ?? oneOf(CLIENT_LIST_VIEWS, search.vista)
  return {
    vista: vista === "por_vender" ? undefined : vista,
    ver: oneOf(["tablero"] as const, search.ver),
    producto: appKeyOf(search.producto),
    responsable: personKey(search.responsable),
    q:
      (typeof search.q === "string" && search.q) || typeof search.q === "number"
        ? String(search.q)
        : undefined,
    pagina: pageOf(search.pagina),
    cliente: personKey(search.cliente),
  }
}

/**
 * Lo que la lista de Clientes miraba, recordado en esta pestaña: «← Clientes»
 * de la ficha vuelve a la lista como estaba. Sin almacenamiento, abre limpia.
 */
const CLIENTS_KEY = "admin.clients.search"

export function rememberClientsSearch(search: ClientsSearch): void {
  try {
    sessionStorage.setItem(CLIENTS_KEY, JSON.stringify(search))
  } catch {
    // Sin almacenamiento (ventana privada, bloqueado): la lista abre limpia.
  }
}

export function rememberedClientsSearch(): ClientsSearch {
  try {
    return clientsSearchOf(
      JSON.parse(sessionStorage.getItem(CLIENTS_KEY) ?? "{}") as Record<string, unknown>,
    )
  } catch {
    return clientsSearchOf({})
  }
}

/**
 * Lo que puede pedir la dirección de la ficha (`?tab=`). Cuáles se muestran y en qué orden lo
 * decide la fase (`clientTabsFor`); `contactos` abre el Resumen con sus personas al lado y
 * `soporte`, la pestaña aunque no tenga casos abiertos (hay enlaces guardados con ellas).
 */
export const CLIENT_TABS = [
  "resumen",
  "conversaciones",
  "historial",
  "contactos",
  "venta",
  "alta",
  "pagos",
  "uso",
  "soporte",
  "documentos",
] as const
export type ClientTab = (typeof CLIENT_TABS)[number]
/** Los filtros del historial (`TIMELINE_FILTERS`, por lo que pasó). Sin filtro: «Todo». */
export const CLIENT_HISTORY_FILTERS = [
  "todo",
  "conversaciones",
  "venta",
  "alta",
  "plan",
  "soporte",
] as const
export type ClientHistoryFilter = (typeof CLIENT_HISTORY_FILTERS)[number]

export interface ClientSearch {
  /** Sin pestaña: Resumen. */
  tab?: ClientTab | undefined
  historial?: ClientHistoryFilter | undefined
}

export function clientSearchOf(search: Record<string, unknown>): ClientSearch {
  const tab = oneOf(CLIENT_TABS, search.tab)
  // Los nombres de antes: «Contactos» es Conversaciones; «Cuenta y pagos» se partió y abre Todo.
  const historial =
    search.historial === "contactos"
      ? "conversaciones"
      : oneOf(CLIENT_HISTORY_FILTERS, search.historial)
  return {
    tab: tab === "resumen" ? undefined : tab,
    historial: historial === "todo" ? undefined : historial,
  }
}

/**
 * Lo que abre en Clientes un enlace de antes a la lista de espera: la etapa de
 * la solicitud pasa a la vista que la contiene, con su producto y su búsqueda.
 */
export function clientsSearchFromWaitlist(search: WaitlistSearch): ClientsSearch {
  const vista: ClientListView | undefined =
    search.etapa === "entro"
      ? "en_alta"
      : search.etapa === "paga"
        ? "activos"
        : search.etapa === "descartada"
          ? "no_entraron"
          : undefined
  return clientsSearchOf({ vista, producto: search.producto, q: search.q })
}

/**
 * La pestaña de la ficha del cliente que corresponde a la de la ficha de la
 * clínica de antes (`/organizations/<id>?tab=`).
 */
export function clientTabFromOrganization(tab: string | undefined): ClientTab | undefined {
  const tabs: Record<string, ClientTab | undefined> = {
    resumen: undefined,
    gastos: "uso",
    precio: "pagos",
    equipo: "contactos",
    actividad: "historial",
    carga: "alta",
  }
  return tab ? tabs[tab] : undefined
}
