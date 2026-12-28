import {
  accountCopy,
  conversation,
  conversationMessage,
  type Db,
  socialConnection,
  whatsappSend,
} from "@gestoria/db"
import {
  ConnectionRejectedError,
  inspectOwnAppToken,
  instagramAdapter,
  listMetaAdAccounts,
  listSharedPages,
  messengerAdapter,
  metaFeaturePermissions,
  ProviderRejectedError,
  ProviderThrottledError,
  readFacebookPermissions,
  subscribeAppToPage,
} from "@shared/channels"
import { and, asc, eq, gte, inArray, isNull, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { outboundContext, sendContent, withDeliveryLock } from "./channel-outbox.js"
import { plainMessages } from "./channel-text.js"
import { recordBusinessReply } from "./conversation-history.js"
import { saveChannelMedia } from "./message-attachments.js"
import { metaFeatures } from "./meta-features.js"
import { markSocialLost, probeSocial } from "./meta-lost.js"
import { checkPilotVersion, lockSettings, pilotFor } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import { inStore, StoreError } from "./stores.js"
import {
  conversationFor,
  inReview,
  isDemoStore,
  pasteAllowed,
  SERVICE_WINDOW_MS,
  tokenExpiresError,
  uniqueViolation,
  type WhatsAppDeps,
} from "./whatsapp.js"
import { staleNoticeReason } from "./whatsapp-notices.js"

export const socialChannel = z.enum(["instagram", "messenger"])
type Channel = z.infer<typeof socialChannel>
type Row = typeof socialConnection.$inferSelect
export const socialInput = z.object({
  accessToken: z.string().trim().min(20).max(2000),
  /** Cuál, cuando la clave ve varias páginas. */
  pageId: z.string().regex(/^\d+$/).optional(),
})
const adapters = { instagram: instagramAdapter, messenger: messengerAdapter }
const pageShape = z.object({
  id: z.string().regex(/^\d+$/),
  instagram_business_account: z.object({ id: z.string().regex(/^\d+$/) }).optional(),
})
/**
 * Lo que se guarda cifrado: la página y su clave, o la clave de Instagram Login. Con la app propia,
 * también la del usuario del sistema: la de la página no llega a la cuenta de anuncios.
 */
const storedPage = z.object({
  pageId: z.string(),
  pageAccessToken: z.string(),
  userAccessToken: z.string().optional(),
})
const storedInstagram = z.object({ accessToken: z.string() })
export const socialContext = (storeId: string, channel: Channel) =>
  `${storeId}:meta:${channel}:page`

const graphVersionOf = (deps: WhatsAppDeps) =>
  deps.app?.graphVersion ?? deps.graphVersion ?? "v25.0"

/**
 * Los botones que el servidor puede ofrecer: cada uno con su configuración en Meta y ya aprobado
 * por Meta (`inReview`). Con uno apagado, «Conectar …» abre la guía de la app propia.
 */
export function socialButtons(deps: WhatsAppDeps, storeId: string) {
  const ready = Boolean(deps.secretsKey && deps.apiURL)
  const messenger = ready && Boolean(deps.app) && !inReview(deps, "messenger", storeId)
  return {
    instagram:
      ready &&
      Boolean(deps.instagramApp || (deps.app && deps.instagramConfigId)) &&
      !inReview(deps, "instagram", storeId),
    messenger: messenger && Boolean(deps.pagesConfigId),
    messengerPublish: messenger && Boolean(deps.publishConfigId),
  }
}

export async function socialStatus(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
) {
  const rows = await inStore(db, person, storeId, "settings", (tx) =>
    tx
      .select({ line: socialConnection, connectedByName: accountCopy.name })
      .from(socialConnection)
      .leftJoin(accountCopy, eq(accountCopy.userId, socialConnection.connectedBy))
      .where(eq(socialConnection.storeId, storeId)),
  )
  // Una tienda demo no tiene claves de verdad: no se le pregunta a Meta (nada sale de ella).
  const demo = await isDemoStore(owner, storeId)
  const lines = await Promise.all(
    rows.map(async ({ line, connectedByName }) => {
      const channel = line.channel
      let lost = line.lostAt ? { at: line.lostAt.toISOString(), reason: line.lostReason! } : null
      let verified = false
      if (!lost && demo) verified = true
      else if (!lost && deps.secretsKey)
        try {
          const c = config(line, deps.secretsKey, channel)
          try {
            const account = await adapters[channel].validateConnection(c, deps)
            verified = account.externalId === line.accountId
          } catch (error) {
            // Se cayó solo si Meta lo dice con su código (190, permisos, 368, 492). Un límite de
            // ritmo, otro error (100/803) o que no respondió: sin verificar, pero no caída.
            if (error instanceof ConnectionRejectedError) {
              const reason = await probeSocial(probeOf(line, c, deps), deps.fetch)
              if (reason) {
                await markSocialLost(owner, storeId, channel, reason, line.connectedAt)
                lost = { at: new Date().toISOString(), reason }
              }
            }
          }
        } catch {
          verified = false
        }
      return {
        channel,
        name: line.displayName,
        accountId: line.accountId,
        via: line.via,
        connectedWith: line.connectedWith,
        connectedAt: line.connectedAt.toISOString(),
        connectedByName: connectedByName ?? null,
        verified,
        lost,
        // Lo que la tienda le dejó hacer a gestorIA en Meta: de esto depende publicar y anunciar.
        permissions: (({ connected: _, ...rest }) => rest)(metaFeatures([line])),
      }
    }),
  )
  return { buttons: socialButtons(deps, storeId), lines }
}

/** A dónde preguntar si la línea sigue viva, con su clave. */
function probeOf(row: Row, c: ReturnType<typeof config>, deps: WhatsAppDeps) {
  const graphVersion = graphVersionOf(deps)
  if (row.via === "instagram")
    return {
      host: "instagram" as const,
      graphVersion,
      path: "me?fields=user_id",
      token: c.accessToken,
    }
  return {
    host: "facebook" as const,
    graphVersion,
    // El inicio de sesión unificado no tiene página: se pregunta por la cuenta de Instagram.
    path: row.via === "unified" ? `${row.accountId}?fields=id` : `${c.pageId}?fields=id`,
    token: c.accessToken,
  }
}

/**
 * Las conexiones por una página de Facebook, con sus claves abiertas. Primero la que sirve para
 * anunciar: que no esté caída y que tenga la clave del usuario del sistema.
 */
function pageLines(rows: Row[], key: Buffer) {
  const useful = (line: { row: Row; c: ReturnType<typeof pageConfig> }) =>
    (line.row.lostAt ? 0 : 2) + (line.c.userKey ? 1 : 0)
  return rows
    .filter((row) => row.via === "facebook")
    .map((row) => ({ row, c: pageConfig(row, key) }))
    .sort((a, b) => useful(b) - useful(a))
}

/**
 * Vuelve a leer en Meta qué permisos tiene la clave de cada conexión (y de su cuenta de anuncios,
 * si la tienda la dio) y lo guarda. Si Meta no responde, no se guarda nada: lo que había sigue
 * igual y se dice que no se pudo revisar. `adAccountId`: undefined no la cambia; null la quita.
 * Solo las conexiones por una página de Facebook: Instagram Login no publica ni anuncia aquí.
 */
export async function refreshMetaPermissions(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
  adAccountId?: string | null,
) {
  const rows = (
    await inStore(db, person, storeId, "settings", (tx) =>
      tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
    )
  ).filter((row) => row.via === "facebook")
  const meta = (await pilotFor(owner, storeId, deps)) ?? deps
  if (!meta.app || !deps.secretsKey || rows.length === 0)
    throw new StoreError(409, "META_SETUP", "Conecta primero Instagram o Messenger")
  const key = deps.secretsKey
  let account =
    adAccountId === undefined ? (rows.find((r) => r.adAccountId)?.adAccountId ?? null) : adAccountId
  try {
    const lines = pageLines(rows, key)
    if (adAccountId) {
      const listed = await listMetaAdAccounts({
        fetch: deps.fetch,
        token: lines[0]!.c.adsAccessToken,
      })
      if (!listed.some((a) => a.id === adAccountId && a.canAdvertise))
        throw new StoreError(
          400,
          "AD_ACCOUNT",
          "Esa cuenta de anuncios no está disponible con tu conexión de Meta",
        )
      account = adAccountId
    }
    const withUserKey = lines.some((line) => line.c.userKey)
    const checked = await Promise.all(
      lines.map(async ({ row, c }) => {
        // La clave de la app con la que se conectó: la de gestorIA (botón) o la propia.
        const app = row.connectedWith === "button" ? deps.app : meta.app
        const result = await readFacebookPermissions(
          { fetch: deps.fetch, token: `${app!.appId}|${app!.appSecret}` },
          c.adsAccessToken,
          {
            pageId: c.pageId,
            ...(row.channel === "instagram" && { instagramId: row.accountId }),
            ...(account && { adAccountId: account }),
          },
        )
        // Si una conexión tiene la clave del usuario, se anuncia con ella: la de una página no llega.
        const granted =
          withUserKey && !c.userKey
            ? result.granted.filter((scope) => !scope.startsWith("ads_"))
            : result.granted
        return { row, granted }
      }),
    )
    await inStore(db, person, storeId, "settings", async (tx) => {
      for (const { row, granted } of checked)
        await tx
          .update(socialConnection)
          .set({ scopes: granted, adAccountId: account })
          .where(
            and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, row.channel)),
          )
    })
  } catch (error) {
    if (error instanceof StoreError) throw error
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "No se pudieron revisar los permisos en Meta. Prueba de nuevo en un momento.",
    )
  }
  const fresh = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  return { permissions: metaFeatures(fresh) }
}

