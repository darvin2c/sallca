import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { saasAccount } from "@clinics/db/schema/admin-accounts"
import { adminSessionVerification, adminStaff, twoFactor } from "@clinics/db/schema/admin-core"
import { session } from "@clinics/db/schema/auth"
import { saasPlan, saasSubscription } from "@clinics/db/schema/saas-billing"
import type { Page } from "@playwright/test"
import { desc, eq } from "drizzle-orm"
import { hostUrl } from "../../clinics/e2e/env"
import { expect, test } from "../../clinics/e2e/fixtures"
import { gotoHydrated } from "../../clinics/e2e/hydration"

/**
 * Una tienda de gestorIA que canceló su plan (decisión del dueño, 20 dic 2026), en su ficha de la
 * administración: dice «Cancelada», no ofrece «Pausar» y «Volver con este plan» la reactiva con
 * un mes nuevo. Escritorio y 390 px. Las capturas van a `clinics/e2e/capturas/admin/`.
 */

const SHOTS = resolve("capturas", "admin")

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

test("la ficha de una tienda cancelada ofrece volver con su plan y no pausarla", async ({
  owner,
  fixtureDb,
}) => {
  const { page, user } = owner
  const tag = randomUUID().slice(0, 8)

  // Personal de odentIA con su segundo factor verificado en esta sesión.
  const [current] = await fixtureDb
    .select({ id: session.id })
    .from(session)
    .where(eq(session.userId, user.id))
    .orderBy(desc(session.createdAt))
    .limit(1)
  const factorId = randomUUID()
  await fixtureDb.insert(adminStaff).values({ userId: user.id, role: "admin" })
  await fixtureDb
    .insert(twoFactor)
    .values({ id: factorId, userId: user.id, secret: "e2e", backupCodes: "[]", verified: true })
  await fixtureDb.insert(adminSessionVerification).values({
    userId: user.id,
    sessionId: current!.id,
    factorId,
    method: "totp",
    expiresAt: new Date(Date.now() + 86_400_000),
  })

  const [plan] = await fixtureDb
    .insert(saasPlan)
    .values({
      code: `tienda-${tag}`,
      name: `Tienda ${tag}`,
      product: "gestoria",
      currency: "USD",
      priceCents: 1900,
      creditCents: 500,
      conversationMicros: 300_000,
      trialCreditCents: 0,
      trialMaxCreditCents: 0,
    })
    .returning()
  const accountId = randomUUID()
  await fixtureDb.insert(saasAccount).values({
    id: accountId,
    app: "gestoria",
    externalRef: randomUUID(),
    name: `Bolsos ${tag}`,
    country: "PE",
    ownerUserId: user.id,
  })
  const day = 86_400_000
  await fixtureDb.insert(saasSubscription).values({
    organizationId: accountId,
    planId: plan!.id,
    status: "cancelada",
    activatedAt: new Date(Date.now() - 40 * day),
    currentPeriodStart: new Date(Date.now() - 10 * day),
    currentPeriodEnd: new Date(Date.now() + 20 * day),
  })

  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoHydrated(page, hostUrl("admin", `/accounts/${accountId}`))
  await expect(page.getByText("Cancelada", { exact: false }).first()).toBeVisible()
  await expect(page.getByRole("button", { name: "Volver con este plan" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Pausar" })).toHaveCount(0)
  await shot(page, "cuenta-cancelada-1440")
  await page.setViewportSize({ width: 390, height: 844 })
  await shot(page, "cuenta-cancelada-390")

  // Volver: se elige su plan y queda activa, con «Pausar» otra vez.
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.getByRole("combobox").first().click()
  await page.getByRole("option", { name: new RegExp(`Tienda ${tag}`) }).click()
  await page.getByRole("button", { name: "Volver con este plan" }).click()
  await expect(page.getByText("Plan asignado.")).toBeVisible()
  await expect(page.getByRole("button", { name: "Pausar" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Cambiar el plan" })).toBeVisible()
  await shot(page, "cuenta-vuelve-1440")
})
