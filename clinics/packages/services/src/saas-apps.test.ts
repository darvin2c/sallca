import { saasAccount } from "@clinics/db/schema/admin-accounts"
import { saasClient, saasClientContact } from "@clinics/db/schema/admin-arm"
import { user } from "@clinics/db/schema/auth"
import { eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import { clientForAppAccount, createClient, getClient } from "./admin-clients.js"
import type { AdminActor } from "./admin-core.js"
import { inviteClient } from "./admin-sales.js"
import { addSaasApp, listSaasApps, saasAppName } from "./saas-apps.js"
import { ownerDb, setupTestDb } from "./test-setup.js"

/** Las apps de Sallca son datos: se agregan y se venden sin tocar el código (ADR 0263). */
setupTestDb()
const admin: AdminActor = { userId: "apps-admin", role: "admin" }
const support: AdminActor = { userId: "apps-support", role: "support" }

beforeAll(async () => {
  await ownerDb.insert(user).values([
    { id: admin.userId, name: "Ada", email: "ada@apps.test" },
    { id: support.userId, name: "Sol", email: "sol@apps.test" },
    { id: "apps-duena", name: "Rosa Ficticia", email: "Rosa@Apps.test" },
  ])
})

describe("las apps de Sallca", () => {
  it("nacen con las cuatro que ya se venden", async () => {
    expect((await listSaasApps(ownerDb)).map((app) => app.name).sort()).toEqual([
      "gestorIA",
      "latidIA",
      "odentIA",
      "vistIA",
    ])
  })

  it("Administración agrega una con su nombre; no se repite, y Soporte no puede", async () => {
    const app = await addSaasApp(ownerDb, admin, { name: "  Mi Ñandú App " })
    expect(app).toEqual({ key: "mi-nandu-app", name: "Mi Ñandú App" })
    expect(await saasAppName(ownerDb, app.key)).toBe("Mi Ñandú App")
    await expect(addSaasApp(ownerDb, admin, { name: "mi ñandú app" })).rejects.toMatchObject({
      code: "APP_EXISTS",
    })
    await expect(addSaasApp(ownerDb, admin, { name: "GESTORIA" })).rejects.toMatchObject({
      code: "APP_EXISTS",
    })
    await expect(addSaasApp(ownerDb, admin, { name: "7" })).rejects.toMatchObject({ status: 400 })
    await expect(addSaasApp(ownerDb, support, { name: "Otra" })).rejects.toMatchObject({
      status: 403,
    })
  })

  it("se registra un cliente de cualquiera, y lo que solo hacen las clínicas lo dice", async () => {
    const { id } = await createClient(ownerDb, admin, {
      name: "Negocio Ficticio",
      product: "mi-nandu-app",
      contact: { name: "Rosa Ficticia", email: "rosa@negocio.test" },
      origin: "referido",
      confirmNew: true,
    })
    expect(await getClient(ownerDb, admin, id)).toMatchObject({ product: "mi-nandu-app" })
    await expect(
      createClient(ownerDb, admin, {
        name: "Otro",
        product: "no-existe",
        contact: { name: "Rosa", email: "otra@negocio.test" },
        origin: "referido",
      }),
    ).rejects.toMatchObject({ status: 400 })
    await expect(
      inviteClient(ownerDb, admin, id, { email: "rosa@negocio.test" }),
    ).rejects.toMatchObject({ status: 409 })
  })

  it("una cuenta que se abre sola es del cliente al que se le vendía, y si no, uno nuevo", async () => {
    await ownerDb.insert(saasAccount).values([
      { id: "apps-1", app: "gestoria", externalRef: "apps-1", name: "Bodega Rosa" },
      { id: "apps-2", app: "gestoria", externalRef: "apps-2", name: "Bodega Dos" },
    ])
    const selling = await createClient(ownerDb, admin, {
      name: "Bodega de Rosa",
      product: "gestoria",
      contact: { name: "Rosa Ficticia", email: "rosa@apps.test" },
      origin: "referido",
      confirmNew: true,
    })
    const account = { app: "gestoria", country: "PE", ownerUserId: "apps-duena" }
    const first = await clientForAppAccount(ownerDb, {
      ...account,
      id: "apps-1",
      name: "Bodega Rosa",
    })
    expect(first).toBe(selling.id)
    // Repetido no crea otro; la segunda cuenta de la misma persona es otro cliente.
    expect(
      await clientForAppAccount(ownerDb, { ...account, id: "apps-1", name: "Bodega Rosa" }),
    ).toBe(first)
    const second = await clientForAppAccount(ownerDb, {
      ...account,
      id: "apps-2",
      name: "Bodega Dos",
    })
    expect(second).not.toBe(first)
    const [row] = await ownerDb.select().from(saasClient).where(eq(saasClient.id, second))
    expect(row).toMatchObject({ name: "Bodega Dos", product: "gestoria", organizationId: "apps-2" })
    const people = await ownerDb
      .select({ email: saasClientContact.email })
      .from(saasClientContact)
      .where(eq(saasClientContact.clientId, second))
    expect(people).toEqual([{ email: "rosa@apps.test" }])
  })
})
