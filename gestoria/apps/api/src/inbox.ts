import {
  accountCopy,
  conversation,
  conversationCustomerLink,
  conversationMessage,
  conversationTopic,
  customer,
  type Db,
  messageAttachment,
  saleOrder,
  storeEvent,
  storeWhatsapp,
} from "@gestoria/db"
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { topicStillMatters } from "./chat-location.js"
import { linkedChatsIn } from "./conversation-history.js"
import { conversationRecordsIn, mergeCustomersIn } from "./customers.js"
import { inDispatchToDo, todayBoardIdsIn } from "./dispatch.js"
import { toDoIn } from "./home.js"
import { stepSql } from "./order-steps.js"
import { logEvent } from "./orders.js"
import { can } from "./permissions.js"
import { isTeachableTopic, NOT_KNOWN_PREFIX, teachSofiIn } from "./sofi/knowledge.js"
import { inStore, StoreError } from "./stores.js"
import { storeClockIn } from "./time.js"

/** La pregunta que se guarda: las palabras de la clienta, o la del tema si no caben o no sirven. */
function questionToTeach(said: string, reason: string) {
  const own = said.trim().replace(/\s+/g, " ")
  if (own.length >= 3 && own.length <= 200) return own
  return reason.slice(NOT_KNOWN_PREFIX.length).trim().slice(0, 200)
}

const canReply = sql<boolean>`coalesce(public.inbox_destination(${conversation.channel},${conversation.channelAccountId}),false) and ${conversation.externalThreadId} is not null`
const FROM = "áàäâãéèëêíìïîóòöôõúùüûñÁÀÄÂÃÉÈËÊÍÌÏÎÓÒÖÔÕÚÙÜÛÑ"
const TO = "aaaaaeeeeiiiiooooouuuunAAAAAEEEEIIIIOOOOOUUUUN"
/** Sin tildes ni mayúsculas, igual en la base (sin extensiones: `translate`) y en el servidor. */
const folded = (value: ReturnType<typeof sql> | string) =>
  sql`lower(translate(${value}, ${FROM}, ${TO}))`
const foldText = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
const likeOf = (value: string) => `%${value.replace(/[\\%_]/g, "\\$&")}%`

/**
 * Lo que busca la Bandeja (tablero 5, decisión 9): el nombre de la clienta, su teléfono (solo
 * dígitos, con o sin 51), lo que escribió, los productos de sus pedidos y el número de pedido.
 */
export function inboxSearch(storeId: string, raw: string) {
  const q = foldText(raw.trim().slice(0, 80))
  if (!q) return null
  const text = likeOf(q)
  const digits = /^[\d\s+()-]+$/.test(q) ? q.replace(/\D/g, "") : ""
  const phones =
    digits.length >= 3 ? [digits, ...(/^51\d{6,}$/.test(digits) ? [digits.slice(2)] : [])] : []
  const phoneLike = (column: ReturnType<typeof sql>) =>
    phones.length
      ? sql`(${sql.join(
          phones.map(
            (p) => sql`regexp_replace(coalesce(${column},''),'[^0-9]','','g') like ${likeOf(p)}`,
          ),
          sql` or `,
        )})`
      : sql`false`
  return sql`(
    ${folded(sql`coalesce(${conversation.customerName},'')`)} like ${text}
    or ${folded(sql`coalesce(${customer.name},'')`)} like ${text}
    or ${phoneLike(sql`${customer.phone}`)}
    or (${conversation.channel}='whatsapp' and ${phoneLike(sql`${conversation.externalThreadId}`)})
    or exists (select 1 from conversation_message m where m.store_id=${storeId} and m.conversation_id=${conversation.id}
      and ${folded(sql`m.text`)} like ${text})
    or exists (select 1 from sale_order o where o.store_id=${storeId} and o.conversation_id=${conversation.id} and o.test=false
      and (${folded(sql`o.code`)} like ${text}
        or ${phoneLike(sql`o.customer_phone`)}
        or exists (select 1 from sale_order_line l where l.store_id=${storeId} and l.order_id=o.id
          and ${folded(sql`l.product_name`)} like ${text})
        or exists (select 1 from customer c where c.store_id=${storeId} and c.id=o.customer_id
          and (${folded(sql`c.name`)} like ${text} or ${phoneLike(sql`c.phone_digits`)}))))
  )`
}

