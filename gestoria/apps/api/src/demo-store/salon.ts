import {
  accountCopy,
  appointment,
  conversation,
  conversationMessage,
  type Db,
  POLICY_PARTS,
  product,
  productPhoto,
  productVariant,
  saleOrder,
  scheduleBlock,
  serviceStaff,
  store,
  storeAgent,
  storeHoliday,
  storeLink,
  storeMember,
  storePaymentMethod,
  storeReturnPolicy,
  storeSetup,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { SOFI_ACTOR } from "../agent.js"
import { bookIn, bookInput } from "../appointments.js"
import { customerForChatIn } from "../chat-customer.js"
import { noteStoreAccount, noteStoreTeam } from "../contract.js"
import type { Buckets } from "../files.js"
import { addReceiptIn, deliverInput, markDeliveredIn } from "../orders.js"
import { seedPolicyPages } from "../policy-pages.js"
import { DEMO_POLICIES, faultDaysCopy, policyColumns } from "../return-policy.js"
import { runCampaignsIn } from "../sofi/campaigns-loop.js"
import { addDays, dayIn } from "../time.js"
import { type DemoStep, type DemoStoreInput, demoLinkName, fictionPhone } from "./build.js"
import { demoPhoto, receiptJpeg } from "./images.js"

/**
 * Un salón de ejemplo con su semana de citas (ADR 0262): lo llenan la semilla local (Salón Aura) y
 * la demo que pide la administración (ADR 0254). Camila y Lucía atienden, cada una con su horario;
 * cuatro servicios con foto (sus créditos, en `seed-photos/CREDITS.txt`); las citas de hoy y de la
 * semana; dos feriados, el almuerzo bloqueado, su política, una venta con el pago por confirmar y
 * una clienta que escribió y todavía no tiene cita. Nada sale a una persona real: teléfonos del
 * rango de ficción y ningún canal conectado.
 */
const ZONE = "America/Lima"
/** A nombre de quién está el Yape: la captura de ejemplo dice lo mismo. */
const YAPE_HOLDER = "Camila Ríos"

const SERVICES = [
  { name: "Corte de cabello", cents: 4000, minutes: 60, photo: "salon-corte", category: "Cabello" },
  { name: "Tinte completo", cents: 12000, minutes: 120, photo: "salon-tinte", category: "Cabello" },
  {
    name: "Manicure con diseño",
    cents: 6000,
    minutes: 90,
    photo: "salon-manicure",
    category: "Uñas",
  },
  { name: "Perfilado de barba", cents: 2500, minutes: 30, photo: "salon-barba", category: "Barba" },
] as const

/** Las 9:00 a. m. de Lima de un día (UTC-5, sin horario de verano) más `hour` horas. */
const limaAt = (day: string, hour: number, minutes = 0) =>
  new Date(
    `${day}T${String(hour + 5).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00.000Z`,
  )

const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay() // 0 = domingo

export interface SalonPeople {
  /** Quienes atienden: Camila Ríos y Lucía Vega, ya en el equipo de la tienda. */
  camila: string
  lucia: string
}

/** Su horario: Camila todos los días; Lucía, de lunes a sábado. Las dos de 9 a. m. a 6 p. m. */
const week = (days: number[]) => [{ days, opens: 9 * 60, closes: 18 * 60 }]
export const CAMILA_HOURS = week([1, 2, 3, 4, 5, 6, 7])
export const LUCIA_HOURS = week([1, 2, 3, 4, 5, 6])

/** «martes 22», como lo diría Sofi. */
const dayWords = (day: string) =>
  new Intl.DateTimeFormat("es-PE", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  )

/** Llena una tienda de servicios que ya tiene su equipo y su link. */
export async function fillSalonIn(
  tx: Db,
  storeId: string,
  { camila, lucia }: SalonPeople,
  files: Buckets | null = null,
  step: (key: DemoStep) => Promise<void> = async () => undefined,
): Promise<void> {
  await tx.insert(storeAgent).values({
    storeId,
    enabled: true,
    updatedBy: camila,
    teamHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "18:00" },
  })
  const [yape, cash] = await tx
    .insert(storePaymentMethod)
    .values([
      {
        storeId,
        name: "Yape",
        kind: "wallet",
        phone: fictionPhone(811).replace(/\s/g, ""),
        holder: YAPE_HOLDER,
        typeCode: "68",
        collection: "proof",
        details: "Yape de ejemplo: no se paga.",
      },
      {
        storeId,
        name: "Efectivo",
        kind: "cash",
        typeCode: "10",
        collection: "on_delivery",
      },
    ])
    .returning({ id: storePaymentMethod.id })

  const today = dayIn(ZONE, new Date())
  const christmas = `${today.slice(0, 4)}-12-25`
  // Si a diez días cae Navidad, el aniversario va al día siguiente: un día tiene un solo feriado.
  const anniversary = addDays(today, addDays(today, 10) === christmas ? 11 : 10)
  // Un feriado de la tienda, a diez días: no se ofrecen horas ese día.
  await tx.insert(storeHoliday).values({
    storeId,
    day: anniversary,
    name: "Aniversario del salón",
    createdBy: camila,
  })

  // Navidad, como la ve la clienta en la vitrina: el día tachado y sin horas (si hoy es Navidad, no:
  // la demo necesita citas de hoy).
  if (christmas !== today)
    await tx.insert(storeHoliday).values({
      storeId,
      day: christmas,
      name: "Navidad",
      createdBy: camila,
    })
  const holidays = new Set([anniversary, christmas !== today ? christmas : ""])
  /** Las citas de ejemplo de un feriado pasan al día siguiente que atiende. */
  const openDay = (day: string): string => (holidays.has(day) ? openDay(addDays(day, 1)) : day)
  // El almuerzo de 13:00 a 14:00 de las dos, de hoy a cinco días: se ve en la Agenda y no se ofrece.
  await tx.insert(scheduleBlock).values(
    [0, 1, 2, 3, 4, 5].flatMap((offset) =>
      [camila, lucia].map((staffUserId) => ({
        storeId,
        staffUserId,
        startsAt: limaAt(addDays(today, offset), 13),
        endsAt: limaAt(addDays(today, offset), 14),
        reason: "Almuerzo",
        createdBy: camila,
      })),
    ),
  )
  // Su política de cambios (la de belleza: sin devoluciones salvo falla): el pie de la vitrina
  // lleva «Cambios y devoluciones» y «Garantía», igual que la de una tienda de productos.
  await tx.insert(storeReturnPolicy).values({
    storeId,
    ...policyColumns(DEMO_POLICIES.cosmetics),
    warrantyDuration: "P30D",
    warrantyCovers: "Si algo del servicio no quedó bien, lo corregimos.",
    faultDays: faultDaysCopy({ ...DEMO_POLICIES.cosmetics, warrantyDuration: "P30D" }),
    adoptedAt: new Date(),
    reviewed: [...POLICY_PARTS],
    updatedBy: camila,
  })
  await seedPolicyPages(tx, storeId)

  await step("catalog")
  const ids: Record<string, string> = {}
  for (const [position, service] of SERVICES.entries()) {
    const [row] = await tx
      .insert(product)
      .values({
        storeId,
        kind: "service",
        name: service.name,
        category: service.category,
        description: "",
        listPriceCents: service.cents,
        durationMinutes: service.minutes,
        // El manicure también se hace a domicilio.
        places: service.name === "Manicure con diseño" ? ["local", "home"] : ["local"],
        webSlug: service.name
          .normalize("NFD")
          .replace(/\p{M}/gu, "")
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-"),
      })
      .returning({ id: product.id })
    ids[service.name] = row!.id
    await tx.insert(productVariant).values({
      storeId,
      productId: row!.id,
      optionValues: [],
      sku: `SALON-${position + 1}`,
    })
    await tx.insert(productPhoto).values({
      storeId,
      productId: row!.id,
      position: 0,
      contentType: "image/jpeg",
      content: demoPhoto(service.photo),
      createdBy: camila,
    })
  }
  // La barba, solo Camila; lo demás, las dos (el domingo Lucía no atiende y Camila la cubre).
  await tx.insert(serviceStaff).values([
    { storeId, productId: ids["Corte de cabello"]!, userId: camila },
    { storeId, productId: ids["Corte de cabello"]!, userId: lucia },
    { storeId, productId: ids["Tinte completo"]!, userId: camila },
    { storeId, productId: ids["Tinte completo"]!, userId: lucia },
    { storeId, productId: ids["Manicure con diseño"]!, userId: lucia },
    { storeId, productId: ids["Manicure con diseño"]!, userId: camila },
    { storeId, productId: ids["Perfilado de barba"]!, userId: camila },
  ])

  await step("orders")
  /** Una cita agendada por Camila, con su clienta y su chat de WhatsApp. */
  const book = async (
    day: string,
    hour: number,
    service: (typeof SERVICES)[number]["name"],
    staff: string,
    customerName: string,
    phone: string,
    // Se paga al atender: una cita que debe pagarse antes se anula sola a las 24 horas.
    method = cash!,
    /** Con dirección: a domicilio. */
    address = "",
  ) => {
    day = openDay(day)
    // Lucía no atiende los domingos: ese día la atiende Camila.
    const staffUserId = staff === lucia && weekdayOf(day) === 0 ? camila : staff
    const [chat] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        createdBy: "semilla",
        customerName,
        externalThreadId: `semilla-salon-${phone}`,
        lastCustomerAt: new Date(),
      })
      .returning({ id: conversation.id })
    const startsAt = limaAt(day, hour)
    const [first] = customerName.split(" ")
    await tx.insert(conversationMessage).values([
      {
        storeId,
        conversationId: chat!.id,
        author: "customer" as const,
        text: `Hola, quiero agendar ${service.toLowerCase()}.`,
        actorUserId: "semilla",
      },
      {
        storeId,
        conversationId: chat!.id,
        author: "sofi" as const,
        text: `¡Hola, ${first}! Tengo libre el ${dayWords(day)} a las ${hour}:00. ¿Te queda bien?`,
        delivery: "unsent" as const,
        actorUserId: SOFI_ACTOR,
      },
      {
        storeId,
        conversationId: chat!.id,
        author: "customer" as const,
        text: "Sí, perfecto.",
        actorUserId: "semilla",
      },
      {
        storeId,
        conversationId: chat!.id,
        author: "sofi" as const,
        text: `Listo, ${first}: ${service.toLowerCase()}, el ${dayWords(day)} a las ${hour}:00. Te esperamos.`,
        delivery: "unsent" as const,
        actorUserId: SOFI_ACTOR,
      },
    ])
    const id = await bookIn(
      tx,
      SOFI_ACTOR,
      storeId,
      bookInput.parse({
        productId: ids[service]!,
        startsAt: startsAt.toISOString(),
        staffUserId,
        customerName,
        customerPhone: phone,
        channel: "whatsapp",
        conversationId: chat!.id,
        paymentMethodId: method.id,
        ...(address ? { place: "home", address } : {}),
      }),
      // Las de hoy que ya pasaron se agendaron ayer.
      { now: new Date(Math.min(Date.now(), startsAt.getTime() - 86_400_000)) },
    )
    return id
  }

  // Hoy: una ya atendida, una que llegó, una por atender y una a la que no vino.
  const done = await book(
    today,
    9,
    "Corte de cabello",
    camila,
    "Carla Mendoza",
    fictionPhone(821),
    cash,
  )
  const arrived = await book(
    today,
    11,
    "Manicure con diseño",
    lucia,
    "Rosa Huamán",
    fictionPhone(822),
    cash,
  )
  await book(today, 15, "Tinte completo", camila, "Valeria Soto", fictionPhone(823), cash)
  const missed = await book(
    today,
    10,
    "Corte de cabello",
    lucia,
    "Inés Paredes",
    fictionPhone(824),
    cash,
  )
  // La atendida se cobró en el local: su venta queda cerrada como lo hace «Atendida».
  const [paid] = await tx
    .select({ orderId: appointment.orderId })
    .from(appointment)
    .where(eq(appointment.id, done))
  await markDeliveredIn(
    tx,
    { userId: camila, email: "", name: "Camila Ríos" },
    storeId,
    paid!.orderId,
    deliverInput.parse({ collectedCents: 4000, methodId: cash!.id }),
    null,
    null,
    { notify: false, attending: true },
  )
  await tx
    .update(appointment)
    .set({ state: "attended", updatedAt: new Date() })
    .where(eq(appointment.id, done))
  await tx
    .update(appointment)
    .set({ arrivedAt: new Date(), updatedAt: new Date() })
    .where(eq(appointment.id, arrived))
  await tx
    .update(appointment)
    .set({ state: "no_show", updatedAt: new Date() })
    .where(eq(appointment.id, missed))
  // Esta semana: unas por venir, una con su asistencia confirmada y una venta con el pago por revisar.
  await book(addDays(today, 1), 10, "Corte de cabello", lucia, "Lucero Ramos", fictionPhone(825))
  const confirmed = await book(
    addDays(today, 1),
    14,
    "Perfilado de barba",
    camila,
    "Mateo Quispe",
    fictionPhone(826),
  )
  await tx
    .update(appointment)
    .set({ attendance: "confirmed", updatedAt: new Date() })
    .where(eq(appointment.id, confirmed))
  const pending = await book(
    addDays(today, 2),
    11,
    "Tinte completo",
    lucia,
    "Daniela Cruz",
    fictionPhone(827),
    yape!,
  )
  await book(
    addDays(today, 3),
    9,
    "Manicure con diseño",
    lucia,
    "Paola Medina",
    fictionPhone(828),
    cash!,
    "Av. Larco 345, Miraflores, frente al parque",
  )
  await book(addDays(today, 4), 16, "Corte de cabello", camila, "Jorge Salas", fictionPhone(829))

  // La clienta de Daniela mandó su captura de Yape: la venta espera que una persona la confirme.
  const [booked] = await tx
    .select({ orderId: appointment.orderId })
    .from(appointment)
    .where(eq(appointment.id, pending))
  const [order] = await tx
    .select({ totalCents: saleOrder.totalCents })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, booked!.orderId)))
  const amountCents = order!.totalCents
  const operation = "55667788"
  await addReceiptIn(
    tx,
    storeId,
    SOFI_ACTOR,
    booked!.orderId,
    { amountCents, operation },
    files
      ? {
          files: files.attachments,
          bytes: await receiptJpeg(`S/ ${amountCents / 100}`, YAPE_HOLDER, operation),
          type: "image/jpeg",
        }
      : null,
  )

  await step("sofi")
  // Una clienta que escribió por WhatsApp y todavía no tiene cita: sirve para probar «Agendar cita»
  // desde la Bandeja (ya tiene su ficha, como la de cualquier chat nuevo).
  const [asking] = await tx
    .insert(conversation)
    .values({
      storeId,
      channel: "whatsapp",
      channelAccountId: "demo-whatsapp",
      externalThreadId: "wa:447700900840",
      createdBy: "channel:whatsapp",
      customerName: "Fiorella Campos",
      lastCustomerAt: new Date(),
    })
    .returning({ id: conversation.id })
  await customerForChatIn(tx, storeId, asking!.id, "whatsapp", "Fiorella Campos", "wa:447700900840")
  await tx.insert(conversationMessage).values({
    storeId,
    conversationId: asking!.id,
    author: "customer",
    text: "Hola, ¿tienes hora para un corte el jueves por la tarde?",
    actorUserId: "semilla",
  })
}

