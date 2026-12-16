import { randomUUID } from "node:crypto"
import { member, user } from "@clinics/db/schema/auth"
import {
  saasAction,
  saasCharge,
  saasChargeLine,
  saasNotice,
  saasPlan,
  saasSubscription,
} from "@clinics/db/schema/saas-billing"
import { and, asc, eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import {
  cancelSaasSubscription,
  chooseSaasPlan,
  createSaasPlan,
  decideSaasAccess,
  tickSaasBilling,
} from "./saas-billing.js"
import { closeSaasPeriods } from "./saas-invoicing.js"
import { insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

/**
 * Cancelar el plan desde Plan y pagos: se cobra solo lo ya usado por encima
 * del crédito, sin cuota ni mes siguiente; en prueba, nada. Caso real: una
 * clínica que dijo que cancelaba recibió «Tu plan empezó hoy».
 */
setupTestDb()
let planId: string
const admin = "cancel-admin"

async function clinic(over: Partial<typeof saasSubscription.$inferInsert> = {}) {
  const orgId = `can-${randomUUID().slice(0, 8)}`
  await insertOrg(ownerDb, orgId, orgId)
  const values = { status: "activa", planId, ...over }
  await ownerDb
    .insert(saasSubscription)
    .values({ organizationId: orgId, ...values })
    .onConflictDoUpdate({ target: saasSubscription.organizationId, set: values })
  const owner = randomUUID()
  await ownerDb.insert(user).values({ id: owner, name: "Alicia", email: `${owner}@can.test` })
  await ownerDb
    .insert(member)
    .values({
      id: randomUUID(),
      userId: owner,
      organizationId: orgId,
      role: "owner",
      createdAt: new Date(),
    })
  return { orgId, owner }
}

async function action(orgId: string, at: Date) {
  await ownerDb.insert(saasAction).values({
    organizationId: orgId,
    kind: "conversacion",
    tier: "gestiona",
    occurredAt: at,
    contactId: randomUUID(),
    detail: "Atendió una conversación por WhatsApp",
    currency: "USD",
    basePriceMicros: 500_000,
    priceMicros: 500_000,
    discountBps: 0,
    dedupeKey: randomUUID(),
  })
}

const chargesOf = (orgId: string) =>
  ownerDb
    .select()
    .from(saasCharge)
    .where(eq(saasCharge.organizationId, orgId))
    .orderBy(asc(saasCharge.createdAt))
const linesOf = (chargeId: string) =>
  ownerDb
    .select()
    .from(saasChargeLine)
    .where(eq(saasChargeLine.chargeId, chargeId))
    .orderBy(asc(saasChargeLine.sortOrder))
const subOf = async (orgId: string) =>
  (
    await ownerDb.select().from(saasSubscription).where(eq(saasSubscription.organizationId, orgId))
  )[0]
const noticesOf = (orgId: string, kind: string) =>
  ownerDb
    .select()
    .from(saasNotice)
    .where(and(eq(saasNotice.organizationId, orgId), eq(saasNotice.kind, kind)))

beforeAll(async () => {
  await ownerDb.insert(user).values({ id: admin, name: "Administración", email: "admin@can.test" })
  await ownerDb.update(saasPlan).set({ isDefault: false })
  const plan = await createSaasPlan(ownerDb, admin, {
    code: "can-odentia",
    name: "Plan odentIA",
    currency: "USD",
    priceCents: 2900,
    creditCents: 2900,
    conversationMicros: 500_000,
    consultationMicros: 400_000,
    recoveryMicros: 4_000_000,
    trialCreditCents: 5000,
    trialMaxCreditCents: 13000,
    isDefault: true,
  })
  planId = plan.id
})

describe("cancelar el plan", () => {
  it("en prueba: no cobra nada, no arranca el plan al terminar la prueba ni avisa «Tu plan empezó hoy»", async () => {
    const { orgId, owner } = await clinic({
      status: "prueba",
      trialStartedAt: new Date("2026-12-01T12:00:00Z"),
      trialEndsAt: new Date("2026-12-15T12:00:00Z"),
    })
    const { subscription, lastChargeId } = await cancelSaasSubscription(ownerDb, orgId, owner, {
      now: new Date("2026-12-10T12:00:00Z"),
    })
    expect(subscription.status).toBe("cancelada")
    expect(lastChargeId).toBeNull()
    await tickSaasBilling(ownerDb, new Date("2026-12-16T12:00:00Z"))
    expect((await subOf(orgId))?.status).toBe("cancelada")
    expect(await noticesOf(orgId, "plan_activo")).toHaveLength(0)
    expect(await chargesOf(orgId)).toHaveLength(0)
    // Queda en solo lectura: se ve, no se opera.
    expect((await decideSaasAccess(ownerDb, orgId, "operar")).allowed).toBe(false)
    expect((await decideSaasAccess(ownerDb, orgId, "leer")).allowed).toBe(true)
  })

  it("con el plan en curso: un último cargo solo por lo que pasó del crédito, sin cuota, y ningún cobro después", async () => {
    const start = new Date("2026-11-20T15:00:00Z")
    const end = new Date("2026-12-20T15:00:00Z")
    const { orgId, owner } = await clinic({
      activatedAt: start,
      currentPeriodStart: start,
      currentPeriodEnd: end,
    })
    // 60 conversaciones a USD 0,50: USD 30; el crédito cubre 58 (USD 29) y pasan 2 (USD 1).
    for (let index = 0; index < 60; index++)
      await action(orgId, new Date(start.getTime() + (index + 1) * 3_600_000))
    const now = new Date("2026-12-10T12:00:00Z")
    const { lastChargeId } = await cancelSaasSubscription(ownerDb, orgId, owner, { now })
    if (!lastChargeId) throw new Error("Debía quedar un último cargo")
    const lines = await linesOf(lastChargeId)
    expect(lines.map((line) => line.kind)).not.toContain("cuota")
    expect(lines.find((line) => line.kind === "conversacion")).toMatchObject({
      quantity: 2,
      amountCents: 100,
    })
    // Al cerrar el mes y en los siguientes, nada más.
    await closeSaasPeriods(ownerDb, new Date("2027-02-21T15:00:00Z"))
    await tickSaasBilling(ownerDb, new Date("2027-02-21T15:00:00Z"))
    expect(await chargesOf(orgId)).toHaveLength(1)
    // La confirmación queda para el correo de quien administra el plan.
    const [notice] = await noticesOf(orgId, "plan_cancelado")
    expect(notice?.emailTo).toContain("@can.test")
    expect(notice?.metadata).toContain("Cancelaste tu plan")
    expect(notice?.metadata).toContain("último cargo")
  })

  it("sin nada por encima del crédito: no hay cargo; repetirlo no cobra ni avisa dos veces", async () => {
    const start = new Date("2026-12-01T15:00:00Z")
    const { orgId, owner } = await clinic({
      activatedAt: start,
      currentPeriodStart: start,
      currentPeriodEnd: new Date("2027-01-01T15:00:00Z"),
    })
    await action(orgId, new Date("2026-12-02T15:00:00Z"))
    const first = await cancelSaasSubscription(ownerDb, orgId, owner, {
      now: new Date("2026-12-05T12:00:00Z"),
    })
    const again = await cancelSaasSubscription(ownerDb, orgId, owner, {
      now: new Date("2026-12-05T12:05:00Z"),
    })
    expect(first.lastChargeId).toBeNull()
    expect(again.lastChargeId).toBeNull()
    expect(await chargesOf(orgId)).toHaveLength(0)
    expect(await noticesOf(orgId, "plan_cancelado")).toHaveLength(1)
  })

  it("si el mes ya terminó y el reloj no lo cerró, ese mes sale completo y el último cargo es solo de lo nuevo", async () => {
    const start = new Date("2026-10-05T15:00:00Z")
    const end = new Date("2026-11-05T15:00:00Z")
    const { orgId, owner } = await clinic({ activatedAt: start, currentPeriodStart: start, currentPeriodEnd: end })
    await action(orgId, new Date("2026-10-06T15:00:00Z"))
    await cancelSaasSubscription(ownerDb, orgId, owner, { now: new Date("2026-11-06T12:00:00Z") })
    const charges = await chargesOf(orgId)
    expect(charges).toHaveLength(1)
    const lines = await linesOf(charges[0]?.id ?? "")
    expect(lines.map((line) => line.kind)).toContain("cuota")
    expect(charges[0]?.periodStart).toEqual(start)
    // Cerrar después no vuelve a cobrar ese mes ni el siguiente.
    await closeSaasPeriods(ownerDb, new Date("2027-01-06T12:00:00Z"))
    expect(await chargesOf(orgId)).toHaveLength(1)
  })

  it("la demo no se cancela", async () => {
    const { orgId, owner } = await clinic({ isDemo: true })
    await expect(cancelSaasSubscription(ownerDb, orgId, owner)).rejects.toMatchObject({
      code: "SAAS_DEMO",
    })
  })

  it("vuelve eligiendo un plan: activa con un mes nuevo desde ese día", async () => {
    const start = new Date("2026-10-01T15:00:00Z")
    const { orgId, owner } = await clinic({
      activatedAt: start,
      currentPeriodStart: start,
      currentPeriodEnd: new Date("2026-11-01T15:00:00Z"),
    })
    await cancelSaasSubscription(ownerDb, orgId, owner, { now: new Date("2026-10-10T12:00:00Z") })
    const back = new Date("2026-12-10T12:00:00Z")
    await chooseSaasPlan(ownerDb, orgId, owner, "can-odentia", back)
    expect(await subOf(orgId)).toMatchObject({
      status: "activa",
      activatedAt: back,
      currentPeriodStart: back,
      currentPeriodEnd: new Date("2027-01-10T12:00:00Z"),
    })
  })
})
