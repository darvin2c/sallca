import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, actionSheet, choose, STORE_ID, WEB, type Who } from "./environment"

/**
 * Los cambios y devoluciones con la política de la tienda, en el cajón «pedido + lo que toca»
 * (lienzo de Pedidos, tableros 10 y 11), en un navegador contra su servidor y su base de verdad:
 * - Andrea recibió la sandalia 38 y le quedó chica. En el ⋯ del pedido entregado, «Pedir un cambio
 *   o devolución» por la 39, que lo trae a la tienda: la vista previa dice que está dentro de la
 *   política y «Pedir el cambio» pasa a «Aprobar el cambio», con «Que Sofi le avise» marcada y su
 *   texto a la vista; aprobado, el cajón sigue abierto con «Lo que sigue». Después «Ya llegó» y
 *   «Revisar» con «Dañado» y su motivo: no vuelve al stock (el kardex lo anota y lo saca en el
 *   mismo paso).
 * - Daniela devuelve la suya y prefiere su dinero por el mismo medio: ya revisada, «Ya lo devolví»
 *   la cierra, el cajón dice lo devuelto y el dinero queda en el pedido de la devolución.
 * - Un reclamo que dejó Sofi está en «Te toca» de Inicio: abre el cajón con el pedido y «Cerrar el
 *   reclamo» lo cierra con lo que se resolvió, escrito; el cajón dice «Cerrado por…». Uno sin
 *   pedido abre el cajón solo con el reclamo.
 * Cada pantalla en escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP4H8bwHwAE/wJ/l6pZhwAAAABJRU5ErkJggg==",
  "base64",
)

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

async function noSideScroll(page: Page) {
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
  )
  expect(fits, "la página no se desborda a lo ancho").toBe(true)
}

/** Quién entra con la cuenta de mentira. */
async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