export async function inbox(db: Db, person: Person, storeId: string, search = "") {
  const match = inboxSearch(storeId, search)
  return inStore(db, person, storeId, "sales.handle", async (tx, role) => {
    const links = tx
      .select({
        chatId: saleOrder.conversationId,
        roots: sql<number>`count(distinct coalesce(${customer.mergedInto},${customer.id}))`.as(
          "root_count",
        ),
        customerId: sql<string>`min(coalesce(${customer.mergedInto},${customer.id})::text)`.as(
          "root_id",
        ),
      })
      .from(saleOrder)
      .innerJoin(customer, eq(customer.id, saleOrder.customerId))
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.test, false)))
      .groupBy(saleOrder.conversationId)
      .as("linked_customer")
    const chats = await tx
      .select({
        id: conversation.id,
        customerId: sql<
          string | null
        >`case when ${links.roots}>1 then null when ${links.customerId} is not null and coalesce(${customer.mergedInto},${customer.id}) is not null and ${links.customerId}<>coalesce(${customer.mergedInto},${customer.id})::text then null else coalesce(${links.customerId},coalesce(${customer.mergedInto},${customer.id})::text) end`,
        // Lo vinculó una persona del equipo (no el canal al nacer el chat): solo eso se puede quitar.
        explicitlyLinked: sql<boolean>`coalesce(${conversationCustomerLink.verifiedBy} not like 'channel:%', false)`,
        channel: conversation.channel,
        lastCustomerAt: conversation.lastCustomerAt,
        canReply,
        // La cuenta del canal sigue conectada (sin el hilo, el chat es solo historial).
        accountConnected: sql<boolean>`coalesce(public.inbox_destination(${conversation.channel},${conversation.channelAccountId}),false)`,
        name: conversation.customerName,
        handler: conversation.handler,
        assignedTo: accountCopy.name,
        assignedToMe: sql<boolean>`coalesce(${conversation.assignedUserId}=${person.userId},false)`,
        // Lo último dice qué llegó: la ubicación, el carrito o lo que tocó (lienzo de WhatsApp).
        preview: sql<string | null>`(select case when m.detail ? 'location' then '📍 Ubicación'
            when m.detail ? 'whatsappCart' then '🛒 Carrito de WhatsApp'
            when m.detail ? 'tapped' then 'Tocó «' || left(m.detail->>'tapped',40) || '»'
            else left(m.text,120) end
          from conversation_message m where m.store_id=${storeId} and m.conversation_id=${conversation.id} order by m.seq desc limit 1)`,
        reason: conversation.waitingReason,
        // Los mensajes que esperan a una persona: lo que Sofi le dejó y lo que no supo del catálogo.
        marks: sql<number>`((select count(*) from ${conversationTopic} where ${conversationTopic.storeId}=${storeId} and ${conversationTopic.conversationId}=${conversation.id} and ${conversationTopic.closedAt} is null and cardinality(${conversationTopic.askedMessageIds})>0 and ${topicStillMatters()})
          + (select count(*) from product_question q where q.store_id=${storeId} and q.conversation_id=${conversation.id} and q.answer is null))::int`,
        // Lo que la clienta ya pagó y espera que alguien lo confirme: la fila lo dice (lienzo de la
        // Bandeja, «la fila dice lo que espera»).
        pendingPaymentCents: sql<number>`(select coalesce(sum(p.amount_cents),0) from order_payment p
          join sale_order o on o.store_id=p.store_id and o.id=p.order_id
          where p.store_id=${storeId} and o.conversation_id=${conversation.id} and not o.test and p.status='to_confirm')::int`,
        closedAt: conversation.closedAt,
        updatedAt: conversation.updatedAt,
      })
      .from(conversation)
      .leftJoin(links, eq(links.chatId, conversation.id))
      .leftJoin(
        conversationCustomerLink,
        eq(conversationCustomerLink.conversationId, conversation.id),
      )
      .leftJoin(accountCopy, eq(accountCopy.userId, conversation.assignedUserId))
      .leftJoin(customer, eq(customer.id, conversationCustomerLink.customerId))
      .where(
        and(
          eq(conversation.storeId, storeId),
          ne(conversation.channel, "test"),
          match ?? undefined,
        ),
      )
      .orderBy(desc(conversation.updatedAt), desc(conversation.id))
    // El pedido de cada chat con su etapa y lo que le toca a quien mira: lo mismo que Despachos
    // (`toDoIn`, `stepSql`), sin otra cuenta. Un chat con varios pedidos enseña el que pide algo, si
    // no el que sigue abierto y, si no, el último.
    const { today, timeZone } = await storeClockIn(tx, storeId)
    type OrderToDo = Extract<Awaited<ReturnType<typeof toDoIn>>[number], { orderId: string }>
    const toDoBy = new Map<string, OrderToDo>()
    for (const item of await toDoIn(tx, storeId, role, today, "pedidos"))
      if ("orderId" in item && typeof item.orderId === "string" && !toDoBy.has(item.orderId))
        toDoBy.set(item.orderId, item as OrderToDo)
    const ordered = await tx.execute<{
      chat: string
      id: string
      code: string
      step: string
      open: boolean
    }>(sql`
      select o.conversation_id::text as chat, o.id::text as id, o.code, ${stepSql("o", today)} as step,
        o.state not in ('delivered','cancelled') as open
      from sale_order o
      where o.store_id = ${storeId} and o.test = false and o.conversation_id is not null
        and o.state <> 'cancelled'
        and (o.state <> 'delivered' or o.created_at > now() - interval '120 days')
      order by o.created_at desc`)
    const orderOf = new Map<string, (typeof ordered)[number]>()
    const rank = (o: (typeof ordered)[number]) => (toDoBy.has(o.id) ? 2 : o.open ? 1 : 0)
    for (const o of ordered) {
      const had = orderOf.get(o.chat)
      if (!had || rank(o) > rank(had)) orderOf.set(o.chat, o)
    }
    const withOrder = chats.map((row) => {
      const o = orderOf.get(row.id)
      return {
        ...row,
        order: o
          ? { id: o.id, number: o.code, step: o.step, toDo: toDoBy.get(o.id) ?? null }
          : null,
      }
    })
    // Con búsqueda, `chats` trae lo hallado en las tres pestañas y `found` cuántos hay en cada una.
    const found = { waiting: 0, sofi: 0, closed: 0 }
    for (const row of chats)
      found[row.closedAt ? "closed" : row.handler === "sofi" ? "sofi" : "waiting"] += 1
    const [status] = await tx.execute<{ connected: boolean }>(
      sql`select public.inbox_has_connection() as connected`,
    )
    // «WhatsApp está desconectado» arriba de la Bandeja, para todo el equipo (decisión 15).
    const [line] = await tx
      .select({ lostAt: storeWhatsapp.lostAt })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    // «Te toca en entregas»: la cifra de Despachos hoy, con la misma regla (`inDispatchToDo`) sobre
    // los pedidos de su tablero de hoy (`todayBoardIdsIn`), no lo cargado en la lista. Sin permiso
    // de repartir no hay cifra (null): la pantalla usa entonces lo que trae cada chat.
    let toDoCount: number | null = null
    let toDoWithoutChat = 0
    let toDoOrderIds: string[] | null = null
    if (can(role, "deliveries")) {
      const onBoard = await todayBoardIdsIn(tx, storeId, today, timeZone)
      const due = [...toDoBy.values()].filter(
        (item) => onBoard.has(item.orderId) && inDispatchToDo({ toDo: item }),
      )
      const withChat = new Set(ordered.map((o) => o.id))
      toDoCount = due.length
      toDoOrderIds = due.map((item) => item.orderId)
      toDoWithoutChat = due.filter((item) => !withChat.has(item.orderId)).length
    }
    return {
      toDoCount,
      toDoWithoutChat,
      toDoOrderIds,
      chats: withOrder,
      found: match ? found : null,
      connected: status?.connected === true,
      whatsappLostAt: line?.lostAt ? line.lostAt.toISOString() : null,
    }
  })
}