/** Las cuentas de anuncios que deja ver la conexión por Facebook de la tienda. */
export async function listAdAccounts(db: Db, person: Person, storeId: string, deps: WhatsAppDeps) {
  const rows = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  if (!deps.secretsKey || !rows.some((row) => row.via === "facebook" && !row.lostAt))
    throw new StoreError(409, "META_SETUP", "Conecta primero Messenger o Instagram con tu página")
  try {
    const listed = await listMetaAdAccounts({
      fetch: deps.fetch,
      token: pageLines(rows, deps.secretsKey)[0]!.c.adsAccessToken,
    })
    return listed.map((a) => ({
      id: a.id,
      name: a.name,
      currency: a.currency ?? null,
      canAdvertise: a.canAdvertise,
    }))
  } catch {
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "No se pudieron leer tus cuentas de anuncios en Meta. Prueba de nuevo; si sigue igual, revisa que tu conexión tenga ads_management y ads_read.",
    )
  }
}

export async function disconnectSocial(db: Db, person: Person, storeId: string, channel: Channel) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    await tx
      .delete(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, channel)))
  })
}

/** Los que la guía pide marcar para los mensajes. `pages_messaging` va también en Instagram: sin él
 * Meta no deja suscribir la página al campo `messages`.
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages */
const PAGE_PERMISSIONS = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
  ...metaFeaturePermissions.pageMessages,
]
const MESSAGE_PERMISSIONS: Record<Channel, string[]> = {
  messenger: PAGE_PERMISSIONS,
  instagram: [...PAGE_PERMISSIONS, ...metaFeaturePermissions.instagramMessages],
}

