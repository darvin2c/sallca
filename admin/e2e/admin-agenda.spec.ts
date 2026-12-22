/**
 * La Agenda de presentaciones (ADR 0264), de punta a punta en pantalla: Administración registra a un
 * futuro cliente y le agenda en el mismo paso; al cliente le llega con quién es, cuándo y por dónde
 * entra; la misma hora otra vez avisa que choca y la persona decide; y al cancelar, también le llega.
 * Un partner agenda a los suyos con sus propias horas, no ve lo del equipo, y un negocio que ya
 * atiende Sallca no se duplica ni le dice de quién es.
 *
 * El correo lo recibe el Mailpit del entorno: no acredita la entrega real.
 */
import { randomUUID } from "node:crypto"
import type { Db } from "@clinics/db"
import { saasClient, saasClientContact } from "@clinics/db/schema/admin-arm"
import { adminStaff, adminStaffHours } from "@clinics/db/schema/admin-core"
import { user as authUser } from "@clinics/db/schema/auth"
import { saasSeller } from "@clinics/db/schema/saas-billing"
import type { Page } from "@playwright/test"
import { eq } from "drizzle-orm"
import { ADMIN, enterAdmin, surface } from "../../clinics/e2e/admin"
import { api, expect, test } from "../../clinics/e2e/fixtures"
import { latestMessageFor } from "../../clinics/e2e/mailpit"

/** El día de la semana de mañana en Lima (0 = domingo). */
const TOMORROW = new Date(Date.now() + 19 * 3_600_000).getUTCDay()

/**
 * Presenta mañana, de 10 a 18. Ni hoy ni a las 9: la base es de todos los recorridos, y Kairós le da
 * la primera hora libre de cualquiera a quien agenda en el suyo (`arm-kairos-vende`).
 */
const presentsTomorrow = (db: Db, userId: string) =>
  db.insert(adminStaffHours).values({ userId, weekday: TOMORROW, startMin: 600, endMin: 1080 })

async function fillNewClient(page: Page, input: { name: string; app: string; person: string; reach: string }) {
  await page.getByRole("button", { name: "Agendar presentación" }).click()
  const booking = surface(page, "Agendar presentación")
  await booking.getByRole("button", { name: /^Nuevo cliente/ }).click()
  await booking.getByLabel("Nombre del negocio").fill(input.name)
  await booking.getByRole("button", { name: input.app, exact: true }).click()
  await booking.getByLabel("Con quién hablas").fill(input.person)
  await booking.getByLabel("WhatsApp o correo").fill(input.reach)
  return booking
}

