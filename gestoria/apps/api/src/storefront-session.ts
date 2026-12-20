import { type Db, type StorefrontCartLine, storefrontCart, storefrontChat } from "@gestoria/db"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import {
  cartOfKeyIn,
  cartOrdersIn,
  conversationCartIn,
  holdConversation,
} from "./storefront-cart.js"
import { endChatSession, redeemChat } from "./storefront-chat.js"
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

/** Un carrito viejo o de otra tienda no impide entrar ni salir. */
const notFound = (error: unknown) => {
  if (error instanceof StoreError && error.code === "NOT_FOUND") return null
  throw error
}

async function webLinesIn(tx: Db, storeId: string, held: { id: string; key: string }) {
  const cart = await cartOfKeyIn(tx, storeId, held.id, held.key).catch(notFound)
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
    const { id, session, maxAgeSeconds, storeId, conversationId } = await redeemChat(
      tx,
      link,
      input.token,
    )
    const cart = input.cart ? await webLinesIn(tx, storeId, input.cart) : null
    // Uno que ya es de esta conversación no se suma a sí mismo.
    if (cart && cart.conversationId !== conversationId) {
      await holdConversation(tx, storeId, conversationId)
      const mine = await conversationCartIn(tx, storeId, conversationId, true)
      // Con un pedido por pagar no se arma otro encima: lo del navegador espera donde estaba.
      if (!mine.pending) {
        const lines = mine.lines.map((l) => ({ ...l }))
        const brought: StorefrontCartLine[] = []
        const left: StorefrontCartLine[] = []
        for (const line of cart.lines) {
          const same = lines.find((l) => l.variantId === line.variantId)
          // Lo mismo elegido en los dos lados es una sola vez: queda la cantidad mayor.
          const extra = Math.min(MAX_QUANTITY, line.quantity) - (same?.quantity ?? 0)
          if (!same && lines.length >= MAX_LINES) left.push(line)
          else if (extra > 0) {
            if (same) same.quantity += extra
            else lines.push({ variantId: line.variantId, quantity: extra })
            brought.push({ variantId: line.variantId, quantity: extra })
          }
        }
        if (brought.length) {
          await putLinesIn(tx, storeId, conversationId, lines, "replace")
          await tx.update(storefrontChat).set({ brought }).where(eq(storefrontChat.id, id))
        }
        await setLinesIn(tx, cart, left)
      }
    }
    return { session, maxAgeSeconds }
  })
}

const setLinesIn = (
  tx: Db,
  cart: typeof storefrontCart.$inferSelect,
  lines: StorefrontCartLine[],
) =>
  tx
    .update(storefrontCart)
    .set({ lines, version: cart.version + 1, updatedAt: sql`now()` })
    .where(eq(storefrontCart.id, cart.id))

/**
 * «No soy yo»: la sesión termina y cada uno se queda con lo suyo. Lo que este navegador sumó al
 * abrir el enlace vuelve a su carrito y sale del de la conversación, si todavía está ahí.
 */
export async function closeSession(
  ownerDb: Db,
  session: string,
  held: z.infer<typeof openSessionInput>["cart"],
) {
  await ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const found = await endChatSession(tx, session)
    if (!found?.brought?.length) return
    const { storeId, conversationId, brought } = found
    await holdConversation(tx, storeId, conversationId)
    const mine = await conversationCartIn(tx, storeId, conversationId, true)
    const back: StorefrontCartLine[] = []
    const rest = mine.lines.flatMap((line) => {
      const extra = brought.find((b) => b.variantId === line.variantId)
      if (!extra) return [line]
      const quantity = Math.min(line.quantity, extra.quantity)
      back.push({ variantId: line.variantId, quantity })
      return line.quantity > quantity ? [{ ...line, quantity: line.quantity - quantity }] : []
    })
    if (!back.length) return
    await putLinesIn(tx, storeId, conversationId, rest, "replace")
    const cart = held ? await cartOfKeyIn(tx, storeId, held.id, held.key).catch(notFound) : null
    if (!cart) return
    const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
    if (pending || consumed) return
    const kept = cart.lines.filter((l) => !back.some((b) => b.variantId === l.variantId))
    await setLinesIn(tx, cart, [...back, ...kept].slice(0, MAX_LINES))
  })
}