/** Cuáles de esas cuentas ya están conectadas en otra tienda. */
async function takenElsewhere(owner: Db, storeId: string, channel: Channel, accountIds: string[]) {
  const others = await owner
    .select({ accountId: socialConnection.accountId })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.channel, channel),
        ne(socialConnection.storeId, storeId),
        inArray(socialConnection.accountId, accountIds),
      ),
    )
  return new Set(others.map((other) => other.accountId))
}
const takenError = () =>
  new StoreError(409, "TAKEN", "Esa página ya está conectada en otra tienda.")

/**
 * La página que se conecta con la clave pegada. La de una página es ella misma. La de un usuario del
 * sistema (la que pide la guía) ve las que le asignaron, cada una con su clave: `/me` no es la página.
 * https://developers.facebook.com/docs/marketing-api/businessmanager/systemuser/api-calls
 * Si hay varias y no dijo cuál, devuelve la lista para elegir, sin sus claves.
 */
async function pageOfKey(
  app: NonNullable<WhatsAppDeps["app"]>,
  owner: Db,
  storeId: string,
  channel: Channel,
  token: Awaited<ReturnType<typeof inspectOwnAppToken>>,
  input: z.infer<typeof socialInput>,
  deps: WhatsAppDeps,
) {
  const noInstagram = () =>
    new StoreError(
      400,
      "NO_INSTAGRAM",
      "La página no tiene una cuenta profesional de Instagram vinculada",
    )
  if (token.type !== "SYSTEM_USER" && token.type !== "USER") {
    const me = await deps.fetch(
      `https://graph.facebook.com/${app.graphVersion}/me?fields=id,instagram_business_account`,
      {
        headers: { Authorization: "Bearer " + input.accessToken },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      },
    )
    if (!me.ok) throw new Error()
    const page = pageShape.parse(await me.json())
    const accountId = channel === "messenger" ? page.id : page.instagram_business_account?.id
    if (!accountId) throw noInstagram()
    return { accountId, credentials: { pageId: page.id, pageAccessToken: input.accessToken } }
  }
  const missing = MESSAGE_PERMISSIONS[channel].filter((p) => !token.scopes.includes(p))
  if (missing.length > 0)
    throw new StoreError(
      400,
      "MISSING_PERMISSION",
      `Falta marcar ${missing.join(", ")} al generar tu clave. Genera otra en Meta.`,
    )
  const all = await listSharedPages(app, input.accessToken, deps)
  if (all.length === 0)
    throw new StoreError(
      400,
      "NO_PAGES",
      "Tu clave no ve ninguna página. En Meta, asigna tu página al usuario del sistema y genera otra clave.",
    )
  const pages = all.flatMap((page) => {
    const accountId = channel === "messenger" ? page.id : page.instagram?.id
    return accountId ? [{ ...page, accountId }] : []
  })
  if (pages.length === 0) throw noInstagram()
  const page = input.pageId
    ? pages.find((p) => p.id === input.pageId)
    : pages.length === 1
      ? pages[0]
      : null
  if (page === undefined)
    throw new StoreError(404, "NOT_FOUND", "Esa página no está entre las que ve tu clave.")
  if (page === null) {
    const taken = await takenElsewhere(
      owner,
      storeId,
      channel,
      pages.map((p) => p.accountId),
    )
    return {
      pages: pages.map((p) => ({
        id: p.id,
        name: p.name,
        takenByOtherStore: taken.has(p.accountId),
      })),
    }
  }
  return {
    accountId: page.accountId,
    credentials: {
      pageId: page.id,
      pageAccessToken: page.accessToken,
      userAccessToken: input.accessToken,
    },
  }
}

