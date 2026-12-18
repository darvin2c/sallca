import {
  accountCopy,
  type Db,
  store,
  storeEvent,
  storeLink,
  storeMember,
  storePaymentMethod,
  storeSetup,
} from "@gestoria/db"

/**
 * Tortas Carmen, la tienda que recién empieza (lienzo «gestorIA · Crear tu tienda», tablero 09):
 * para ver «Lo que falta» en el menú lateral y en la Bandeja. Tiene sus datos, su link
 * (`tortascarmen`) y su Yape; le faltan el catálogo, las entregas y encender a Sofi. Solo
 * para desarrollo y demostraciones, como el resto de `seed.ts`: quien usa la demo la recibe como
 * invitación de Dueño, igual que Calzados Rosa. Se agrega una vez: si la tienda ya existe, no la
 * toca.
 */
export const DEMO_NEW_STORE_ID = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2402"
export const DEMO_NEW_STORE_OWNER = "semilla-carmen"

export async function seedDemoNewStore(tx: Db): Promise<void> {
  await tx
    .insert(accountCopy)
    .values({
      userId: DEMO_NEW_STORE_OWNER,
      name: "Carmen Huanca",
      email: "carmen@tortascarmen.demo",
    })
    .onConflictDoNothing()
  const [created] = await tx
    .insert(store)
    .values({
      id: DEMO_NEW_STORE_ID,
      name: "Tortas Carmen",
      currency: "PEN",
      country: "PE",
      createdBy: DEMO_NEW_STORE_OWNER,
    })
    .onConflictDoNothing()
    .returning({ id: store.id })
  if (!created) return
  await tx
    .insert(storeMember)
    .values({ storeId: DEMO_NEW_STORE_ID, userId: DEMO_NEW_STORE_OWNER, role: "owner" })
  await tx
    .insert(storeLink)
    .values({
      storeId: DEMO_NEW_STORE_ID,
      name: "tortascarmen",
      current: true,
      createdBy: DEMO_NEW_STORE_OWNER,
    })
    .onConflictDoNothing()
  await tx.insert(storeEvent).values({
    storeId: DEMO_NEW_STORE_ID,
    actorUserId: DEMO_NEW_STORE_OWNER,
    action: "store.created",
  })
  await tx.insert(storePaymentMethod).values({
    storeId: DEMO_NEW_STORE_ID,
    name: "Yape",
    typeCode: "68",
    collection: "proof",
    details: "912 345 678 · Carmen Huanca",
  })
}

/**
 * Calzados Rosa ya vende, así que no ve «Lo que falta»: tiene todo funcionando (su catálogo, cómo
 * le pagan, cómo entrega y Sofi encendida, ADR 0260). Tortas Carmen ve la de una tienda que empieza:
 * su catálogo, sus entregas y Sofi. Aquí queda solo su fila de pasos, sin nada saltado.
 */
export async function seedDemoSetupDone(tx: Db, storeId: string): Promise<void> {
  await tx.insert(storeSetup).values({ storeId }).onConflictDoNothing()
}
