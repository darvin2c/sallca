import { accountCopy, type Db, store, storeEvent, storeLink, storeMember } from "@gestoria/db"
import { CAMILA_HOURS, fillSalonIn, LUCIA_HOURS } from "./demo-store/salon.js"

/**
 * Salón Aura, la tienda de servicios de ejemplo (ADR 0262): Camila es la dueña y también atiende.
 * Lo que tiene adentro es lo mismo que la demo de un salón (`demo-store/salon.ts`). Solo para
 * desarrollo y demostraciones, como el resto de `seed.ts`: nunca se importa en las pruebas ni en el
 * CI. Se agrega una vez: si la tienda ya existe, no la toca.
 */
export const DEMO_SALON_STORE_ID = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2405"
export const DEMO_SALON_OWNER = "semilla-camila"
const LUCIA = "semilla-lucia-vega"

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
  await tx.insert(storeMember).values([
    {
      storeId,
      userId: DEMO_SALON_OWNER,
      role: "owner" as const,
      attends: true,
      workHours: CAMILA_HOURS,
    },
    {
      storeId,
      userId: LUCIA,
      role: "sales" as const,
      addedBy: DEMO_SALON_OWNER,
      attends: true,
      workHours: LUCIA_HOURS,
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
  await fillSalonIn(tx, storeId, { camila: DEMO_SALON_OWNER, lucia: LUCIA })
}