export const inboxAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("link_customer"), customerId: z.uuid() }),
  z.object({ action: z.literal("unlink_customer") }),
  z.object({ action: z.literal("take") }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("return") }),
  /** «Ya está resuelto»: se desmarca sin escribirle (lo resolvieron por otro lado). */
  z.object({ action: z.literal("resolve"), messageId: z.uuid() }),
  z.object({
    action: z.literal("reply"),
    id: z.uuid(),
    text: z.string().trim().min(1).max(4000),
    /** El mensaje de la clienta que responde: sale citado y se desmarca (ADR 0247). */
    replyTo: z.uuid().optional(),
    /**
     * «Que Sofi lo sepa para todas»: además de enviar, la pregunta y esta respuesta quedan en «Lo
     * que sabe». Solo con un mensaje que Sofi no supo responder y con permiso de Ajustes.
     */
    teachSofi: z.boolean().optional(),
    template: z
      .object({ name: z.string().regex(/^[a-z0-9_]{1,512}$/), language: z.string().max(16) })
      .optional(),
  }),
])

/**
 * Desmarca lo que esperaba a una persona en un chat: lo anclado a un mensaje, o todo al cerrar el
 * chat. Un reclamo de un pedido queda en la historia del pedido, como al cerrarlo desde su tema.
 */