/**
 * Conectar con las claves de la app propia de la tienda (verificada). La tienda demo (y un
 * servidor sin los botones) sigue como antes. Una clave que vence no se acepta: se cortaría sola.
 */
export async function connectSocial(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  channel: Channel,
  input: z.infer<typeof socialInput>,
  deps: WhatsAppDeps,
) {
  await inStore(db, person, storeId, "settings", async () => {})
  const pilot = await pilotFor(owner, storeId, deps)
  const usesPilot = Boolean(pilot?.verifiedAt)
  const app = usesPilot
    ? pilot!.app
    : !pilot && (await pasteAllowed(owner, storeId, deps))
      ? deps.app
      : null
  if (!app || !deps.secretsKey)
    throw new StoreError(
      409,
      "META_SETUP",
      "Verifica primero tu app de Meta y su dirección de avisos",
    )
  const key = deps.secretsKey
  let token: Awaited<ReturnType<typeof inspectOwnAppToken>>
  try {
    token = await inspectOwnAppToken(app, input.accessToken, app.appSecret, deps)
  } catch {
    throw new StoreError(
      400,
      "META_CONNECT",
      "No se pudo verificar la cuenta y su suscripción en Meta. Revisa la aplicación y la clave.",
    )
  }
  if (token.expiresAt) throw tokenExpiresError(token.expiresAt)
  try {
    if (token.appId !== app.appId) throw new Error()
    const found = await pageOfKey(app, owner, storeId, channel, token, input, deps)
    if ("pages" in found) return { connected: false as const, pages: found.pages }
    const { accountId, credentials } = found
    // Antes de tocar la página en Meta: la de otra tienda no se suscribe.
    if ((await takenElsewhere(owner, storeId, channel, [accountId])).size > 0) throw takenError()
    const account = await adapters[channel].validateConnection(
      { ...credentials, instagramId: accountId },
      deps,
    )
    if (account.externalId !== accountId) throw new Error()
    await subscribeAppToPage(app, credentials.pageId, credentials.pageAccessToken, deps)
    // Los permisos que la tienda dio con esa clave: de ellos depende publicar y anunciar. Si Meta
    // no los dice, quedan en blanco (apagado): nunca se suponen.
    const [previous] = await owner
      .select({ adAccountId: socialConnection.adAccountId })
      .from(socialConnection)
      .where(eq(socialConnection.storeId, storeId))
    const granted = await readFacebookPermissions(
      { fetch: deps.fetch, token: `${app.appId}|${app.appSecret}` },
      input.accessToken,
      {
        pageId: credentials.pageId,
        ...(channel === "instagram" && { instagramId: accountId }),
        ...(previous?.adAccountId && { adAccountId: previous.adAccountId }),
      },
    )
      .then((result) => result.granted)
      .catch(() => [] as string[])
    await inStore(db, person, storeId, "settings", async (tx) => {
      await checkPilotVersion(tx, storeId, pilot?.version)
      await saveLine(tx, storeId, channel, {
        accountId,
        appId: app.appId,
        displayName: account.displayName,
        connectedBy: person.userId,
        scopes: granted,
        accessTokenEnc: sealSecret(
          key,
          socialContext(storeId, channel),
          JSON.stringify(credentials),
        ),
        via: "facebook",
        connectedWith: "own_app",
        tokenExpiresAt: null,
      })
    })
  } catch (error) {
    if (error instanceof StoreError) throw error
    if (uniqueViolation(error, "social_connection_account_key")) throw takenError()
    throw new StoreError(
      400,
      "META_CONNECT",
      "No se pudo verificar la cuenta y su suscripción en Meta. Revisa la aplicación y la clave.",
    )
  }
  return { connected: true as const }
}