const CAMILA = { userId: "demo-equipo-camila", name: "Camila Ríos", email: "camila@equipo.demo" }
const LUCIA = { userId: "demo-equipo-lucia-vega", name: "Lucía Vega", email: "luciav@equipo.demo" }

/** El salón que pide la administración: quien lo presenta es la dueña y no atiende. */
export async function fillDemoSalonIn(
  tx: Db,
  { storeId, name, presenter }: DemoStoreInput,
  files: Buckets | null,
  step: (key: DemoStep) => Promise<void>,
): Promise<void> {
  await step("store")
  await tx.insert(accountCopy).values([CAMILA, LUCIA]).onConflictDoNothing()
  const hired = { storeId, role: "sales" as const, addedBy: presenter.userId, attends: true }
  await tx.insert(storeMember).values([
    { storeId, userId: presenter.userId, role: "owner" as const },
    { ...hired, userId: CAMILA.userId, workHours: CAMILA_HOURS },
    { ...hired, userId: LUCIA.userId, workHours: LUCIA_HOURS },
  ])
  await tx
    .update(store)
    .set({ publicName: name, contactWhatsapp: fictionPhone(810).replace(/\s/g, "") })
    .where(eq(store.id, storeId))
  await tx.insert(storeLink).values({
    storeId,
    name: demoLinkName(name, storeId),
    current: true,
    createdBy: presenter.userId,
  })
  await tx.insert(storeSetup).values({ storeId, finishedAt: new Date() }).onConflictDoNothing()
  await fillSalonIn(tx, storeId, { camila: CAMILA.userId, lucia: LUCIA.userId }, files, step)
  await step("argos")
  await runCampaignsIn(tx, storeId, new Date())
  await noteStoreAccount(tx, storeId)
  await noteStoreTeam(tx, storeId)
}
