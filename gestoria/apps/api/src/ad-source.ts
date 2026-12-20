import { conversation, type Db } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"

/**
 * De cada mensaje de WhatsApp que llegó desde un anuncio de «clic a WhatsApp», el anuncio
 * (`referral.source_id`). De una publicación normal WhatsApp no avisa nada (decisión D17). Lee el
 * aviso tal cual llegó, ya firmado: lo que no tiene forma de anuncio se ignora.
 */
export function adSourcesOf(rawBody: string): Map<string, string> {
  const found = new Map<string, string>()
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return found
  }
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
  const obj = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" ? (value as Record<string, unknown>) : {}
  for (const entry of list(obj(body).entry))
    for (const change of list(obj(entry).changes))
      for (const message of list(obj(obj(change).value).messages)) {
        const { id, referral } = obj(message)
        const { source_type: type, source_id: source } = obj(referral)
        if (
          typeof id === "string" &&
          type === "ad" &&
          typeof source === "string" &&
          /^\d{1,40}$/.test(source)
        )
          found.set(id, source)
      }
  return found
}

/** Guarda de qué anuncio vino la conversación, la primera vez que llega de uno. */
export async function noteAdSource(
  owner: Db,
  storeId: string,
  conversationId: string,
  source: string,
) {
  await owner
    .update(conversation)
    .set({ adSourceId: source })
    .where(
      and(
        eq(conversation.id, conversationId),
        eq(conversation.storeId, storeId),
        sql`${conversation.adSourceId} is null`,
      ),
    )
}

/**
 * El producto del anuncio, si lo armó gestorIA (Anuncios) para uno solo que se vende: la clienta que
 * llega por él pregunta por ese. Con varios, o un anuncio hecho aparte en Meta, no se adivina.
 */
export async function adProductOf(owner: Db, storeId: string, source: string) {
  const rows = await owner.execute<{ id: string }>(sql`
    select distinct p.id from promotion_ad a
    join promotion_item i on i.store_id = a.store_id and i.promotion_id = a.promotion_id
    join product p on p.store_id = i.store_id and p.id = i.product_id
    where a.store_id = ${storeId} and a.ad_id = ${source}
      and p.web_visible and p.status is distinct from 'discontinued'
    limit 2
  `)
  return rows.length === 1 ? rows[0]!.id : null
}