/**
 * Guarda (o reemplaza) la línea de la tienda en ese canal, como recién conectada: volver a
 * conectar limpia «Se cayó». Una cuenta de otra tienda la frena la base (`social_connection_account_key`).
 */
export async function saveLine(
  tx: Db,
  storeId: string,
  channel: Channel,
  line: Pick<
    Row,
    | "accountId"
    | "appId"
    | "displayName"
    | "connectedBy"
    | "scopes"
    | "accessTokenEnc"
    | "via"
    | "connectedWith"
    | "tokenExpiresAt"
  >,
) {
  const fields = { ...line, connectedAt: new Date(), lostAt: null, lostReason: null }
  await tx
    .insert(socialConnection)
    .values({ storeId, channel, ...fields })
    .onConflictDoUpdate({
      target: [socialConnection.storeId, socialConnection.channel],
      set: fields,
    })
}

/** La página y su clave, para lo que se hace con la página (publicar, anunciar, permisos). */
export function socialConfig(row: Row, key: Buffer, _channel: Channel) {
  return pageConfig(row, key)
}

function pageConfig(row: Row, key: Buffer) {
  if (row.via !== "facebook")
    throw new Error(
      "Instagram sin página (Instagram Login o inicio de sesión unificado) no tiene página de Facebook",
    )
  const c = config(row, key, row.channel)
  return {
    pageId: c.pageId!,
    pageAccessToken: c.accessToken,
    /** La que lee los permisos y anuncia: la del usuario del sistema o, sin ella, la de la página. */
    adsAccessToken: c.userAccessToken ?? c.accessToken,
    userKey: Boolean(c.userAccessToken),
    instagramId: row.accountId,
    appId: row.appId,
  }
}

