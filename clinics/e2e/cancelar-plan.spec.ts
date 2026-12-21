import { randomUUID } from "node:crypto"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { saasPlan, saasSubscription } from "@clinics/db/schema/saas-billing"
import type { Page } from "@playwright/test"
import { eq } from "drizzle-orm"
import { tenant } from "./env"
import { expect, test } from "./fixtures"
import { gotoHydrated } from "./hydration"

/**
 * «Cancelar el plan» de la clínica, al final de Plan y pagos: dice antes qué se cobra, «Seguir
 * con el plan» no cambia nada y, al confirmar, la clínica queda cancelada con cómo volver.
 * Escritorio y 390 px. Las capturas van a `clinics/e2e/capturas/plan/`.
 */

const SHOTS = resolve("capturas", "plan")
const DAY = 86_400_000

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

test("la clínica cancela su plan: qué se cobra antes, y cancelada, cómo volver", async ({
  owner,
  fixtureDb,
}) => {
  test.setTimeout(120_000)
  const { page, org } = owner
  const now = Date.now()
  const [plan] = await fixtureDb
    .insert(saasPlan)
    .values({
      code: `cancela-${randomUUID().slice(0, 8)}`,
      name: "Plan odentIA",
      currency: "USD",
      priceCents: 2900,
      creditCents: 2900,
      conversationMicros: 500_000,
      consultationMicros: 400_000,
      recoveryMicros: 4_000_000,
      trialCreditCents: 5000,
      trialMaxCreditCents: 13000,
    })
    .returning()
  await fixtureDb
    .update(saasSubscription)
    .set({
      planId: plan!.id,
      status: "activa",
      trialEndsAt: null,
      activatedAt: new Date(now - 10 * DAY),
      currentPeriodStart: new Date(now - 10 * DAY),
      currentPeriodEnd: new Date(now + 20 * DAY),
    })
    .where(eq(saasSubscription.organizationId, org.id))

  await page.setViewportSize({ width: 1440, height: 900 })
  await gotoHydrated(page, tenant(org.slug, "/settings/plan"))
  const section = page.getByRole("region", { name: "Cancelar el plan" })
  await expect(section).toContainText("Se cobra solo lo que tus agentes ya usaron")
  await section.getByRole("button", { name: "Cancelar el plan" }).click()
  const dialog = page.getByRole("alertdialog", { name: "¿Cancelar el plan?" })
  await expect(dialog).toContainText("No se cobra la cuota de este mes ni ninguna otra")
  await shot(page, "cancelar-confirmar-1440")
  await dialog.getByRole("button", { name: "Seguir con el plan" }).click()
  await expect(dialog).toHaveCount(0)

  await page.setViewportSize({ width: 390, height: 844 })
  await section.getByRole("button", { name: "Cancelar el plan" }).click()
  await shot(page, "cancelar-confirmar-390")
  await dialog.getByRole("button", { name: "Cancelar el plan" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(/^Cancelaste el plan\./).first()).toBeVisible()
  await expect(page.getByRole("region", { name: "Cancelar el plan" })).toHaveCount(0)
  await shot(page, "cancelada-390")
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.reload()
  await expect(page.getByText(/Para\s+volver, elige un plan\./).first()).toBeVisible()
  await shot(page, "cancelada-1440")
})