async function closeMarksIn(
  tx: Db,
  storeId: string,
  chatId: string,
  actorUserId: string,
  input: { messageId?: string; resolution: string },
) {
  const closed = await tx
    .update(conversationTopic)
    .set({
      closedBy: actorUserId,
      closedAt: sql`now()`,
      resolution: input.resolution.slice(0, 300),
    })
    .where(
      and(
        eq(conversationTopic.storeId, storeId),
        eq(conversationTopic.conversationId, chatId),
        isNull(conversationTopic.closedAt),
        input.messageId
          ? sql`${conversationTopic.askedMessageIds}[1] = ${input.messageId}::uuid`
          : undefined,
      ),
    )
    .returning({ reason: conversationTopic.reason, orderId: conversationTopic.orderId })
  for (const topic of closed)
    if (topic.orderId)
      await logEvent(tx, storeId, topic.orderId, actorUserId, "return_case", {
        step: "topic_closed",
        topic: topic.reason,
        resolution: input.resolution.slice(0, 300),
      })
  return closed.length
}

export async function attend(
  db: Db,
  person: Person,
  storeId: string,
  chatId: string,
  action: z.infer<typeof inboxAction>,
  file?: Pick<typeof messageAttachment.$inferInsert, "filename" | "objectKey" | "contentType"> & {
    hash: string
  },
) {
  return inStore(db, person, storeId, "sales.handle", async (tx, role) => {
    if (!z.uuid().safeParse(chatId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    const where = and(
      eq(conversation.storeId, storeId),
      eq(conversation.id, chatId),
      ne(conversation.channel, "test"),
    )
    const [found] = await tx
      .select({ id: conversation.id, canReply, closedAt: conversation.closedAt })
      .from(conversation)
      .where(where)
    if (!found) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    if (action.action === "unlink_customer") {
      const linked = await linkedChatsIn(tx, storeId, chatId)
      for (const id of linked)
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sofi:${id}`}))`)
      const [removed] = await tx
        .delete(conversationCustomerLink)
        .where(
          and(
            eq(conversationCustomerLink.storeId, storeId),
            eq(conversationCustomerLink.conversationId, chatId),
          ),
        )
        .returning()
      if (removed) {
        await tx
          .update(conversation)
          .set({ humanTookOverAt: new Date() })
          .where(and(eq(conversation.storeId, storeId), inArray(conversation.id, linked)))
        await tx.insert(storeEvent).values({
          storeId,
          actorUserId: person.userId,
          action: "conversation.customer_unlinked",
          subject: chatId,
          detail: { customerId: removed.customerId },
        })
      }
      return { ok: true }
    }
    if (action.action === "link_customer") {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sofi:" + chatId}))`)
      const [known] = await tx
        .select({ id: customer.id, root: customer.mergedInto })
        .from(customer)
        .where(and(eq(customer.storeId, storeId), eq(customer.id, action.customerId)))
      if (!known) throw new StoreError(404, "NOT_FOUND", "No encontramos esa clienta en la tienda")
      const records = await conversationRecordsIn(tx, storeId, chatId)
      // El chat ya tiene la ficha que nació con él: decir quién es es decir que esa ficha y la
      // elegida son la misma clienta. Se unen (se puede separar desde su ficha), como en «¿Es la
      // misma clienta?»; nada se pierde ni se borra.
      const [born] = await tx
        .select({ customerId: conversationCustomerLink.customerId })
        .from(conversationCustomerLink)
        .where(
          and(
            eq(conversationCustomerLink.storeId, storeId),
            eq(conversationCustomerLink.conversationId, chatId),
            sql`${conversationCustomerLink.verifiedBy} like 'channel:%'`,
          ),
        )
      if (born && records && !records.mixed && records.root !== (known.root ?? known.id)) {
        await mergeCustomersIn(tx, storeId, person.userId, {
          a: known.root ?? known.id,
          b: records.root,
        })
        await tx.insert(storeEvent).values({
          storeId,
          actorUserId: person.userId,
          action: "conversation.customer_linked",
          subject: chatId,
          detail: { customerId: known.id },
        })
        return { ok: true }
      }
      if (records && (records.mixed || records.root !== (known.root ?? known.id)))
        throw new StoreError(
          409,
          "IDENTITY_CONFLICT",
          "Este chat tiene pedidos o una identificación de otra persona",
        )
      const [created] = await tx
        .insert(conversationCustomerLink)
        .values({
          storeId,
          conversationId: chatId,
          customerId: known.id,
          verifiedBy: person.userId,
        })
        .onConflictDoNothing()
        .returning({ id: conversationCustomerLink.customerId })
      if (created)
        await tx.insert(storeEvent).values({
          storeId,
          actorUserId: person.userId,
          action: "conversation.customer_linked",
          subject: chatId,
          detail: { customerId: created.id },
        })
      return { ok: true }
    }
    if (action.action === "reply" && (!found.canReply || found.closedAt))
      throw new StoreError(
        409,
        "NO_DESTINATION",
        "Este chat conserva el historial. Responde en el chat de la cuenta verificada.",
      )
    // El mismo candado que answer: una respuesta en curso termina antes del relevo.
    const linked = await linkedChatsIn(tx, storeId, chatId)
    for (const id of linked)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sofi:" + id}))`)
    if (action.action === "resolve") {
      const closed = await closeMarksIn(tx, storeId, chatId, person.userId, {
        messageId: action.messageId,
        resolution: "Lo resolvió una persona del equipo sin responder en el chat",
      })
      if (!closed)
        throw new StoreError(409, "TOPIC_CLOSED", "Ese mensaje ya no está marcado. Recarga.")
      return { ok: true }
    }
    const replyTo = action.action === "reply" ? action.replyTo : undefined
    const teach = action.action === "reply" && action.teachSofi === true
    if (teach && !can(role, "settings"))
      throw new StoreError(
        403,
        "FORBIDDEN",
        "Enseñarle a Sofi es de quien configura la tienda: envía la respuesta sin esa casilla",
      )
    if (teach && !replyTo)
      throw new StoreError(409, "NOT_TEACHABLE", "Responde un mensaje para enseñárselo a Sofi")
    let taught: { question: string } | null = null
    if (replyTo) {
      // Se cita un mensaje de la clienta de este mismo chat: el canal lo muestra como respuesta.
      const [quoted] = await tx
        .select({ id: conversationMessage.id, text: conversationMessage.text })
        .from(conversationMessage)
        .where(
          and(
            eq(conversationMessage.storeId, storeId),
            eq(conversationMessage.conversationId, chatId),
            eq(conversationMessage.id, replyTo),
            eq(conversationMessage.author, "customer"),
          ),
        )
      if (!quoted)
        throw new StoreError(404, "NOT_FOUND", "Ese mensaje ya no está en este chat. Recarga.")
      // Con el candado del chat: si otra persona ya lo respondió, no sale una segunda respuesta.
      const [open] = await tx
        .select({
          id: conversationTopic.id,
          reason: conversationTopic.reason,
          orderId: conversationTopic.orderId,
        })
        .from(conversationTopic)
        .where(
          and(
            eq(conversationTopic.storeId, storeId),
            eq(conversationTopic.conversationId, chatId),
            isNull(conversationTopic.closedAt),
            sql`${conversationTopic.askedMessageIds}[1] = ${replyTo}::uuid`,
          ),
        )
      if (!open)
        throw new StoreError(
          409,
          "TOPIC_CLOSED",
          "Ese mensaje ya lo respondió alguien del equipo. Recarga para verlo.",
        )
      if (teach) {
        if (!isTeachableTopic(open))
          throw new StoreError(
            409,
            "NOT_TEACHABLE",
            "Esto no es una pregunta que Sofi no supo: desmarca la casilla",
          )
        taught = { question: questionToTeach(quoted.text, open.reason) }
      }
    }
    if (action.action === "reply") {
      const [saved] = await tx
        .insert(conversationMessage)
        .values({
          id: action.id,
          storeId,
          conversationId: chatId,
          author: "person",
          actorUserId: person.userId,
          text: action.text,
          detail: {
            ...(action.template
              ? { templateName: action.template.name, templateLanguage: action.template.language }
              : file
                ? { fileHash: file.hash }
                : {}),
            ...(replyTo ? { replyTo } : {}),
          },
          delivery: "unsent",
        })
        .onConflictDoNothing()
        .returning({ id: conversationMessage.id })
      if (!saved) {
        const [existing] = await tx
          .select({ id: conversationMessage.id })
          .from(conversationMessage)
          .where(
            and(
              eq(conversationMessage.storeId, storeId),
              eq(conversationMessage.conversationId, chatId),
              eq(conversationMessage.id, action.id),
              eq(conversationMessage.actorUserId, person.userId),
              eq(conversationMessage.text, action.text),
              sql`(${conversationMessage.detail}->>'fileHash') is not distinct from ${file?.hash ?? null}::text`,
            ),
          )
        if (!existing) throw new StoreError(409, "CONFLICT", "No se pudo guardar esta respuesta")
        return { ok: true, duplicate: true }
      }
      if (file)
        await tx.insert(messageAttachment).values({
          storeId,
          messageId: saved.id,
          filename: file.filename,
          objectKey: file.objectKey,
          contentType: file.contentType,
        })
      // Lo que se le enseña a Sofi se guarda con el envío: si falla, no sale ni queda a medias.
      if (taught && action.action === "reply")
        await teachSofiIn(tx, person, storeId, chatId, {
          question: taught.question,
          answer: action.text,
        })
    }
    if (replyTo) {
      // Responder lo marcado es responder ese mensaje: se desmarca y Sofi sigue con lo demás.
      // No toma el chat; para atenderlo todo está «Atender yo».
      await closeMarksIn(tx, storeId, chatId, person.userId, {
        messageId: replyTo,
        resolution: `Respondido en el chat: ${action.action === "reply" ? action.text : ""}`,
      })
      await tx.update(conversation).set({ updatedAt: new Date() }).where(where)
      return { ok: true }
    }
    // Cerrar el chat cierra lo que esperaba en él: un chat cerrado no queda con mensajes marcados.
    if (action.action === "close")
      await closeMarksIn(tx, storeId, chatId, person.userId, { resolution: "Se cerró el chat" })
    const human = action.action === "reply" || action.action === "take"
    if (linked.length > 1 && action.action !== "close") {
      await tx
        .update(conversation)
        .set({
          handler: human ? "person" : "sofi",
          assignedUserId: human ? person.userId : null,
          ...(human ? { humanTookOverAt: new Date() } : {}),
          waitingReason: null,
        })
        .where(
          and(
            eq(conversation.storeId, storeId),
            inArray(conversation.id, linked),
            isNull(conversation.closedAt),
          ),
        )
    }
    await tx
      .update(conversation)
      .set({
        handler: action.action === "return" ? "sofi" : "person",
        assignedUserId: human ? person.userId : null,
        ...(action.action !== "return" ? { humanTookOverAt: new Date() } : {}),
        waitingReason: null,
        closedAt: action.action === "close" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(where)
    return { ok: true }
  })
}