/**
 * Lo que necesita el adaptador común: por la página (`pageId` y `pageAccessToken`) o, sin página,
 * la clave de Instagram (`accessToken`): la de Instagram Login o, con `via: "unified"`, la de la
 * integración del inicio de sesión unificado.
 */
function config(row: Row, key: Buffer, channel: Channel) {
  const raw: unknown = JSON.parse(
    openSecret(key, socialContext(row.storeId, channel), row.accessTokenEnc),
  )
  if (channel === "instagram" && (row.via === "instagram" || row.via === "unified")) {
    const { accessToken } = storedInstagram.parse(raw)
    return {
      instagramId: row.accountId,
      accessToken,
      appId: row.appId,
      pageId: null as string | null,
      userAccessToken: undefined,
      ...(row.via === "unified" && { via: "unified" as const }),
    }
  }
  const page = storedPage.parse(raw)
  return {
    ...page,
    instagramId: row.accountId,
    accessToken: page.pageAccessToken,
    appId: row.appId,
  }
}

/**
 * Los avisos de Messenger e Instagram. En la dirección de la app de gestorIA llegan firmados con
 * su clave (Messenger y el Instagram por la página) o con la de la app de Instagram (Instagram
 * Login, donde `entry.id` es el `user_id` de la cuenta). En la de la app propia, con la suya.
 */
export async function receiveSocial(
  db: Db,
  deps: WhatsAppDeps,
  rawBody: string,
  headers: Record<string, string>,
) {
  const pending: { storeId: string; conversationId: string; saveMedia?: () => Promise<void> }[] = []
  const candidates = [
    deps.app,
    ...(deps.storeId || !deps.instagramApp ? [] : [deps.instagramApp]),
  ].filter((a): a is { appId: string; appSecret: string } => Boolean(a))
  const signedBy = deps.secretsKey
    ? candidates.find((candidate) =>
        messengerAdapter.verifyWebhook({
          headers,
          rawBody,
          config: { appSecret: candidate.appSecret },
          webhookSecret: "",
        }),
      )
    : undefined
  if (!signedBy || !deps.secretsKey) return { verified: false, handled: false, pending }
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { verified: true, handled: false, pending }
  }
  const envelope = z
    .object({
      object: z.string(),
      entry: z.array(z.object({ id: z.string() }).passthrough()).max(1000),
    })
    .safeParse(body)
  if (!envelope.success) return { verified: true, handled: false, pending }
  const channel =
    envelope.data.object === "page"
      ? "messenger"
      : envelope.data.object === "instagram"
        ? "instagram"
        : null
  if (!channel) return { verified: true, handled: false, pending }
  for (const entry of envelope.data.entry) {
    const [row] = await db
      .select()
      .from(socialConnection)
      .where(
        and(
          eq(socialConnection.accountId, entry.id),
          eq(socialConnection.channel, channel),
          eq(socialConnection.appId, signedBy.appId),
        ),
      )
    if (!row) continue
    // Con la app propia llegan a su dirección; lo del botón (y lo de antes sin app propia), aquí.
    if (deps.storeId) {
      if (row.storeId !== deps.storeId || row.connectedWith !== "own_app") continue
    } else if (row.connectedWith !== "button" && (await pilotFor(db, row.storeId, deps))) continue
    const parsed = await adapters[channel].parseWebhook({
      headers,
      rawBody: JSON.stringify({ object: envelope.data.object, entry: [entry] }),
      config: config(row, deps.secretsKey, channel),
    })
    for (const m of parsed.messages) {
      if (m.history) continue
      const content = m.content
      const text =
        content.type === "text"
          ? content.text
          : content.type === "media"
            ? content.caption || "(Adjunto)"
            : null
      if (!text) continue
      if (m.fromBusinessApp) {
        const id = await conversationFor(
          db,
          row.storeId,
          channel,
          row.accountId,
          m.externalThreadId,
          m.senderDisplayName,
        )
        await recordBusinessReply(db, row.storeId, id, m.externalMessageId, text, channel)
        continue
      }
      await db.transaction(async (tx) => {
        const id = await conversationFor(
          tx as unknown as Db,
          row.storeId,
          channel,
          row.accountId,
          m.externalThreadId,
          m.senderDisplayName,
        )
        const [saved] = await tx
          .insert(conversationMessage)
          .values({
            storeId: row.storeId,
            conversationId: id,
            author: "customer",
            text: text.slice(0, 4000),
            externalId: m.externalMessageId,
            detail: {
              inboundReview: content.type === "media" ? "attachment" : "message",
              ...(content.type === "media" && content.mimeType.startsWith("image/")
                ? { photo: true }
                : {}),
            },
            actorUserId: "channel:" + channel,
          })
          .onConflictDoNothing()
          .returning({ id: conversationMessage.id })
        if (!saved) return
        await tx
          .update(conversation)
          .set({
            lastCustomerAt: sql`greatest(${conversation.lastCustomerAt},least(${m.sentAt}::timestamptz,now()))`,
            closedAt: null,
            handler: sql`case when ${conversation.closedAt} is null then ${conversation.handler} else 'sofi' end`,
            updatedAt: new Date(),
          })
          .where(eq(conversation.id, id))
        const fetchMedia = adapters[channel].fetchMedia
        const files = deps.attachments
        const saveMedia =
          content.type === "media" && files && fetchMedia
            ? async () => {
                const media = await fetchMedia(
                  config(row, deps.secretsKey!, channel),
                  content.mediaExternalId,
                  { fetch: deps.fetch, media: { maxBytes: 8 * 1024 * 1024, timeoutMs: 15000 } },
                )
                await saveChannelMedia(db, files, row.storeId, id, saved.id, media)
              }
            : undefined
        pending.push({ storeId: row.storeId, conversationId: id, saveMedia })
      })
    }
    for (const status of parsed.statuses)
      if (status.status === "delivered" || status.status === "read") {
        await db
          .update(whatsappSend)
          .set({ state: status.status, updatedAt: new Date() })
          .where(
            and(
              eq(whatsappSend.storeId, row.storeId),
              eq(whatsappSend.externalId, status.externalMessageId),
              inArray(
                whatsappSend.state,
                status.status === "read" ? ["sent", "delivered"] : ["sent"],
              ),
            ),
          )
      }
  }
  return { verified: true, handled: true, pending }
}

