import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { type CDPSession, expect, type Locator, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, actionSheet, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * Despachos con el dedo, el mouse y el teclado (lienzo de Despachos), contra su servidor y su base
 * de verdad:
 * - A 390 px con `hasTouch` e `isMobile` y toques de verdad (`Input.dispatchTouchEvent`): las
 *   flechas del día y de la semana, deslizar las columnas de Etapas (una a la vez), mantener ~550 ms
 *   una entrega en «Repartidores» y soltarla en la columna de al lado (abre el cajón con «Cambiar el día»
 *   ya lleno y no mueve nada), tocar el botón de cada tarjeta (abre el cajón y nunca actúa) y que lo
 *   que se toca mida 44 px.
 * - A 1440 px con el mouse y el teclado: el cajón al lado en el día, encima en la semana; arrastrar
 *   con el mouse y Alt+Intro, flechas e Intro con el teclado abren el mismo cajón.
 * Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
// Alto de sobra: otros recorridos dejan entregas en la tienda y la fila a arrastrar no debe quedar fuera de la pantalla.
const WIDE = { width: 1440, height: 2000 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`) })
}

async function noSideScroll(page: Page) {
  // Si se desborda, dice qué: lo que pasa del borde derecho y no está dentro de algo que se desliza
  // de lado (la tira de etapas, los días), con su posición (lo absoluto se escapa de su caja).
  const wide = await page.evaluate(() => {
    const doc = document.documentElement
    if (doc.scrollWidth <= doc.clientWidth) return []
    const scrolls = (el: Element | null): boolean => {
      for (let at = el; at && at !== doc; at = at.parentElement)
        if (["auto", "scroll", "hidden", "clip"].includes(getComputedStyle(at).overflowX))
          return true
      return false
    }
    return [...document.querySelectorAll<HTMLElement>("body *")]
      .filter((el) => el.getBoundingClientRect().right > doc.clientWidth)
      .filter((el) => getComputedStyle(el).position !== "static" || !scrolls(el.parentElement))
      .slice(0, 5)
      .map(
        (el) =>
          `${el.tagName.toLowerCase()}[${getComputedStyle(el).position}].${String(el.className).slice(0, 50)} → ${Math.round(el.getBoundingClientRect().right)}`,
      )
  })
  expect(wide, "la página no se desborda a lo ancho").toEqual([])
}

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function send(method: string, path: string, body?: unknown): Promise<Json> {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

const MORNING = { start: 9 * 60, end: 13 * 60 }
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

test.describe.configure({ mode: "serial" })

const setup = { efectivo: "", reparto: "", variant: "", today: "" }
const orders = {
  lorena: { id: "", number: "" },
  monica: { id: "", number: "" },
  brenda: { id: "", number: "" },
}

test.beforeAll(async () => {
  await as("rosa")
  await send("PATCH", "/time-slots", { slots: [MORNING, AFTERNOON] })
  setup.efectivo = (
    await send("POST", "/payment-methods", {
      name: "Efectivo táctil",
      typeCode: "10",
      collection: "on_delivery",
    })
  ).method.id
  setup.reparto = (
    await send("POST", "/delivery-methods", {
      name: "Reparto táctil",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("POST", "/products", {
      name: "Sandalia táctil",
      listPriceCents: 9100,
      options: [{ name: "Talla", values: ["38"] }],
    })
  ).product.id as string
  setup.variant = (await send("GET", `/products/${product}`)).product.variants[0].id
  await send("POST", `/variants/${setup.variant}/movements`, { kind: "entry", quantity: 9 })
  setup.today = (await send("GET", "/dispatch")).today
  const make = async (customerName: string, slot: typeof MORNING, courier: string) => {
    const order = (
      await send("POST", "/orders", {
        customerName,
        customerPhone: "+51 987 111 222",
        channel: "whatsapp",
        address: "Av. Nicolás Ayllón 4120, Ate",
        lines: [{ variantId: setup.variant, quantity: 1 }],
        deliveryMethodId: setup.reparto,
        paymentMethodId: setup.efectivo,
        deliverOn: setup.today,
      })
    ).order as Json
    await send("POST", `/orders/${order.id}/reschedule`, {
      deliverOn: setup.today,
      slot,
      courier: { name: courier },
    })
    return { id: order.id as string, number: order.number as string }
  }
  orders.lorena = await make("Lorena Táctil", AFTERNOON, "Kevin")
  orders.monica = await make("Mónica Táctil", MORNING, "Jhon")
  orders.brenda = await make("Brenda Táctil", AFTERNOON, "Jhon")
})

test.afterAll(async () => {
  await as("rosa")
  for (const order of Object.values(orders))
    if (order.id) await send("POST", `/orders/${order.id}/cancel`, { reason: "Fin del recorrido" })
  await send("PATCH", "/time-slots", { slots: [] })
  await send("PATCH", `/payment-methods/${setup.efectivo}`, { isActive: false })
  await send("PATCH", `/delivery-methods/${setup.reparto}`, { isActive: false })
})

/** La tarjeta de un pedido: cada pedido sale una sola vez por vista. */
const cardOf = (page: Page, number: string): Locator =>
  page.locator("[data-delivery]").filter({ hasText: number })

/** El centro de un elemento, en la ventana. */
async function center(locator: Locator) {
  const box = await locator.boundingBox()
  if (!box) throw new Error("No se ve")
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** Un dedo que baja, se mueve en pasos y se levanta, como el de verdad. */
async function swipe(
  cdp: CDPSession,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] })
  for (let i = 1; i <= 18; i++)
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { x: from.x + ((to.x - from.x) * i) / 18, y: from.y + ((to.y - from.y) * i) / 18 },
      ],
    })
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
}

/** Mantener una tarjeta ~550 ms y llevarla, en pasos, a un punto de la pantalla; ahí se suelta. */
async function holdAndDrop(
  page: Page,
  cdp: CDPSession,
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const touch = (point: { x: number; y: number }) =>
    cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [point] })
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] })
  await page.waitForTimeout(550)
  for (let i = 1; i <= 12; i++)
    await touch({ x: from.x + ((to.x - from.x) * i) / 12, y: from.y + ((to.y - from.y) * i) / 12 })
  await page.waitForTimeout(150)
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
}

test("con el dedo, a 390 px: flechas, columnas, mantener y soltar, y cada botón abre el cajón", async ({
  browser,
}) => {
  await as("rosa")
  const context = await browser.newContext({
    viewport: PHONE,
    isMobile: true,
    hasTouch: true,
    locale: "es-PE",
    timezoneId: "America/Lima",
    reducedMotion: "reduce",
  })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await page.goto(`${WEB}${BASE}/dispatch`)
  await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()
  await expect(page.getByText(/^Hoy, /)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "tactil-dia-390")

  // El día y la semana con sus flechas: mañana y «Hoy» de vuelta; la semana siguiente y «Esta semana».
  await page.getByRole("button", { name: "Día siguiente" }).tap()
  await expect(page.getByText(/^Mañana, /)).toBeVisible()
  await page.getByRole("button", { name: "Hoy", exact: true }).tap()
  await expect(page.getByText(/^Hoy, /)).toBeVisible()
  await page.getByRole("tab", { name: "Semana", exact: true }).tap()
  await expect(page).toHaveURL(/view=week/)
  const range = page.getByText(/^\d+( \w+)? – \d+ \w+$/)
  const thisWeek = await range.textContent()
  await page.getByRole("button", { name: "Semana siguiente" }).tap()
  await expect(range).not.toHaveText(thisWeek ?? "")
  await shot(page, "tactil-semana-siguiente-390")
  await page.getByRole("button", { name: "Esta semana" }).tap()
  await expect(range).toHaveText(thisWeek ?? "")
  await page.getByRole("tab", { name: "Día", exact: true }).tap()
  await expect(page).not.toHaveURL(/view=week/)

  // Etapas, una columna a la vez: deslizar pasa a la siguiente («2 de 5»).
  // Se parte de la primera (al volver de la semana el pase puede quedar donde estaba).
  const previous = page.getByRole("button", { name: "Columna anterior" })
  await expect(previous).toBeVisible()
  for (let i = 0; i < 4 && (await previous.isEnabled()); i++) await previous.tap()
  // El «‹ 1 de 5 ›» de arriba (el nombre lo dice la cabeza de la columna).
  const where = page.locator("p[aria-live=polite]").filter({ hasText: /de 5$/ })
  await expect(where).toContainText("1 de 5")
  const first = await center(page.getByRole("region", { name: /^Te toca en entregas/ }))
  await swipe(cdp, { x: PHONE.width - 30, y: first.y }, { x: 30, y: first.y })
  await page.getByRole("heading", { name: "Entregas", level: 1 }).tap()
  await expect(where).toContainText("2 de 5")

  // Mantener una entrega en «Repartidores» y soltarla en la columna de al lado, que asoma: se abre
  // su cajón con «Cambiar el día» ya lleno y no se mueve nada. Se lleva la de la primera columna a la
  // siguiente.
  await page.getByRole("tab", { name: "Repartidores", exact: true }).tap()
  await expect(page).toHaveURL(/show=couriers/)
  const kevin = page.getByRole("region", { name: "Kevin", exact: true })
  const jhon = page.getByRole("region", { name: "Jhon", exact: true })
  await expect(jhon).toBeVisible()
  const kevinFirst = (await kevin.boundingBox())!.x < (await jhon.boundingBox())!.x
  const [mine, other, moving] = kevinFirst
    ? [kevin, "Jhon", orders.lorena]
    : [jhon, "Kevin", orders.brenda]
  while (
    !(await page
      .getByText(new RegExp(`^${kevinFirst ? "Kevin" : "Jhon"}`))
      .first()
      .isVisible())
  )
    await page.getByRole("button", { name: "Columna siguiente" }).tap()
  await page.getByRole("button", { name: "Columna siguiente" }).tap()
  await page.getByRole("button", { name: "Columna anterior" }).tap()
  const card = mine
    .locator("[data-delivery]")
    .filter({ hasText: moving.number })
    .getByRole("button", { name: /^Abrir: / })
  await card.scrollIntoViewIfNeeded()
  const from = await center(card)
  const next = page.getByRole("region", { name: other, exact: true })
  const edge = (await next.boundingBox())!
  expect(edge.x, "la columna de al lado asoma").toBeLessThan(PHONE.width - 8)
  // Se suelta dentro de lo que asoma de la columna de al lado (puede ser más corta que la propia).
  await holdAndDrop(page, cdp, from, {
    x: PHONE.width - 6,
    y: Math.min(from.y, edge.y + edge.height - 24),
  })
  // Soltar abre la caja de «Cambiar el día» del pedido, con la propuesta ya llena.
  // Se llama igual en todas partes: «Cambiar el día», con la propuesta dicha debajo.
  const drop = actionSheet(page, "Cambiar el día")
  await expect(drop.getByRole("heading", { name: "Cambiar el día", exact: true })).toBeVisible()
  await expect(drop).toContainText(new RegExp(`Pasar a ${other}, hoy`))
  await expect(drop).toContainText("Lo soltaste ahí, pero todavía no se movió.")
  await expect(drop.getByRole("button", { name: "Confirmar", exact: true })).toBeVisible()
  await expect(drop.getByRole("button", { name: "Elegir otro" })).toBeVisible()
  await shot(page, "tactil-soltar-cajon-390")
  // Soltar no movió nada: sigue con el mismo repartidor.
  expect((await send("GET", `/orders/${moving.id}`)).order.courierName).not.toBe(other)
  // Cerrar la propuesta deja el pedido abierto, sin moverlo (como en el lienzo).
  await drop.getByRole("button", { name: "Cerrar" }).tap()
  await expect(drop).toHaveCount(0)
  const drawer = page.getByRole("dialog", { name: `Pedido ${moving.number}` })
  await expect(drawer.getByRole("heading", { name: "Cambiar el día", exact: true })).toHaveCount(0)
  await drawer
    .getByRole("button", { name: /^Volver|^Cerrar/ })
    .first()
    .tap()
  await expect(drawer).toHaveCount(0)
  expect((await send("GET", `/orders/${moving.id}`)).order.courierName).not.toBe(other)

  // El botón de cada tarjeta (Empacar) abre el cajón de su pedido con «Empacar» en el suyo, y no
  // hace nada solo. Cerrar la acción vuelve al pedido; cerrar el pedido, a Despachos.
  await page.getByRole("tab", { name: "Etapas", exact: true }).tap()
  await page.getByRole("button", { name: "Columna siguiente" }).tap()
  await expect(where).toContainText("2 de 5")
  for (const order of Object.values(orders)) {
    const button = cardOf(page, order.number).getByRole("button", { name: /^Empacar: / })
    await button.tap()
    const pack = actionSheet(page, "Empacar")
    await expect(pack).toBeVisible()
    const after = (await send("GET", `/orders/${order.id}`)).order as Json
    expect(after.packedAt, `${order.number}: nada se empacó solo`).toBeNull()
    expect(after.state).toBe("to_ship")
    await pack.getByRole("button", { name: "Cerrar" }).tap()
    await expect(pack).toHaveCount(0)
    const opened = page.getByRole("dialog", { name: `Pedido ${order.number}` })
    await expect(opened).toBeVisible()
    await opened
      .getByRole("button", { name: /^Volver|^Cerrar/ })
      .first()
      .tap()
    await expect(opened).toHaveCount(0)
  }

  // Lo que se toca mide 44 px: las flechas, «Hoy», las pestañas, las columnas y los botones.
  await page.evaluate(() => window.scrollTo(0, 0))
  const small = await page.evaluate(() => {
    const names = ["Día anterior", "Día siguiente", "Columna anterior", "Columna siguiente"]
    const picks = [
      ...document.querySelectorAll<HTMLElement>(
        '[role="tab"], [data-delivery] button:not([data-card-open])',
      ),
      ...[...document.querySelectorAll<HTMLElement>("button")].filter((b) =>
        names.includes(b.getAttribute("aria-label") ?? ""),
      ),
    ]
    return picks
      .filter((el) => el.getClientRects().length > 0 && !el.closest("[inert]"))
      .map((el) => ({
        name: el.getAttribute("aria-label") ?? el.textContent ?? "",
        h: el.getBoundingClientRect().height,
      }))
      .filter((el) => el.h < 43.5)
  })
  expect(small, JSON.stringify(small)).toEqual([])
  await noSideScroll(page)
  await context.close()
})

test("con el mouse y el teclado, a 1440 px: el cajón al lado en el día y encima en la semana", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(WIDE)
  await page.goto(`${BASE}/dispatch`)
  await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()
  // Tocar una tarjeta: el cajón va en la columna lateral y el día sigue a la vista.
  await cardOf(page, orders.brenda.number)
    .getByRole("button", { name: /^Abrir: Brenda Táctil/ })
    .click()
  const beside = page.getByRole("region", { name: `Pedido ${orders.brenda.number}` })
  await expect(beside).toBeVisible()
  await expect(page.getByRole("dialog")).toHaveCount(0)
  await expect(cardOf(page, orders.lorena.number)).toBeVisible()
  await shot(page, "tactil-dia-cajon-al-lado-1440")
  await beside.getByRole("button", { name: "Cerrar" }).click()
  await expect(beside).toHaveCount(0)

  // Con el mouse, en «Repartidores»: arrastrar a Lorena (Kevin) a la columna de Jhon abre su cajón
  // con «Pasar a Jhon, hoy 14–18 h» ya lleno, sin mover nada.
  await page.getByRole("tab", { name: "Repartidores", exact: true }).click()
  const lorena = cardOf(page, orders.lorena.number).getByRole("button", {
    name: /^Abrir: Lorena Táctil/,
  })
  const jhon = page.getByRole("region", { name: "Jhon", exact: true })
  await expect(jhon).toBeVisible()
  const from = await center(lorena)
  const to = await center(jhon.getByText("Jhon", { exact: true }).first())
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= 12; i++)
    await page.mouse.move(from.x + ((to.x - from.x) * i) / 12, from.y + ((to.y - from.y) * i) / 12)
  await page.mouse.up()
  // La caja de «Cambiar el día» va al lado del pedido, a su izquierda.
  const order = surface(page, `Pedido ${orders.lorena.number}`)
  const moved = actionSheet(page, "Cambiar el día")
  await expect(moved).toContainText("Pasar a Jhon, hoy 14–18 h")
  await expect(moved.getByRole("button", { name: "Confirmar", exact: true })).toBeVisible()
  await shot(page, "tactil-mouse-soltar-1440")
  expect((await send("GET", `/orders/${orders.lorena.id}`)).order.courierName).toBe("Kevin")
  await moved.getByRole("button", { name: "Cerrar" }).click()
  await expect(moved).toHaveCount(0)
  await order.getByRole("button", { name: "Cerrar" }).click()
  await expect(order).toHaveCount(0)

  // Con el teclado: Alt+Intro la levanta, las flechas eligen dónde e Intro la suelta; se abre el
  // mismo cajón con «Cambiar el día» ya lleno.
  await lorena.focus()
  await page.keyboard.press("Alt+Enter")
  await page.keyboard.press("ArrowDown")
  await page.keyboard.press("Enter")
  const keyed = actionSheet(page, "Cambiar el día")
  await expect(keyed).toContainText(/Pasar a /)
  await expect(keyed.getByRole("button", { name: "Confirmar", exact: true })).toBeVisible()
  await shot(page, "tactil-teclado-1440")
  await keyed.getByRole("button", { name: "Cerrar" }).click()
  await expect(keyed).toHaveCount(0)
  expect((await send("GET", `/orders/${orders.lorena.id}`)).order.slotStart).toBe(AFTERNOON.start)
  expect((await send("GET", `/orders/${orders.lorena.id}`)).order.courierName).toBe("Kevin")

  // La semana: la grilla de siete días y, al tocar una entrega, el cajón encima. Con muchas, hoy
  // pliega sus etapas: se abre «Por empacar»; con pocas, se ven a la vista.
  await page.goto(`${BASE}/dispatch?view=week`)
  await expect(page.getByRole("button", { name: /^Abrir el día .*, hoy: / })).toBeVisible()
  const monica = page
    .getByRole("button", {
      name: new RegExp(`^Abrir: Mónica Táctil, pedido ${orders.monica.number}`),
    })
    .first()
  const folded = page.getByRole("button", { name: /^\d+ Por empacar$/ })
  await expect(monica.or(folded).first()).toBeVisible()
  if (await folded.isVisible()) await folded.click()
  await monica.click()
  await expect(page.getByRole("dialog", { name: `Pedido ${orders.monica.number}` })).toBeVisible()
  await shot(page, "tactil-semana-cajon-1440")
  await noSideScroll(page)
})

test("«Jhon no viene hoy» se propone sobre su columna y nada se mueve antes de «Mover las entregas así»", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(WIDE)
  const jhonId = ((await send("GET", "/dispatch")).couriers as Json[]).find(
    (c) => c.name === "Jhon",
  )?.id as string
  expect(jhonId).toBeTruthy()
  const courierOf = async (id: string) => (await send("GET", `/orders/${id}`)).order.courierName
  try {
    await page.goto(`${BASE}/dispatch?show=couriers`)
    const jhon = page.getByRole("region", { name: "Jhon", exact: true })
    await expect(jhon).toBeVisible()
    const ask = async () => {
      await jhon.getByRole("button", { name: "Más sobre Jhon" }).click()
      await page.getByRole("menuitem", { name: "Jhon no viene hoy" }).click()
    }
    // La propuesta va en su columna, con el foco en ella; no tapa el tablero con un cajón.
    await ask()
    const proposal = jhon.getByRole("region", { name: "Jhon no viene hoy" })
    await expect(proposal.getByText("gestorIA propone repartir")).toBeVisible()
    await expect(proposal.getByRole("heading", { name: "Jhon no viene hoy" })).toBeFocused()
    await expect(page.getByRole("dialog")).toHaveCount(0)
    await shot(page, "no-viene-en-la-columna-1440")
    // «Cancelar» lo deja como estaba.
    await proposal.getByRole("button", { name: "Cancelar" }).click()
    await expect(proposal).toHaveCount(0)
    expect(await courierOf(orders.monica.id)).toBe("Jhon")
    // En el celular, una columna a la vez: la propuesta va en la de Jhon y cabe sin desbordar.
    await page.setViewportSize(PHONE)
    for (
      let i = 0;
      i < 6 && !(await jhon.getByRole("button", { name: "Más sobre Jhon" }).isVisible());
      i++
    )
      await page.getByRole("button", { name: "Columna siguiente" }).click()
    await ask()
    await expect(proposal.getByRole("button", { name: "Mover las entregas así" })).toBeInViewport()
    await noSideScroll(page)
    await shot(page, "no-viene-en-la-columna-390")
    await proposal.getByRole("button", { name: "Cancelar" }).click()
    await page.setViewportSize(WIDE)
    // «Mover las entregas así» anota que no viene y reparte lo suyo como se vio.
    await ask()
    await proposal.getByRole("button", { name: "Mover las entregas así" }).click()
    await expect(page.getByText(/^Listo: /).first()).toBeVisible()
    await expect(proposal).toHaveCount(0)
    expect(await courierOf(orders.monica.id)).not.toBe("Jhon")
    expect(await courierOf(orders.brenda.id)).not.toBe("Jhon")
  } finally {
    // Que otros recorridos lo encuentren repartiendo hoy.
    await send("DELETE", `/dispatch/absence/${jhonId}`).catch(() => {})
  }
})
