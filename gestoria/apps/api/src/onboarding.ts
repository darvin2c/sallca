import {
  conversation,
  conversationMessage,
  type Db,
  product,
  productVariant,
  SETUP_STEPS,
  type SetupStep,
  socialConnection,
  store,
  storeAgent,
  storeDeliveryMethod,
  storeInvitation,
  storeMember,
  storePaymentMethod,
  storeSetup,
  storeWhatsapp,
} from "@gestoria/db"
import { and, asc, count, countDistinct, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { SELLS_WITHOUT_STOCK } from "./catalog.js"
import { agentStopIn } from "./contract.js"
import { payOnDeliveryOf } from "./delivery.js"
import { chargesOrders, linkStateIn } from "./payment-gateway.js"
import type { StoreSeat } from "./permissions.js"
import { inStore, StoreError } from "./stores.js"

/**
 * «Lo que falta» de la tienda: una sola lista, hecha aquí (ADR 0227 y 0260). La muestran igual el
 * menú, «Tu tienda» en la Bandeja y Ajustes, con los mismos pasos, los mismos nombres y la misma
 * cuenta; «Lo que sabe» de Sofi toma de ella lo que es para vender. Nadie marca «hecho» a mano y
 * nada obliga: se vende sin terminarla.
 *
 * - Un paso está hecho si de verdad funciona hoy, no solo si existe: un producto que se puede
 *   vender, un medio con que se cobra un pedido con entrega, una forma de entrega, un chat que no se
 *   cayó y Sofi encendida. Si deja de funcionar, vuelve a faltar.
 * - Lo que no aplica a toda tienda se salta («No la uso»): vender sin Sofi o trabajar sin equipo.
 * - El paso del chat no se muestra ni cuenta mientras gestorIA no tenga «Conectar con Facebook» (la
 *   aplicación de Meta y su configuración en el servidor): una tienda no podría hacerlo sola.
 */

/** Los pasos que se pueden saltar porque no aplican a toda tienda. */
export const SKIPPABLE_STEPS: readonly SetupStep[] = ["sofi", "team"]

/** Los pasos que no frenan la venta, con o sin equipo se vende: no van en la lista ni se cuentan. */
const NOT_SELLING_STEPS: readonly SetupStep[] = ["team"]

/**
 * Si ya se pueden conectar los chats (lienzo «WhatsApp: lo que nos falta»): sí cuando el servidor
 * tiene «Conectar con Facebook» (`GESTORIA_META_APP_ID`, `_APP_SECRET`, `_CONFIG_ID` y la llave de
 * las credenciales); lo dice `index.ts` al arrancar. Sin eso el paso no se muestra ni cuenta.
 */
export let CHATS_READY = false

/** Lo llama el arranque con lo que hay en el servidor (y las pruebas). */
export function configureChats(ready: boolean) {
  CHATS_READY = ready
}

/** Lo guardado que marca cada paso, y lo que la lista cuenta de él. */
export interface SetupFacts {
  /** El país de la tienda (Datos de la tienda): con él queda hecho. */
  country: string | null
  /** Qué vende: con servicios, el paso «Cómo entregas» es «Horario de atención» (mismo paso, `deliveries`). */
  sells: "products" | "services"
  /**
   * Lo que se puede vender hoy: productos con stock, o los que se venden sin él (por encargo); con
   * servicios, los servicios que se ofrecen (no «Ya no se vende»), que nunca llevan stock.
   */
  productsWithStock: number
  /**
   * El horario de atención de una tienda de servicios: «ready» si el local tiene horario y alguien
   * atiende con el suyo; si no, lo que falta. Con productos no se mira.
   */
  schedule: "ready" | "no_hours" | "no_staff"
  /**
   * Los medios de pago encendidos con los que se cobra, por su nombre. El link de pago sin una
   * pasarela que cobre de verdad no cuenta.
   */
  payments: string[]
  /**
   * Con ellos se puede cobrar un pedido con entrega. Solo con efectivo o POS y sin ningún lugar que
   * acepte pago al recibir, no: sirven nada más para lo que se vende en la tienda.
   */
  chargesOrders: boolean
  /** Las formas de entrega encendidas, por su nombre. */
  deliveries: string[]
  /** Un chat conectado que no se cayó; null mientras no se pueden conectar. */
  chats: boolean | null
  /** Los chats que se cayeron y hay que volver a conectar. */
  lostChats: ("whatsapp" | "instagram" | "messenger")[]
  /** Sofi atiende: encendida y sin que el plan la detenga. */
  sofi: "on" | "off" | "stopped"
  /** Le escribió a Sofi en «Probar a Sofi». */
  triedSofi: boolean
  /** Quienes son del equipo, y las invitaciones vigentes sin aceptar. */
  members: number
  invitations: number
}

export type SetupStepState = "hecho" | "falta" | "saltado" | "pronto"

export interface SetupStepView {
  step: SetupStep
  state: SetupStepState
  /** Se puede saltar con «No lo necesito». */
  skippable: boolean
  /** Va en la lista y se cuenta en «3 de 5». */
  sells: boolean
}

function isDone(step: SetupStep, facts: SetupFacts): boolean | null {
  switch (step) {
    case "details":
      return facts.country !== null
    case "catalog":
      return facts.productsWithStock > 0
    case "payments":
      return facts.payments.length > 0 && facts.chargesOrders
    case "deliveries":
      return facts.sells === "services" ? facts.schedule === "ready" : facts.deliveries.length > 0
    case "chats":
      return facts.chats
    case "sofi":
      return facts.sofi === "on"
    case "team":
      return facts.members > 1 || facts.invitations > 0
  }
}

/** Cómo va cada paso, en su orden: hecho por lo guardado, saltado, falta o muy pronto. */
export function setupSteps(facts: SetupFacts, skipped: readonly SetupStep[]): SetupStepView[] {
  return SETUP_STEPS.map((step) => {
    const done = isDone(step, facts)
    const skippable = SKIPPABLE_STEPS.includes(step)
    const state: SetupStepState =
      done === null
        ? "pronto"
        : done
          ? "hecho"
          : skippable && skipped.includes(step)
            ? "saltado"
            : "falta"
    // Los datos de la tienda se llenan al crearla: solo van en la lista si de verdad faltan.
    const sells = step === "details" ? state === "falta" : !NOT_SELLING_STEPS.includes(step)
    return { step, state, skippable, sells }
  })
}

/** Lista: no falta nada que frene la venta (lo que todavía no se puede hacer no cuenta). */
export function setupFinished(steps: readonly SetupStepView[]): boolean {
  return steps.every((s) => s.state !== "falta" || !s.sells)
}

/**
 * Los medios de pago encendidos con los que se cobra. El link de pago, solo si su pasarela cobra de
 * verdad (conectada, al día y no en modo prueba: `chargesOrders`). Lo leen los primeros pasos, el
 * resumen de Ajustes (`configOverview`) y Sofi (lo que ofrece y el medio que elige), así cuentan lo
 * mismo. Vienen enteros: quien responde al navegador elige qué manda (nunca los datos de cobro).
 */
export async function chargingPaymentsIn(tx: Db, storeId: string, now = new Date()) {
  const linked = chargesOrders(await linkStateIn(tx, storeId, now))
  return tx
    .select()
    .from(storePaymentMethod)
    .where(
      and(
        eq(storePaymentMethod.storeId, storeId),
        eq(storePaymentMethod.isActive, true),
        linked ? undefined : ne(storePaymentMethod.collection, "link"),
      ),
    )
    .orderBy(asc(storePaymentMethod.createdAt))
}

/**
 * Lo guardado en cada apartado que marca los pasos: la lista lo lee de aquí en todas partes y
 * ninguna pantalla lo vuelve a contar.
 */
export async function setupFactsIn(
  tx: Db,
  storeId: string,
  now: Date,
  seat?: StoreSeat,
): Promise<SetupFacts> {
  const [shop] = await tx
    .select({ country: store.country, sells: store.sells })
    .from(store)
    .where(eq(store.id, storeId))
  const sells = shop?.sells ?? "products"
  const [stocked] = await tx
    .select({ n: countDistinct(productVariant.productId) })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(
      and(
        eq(productVariant.storeId, storeId),
        isNull(productVariant.removedAt),
        or(
          and(isNull(product.status), gt(productVariant.stock, 0)),
          inArray(product.status, [...SELLS_WITHOUT_STOCK]),
        ),
      ),
    )
  const [offered] = await tx
    .select({ n: count() })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        eq(product.kind, "service"),
        or(isNull(product.status), ne(product.status, "discontinued")),
      ),
    )
  const [hours] = await tx
    .select({ teamHours: storeAgent.teamHours })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  const [attending] = await tx
    .select({ n: count() })
    .from(storeMember)
    .where(
      and(
        eq(storeMember.storeId, storeId),
        eq(storeMember.attends, true),
        sql`jsonb_array_length(${storeMember.workHours}) > 0`,
      ),
    )
  const payments = await chargingPaymentsIn(tx, storeId, now)
  const deliveries = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
    .orderBy(asc(storeDeliveryMethod.createdAt))
  const [tried] = await tx
    .select({ n: count() })
    .from(conversationMessage)
    .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
    .where(
      and(
        eq(conversation.storeId, storeId),
        eq(conversation.channel, "test"),
        eq(conversationMessage.author, "customer"),
      ),
    )
  const [members] = await tx
    .select({ n: count() })
    .from(storeMember)
    .where(eq(storeMember.storeId, storeId))
  const [invited] = await tx
    .select({ n: count() })
    .from(storeInvitation)
    .where(
      and(
        eq(storeInvitation.storeId, storeId),
        isNull(storeInvitation.acceptedAt),
        isNull(storeInvitation.revokedAt),
        gt(storeInvitation.expiresAt, now),
      ),
    )
  const [whatsapp] = await tx
    .select({ lostAt: storeWhatsapp.lostAt })
    .from(storeWhatsapp)
    .where(eq(storeWhatsapp.storeId, storeId))
  const social = await tx
    .select({ channel: socialConnection.channel, lostAt: socialConnection.lostAt })
    .from(socialConnection)
    .where(eq(socialConnection.storeId, storeId))
  const chats = [...(whatsapp ? [{ channel: "whatsapp" as const, ...whatsapp }] : []), ...social]
  // Soporte no lee Instagram ni Messenger (la base no se los da, con sus llaves): si el WhatsApp no
  // alcanza para saberlo, el paso no se le muestra, en vez de decirle que falta.
  const chatting = chats.some((chat) => !chat.lostAt)
  const knowsChats = CHATS_READY && (chatting || seat !== "support")
  const [agent] = await tx
    .select({ enabled: storeAgent.enabled })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  // Sin ninguna entrega tampoco hay dónde: Cobros dice «No se ofrece» y aquí no puede decir «Listo».
  const acceptsAtDoor = deliveries.some(
    (d) =>
      d.type !== "ParcelService" &&
      (d.cost === "by_zone"
        ? d.zones.some((zone) => payOnDeliveryOf(d, zone))
        : d.acceptsPayOnDelivery),
  )
  return {
    country: shop?.country ?? null,
    sells,
    productsWithStock: Number((sells === "services" ? offered : stocked)?.n ?? 0),
    schedule: !hours?.teamHours ? "no_hours" : Number(attending?.n ?? 0) > 0 ? "ready" : "no_staff",
    payments: payments.map((p) => p.name),
    // Con servicios, «en el local» se cobra en el local: no hace falta un lugar de entrega.
    chargesOrders:
      sells === "services" || payments.some((p) => p.collection !== "on_delivery" || acceptsAtDoor),
    deliveries: deliveries.map((d) => d.name),
    chats: knowsChats ? chatting : null,
    lostChats: chats.filter((chat) => chat.lostAt).map((chat) => chat.channel),
    sofi: !agent?.enabled ? "off" : (await agentStopIn(tx, storeId)) ? "stopped" : "on",
    triedSofi: Number(tried?.n ?? 0) > 0,
    members: Number(members?.n ?? 0),
    invitations: Number(invited?.n ?? 0),
  }
}