/**
 * Envía por Instagram y Messenger lo que espera. Con la línea caída no sale nada (queda esperando
 * a que se vuelva a conectar). Si Meta frena por ritmo, no salió: se suelta y sale en la vuelta
 * siguiente. Si Meta lo rechaza, se mira por qué: si la conexión se cayó, se anota.
 */
export async function sendSocial(db: Db, deps: WhatsAppDeps) {
  const key = deps.secretsKey
  if (!key) return
  const pending = await db
    .select({
      line: socialConnection,
      chatId: conversation.id,
      id: conversationMessage.id,
      text: conversationMessage.text,
      detail: conversationMessage.detail,
      thread: conversation.externalThreadId,
      last: conversation.lastCustomerAt,
    })
    .from(conversationMessage)
    .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
    .innerJoin(
      socialConnection,
      and(
        eq(socialConnection.storeId, conversation.storeId),
        eq(socialConnection.channel, conversation.channel),
        eq(socialConnection.accountId, conversation.channelAccountId),
      ),
    )
    .leftJoin(whatsappSend, eq(whatsappSend.messageId, conversationMessage.id))
    .where(
      and(
        isNull(whatsappSend.messageId),
        isNull(socialConnection.lostAt),
        eq(conversationMessage.delivery, "unsent"),
        gte(conversationMessage.createdAt, socialConnection.connectedAt),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
    .limit(50)
  for (const m of pending) {
    await withDeliveryLock(deps.chatLocks ?? db, m.line.storeId, m.chatId, async () => {
      const channel = socialChannel.parse(m.line.channel)
      const [claim] = await db
        .insert(whatsappSend)
        .values({ storeId: m.line.storeId, messageId: m.id, state: "sending" })
        .onConflictDoNothing()
        .returning({ id: whatsappSend.messageId })
      if (!claim) return
      const where = eq(whatsappSend.messageId, m.id)
      const current = await outboundContext(db, m.line.storeId, m.id)
      if (!current || current.blocked) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: current?.blocked ?? "Ya no está el chat" })
          .where(where)
        return
      }
      // Un aviso del pedido sale solo si sigue valiendo con el pedido de ahora.
      const notice = m.detail.orderNotice
      const stale =
        typeof notice === "string" && typeof m.detail.orderId === "string"
          ? await staleNoticeReason(db, m.line.storeId, m.detail.orderId, notice)
          : null
      if (stale) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: `Ya no correspondía: ${stale}.` })
          .where(where)
        return
      }
      if (
        !current.lastCustomerAt ||
        Date.now() - current.lastCustomerAt.getTime() >= SERVICE_WINDOW_MS ||
        !m.thread
      ) {
        await db.update(whatsappSend).set({ state: "out_of_window" }).where(where)
        return
      }
      const [active] = await db
        .select()
        .from(socialConnection)
        .where(
          and(
            eq(socialConnection.storeId, m.line.storeId),
            eq(socialConnection.channel, channel),
            eq(socialConnection.connectedAt, m.line.connectedAt),
            eq(socialConnection.accountId, m.line.accountId),
            eq(socialConnection.appId, m.line.appId),
            isNull(socialConnection.lostAt),
          ),
        )
      if (!active) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: "Cambió la conexión del canal" })
          .where(where)
        return
      }
      let c: ReturnType<typeof config>
      try {
        c = config(active, key, channel)
      } catch {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: "No se pudo abrir la conexión del canal" })
          .where(where)
        return
      }
      try {
        // Instagram y Messenger no tienen formato: el texto va limpio y, si no entra, en partes
        // seguidas. Con un archivo, el texto no se manda (como antes).
        const parts = current.file ? [m.text] : plainMessages(m.text, channel)
        // Lo que responde a un mensaje de la clienta sale citándolo (`reply_to`), como en
        // WhatsApp; si el texto va en partes, cita la primera.
        const quotedId = typeof m.detail.replyTo === "string" ? m.detail.replyTo : null
        const [quoted] = quotedId
          ? await db
              .select({ externalId: conversationMessage.externalId })
              .from(conversationMessage)
              .where(
                and(
                  eq(conversationMessage.storeId, m.line.storeId),
                  eq(conversationMessage.id, quotedId),
                ),
              )
          : []
        let sent: { externalId: string } | null = null
        try {
          for (const text of parts.length ? parts : [m.text])
            sent = await sendContent(
              adapters[channel],
              c,
              {
                to: m.thread,
                kind: { type: "text", text },
                ...(!sent && quoted?.externalId ? { replyToExternalId: quoted.externalId } : {}),
              },
              current.file,
              deps.attachments,
              deps,
            )
        } catch (error) {
          // Si ya salió una parte, no se sabe qué vio la clienta: no se reintenta como si nada.
          if (sent) throw new Error("Se mandó solo una parte del mensaje", { cause: error })
          throw error
        }
        await db
          .update(whatsappSend)
          .set({ state: "sent", externalId: sent?.externalId })
          .where(where)
      } catch (error) {
        if (error instanceof ProviderThrottledError) {
          // No salió: se suelta para la vuelta siguiente (no es ambiguo ni un rechazo).
          await db.delete(whatsappSend).where(and(where, eq(whatsappSend.state, "sending")))
          return
        }
        await db
          .update(whatsappSend)
          .set({ state: error instanceof ProviderRejectedError ? "rejected" : "in_doubt" })
          .where(where)
        if (error instanceof ProviderRejectedError) {
          const reason = await probeSocial(probeOf(active, c, deps), deps.fetch)
          if (reason) await markSocialLost(db, active.storeId, channel, reason, active.connectedAt)
        }
      }
    })
  }
}

export async function afterSocial(
  db: Db,
  deps: WhatsAppDeps,
  sofi: SofiDeps,
  pending: { storeId: string; conversationId: string; saveMedia?: () => Promise<void> }[],
) {
  for (const item of pending)
    await item
      .saveMedia?.()
      .catch(() => console.warn("gestoria-api: no se pudo guardar el adjunto del canal"))
  for (const { storeId, conversationId } of pending) await answer(sofi, storeId, conversationId)
  await sendSocial(db, deps)
}
