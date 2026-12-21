import {
  accountCopy,
  appointment,
  conversation,
  conversationMessage,
  type Db,
  orderPayment,
  POLICY_PARTS,
  product,
  productPhoto,
  productVariant,
  saleOrder,
  scheduleBlock,
  serviceStaff,
  store,
  storeAgent,
  storeEvent,
  storeHoliday,
  storeLink,
  storeMember,
  storePaymentMethod,
  storeReturnPolicy,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { bookIn, bookInput } from "./appointments.js"
import { customerForChatIn } from "./chat-customer.js"
import { demoPhoto } from "./demo-store/images.js"
import { deliverInput, markDeliveredIn } from "./orders.js"
import { seedPolicyPages } from "./policy-pages.js"
import { DEMO_POLICIES, faultDaysCopy, policyColumns } from "./return-policy.js"
import { addDays, dayIn } from "./time.js"

/**
 * Salón Aura, la tienda de servicios de ejemplo (ADR 0262): un salón con dos personas que atienden,
 * Camila Ríos y Lucía Vega, cada una con su horario; cuatro servicios con foto (de licencia libre,
 * con sus créditos en `seed-photos/CREDITS.txt`); las citas de hoy y de esta semana; dos feriados
 * (Navidad y el aniversario), el almuerzo bloqueado de las dos, su WhatsApp y su política de
 * cambios (la vitrina lleva el mismo marco que la de productos), una clienta que escribió por
 * WhatsApp y todavía no tiene cita (para «Agendar cita» desde la Bandeja) y una venta
 * con el pago por confirmar. Solo para desarrollo y demostraciones, como el resto de
 * `seed.ts`: nunca se importa en las pruebas ni en el CI. Se agrega una vez: si la tienda ya
 * existe, no la toca.
 */
export const DEMO_SALON_STORE_ID = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2405"
export const DEMO_SALON_OWNER = "semilla-camila"
const LUCIA = "semilla-lucia-vega"
const ZONE = "America/Lima"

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

export async function seedDemoSalon(tx: Db): Promise<void> {
  const storeId = DEMO_SALON_STORE_ID
  await tx
    .insert(accountCopy)
    .values([
      { userId: DEMO_SALON_OWNER, name: "Camila Ríos", email: "camila@salonaura.demo" },
      { userId: LUCIA, name: "Lucía Vega", email: "lucia@salonaura.demo" },
    ])
    .onConflictDoNothing()
  const [created] = await tx
    .insert(store)
    .values({
      id: storeId,
      name: "Salón Aura",
      currency: "PEN",
      country: "PE",
      sells: "services",
      // Un número reservado para ficción (no es de nadie), como el de Calzados Rosa.
      contactWhatsapp: "+447700900811",
      createdBy: DEMO_SALON_OWNER,
    })
    .onConflictDoNothing()
    .returning({ id: store.id })
  if (!created) return
  // Camila atiende todos los días; Lucía, de lunes a sábado. Las dos de 9 a. m. a 6 p. m.
  const week = (days: number[]) => [{ days, opens: 9 * 60, closes: 18 * 60 }]
  await tx.insert(storeMember).values([
    {
      storeId,
      userId: DEMO_SALON_OWNER,
      role: "owner" as const,
      attends: true,
      workHours: week([1, 2, 3, 4, 5, 6, 7]),
    },
    {
      storeId,
      userId: LUCIA,
      role: "sales" as const,
      addedBy: DEMO_SALON_OWNER,
      attends: true,
      workHours: week([1, 2, 3, 4, 5, 6]),
    },
  ])
  await tx.insert(storeLink).values({
    storeId,
    name: "salonaura",
    current: true,
    createdBy: DEMO_SALON_OWNER,
  })
  await tx
    .insert(storeEvent)
    .values({ storeId, actorUserId: DEMO_SALON_OWNER, action: "store.created" })
  await tx.insert(storeAgent).values({
    storeId,
    enabled: true,
    updatedBy: DEMO_SALON_OWNER,
    teamHours: { days: [1, 2, 3, 4, 5, 6, 7], from: "09:00", to: "18:00" },
  })
  const [yape, cash] = await tx
    .insert(storePaymentMethod)
    .values([
      {
        storeId,
        name: "Yape",
        kind: "wallet",
        phone: "+51912345678",
        holder: "Camila Ríos",
        typeCode: "68",
        collection: "proof",
        details: "912 345 678 · Camila Ríos",
      },
      {
        storeId,
        name: "Efectivo en el local",
        kind: "cash",
        typeCode: "10",
        collection: "on_delivery",
      },
    ])
    .returning({ id: storePaymentMethod.id })

  const today = dayIn(ZONE, new Date())
  // Un feriado de la tienda, a diez días: no se ofrecen horas ese día.
  await tx.insert(storeHoliday).values({
    storeId,
    day: addDays(today, 10),
    name: "Aniversario del salón",
    createdBy: DEMO_SALON_OWNER,
  })

  // Navidad, como la ve la clienta en la vitrina: el día tachado y sin horas (si hoy es Navidad, no:
  // la demo necesita citas de hoy).
  const christmas = `${today.slice(0, 4)}-12-25`
  if (christmas !== today)
    await tx.insert(storeHoliday).values({
      storeId,
      day: christmas,
      name: "Navidad",
      createdBy: DEMO_SALON_OWNER,
    })
  const holidays = new Set([addDays(today, 10), christmas !== today ? christmas : ""])
  /** Las citas de ejemplo de un feriado pasan al día siguiente que atiende. */
  const openDay = (day: string): string => (holidays.has(day) ? openDay(addDays(day, 1)) : day)
  // El almuerzo de 13:00 a 14:00 de las dos, de hoy a cinco días: se ve en la Agenda y no se ofrece.
  await tx.insert(scheduleBlock).values(
    [0, 1, 2, 3, 4, 5].flatMap((offset) =>
      [DEMO_SALON_OWNER, LUCIA].map((staffUserId) => ({
        storeId,
        staffUserId,
        startsAt: limaAt(addDays(today, offset), 13),
        endsAt: limaAt(addDays(today, offset), 14),
        reason: "Almuerzo",
        createdBy: DEMO_SALON_OWNER,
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
    updatedBy: DEMO_SALON_OWNER,
  })
  await seedPolicyPages(tx, storeId)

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
      sku: `AURA-${position + 1}`,
    })
    await tx.insert(productPhoto).values({
      storeId,
      productId: row!.id,
      position: 0,
      contentType: "image/jpeg",
      content: demoPhoto(service.photo),
      createdBy: DEMO_SALON_OWNER,
    })
  }
  // El corte y el tinte los hacen las dos; el manicure, Lucía; la barba, Camila.
  await tx.insert(serviceStaff).values([
    { storeId, productId: ids["Corte de cabello"]!, userId: DEMO_SALON_OWNER },
    { storeId, productId: ids["Corte de cabello"]!, userId: LUCIA },
    { storeId, productId: ids["Tinte completo"]!, userId: DEMO_SALON_OWNER },
    { storeId, productId: ids["Tinte completo"]!, userId: LUCIA },
    { storeId, productId: ids["Manicure con diseño"]!, userId: LUCIA },
    { storeId, productId: ids["Perfilado de barba"]!, userId: DEMO_SALON_OWNER },
  ])

  /** Una cita agendada por Camila, con su clienta y su chat de WhatsApp. */
  const book = async (
    day: string,
    hour: number,
    service: (typeof SERVICES)[number]["name"],
    staff: string,
    customerName: string,
    phone: string,
    method = yape!,
    /** Con dirección: a domicilio. */
    address = "",
  ) => {
    day = openDay(day)
    // Lucía no atiende los domingos: ese día la atiende Camila.
    const staffUserId = staff === LUCIA && weekdayOf(day) === 0 ? DEMO_SALON_OWNER : staff
    const [chat] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        createdBy: "semilla",
        customerName,
        externalThreadId: `semilla-aura-${phone}`,
        lastCustomerAt: new Date(),
      })
      .returning({ id: conversation.id })
    await tx.insert(conversationMessage).values({
      storeId,
      conversationId: chat!.id,
      author: "customer",
      text: `Hola, quiero agendar ${service.toLowerCase()}.`,
      actorUserId: "semilla",
    })
    const startsAt = limaAt(day, hour, 0)
    const id = await bookIn(
      tx,
      DEMO_SALON_OWNER,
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
    DEMO_SALON_OWNER,
    "Carla Mendoza",
    "+51 987 111 001",
    cash,
  )
  const arrived = await book(
    today,
    11,
    "Manicure con diseño",
    LUCIA,
    "Rosa Huamán",
    "+51 987 111 002",
    cash,
  )
  await book(today, 15, "Tinte completo", DEMO_SALON_OWNER, "Valeria Soto", "+51 987 111 003", cash)
  const missed = await book(
    today,
    10,
    "Corte de cabello",
    LUCIA,
    "Inés Paredes",
    "+51 987 111 004",
    cash,
  )
  // La atendida se cobró en el local: su venta queda cerrada como lo hace «Atendida».
  const [paid] = await tx
    .select({ orderId: appointment.orderId })
    .from(appointment)
    .where(eq(appointment.id, done))
  await markDeliveredIn(
    tx,
    { userId: DEMO_SALON_OWNER, email: "", name: "Camila Ríos" },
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
  await book(addDays(today, 1), 10, "Corte de cabello", LUCIA, "Lucero Ramos", "+51 987 111 005")
  const confirmed = await book(
    addDays(today, 1),
    14,
    "Perfilado de barba",
    DEMO_SALON_OWNER,
    "Mateo Quispe",
    "+51 987 111 006",
  )
  await tx
    .update(appointment)
    .set({ attendance: "confirmed", updatedAt: new Date() })
    .where(eq(appointment.id, confirmed))
  const pending = await book(
    addDays(today, 2),
    11,
    "Tinte completo",
    LUCIA,
    "Daniela Cruz",
    "+51 987 111 007",
  )
  await book(
    addDays(today, 3),
    9,
    "Manicure con diseño",
    LUCIA,
    "Paola Medina",
    "+51 987 111 008",
    yape!,
    "Av. Larco 345, Miraflores, frente al parque",
  )
  await book(
    addDays(today, 4),
    16,
    "Corte de cabello",
    DEMO_SALON_OWNER,
    "Jorge Salas",
    "+51 987 111 009",
  )

  // La clienta de Daniela mandó su captura de Yape: la venta espera que una persona la confirme.
  const [booked] = await tx
    .select({ orderId: appointment.orderId })
    .from(appointment)
    .where(eq(appointment.id, pending))
  const [order] = await tx
    .select({ totalCents: saleOrder.totalCents })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, booked!.orderId)))
  await tx.insert(orderPayment).values({
    storeId,
    orderId: booked!.orderId,
    kind: "proof",
    status: "to_confirm",
    amountCents: order!.totalCents,
    methodName: "Yape",
    methodType: "68",
    createdBy: DEMO_SALON_OWNER,
  })
  await tx
    .update(saleOrder)
    .set({ state: "to_confirm", updatedAt: new Date() })
    .where(eq(saleOrder.id, booked!.orderId))

  // Una clienta que escribió por WhatsApp y todavía no tiene cita: sirve para probar «Agendar cita»
  // desde la Bandeja (ya tiene su ficha, como la de cualquier chat nuevo).
  const [asking] = await tx
    .insert(conversation)
    .values({
      storeId,
      channel: "whatsapp",
      channelAccountId: "demo-whatsapp",
      externalThreadId: "wa:51987111010",
      createdBy: "channel:whatsapp",
      customerName: "Fiorella Campos",
      lastCustomerAt: new Date(),
    })
    .returning({ id: conversation.id })
  await customerForChatIn(tx, storeId, asking!.id, "whatsapp", "Fiorella Campos", "wa:51987111010")
  await tx.insert(conversationMessage).values({
    storeId,
    conversationId: asking!.id,
    author: "customer",
    text: "Hola, ¿tienes hora para un corte el jueves por la tarde?",
    actorUserId: "semilla",
  })
}