test("Agenda: el equipo agenda a un futuro cliente que recibe su aviso, el choque lo decide la persona, y el partner agenda a los suyos sin ver ni duplicar lo de Sallca", async ({
  owner,
  createOwner,
  fixtureDb,
}) => {
  test.setTimeout(180_000)
  const { page, user } = owner
  const tag = randomUUID().slice(0, 6)
  const ana = `Ana Agenda ${tag}`
  await fixtureDb.insert(adminStaff).values({ userId: user.id, role: "admin", meetingUrl: `https://meet.example.test/ana-${tag}` })
  await fixtureDb.update(authUser).set({ name: ana }).where(eq(authUser.id, user.id))
  await presentsTomorrow(fixtureDb, user.id)
  await page.setViewportSize({ width: 1366, height: 900 })
  await enterAdmin(page, user.password)

  // --- Se registra y se agenda en el mismo paso; antes de enviar se lee lo que le llega ------
  const business = `Barbería Tijera ${tag}`
  const reach = `miguel.${tag}@barberia.test`
  await page.goto(`${ADMIN}/agenda`)
  const booking = await fillNewClient(page, { name: business, app: "gestorIA", person: "Miguel Prado", reach })
  await booking.getByRole("button", { name: /^Tú / }).click()
  await booking.getByRole("button", { name: "Mañana", exact: true }).click()
  await booking.getByRole("button", { name: "10:00", exact: true }).click()
  await expect(booking).toContainText("Avisar a Miguel por correo")
  await expect(booking).toContainText(`con ${ana}, del equipo de gestorIA`)
  await booking.getByRole("button", { name: "Agendar y avisar" }).click()
  await expect(page.getByText(`Agendada: ${business}, mañana a las 10:00.`, { exact: false })).toBeVisible()
  const told = await latestMessageFor(reach, "", 60_000)
  expect(told.text).toContain(ana)
  expect(told.text).toContain(`https://meet.example.test/ana-${tag}`)

  // --- La misma hora otra vez: avisa que choca y se puede agendar igual ----------------------
  const second = `Óptica Lince ${tag}`
  const again = await fillNewClient(page, {
    name: second,
    app: "vistIA",
    person: "Rosa Paz",
    reach: `rosa.${tag}@optica.test`,
  })
  await again.getByRole("button", { name: /^Tú / }).click()
  await again.getByRole("button", { name: "Mañana", exact: true }).click()
  // Una hora ocupada no se ofrece: hay que escribirla.
  await expect(again.getByRole("button", { name: "11:00", exact: true })).toBeVisible()
  await expect(again.getByRole("button", { name: "10:00", exact: true })).toHaveCount(0)
  await again.getByRole("button", { name: "Otra hora", exact: true }).click()
  await again.getByRole("combobox", { name: "Otra hora" }).click()
  await page.getByRole("option", { name: "10:00", exact: true }).click()
  await expect(again.getByRole("status")).toContainText("Puedes agendarla igual.")
  await again.getByRole("checkbox", { name: /^Avisar a Rosa/ }).click()
  await again.getByRole("button", { name: "Agendar", exact: true }).click()
  await again.getByRole("button", { name: "Agendar igual", exact: true }).click()
  await expect(page.getByText(`Agendada: ${second}, mañana a las 10:00.`, { exact: false })).toBeVisible()

  // --- Un partner: solo lo suyo, y un negocio de Sallca no se duplica ------------------------
  const partner = await createOwner("partner")
  await fixtureDb.insert(saasSeller).values({
    userId: partner.user.id,
    displayName: `Paola Partner ${tag}`,
    rateBps: 2000,
    meetingUrl: `https://meet.example.test/paola-${tag}`,
  })
  await presentsTomorrow(fixtureDb, partner.user.id)
  await partner.page.setViewportSize({ width: 390, height: 844 })
  await enterAdmin(partner.page, partner.user.password)
  await partner.page.goto(`${ADMIN}/agenda`)
  await expect(partner.page.getByRole("heading", { level: 1, name: "Agenda" })).toBeVisible()
  await expect(partner.page.getByRole("tab", { name: "Demos" })).toHaveCount(0)
  const theirs = await fillNewClient(partner.page, {
    name: `Barbería de Miguel ${tag}`,
    app: "gestorIA",
    person: "Miguel",
    reach,
  })
  // A la gente de Sallca la puede elegir por sus horas libres; con quién está ocupada no se lo dice.
  await expect(theirs.getByRole("button", { name: new RegExp(`${ana} de Sallca`) })).toBeVisible()
  await expect(theirs).not.toContainText(business)
  await theirs.getByRole("button", { name: /^Tú / }).click()
  await theirs.getByRole("button", { name: "Mañana", exact: true }).click()
  await theirs.getByRole("button", { name: "12:00", exact: true }).click()
  await theirs.getByRole("button", { name: "Agendar y avisar" }).click()
  await expect(theirs).toContainText("Ese negocio ya lo atiende Sallca")
  await expect(theirs).not.toContainText(business)
  expect(
    await fixtureDb.select({ id: saasClientContact.id }).from(saasClientContact).where(eq(saasClientContact.email, reach)),
  ).toHaveLength(1)
  // Lo escrito sigue ahí: con otro negocio, se agenda.
  const own = `Bodega La Merced ${tag}`
  await theirs.getByLabel("Nombre del negocio").fill(own)
  await theirs.getByLabel("WhatsApp o correo").fill(`bodega.${tag}@merced.test`)
  await theirs.getByRole("button", { name: "Agendar y avisar" }).click()
  await expect(partner.page.getByText(`Agendada: ${own}, mañana a las 12:00.`, { exact: false })).toBeVisible()
  await expect(partner.page.getByText(own).first()).toBeVisible()
  await expect(partner.page.getByText(business)).toHaveCount(0)
  await expect(partner.page.getByText(second)).toHaveCount(0)
  expect((await api(partner.page, "GET", "/api/admin/agenda?from=2026-01-01&to=2026-01-08", undefined)).status).toBe(403)
  await partner.page.goto(`${ADMIN}/clients`)
  await expect(partner.page.getByText(own).first()).toBeVisible()
  await expect(partner.page.getByText(business)).toHaveCount(0)

  // --- Cancelar: se confirma, porque le llega a la persona -----------------------------------
  await page.bringToFront()
  await page.reload()
  const nextWeek = page.getByRole("button", { name: business })
  // Si mañana ya es de la otra semana, se avanza.
  await expect(page.getByRole("heading", { level: 1, name: "Agenda" })).toBeVisible()
  if (TOMORROW === 1)
    await page.getByRole("button", { name: /siguiente/i }).click()
  await nextWeek.click()
  await surface(page, business).getByRole("button", { name: "Cancelar presentación" }).click()
  const sure = page.getByRole("alertdialog", { name: `¿Cancelar la presentación de ${business}?` })
  await expect(sure).toContainText("Miguel ya sabe de esta presentación")
  await sure.getByRole("button", { name: "Cancelar y avisar" }).click()
  await expect(page.getByText("Presentación cancelada. El aviso sale al cliente.")).toBeVisible()
  await expect(nextWeek).toHaveCount(0)
  const [kept] = await fixtureDb.select({ name: saasClient.name }).from(saasClient).where(eq(saasClient.name, business))
  expect(kept?.name, "el cliente sigue").toBe(business)
})