/** Un pedido a la API, con la sesión de quien entró. */
async function send(method: string, path: string, body?: unknown, form?: FormData) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  return fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(form || body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(form ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}

/** Lo que la tienda ya tiene armado y lo que se comprueba después, por la API. */
async function call(method: string, path: string, body?: unknown, form?: FormData) {
  const response = await send(method, path, body, form)
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

/** Un reclamo como lo anota Sofi (`POST /__reclamo` del entorno): no hay pantalla que lo cree. */
async function complaint(body: {
  orderId: string | null
  customerName: string
  reason: string
  said: string
}): Promise<string> {
  const response = await fetch(`${ACCOUNT}/__reclamo`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(response.ok).toBe(true)
  return ((await response.json()) as { id: string }).id
}

test.describe.configure({ mode: "serial" })
test.use({ locale: "es-PE", timezoneId: "America/Lima" })

const setup = { yape: "", reparto: "", tienda: "", t38: "", t39: "" }
/** Los pedidos de los cambios de este recorrido que todavía se pueden anular: se anulan al final. */
const made: string[] = []

test.beforeAll(async () => {
  await as("rosa")
  setup.yape = (
    await call("POST", "/payment-methods", {
      name: "Yape de vueltas",
      typeCode: "68",
      collection: "proof",
    })
  ).method.id
  setup.reparto = (
    await call("POST", "/delivery-methods", {
      name: "Reparto de vueltas",
      type: "DeliveryModeOwnFleet",
      cost: "by_zone",
      zones: [{ name: "San Isidro", priceCents: 1000 }],
    })
  ).method.id
  // Lo que vuelve y lo trae ella: el pedido del cambio se recoge en la tienda.
  setup.tienda = (
    await call("POST", "/delivery-methods", {
      name: "Recojo de vueltas en la tienda",
      type: "OnSitePickup",
      cost: "free",
    })
  ).method.id
  const product = (
    await call("POST", "/products", {
      name: "Sandalia de vuelta",
      listPriceCents: 12900,
      options: [{ name: "Talla", values: ["38", "39"] }],
    })
  ).product.id as string
  const variants = (await call("GET", `/products/${product}`)).product.variants as Json[]
  setup.t38 = variants.find((v) => v.optionValues[0] === "38")?.id
  setup.t39 = variants.find((v) => v.optionValues[0] === "39")?.id
  for (const variant of [setup.t38, setup.t39])
    await call("POST", `/variants/${variant}/movements`, { kind: "entry", quantity: 4 })
  // La política que le proponemos, ya en uso (sin «Usar esta política» nada entra en ella), con
  // La devolución con «ella elige» (Daniela pide su dinero) y lo que traen a la tienda: la propuesta
  // depende de cómo entrega la tienda, y en la base compartida eso cambia con los otros recorridos.
  const screen = await call("GET", "/return-policy")
  await call("PUT", "/return-policy", {
    policy: {
      ...screen.policy,
      returns: true,
      returnMoney: "choice",
      atStore: true,
      byCourier: true,
    },
    adopt: true,
  })
})

test.afterAll(async () => {
  await as("rosa")
  // Lo entregado y lo que ya tiene dinero devuelto no se anula: queda, con otros nombres que los
  // que miran los demás recorridos.
  for (const id of made) await send("POST", `/orders/${id}/cancel`, { reason: "Fin del recorrido" })
  // Sus medios y sus formas de entrega se apagan: los demás recorridos arman los suyos.
  await call("PATCH", `/payment-methods/${setup.yape}`, { isActive: false })
  for (const id of [setup.reparto, setup.tienda])
    await call("PATCH", `/delivery-methods/${id}`, { isActive: false })
})

/**
 * Un pedido entregado de la 38, pagado con Yape y confirmado: S/ 129 + envío S/ 10. Cada clienta
 * con su teléfono: el mismo en dos fichas le pediría a Clientes «¿Es la misma clienta?», y los
 * recorridos comparten la tienda.
 */
async function delivered(customerName: string, customerPhone: string): Promise<Json> {
  const order = (
    await call("POST", "/orders", {
      customerName,
      customerPhone,
      channel: "whatsapp",
      address: "Av. Rivera Navarrete 501, San Isidro",
      lines: [{ variantId: setup.t38, quantity: 1 }],
      deliveryMethodId: setup.reparto,
      zone: "San Isidro",
      paymentMethodId: setup.yape,
    })
  ).order as Json
  const form = new FormData()
  form.set("amountCents", String(order.totalCents))
  form.set("captura", new File([PNG, crypto.randomUUID()], "captura.png", { type: "image/png" }))
  const sent = (await call("POST", `/orders/${order.id}/receipt`, undefined, form)).order as Json
  const payment = (sent.payments as Json[]).find((p) => p.status === "to_confirm")
  await call("POST", `/orders/${order.id}/payments/${payment?.id}/review`, {
    decision: "confirm",
  })
  await call("POST", `/orders/${order.id}/delivered`, {})
  return order
}

/** El caso del pedido entregado, como lo dice el servidor. */
async function caseOf(orderId: string): Promise<Json> {
  const [first] = (await call("GET", `/orders/${orderId}`)).order.cases as Json[]
  expect(first, "el pedido tiene su cambio o devolución").toBeTruthy()
  return (await call("GET", `/returns/${first?.id}`)).case as Json
}

test("Andrea pide un cambio en el cajón, se aprueba, llega a la tienda y se revisa: dañado no vuelve", async ({
  page,
}) => {
  await as("lucia")
  const order = await delivered("Andrea Vuelta", "+51 987 330 221")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/orders/${order.id}`)
  await expect(
    page.getByRole("heading", { name: `Pedido ${order.number} · Andrea Vuelta`, level: 1 }),
  ).toBeVisible()

  // Entregado no se corrige: en el ⋯, «Pedir un cambio o devolución», en el cajón.
  await page.getByRole("button", { name: "Más opciones", exact: true }).click()
  await page.getByRole("menuitem", { name: "Pedir un cambio o una devolución" }).click()
  // La acción va en su propio cajón, encima del pedido.
  const drawer = page.getByRole("dialog", { name: `Pedido ${order.number}` })
  const ask = actionSheet(page, "Pedir un cambio o una devolución")
  await expect(ask.getByRole("heading", { name: "Pedir un cambio o una devolución" })).toBeVisible()
  // Lo único que llevó ya va marcado; falta por qué, lo que se lleva y cómo vuelve.
  await expect(ask.getByRole("checkbox", { name: /Sandalia de vuelta 38/ })).toBeChecked()
  // Dos caminos, con lo que pasa en cada uno: se lleva otro o recupera lo que pagó.
  await expect(ask.getByRole("radio", { name: "Cambio: se lleva otro" })).toBeVisible()
  await expect(ask.getByRole("radio", { name: "Devolución: recupera lo que pagó" })).toBeVisible()
  await ask.getByRole("radio", { name: "Le queda chica" }).click()
  await choose(ask.getByLabel("Se lleva", { exact: true }), /^Sandalia de vuelta · 39 —/)
  await ask.getByRole("radio", { name: "Lo trae a la tienda" }).click()
  // La vista previa con la política, sin guardar nada.
  const preview = ask.getByRole("region", { name: "Cómo queda con tu política" })
  await expect(preview.getByText("Dentro de tu política", { exact: true })).toBeVisible()
  await expect(preview.getByText(/^Cambio de Andrea:/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-pedir-escritorio")
  await ask.getByRole("button", { name: "Pedir el cambio" }).click()

  // Queda por aprobar, y el cajón de la acción pasa a «Aprobar el cambio» con el aviso a la vista
  // (el bloque del cambio queda detrás, en el pedido: lo dice su servidor).
  const approve = actionSheet(page, "Aprobar el cambio")
  await expect(approve.getByRole("heading", { name: "Aprobar el cambio" })).toBeVisible()
  expect((await caseOf(order.id)).stage).toBe("Cambio por aprobar")
  // Lo que vuelve y lo que sale, grandes.
  await expect(approve.locator("figure")).toHaveCount(2)
  await expect(approve.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await expect(approve.locator("p", { hasText: "Lo que dirá el aviso" })).toBeVisible()
  await expect(approve.getByRole("button", { name: /Según tu política/ })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-aprobar-escritorio")
  await page.setViewportSize(PHONE)
  await expect(
    approve.getByRole("button", { name: "Aprobar el cambio", exact: true }),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-aprobar-telefono")
  await page.setViewportSize(DESKTOP)
  await approve.getByRole("button", { name: "Aprobar el cambio", exact: true }).click()
  await expect(page.getByText("Cambio aprobado. Sigue solo.")).toBeVisible()
  // El cajón sigue abierto con lo que sigue: quién lo mueve, el aviso que quedó y las fotos.
  const next = approve.getByRole("region", { name: "Lo que sigue" })
  await expect(next).toBeVisible()
  await expect(next.getByText(/sin enviar/i)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-aprobado-escritorio")
  // Escape cierra la acción y el pedido: se vuelve a la página.
  await page.keyboard.press("Escape")
  await expect(approve).toHaveCount(0)
  if (await drawer.isVisible()) await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  const approved = await caseOf(order.id)
  expect(approved.state).toBe("approved")
  if (approved.exchange?.id) made.push(approved.exchange.id)

  // Lo trae a la tienda: quien lo recibe toca «Ya llegó». Todavía no entra al stock.
  const main = page.getByRole("main")
  await main.getByRole("button", { name: "Ya llegó" }).click()
  const arrived = actionSheet(page, "Andrea lo trajo a la tienda")
  await expect(arrived.getByRole("heading", { name: "Andrea lo trajo a la tienda" })).toBeVisible()
  await arrived
    .getByLabel("Cómo llegó (opcional)", { exact: true })
    .fill("Con su caja; la suela, despegada")
  await noSideScroll(page)
  await shot(page, "vuelta-ya-llego-escritorio")
  await arrived.getByRole("button", { name: "Ya llegó" }).click()
  await expect(arrived).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText("Anotado: ya está en la tienda. Falta revisarlo.")).toBeVisible()
  expect((await caseOf(order.id)).state).toBe("received")

  // Revisar: «Dañado» pide su motivo y no vuelve al stock (entra y sale en el kardex).
  const before = (await call("GET", `/variants/${setup.t38}/kardex`)).stock as number
  await main.getByRole("button", { name: "Revisar" }).click()
  const review = actionSheet(page, `Revisar lo que volvió · ${order.number}`)
  await expect(
    review.getByRole("heading", { name: `Revisar lo que volvió · ${order.number}` }),
  ).toBeVisible()
  await review.getByRole("radio", { name: "Dañado" }).click()
  await expect(review.getByText(/No vuelve al stock: sale como «dañado»/)).toBeVisible()
  await review.getByRole("button", { name: "Guardar la revisión" }).click()
  // Sin motivo no se guarda: se dice en su campo.
  await expect(review.getByText("Escribe el motivo: queda en el kardex")).toBeVisible()
  await review.getByLabel("El motivo", { exact: true }).fill("Suela despegada en el talón")
  await noSideScroll(page)
  await shot(page, "vuelta-revisar-escritorio")
  await review.getByRole("button", { name: "Guardar la revisión" }).click()
  await expect(review).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText("Revisión guardada.")).toBeVisible()
  const kardex = await call("GET", `/variants/${setup.t38}/kardex`)
  expect(kardex.stock).toBe(before)
  expect(kardex.movements as Json[]).toContainEqual(expect.objectContaining({ kind: "damaged" }))
  expect(JSON.stringify(kardex.movements)).toContain("Suela despegada en el talón")
  const reviewed = await caseOf(order.id)
  expect(reviewed.returns[0]).toMatchObject({ outcome: "damaged" })

  // En el teléfono, el caso en la página: sus pasos y la revisión, sin desborde.
  await page.setViewportSize(PHONE)
  await page.reload()
  const block = page.getByRole("region", { name: `Cambio C-${order.number}` })
  await expect(block.getByText(/Dañado · Suela despegada en el talón/)).toBeVisible()
  await expect(block.getByRole("list", { name: "Pasos del cambio" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-revisado-telefono")
})

test("Daniela devuelve la suya y prefiere su dinero: «Ya lo devolví» la cierra", async ({
  page,
}) => {
  await as("lucia")
  const order = await delivered("Daniela Vuelta", "+51 987 330 448")
  // Lo de antes de devolver, por la API: pedida, aprobada, llegó a la tienda y se puede vender.
  const asked = (
    await call("POST", `/orders/${order.id}/returns`, {
      kind: "return",
      motive: "unwanted",
      said: "ya no la quiero, ¿me devuelven mi plata?",
      returns: [{ variantId: setup.t38, quantity: 1 }],
      takes: [],
      way: "store",
    })
  ).case as Json
  // La política le deja elegir y no dijo qué prefiere: gestorIA no elige por ella.
  expect(asked.check).toMatchObject({ moneyChoice: true })
  const approved = (await call("POST", `/returns/${asked.id}/approve`, { notify: false }))
    .case as Json
  if (approved.exchange?.id) made.push(approved.exchange.id)
  await call("POST", `/returns/${asked.id}/received`, { notify: false })

  // Al revisar, la persona anota lo que eligió: «Su dinero».
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/orders/${order.id}`)
  await page.getByRole("main").getByRole("button", { name: "Revisar" }).click()
  // Cada acción va en su propio cajón, encima del pedido.
  const drawer = page.getByRole("dialog", { name: `Pedido ${order.number}` })
  const review = actionSheet(page, `Revisar lo que volvió · ${order.number}`)
  await expect(
    review.getByText("Daniela recupera S/ 129: anota si eligió saldo a favor o su dinero."),
  ).toBeVisible()
  await review.getByRole("button", { name: "Guardar la revisión" }).click()
  await expect(
    review.getByText("Elige lo que ella eligió: saldo a favor o su dinero"),
  ).toBeVisible()
  await review.getByRole("radio", { name: "Su dinero" }).click()
  await expect(review.getByText(/Después toca devolverle S\/\s129/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-elige-telefono")
  await review.getByRole("button", { name: "Guardar la revisión" }).click()
  await expect(page.getByText("Revisión guardada.")).toBeVisible()
  expect(((await call("GET", `/returns/${asked.id}`)).case as Json).toDo).toMatchObject({
    kind: "refund",
    label: "Ya lo devolví",
  })

  await page.getByRole("main").getByRole("button", { name: "Ya lo devolví" }).click()
  const refund = actionSheet(page, "Ya lo devolví")
  await expect(refund.getByRole("heading", { name: "Ya lo devolví" })).toBeVisible()
  await expect(
    refund.getByText(/Devuélvele S\/\s129 a Daniela por Yape de vueltas desde tu app/),
  ).toBeVisible()
  await expect(refund.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await noSideScroll(page)
  await shot(page, "vuelta-devolver-telefono")
  await refund.getByRole("button", { name: "Ya lo devolví" }).click()
  await expect(page.getByText(/Listo: S\/\s129 devueltos a Daniela\./)).toBeVisible()
  // El cajón sigue abierto con lo devuelto, por qué medio y quién.
  const next = refund.getByRole("region", { name: "Lo que sigue" })
  await expect(next.getByRole("heading", { name: "La devolución terminó" })).toBeVisible()
  // La fila de lo devuelto (el aviso que quedó también lo nombra).
  await expect(next.getByText(/^S\/\s129 por Yape de vueltas ·/)).toBeVisible()
  await expect(next.getByText(/te devolvimos S\/\s129/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-devuelto-telefono")
  // Escape cierra la acción y el pedido: se vuelve a la página.
  await page.keyboard.press("Escape")
  await expect(refund).toHaveCount(0)
  if (await drawer.isVisible()) await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  const done = (await call("GET", `/returns/${asked.id}`)).case as Json
  expect(done.state).toBe("closed")
  const back = (await call("GET", `/orders/${done.exchange.id}`)).order as Json
  expect(back.refunds).toContainEqual(
    expect.objectContaining({ amountCents: 12900, status: "done" }),
  )

  await page.setViewportSize(DESKTOP)
  await page.reload()
  await expect(
    page.getByRole("region", { name: `Devolución D-${order.number}` }).getByText("Terminado"),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "vuelta-devuelto-escritorio")
})

test("un reclamo de «Te toca» se cierra con lo que se resolvió; sin pedido, también", async ({
  page,
}) => {
  await as("rosa")
  const order = await delivered("Lorena Vuelta", "+51 987 330 512")
  const withOrder = await complaint({
    orderId: order.id,
    customerName: "Lorena Vuelta",
    reason: "La caja llegó aplastada",
    said: "la caja vino toda chancada",
  })
  const alone = await complaint({
    orderId: null,
    customerName: "Rocío Sinpedido",
    reason: "Nadie le contestó ayer",
    said: "ayer escribí y nadie me respondió",
  })

  await page.setViewportSize(DESKTOP)
  // Los reclamos van en «Tu tienda», en la Bandeja, aunque tengan pedido.
  await page.goto(`${BASE}/inbox?view=store`)
  const toDo = page.getByRole("region", { name: "Te toca" })
  const lorena = toDo.getByRole("listitem").filter({ hasText: "Lorena Vuelta" })
  await expect(lorena).toContainText(
    `Reclamo de Lorena (pedido ${order.number}): La caja llegó aplastada.`,
  )
  await noSideScroll(page)
  await shot(page, "reclamo-te-toca-escritorio")
  await lorena.getByRole("button", { name: "Ver el reclamo: Lorena Vuelta" }).click()
  // El cajón del pedido, con el reclamo: el motivo, lo que dijo y su historia.
  const drawer = page.getByRole("dialog", { name: `Pedido ${order.number}` })
  const claim = actionSheet(page, "Reclamo de Lorena")
  await expect(claim.getByRole("heading", { name: "Reclamo de Lorena" })).toBeVisible()
  await expect(claim.getByText("La caja llegó aplastada", { exact: true })).toBeVisible()
  await expect(claim.getByText(/la caja vino toda chancada/).first()).toBeVisible()
  // Cerrar pide lo que se resolvió, escrito.
  await claim.getByRole("button", { name: "Cerrar el reclamo" }).click()
  await expect(claim.getByText(/Escribe lo que se resolvió/)).toBeVisible()
  await claim
    .getByLabel("Lo que se resolvió")
    .fill("Le pedimos disculpas y le mandamos una caja nueva")
  await shot(page, "reclamo-cerrar-escritorio")
  await claim.getByRole("button", { name: "Cerrar el reclamo" }).click()
  await expect(page.getByText("Reclamo cerrado.")).toBeVisible()
  // El cajón sigue abierto con el reclamo cerrado: quién y qué se resolvió.
  await expect(claim.getByText(/^Cerrado por /)).toBeVisible()
  await expect(
    claim.getByText(/Le pedimos disculpas y le mandamos una caja nueva/).first(),
  ).toBeVisible()
  // Escape cierra la acción y el pedido: se vuelve a Inicio.
  await page.keyboard.press("Escape")
  await expect(claim).toHaveCount(0)
  if (await drawer.isVisible()) await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(lorena).toHaveCount(0)
  expect((await call("GET", `/topics/${withOrder}`)).topic.closed).toMatchObject({
    resolution: "Le pedimos disculpas y le mandamos una caja nueva",
  })

  // Sin pedido, el cajón se abre igual, solo con el reclamo. En el teléfono, los botones abajo.
  await page.setViewportSize(PHONE)
  await page.reload()
  const rocio = toDo.getByRole("listitem").filter({ hasText: "Rocío Sinpedido" })
  await rocio.getByRole("button", { name: "Ver el reclamo: Rocío Sinpedido" }).click()
  const topic = page.getByRole("dialog", { name: "Reclamo de Rocío" })
  await expect(topic.getByText("Nadie le contestó ayer").first()).toBeVisible()
  await topic.getByLabel("Lo que se resolvió").fill("Rosa la llamó y le respondió")
  await noSideScroll(page)
  await shot(page, "reclamo-sin-pedido-telefono")
  await topic.getByRole("button", { name: "Cerrar el reclamo" }).click()
  await expect(topic.getByText(/^Cerrado por /)).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(topic).toHaveCount(0)
  await expect(rocio).toHaveCount(0)
  expect((await call("GET", `/topics/${alone}`)).topic.closed).not.toBeNull()
})
