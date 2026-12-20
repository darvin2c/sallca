import { type Db, type StorefrontCartLine, storefrontCart } from "@gestoria/db"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { cartOfKeyIn, cartOrdersIn, conversationCartLinesIn } from "./storefront-cart.js"
import { redeemChat } from "./storefront-chat.js"
import { StoreError } from "./stores.js"
import { putLinesIn } from "./whatsapp-chat.js"

/**
 * Abrir la tienda desde su WhatsApp: canjea el enlace personal y deja una sola compra. Lo que este
 * navegador ya había elegido sin decir quién era pasa al carrito de la conversación, el mismo en el
 * que pone Sofi. Pasan solo los productos: ni los pedidos, ni el nombre, el teléfono o la dirección
 * que alguien haya escrito aquí antes (el enlace pudo abrirlo otra persona).
 */

/** Lo más que lleva una línea y un carrito (`storefront-cart.ts`). */
const MAX_QUANTITY = 20
const MAX_LINES = 10

export const openSessionInput = z.object({
  token: z.string().max(100).default(""),
  /** El carrito anónimo de este navegador, con su clave. */
  cart: z.object({ id: z.uuid(), key: z.string().max(100) }).nullish(),
})

async function webLinesIn(tx: Db, storeId: string, held: { id: string; key: string }) {
  const cart = await cartOfKeyIn(tx, storeId, held.id, held.key).catch((error: unknown) => {
    // Un carrito viejo o de otra tienda no impide entrar.
    if (error instanceof StoreError && error.code === "NOT_FOUND") return null
    throw error
  })
  if (!cart?.lines.length) return null
  const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
  return pending || consumed ? null : cart
}

export async function openSession(
  ownerDb: Db,
  link: string,
  input: z.infer<typeof openSessionInput>,
) {
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const { session, maxAgeSeconds, storeId, conversationId } = await redeemChat(
      tx,
      link,
      input.token,
    )
    const cart = input.cart ? await webLinesIn(tx, storeId, input.cart) : null
    // Uno que ya es de esta conversación no se suma a sí mismo.
    if (cart && cart.conversationId !== conversationId) {
      const lines: StorefrontCartLine[] = (
        await conversationCartLinesIn(tx, storeId, conversationId)
      ).map((l) => ({ ...l }))
      for (const line of cart.lines) {
        const same = lines.find((l) => l.variantId === line.variantId)
        // Lo mismo elegido en los dos lados es una sola vez: queda la cantidad mayor.
        if (same) same.quantity = Math.min(MAX_QUANTITY, Math.max(same.quantity, line.quantity))
        else if (lines.length < MAX_LINES) lines.push({ ...line })
      }
      await putLinesIn(tx, storeId, conversationId, lines, "replace")
      await tx
        .update(storefrontCart)
        .set({ lines: [], version: cart.version + 1, updatedAt: sql`now()` })
        .where(eq(storefrontCart.id, cart.id))
    }
    return { session, maxAgeSeconds }
  })
}
