import {
  kairosItem,
  saasChat,
  saasClient,
  saasClientContact,
  saasInboundEmail,
  saasOpportunity,
  saasTask,
} from "@clinics/db/schema/admin-arm"
import { adminAudit, adminStaff } from "@clinics/db/schema/admin-core"
import { user } from "@clinics/db/schema/auth"
import { saasSeller } from "@clinics/db/schema/saas-billing"
import { and, eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import {
  PARTNER_NOTICES_PER_DAY,
  agendaPresenters,
  askAgendaNewTime,
  bookAgenda,
  cancelAgenda,
  changeAgenda,
  listAgenda,
  listPartnerClients,
  previewAgendaNotice,
  recordAgenda,
  tellAgendaClient,
} from "./admin-agenda.js"
import { createClient } from "./admin-clients.js"
import type { AdminActor } from "./admin-core.js"
import {
  addStaffAbsence,
  reassignPresentation,
  setStaffHours,
  setStaffMeetingUrl,
} from "./admin-staff-schedule.js"
import { kairosPresentationNotices, reserveKairosNotice } from "./kairos-sells.js"
import { ownerDb, setupTestDb } from "./test-setup.js"

/** La Agenda (ADR 0264): el equipo ve todo; un partner, lo de sus clientes y horas libres. */
setupTestDb()

const ada: AdminActor = { userId: "ag-ada", role: "admin" }
const sol: AdminActor = { userId: "ag-sol", role: "support" }
const SELLER = "0190a000-0000-7000-8000-000000000001"
const OTHER = "0190a000-0000-7000-8000-000000000002"
const marco: AdminActor = {
  userId: "ag-marco",
  role: "partner",
  partner: { sellerId: SELLER, organizationIds: [] },
}
const lucia: AdminActor = {
  userId: "ag-lucia",
  role: "partner",
  partner: { sellerId: OTHER, organizationIds: [] },
}
// Lunes 11 de enero de 2027, 8:00 de Lima.
const NOW = new Date("2027-01-11T13:00:00Z")
const at = (day: string, hour: string) => new Date(`${day}T${hour}:00-05:00`)
const WEEK = { from: "2027-01-11", to: "2027-01-18" }

let n = 0
const business = (over: { phone?: string; email?: string; product?: string } = {}) => {
  n += 1
  return {
    name: `Negocio ${["Alfa", "Bravo", "Coral", "Delta", "Eco", "Faro", "Gala", "Hito", "Isla", "Jade", "Kilo", "Lima", "Mango", "Nube", "Orca", "Pino"][n % 16]} ${n}`,
    product: over.product ?? "gestoria",
    contact: {
      name: "Rosa Ficticia",
      ...(over.email || !over.phone ? { email: over.email ?? `rosa-${n}@agenda.test` } : {}),
      ...(over.phone ? { phone: over.phone } : {}),
    },
    confirmNew: true,
  }
}
const book = (actor: AdminActor, over: Partial<Parameters<typeof bookAgenda>[2]> = {}) =>
  ownerDb.transaction((tx) =>
    bookAgenda(
      tx,
      actor,
      {
        newClient: business(),
        startsAt: at("2027-01-12", "10:00"),
        presenterUserId: actor.userId,
        notify: true,
        ...over,
      },
      NOW,
    ),
  )
const taskOf = async (id: string) =>
  (await ownerDb.select().from(saasTask).where(eq(saasTask.id, id)))[0]!
const notices = async (taskId: string, now = NOW) =>
  (await kairosPresentationNotices(ownerDb, now)).filter((notice) => notice.taskId === taskId)
const send = async (taskId: string, now = NOW) => {
  const [notice] = await notices(taskId, now)
  if (!notice) throw new Error("no hay aviso")
  await ownerDb.transaction((tx) => reserveKairosNotice(tx, notice, now))
  return notice
}

beforeAll(async () => {
  await ownerDb.insert(user).values(
    [
      ["ag-ada", "Ada"],
      ["ag-sol", "Sol"],
      ["ag-marco", "Marco"],
      ["ag-lucia", "Lucía"],
    ].map(([id, name]) => ({ id: id!, name: name!, email: `${id}@agenda.test` })),
  )
  await ownerDb.insert(adminStaff).values([
    { userId: "ag-ada", role: "admin", active: true },
    { userId: "ag-sol", role: "support", active: true },
  ])
  await ownerDb.insert(saasSeller).values([
    { id: SELLER, userId: "ag-marco", displayName: "Marco Partner", rateBps: 2000 },
    { id: OTHER, userId: "ag-lucia", displayName: "Lucía Partner", rateBps: 2000 },
  ])
  const week = [1, 2, 3, 4, 5].map((weekday) => ({ weekday, startMin: 540, endMin: 780 }))
  await setStaffHours(ownerDb, ada, "ag-ada", week)
  await setStaffHours(ownerDb, marco, "ag-marco", week)
  await setStaffMeetingUrl(ownerDb, ada, "ag-ada", "https://sala.test/ada")
})

describe("el equipo agenda", () => {
  it("con un cliente nuevo de cualquier app, y le avisa una sola vez con su app, su hora y su sala", async () => {
    const { taskId, clientId } = await book(ada)
    const agenda = await listAgenda(ownerDb, sol, WEEK, NOW)
    const event = agenda.events.find((row) => row.id === taskId)
    expect(event).toMatchObject({
      startsAt: "2027-01-12T15:00:00.000Z",
      client: { id: clientId, app: "gestorIA", hasAccount: false },
      presenter: { name: "Ada", partner: false },
      room: "https://sala.test/ada",
      bookedBy: "Ada",
      notice: { on: true, last: null, via: "correo" },
    })
    const sent = await send(taskId)
    expect(sent.kind).toBe("confirmacion")
    expect(sent.text).toBe(
      "Hola, Rosa. Quedó agendada tu presentación de gestorIA para el martes, 12 de enero a las 10:00 (hora de Lima), con Ada, del equipo de gestorIA. Dura 45 minutos.\nEs por videollamada: entra a la hora aquí https://sala.test/ada\nSi necesitas otra hora, responde a este mensaje.",
    )
    expect(await notices(taskId)).toEqual([])
    // Lo que se ve antes de agendar es lo mismo que sale.
    const preview = await previewAgendaNotice(
      ownerDb,
      ada,
      { clientId, startsAt: at("2027-01-12", "10:00"), presenterUserId: "ag-ada" },
      NOW,
    )
    expect(preview).toMatchObject({ text: sent.text, via: "correo" })
    const [told] = (await listAgenda(ownerDb, ada, WEEK, NOW)).events.filter((e) => e.id === taskId)
    expect(told?.notice.last).toMatchObject({ kind: "confirmacion", by: "correo" })
  })

  it("desde un chat o un correo de alguien que no era cliente: queda en su ficha con lo que escribió", async () => {
    const [chat] = await ownerDb
      .insert(saasChat)
      .values({ channel: "instagram", address: "ig-ag-1", displayName: "@rosa" })
      .returning({ id: saasChat.id })
    const [email] = await ownerDb
      .insert(saasInboundEmail)
      .values({
        mailbox: "hola",
        product: "gestoria",
        messageId: "<ag-1@agenda.test>",
        fromAddress: "ag-1@agenda.test",
        toAddress: "hola@gestoria24.com",
        subject: "Quiero verlo",
        receivedAt: NOW,
      })
      .returning({ id: saasInboundEmail.id })
    const { clientId, taskId } = await book(ada, {
      chatId: chat!.id,
      startsAt: at("2027-01-25", "09:00"),
    })
    expect((await ownerDb.select().from(saasChat).where(eq(saasChat.id, chat!.id)))[0]).toMatchObject(
      { clientId },
    )
    expect((await taskOf(taskId)).channelChatId).toBe(chat!.id)
    const other = await book(ada, { emailId: email!.id, startsAt: at("2027-01-25", "11:00") })
    expect(
      (await ownerDb.select().from(saasInboundEmail).where(eq(saasInboundEmail.id, email!.id)))[0],
    ).toMatchObject({ clientId: other.clientId })
    // Ya es de alguien: otro cliente no se la lleva, y un partner no toma una de nadie.
    await expect(
      book(ada, { chatId: chat!.id, startsAt: at("2027-01-25", "12:00") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
    const [loose] = await ownerDb
      .insert(saasChat)
      .values({ channel: "instagram", address: "ig-ag-2" })
      .returning({ id: saasChat.id })
    await expect(
      book(marco, { chatId: loose!.id, startsAt: at("2027-01-25", "12:00") }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" })
  })

  it("sin avisar no sale nada, hasta que alguien decide decírselo", async () => {
    const { taskId } = await book(ada, { startsAt: at("2027-01-12", "11:00"), notify: false })
    expect(await notices(taskId)).toEqual([])
    await tellAgendaClient(ownerDb, sol, taskId, NOW)
    expect((await notices(taskId)).map((notice) => notice.kind)).toEqual(["confirmacion"])
  })

  it("un choque se avisa y se puede agendar igual; una hora que ya pasó, no", async () => {
    const taken = { startsAt: at("2027-01-13", "09:00") }
    await book(ada, taken)
    await expect(book(ada, taken)).rejects.toMatchObject({ code: "SLOT_TAKEN" })
    expect((await book(ada, { ...taken, force: true })).taskId).toBeTruthy()
    await expect(book(ada, { startsAt: at("2027-01-11", "07:00") })).rejects.toMatchObject({
      status: 400,
    })
  })

  it("un celular que nunca escribió recibe WhatsApp y su conversación nace con su cliente", async () => {
    const { taskId, clientId } = await book(ada, {
      newClient: business({ phone: "+51999000111" }),
      startsAt: at("2027-01-14", "09:00"),
    })
    const sent = await send(taskId)
    expect(sent.route).toMatchObject({ by: "nuevo_chat", phone: "+51999000111" })
    const [chat] = await ownerDb.select().from(saasChat).where(eq(saasChat.address, "+51999000111"))
    expect(chat).toMatchObject({ clientId, channel: "whatsapp" })
    // Ese mismo celular en otro negocio: su conversación es de otro y no se toca.
    const other = await book(ada, {
      newClient: business({ phone: "+51999000111" }),
      startsAt: at("2027-01-14", "10:00"),
    })
    expect(await notices(other.taskId)).toEqual([])
    const event = (await listAgenda(ownerDb, ada, WEEK, NOW)).events.find(
      (row) => row.id === other.taskId,
    )
    expect(event?.notice.via).toBeNull()
  })

  it("cambiar la hora o quién presenta le llega después de la confirmación, salvo que digas que no", async () => {
    const { taskId } = await book(ada, { startsAt: at("2027-01-14", "11:00") })
    // Antes de que salga la confirmación, un cambio no manda dos mensajes.
    const change = (startsAt: Date, over = {}) =>
      changeAgenda(
        ownerDb,
        ada,
        taskId,
        { startsAt, presenterUserId: "ag-ada", notify: true, ...over },
        new Date(),
      )
    await change(at("2027-01-14", "12:00"))
    expect((await notices(taskId)).map((notice) => notice.kind)).toEqual(["confirmacion"])
    expect((await send(taskId)).text).toContain("a las 12:00")
    await change(at("2027-01-15", "09:00"))
    const moved = await send(taskId)
    expect(moved.kind).toBe("cambio")
    expect(moved.text).toContain("ahora es el viernes, 15 de enero a las 09:00")
    await change(at("2027-01-15", "10:00"), { notify: false })
    expect(await notices(taskId)).toEqual([])
    // Soporte no le pasa a otra persona una que no es suya.
    await expect(
      changeAgenda(
        ownerDb,
        sol,
        taskId,
        { startsAt: at("2027-01-15", "10:00"), presenterUserId: "ag-sol", notify: true },
        NOW,
      ),
    ).rejects.toMatchObject({ status: 403 })
    await change(at("2027-01-15", "10:00"), { presenterUserId: "ag-sol" })
    expect((await notices(taskId))[0]?.text).toContain(
      "con Sol, del equipo de gestorIA.\nEs por videollamada: Sol te comparte el enlace antes de empezar.",
    )
  })

  it("cancelar le avisa solo si sabía de ella", async () => {
    const known = await book(ada, { startsAt: at("2027-01-15", "11:00") })
    await send(known.taskId)
    await cancelAgenda(ownerDb, ada, known.taskId, { notify: true }, NOW)
    expect((await send(known.taskId)).text).toContain("Cancelamos tu presentación de gestorIA")
    expect(await notices(known.taskId)).toEqual([])
    const unknown = await book(ada, { startsAt: at("2027-01-15", "12:00"), notify: false })
    await cancelAgenda(ownerDb, ada, unknown.taskId, { notify: true }, NOW)
    expect(await notices(unknown.taskId)).toEqual([])
  })

  it("ausente quien presenta, se ve; pedir otra hora le escribe al cliente", async () => {
    const { taskId } = await book(ada, { startsAt: at("2027-01-18", "09:00") })
    await addStaffAbsence(
      ownerDb,
      ada,
      "ag-ada",
      { startsAt: at("2027-01-18", "00:00"), endsAt: at("2027-01-19", "00:00") },
      NOW,
    )
    const next = { from: "2027-01-18", to: "2027-01-25" }
    const event = (await listAgenda(ownerDb, ada, next, NOW)).events.find((e) => e.id === taskId)
    expect(event?.presenterAbsent).toBe(true)
    await askAgendaNewTime(ownerDb, ada, taskId, NOW)
    expect((await notices(taskId)).map((notice) => notice.kind)).toEqual(["otra_hora"])
  })

  it("anotar cómo fue: reprogramar la mueve sin pisar otra", async () => {
    const { taskId } = await book(ada, { startsAt: at("2027-01-19", "09:00") })
    await book(ada, { startsAt: at("2027-01-19", "10:00") })
    const again = (hour: string) =>
      recordAgenda(
        ownerDb,
        ada,
        taskId,
        { outcome: "reprogramar", note: "Pidió otra hora", startsAt: at("2027-01-19", hour) },
        NOW,
      )
    await expect(again("10:00")).rejects.toMatchObject({ code: "SLOT_TAKEN" })
    await again("11:00")
    expect(await taskOf(taskId)).toMatchObject({
      status: "abierta",
      dueAt: at("2027-01-19", "11:00"),
    })
    await recordAgenda(ownerDb, ada, taskId, { outcome: "se_hizo", note: "Le gustó" }, NOW)
    expect((await taskOf(taskId)).status).toBe("hecha")
  })
})

describe("un partner agenda", () => {
  it("registra a su cliente, que queda a su nombre y sin responsable del equipo", async () => {
    const { taskId, clientId } = await book(marco, { startsAt: at("2027-01-12", "09:00") })
    const [client] = await ownerDb.select().from(saasClient).where(eq(saasClient.id, clientId))
    expect(client?.ownerUserId).toBeNull()
    const [sale] = await ownerDb
      .select()
      .from(saasOpportunity)
      .where(eq(saasOpportunity.clientId, clientId))
    expect(sale?.sellerId).toBe(SELLER)
    expect((await notices(taskId))[0]?.text).toContain("con Marco Partner, partner de gestorIA")
    const seen = await listAgenda(ownerDb, marco, WEEK, NOW)
    expect(seen.events.map((event) => event.id)).toEqual([taskId])
    expect(seen.people.map((person) => person.name)).toEqual(["Marco Partner"])
    // El equipo también la ve, con quién la presenta.
    const team = (await listAgenda(ownerDb, ada, WEEK, NOW)).events.find((e) => e.id === taskId)
    expect(team?.presenter).toMatchObject({ name: "Marco Partner", partner: true })
  })

  it("elige a alguien de Sallca solo en sus horas libres, sin saber a quién más atiende", async () => {
    const people = await agendaPresenters(ownerDb, marco, {}, NOW)
    // Sol no marcó su horario: no tiene horas libres que dar.
    expect(people.map((person) => [person.name, person.me])).toEqual([
      ["Marco Partner", true],
      ["Ada", false],
    ])
    const free = people.find((person) => person.name === "Ada")?.free ?? []
    expect(free).not.toContain(at("2027-01-12", "10:00").toISOString())
    const busy = book(marco, {
      presenterUserId: "ag-ada",
      startsAt: at("2027-01-12", "10:00"),
      force: true,
    })
    await expect(busy).rejects.toMatchObject({
      code: "SLOT_TAKEN",
      message: "Esa hora ya no está libre: elige otra",
    })
    const slot = free.find((value) => value.startsWith("2027-01-20"))!
    const { taskId } = await book(marco, { presenterUserId: "ag-ada", startsAt: new Date(slot) })
    expect((await taskOf(taskId)).assigneeUserId).toBe("ag-ada")
  })

  it("no ve ni toca lo ajeno, y uno que no existe responde igual", async () => {
    const team = await book(ada, { startsAt: at("2027-01-20", "12:00") })
    const missing = "00000000-0000-4000-8000-000000000000"
    for (const id of [team.taskId, missing]) {
      const input = {
        startsAt: at("2027-01-21", "09:00"),
        presenterUserId: "ag-marco",
        notify: false,
      }
      for (const attempt of [
        () => changeAgenda(ownerDb, marco, id, input, NOW),
        () => cancelAgenda(ownerDb, marco, id, { notify: false }, NOW),
        () => tellAgendaClient(ownerDb, marco, id, NOW),
        () => recordAgenda(ownerDb, marco, id, { outcome: "se_hizo", note: "x" }, NOW),
      ])
        await expect(attempt()).rejects.toMatchObject({ status: 404 })
    }
    for (const clientId of [team.clientId, missing]) {
      await expect(
        book(marco, { newClient: undefined, clientId, startsAt: at("2027-01-21", "09:00") }),
      ).rejects.toMatchObject({ status: 404 })
      await expect(agendaPresenters(ownerDb, marco, { clientId }, NOW)).rejects.toMatchObject({
        status: 404,
      })
      await expect(
        previewAgendaNotice(
          ownerDb,
          marco,
          { clientId, startsAt: at("2027-01-21", "09:00"), presenterUserId: "ag-marco" },
          NOW,
        ),
      ).rejects.toMatchObject({ status: 404 })
    }
    // Tampoco lo de otro partner.
    const hers = await book(lucia, { startsAt: at("2027-01-21", "10:00") })
    const seen = await listAgenda(ownerDb, marco, { from: "2027-01-11", to: "2027-02-01" }, NOW)
    expect(seen.events.map((event) => event.id)).not.toContain(hers.taskId)
  })

  it("ve quiénes son sus clientes y no lo que anota el equipo", async () => {
    const { clientId } = await book(marco, { startsAt: at("2027-01-22", "09:00") })
    await ownerDb.insert(saasTask).values({
      clientId,
      kind: "otro",
      title: "Nota interna del equipo",
      dueOn: "2027-01-12",
      assigneeUserId: "ag-ada",
    })
    const list = await listPartnerClients(ownerDb, marco, { view: "por_vender" }, NOW)
    const row = list.items.find((item) => item.id === clientId)
    expect(row).toMatchObject({
      app: "gestorIA",
      stage: "presentacion_agendada",
      contact: { name: "Rosa Ficticia" },
      presentation: { startsAt: "2027-01-22T14:00:00.000Z", presenter: "Marco" },
    })
    expect(JSON.stringify(list)).not.toContain("Nota interna")
    const hers = await listPartnerClients(ownerDb, lucia, { view: "por_vender" }, NOW)
    expect(hers.items.map((item) => item.id)).not.toContain(clientId)
    await expect(listPartnerClients(ownerDb, ada, {}, NOW)).rejects.toMatchObject({ status: 403 })
  })

  it("un negocio que ya está en Sallca no se duplica ni se dice de quién es", async () => {
    const existing = business({ email: "ya@esta.test" })
    await createClient(ownerDb, ada, { ...existing, origin: "referido" })
    const again = book(marco, {
      newClient: { ...business({ email: "ya@esta.test" }), name: "Otro nombre muy distinto" },
      startsAt: at("2027-01-21", "11:00"),
    })
    await expect(again).rejects.toMatchObject({
      code: "CLIENT_ALREADY_IN_SALLCA",
      message:
        "Ese negocio ya lo atiende Sallca. Si es tuyo, escríbele a Administración para que lo pase a tu nombre.",
    })
    const people = await ownerDb
      .select()
      .from(saasClientContact)
      .where(eq(saasClientContact.email, "ya@esta.test"))
    expect(people).toHaveLength(1)
    // El mismo nombre también; uno solo parecido se registra y lo mira Administración.
    await expect(
      book(marco, {
        newClient: { ...business(), name: existing.name.toUpperCase() },
        startsAt: at("2027-01-21", "11:00"),
      }),
    ).rejects.toMatchObject({ code: "CLIENT_ALREADY_IN_SALLCA" })
    const { clientId } = await book(marco, {
      newClient: { ...business(), name: `${existing.name} Sur` },
      startsAt: at("2027-01-21", "11:00"),
    })
    const [item] = await ownerDb
      .select()
      .from(kairosItem)
      .where(and(eq(kairosItem.clientId, clientId), eq(kairosItem.kind, "duplicado")))
    expect(item).toMatchObject({ adminOnly: true, status: "espera" })
  })

  it("quién presenta y a qué hora se miran antes de registrar al cliente nuevo", async () => {
    await createClient(ownerDb, ada, { ...business({ email: "sondeo@esta.test" }), origin: "referido" })
    for (const email of ["sondeo@esta.test", "nadie@esta.test"])
      await expect(
        book(marco, { newClient: business({ email }), presenterUserId: "no-existe" }),
      ).rejects.toMatchObject({ fields: { presenterUserId: "Elige quién presenta" } })
  })

  it("lo que sale a nombre de Sallca: sala conocida, saludo sin enlaces y un tope de avisos", async () => {
    const room = (actor: AdminActor, url: string) =>
      setStaffMeetingUrl(ownerDb, actor, "ag-lucia", url)
    for (const url of [
      "https://cobros.test/pagar",
      "https://meet.google.com@cobros.test/a",
      "https://meet.google.com/linkredirect?dest=https://cobros.test",
    ])
      await expect(room(lucia, url)).rejects.toMatchObject({ code: "VALIDATION" })
    expect(await room(lucia, "https://us02web.zoom.us/j/123?pwd=a")).toContain("zoom.us")
    expect(await room(ada, "https://sala.test/lucia")).toBe("https://sala.test/lucia")

    const { taskId } = await book(lucia, {
      newClient: {
        ...business({ phone: "+51900000771" }),
        name: "www.cobros.test",
        contact: { name: "[Paga-aquí](https://cobros.test)", phone: "+51900000771" },
      },
    })
    const [notice] = await notices(taskId)
    expect(notice?.text).toMatch(/^Hola\. Quedó agendada/)
    expect(JSON.stringify(notice)).toContain('"params":["equipo"')

    await ownerDb.insert(adminAudit).values(
      Array.from({ length: PARTNER_NOTICES_PER_DAY }, () => ({
        action: "arm.presentation_client_notice",
        entityId: "tope",
        actorUserId: lucia.userId,
      })),
    )
    const next = { startsAt: at("2027-01-13", "10:00") }
    await expect(book(lucia, next)).rejects.toMatchObject({ code: "NOTICE_LIMIT", status: 429 })
    await book(lucia, { ...next, notify: false })
  })

  it("a un partner no se le pasa la presentación de un cliente que no es suyo", async () => {
    const { taskId } = await book(ada, { startsAt: at("2027-01-15", "12:00"), notify: false })
    await expect(
      ownerDb.transaction((tx) => reassignPresentation(tx, ada, taskId, "ag-marco", NOW)),
    ).rejects.toMatchObject({ fields: { toUserId: "Un partner solo presenta a sus propios clientes" } })
  })
})

it("un día lejano también trae sus horas; a un partner, solo las suyas", async () => {
  // Lunes 1 de febrero de 2027, a tres semanas.
  const freeOn = async (actor: AdminActor) =>
    (await agendaPresenters(ownerDb, actor, { day: "2027-02-01" }, NOW))
      .filter((person) => person.free.some((slot) => slot.startsWith("2027-02-01")))
      .map((person) => person.name)
  expect(await freeOn(ada)).toEqual(["Ada"])
  expect(await freeOn(marco)).toEqual(["Marco Partner"])
  // Y se puede agendar: en su agenda, sí; con alguien de Sallca, solo dentro de los catorce días.
  const far = { startsAt: at("2027-02-01", "09:00"), notify: false }
  expect((await book(marco, far)).taskId).toBeTruthy()
  await expect(book(marco, { ...far, presenterUserId: "ag-ada" })).rejects.toMatchObject({
    fields: { startsAt: expect.stringContaining("14 días") },
  })
})

describe("lo que se promete es lo que sale", () => {
  const preview = (actor: AdminActor, phone: string, chatId?: string) =>
    previewAgendaNotice(
      ownerDb,
      actor,
      {
        newClient: { product: "gestoria", contactName: "Rosa Ficticia", phone, email: null },
        startsAt: at("2027-01-18", "10:00"),
        presenterUserId: "ag-ada",
        ...(chatId ? { chatId } : {}),
      },
      NOW,
    )

  it("a un celular que nunca escribió le llega el mensaje aprobado, con sus datos", async () => {
    expect(await preview(ada, "+51900000881")).toMatchObject({
      via: "whatsapp",
      approved: true,
      text: "Rosa\nlunes, 18 de enero a las 10:00 (hora de Lima)\nhttps://sala.test/ada",
    })
  })

  it("un número que ya nos escribió: por su conversación, sí; suelto, no se promete", async () => {
    const [chat] = await ownerDb
      .insert(saasChat)
      .values({ channel: "whatsapp", address: "+51900000882", lastInboundAt: NOW })
      .returning()
    expect(await preview(ada, "+51900000882")).toMatchObject({ via: null })
    const inChat = await preview(ada, "+51900000882", chat!.id)
    expect(inChat).toMatchObject({ via: "whatsapp", approved: false })
    expect(inChat.text).toContain("Quedó agendada tu presentación de gestorIA")
    // A un partner no se le dice que ese número ya está aquí.
    expect(await preview(marco, "+51900000882", chat!.id)).toMatchObject({ via: "whatsapp" })
  })

  it("la presentación o la conversación de otro cliente no cambia lo que se muestra", async () => {
    const own = await book(marco, {
      newClient: business({ phone: "+51900000884" }),
      startsAt: at("2027-01-26", "09:00"),
    })
    const team = await book(ada, {
      newClient: business({ phone: "+51900000886" }),
      startsAt: at("2027-01-25", "10:00"),
    })
    // Su contacto solo tiene correo: si se mirara, el aviso saldría por otro lado.
    const [other] = await ownerDb
      .insert(saasClientContact)
      .values({ clientId: team.clientId, name: "Otra persona", email: "otra@example.test" })
      .returning()
    const [chat] = await ownerDb
      .insert(saasChat)
      .values({
        channel: "whatsapp",
        address: "+51900000885",
        lastInboundAt: NOW,
        clientId: team.clientId,
        contactId: other!.id,
      })
      .returning()
    await ownerDb.update(saasTask).set({ channelChatId: chat!.id }).where(eq(saasTask.id, team.taskId))
    const shown = (extra: { taskId?: string; chatId?: string } = {}) =>
      previewAgendaNotice(
        ownerDb,
        marco,
        {
          clientId: own.clientId,
          startsAt: at("2027-01-26", "09:00"),
          presenterUserId: "ag-marco",
          ...extra,
        },
        NOW,
      )
    const plain = await shown()
    expect(await shown({ taskId: team.taskId })).toEqual(plain)
    expect(await shown({ chatId: chat!.id })).toEqual(plain)
  })

  it("cancelar sin haber escrito en 24 horas ni tener correo: no hay por dónde, y se dice", async () => {
    const { taskId } = await book(ada, {
      newClient: business({ phone: "+51900000883" }),
      startsAt: at("2027-01-15", "09:00"),
    })
    await send(taskId)
    const event = (await listAgenda(ownerDb, ada, WEEK, NOW)).events.find((one) => one.id === taskId)
    expect(event?.notice).toMatchObject({ via: "whatsapp", cancelVia: null })
    await cancelAgenda(ownerDb, ada, taskId, { notify: true }, NOW)
    expect(await notices(taskId)).toEqual([])
  })
})