/**
 * «Lo que falta» para el menú y la Bandeja, o null si no falta nada. Sale de lo que hay ahora: si un
 * medio de pago se apaga o un chat se cae, la lista vuelve, igual que en Ajustes.
 */
export async function setupIn(tx: Db, storeId: string, now = new Date()) {
  const facts = await setupFactsIn(tx, storeId, now)
  const steps = setupSteps(facts, await skippedStepsIn(tx, storeId))
  return setupFinished(steps) ? null : { steps, facts }
}

/** Los pasos que la tienda dijo que no necesita («No lo necesito»). */
export async function skippedStepsIn(tx: Db, storeId: string): Promise<SetupStep[]> {
  const [saved] = await tx
    .select({ skipped: storeSetup.skipped })
    .from(storeSetup)
    .where(eq(storeSetup.storeId, storeId))
  return saved?.skipped ?? []
}

export const skipInput = z.object({
  step: z.enum(SETUP_STEPS, { error: "Ese paso no existe" }),
})

/** «No lo necesito»: un paso que no aplica a la tienda deja de faltar. Lo salta quien configura. */
export async function skipStep(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof skipInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    if (!SKIPPABLE_STEPS.includes(input.step))
      throw new StoreError(
        400,
        "VALIDATION_ERROR",
        "Este paso lo necesita toda tienda para vender: déjalo para después",
      )
    const now = new Date()
    await tx
      .insert(storeSetup)
      .values({ storeId, skipped: [input.step], updatedBy: person.userId, updatedAt: now })
      .onConflictDoUpdate({
        target: storeSetup.storeId,
        set: {
          skipped: sql`array(select distinct unnest(${storeSetup.skipped} || array[${input.step}]::text[]) order by 1)`,
          updatedBy: person.userId,
          updatedAt: now,
        },
      })
    return { ok: true }
  })
}
