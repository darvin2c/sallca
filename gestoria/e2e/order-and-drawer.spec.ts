import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, actionSheet, STORE_ID, surface, WEB, type Who } from "./environment"

/**
 * La página del pedido, el cajón «pedido + lo que toca» y la lista de Pedidos (lienzo de Pedidos,
 * tableros 4 y 6), en un navegador contra su servidor y su base de verdad:
 * - Tocar una fila abre el pedido al lado, con la lista en su lugar; desde ahí, «Ver la página del
 *   pedido» (en el teléfono la fila va directo a su página). «Confirmar el pago» abre el cajón con la captura y
 *   «¿Cuánto llegó?»: se confirma lo que llegó y Sofi cobra lo que falta (queda en el saldo).
 * - «Te toca · N» abre las tarjetas; una abre el cajón de su pedido y, al cerrarlo, vuelve a «Te
 *   toca». «Empacar» se confirma con «Listo: se lo di a…» y el aviso trae «Deshacer».
 * - La etapa y los filtros quedan en la dirección: al volver a cargar, la lista sigue igual.
 * - Con el teclado, Escape cierra el cajón y el foco vuelve al botón que lo abrió.
 * - A 390 px, con el dedo: tocar el botón de una fila abre el cajón y nunca actúa solo.
 * - Al terminar una acción se vuelve a donde se estaba: al pedido, si ya estaba abierto; a la
 *   lista, si la acción se abrió desde su fila.
 * - A 390 px, la flecha «Volver a Pedidos» y «Atrás» dejan la lista donde estaba, no al principio.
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

async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function call(method: string, path: string, body?: unknown, form?: FormData) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(form || body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(form ? { body: form } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

/** El día de hoy en Lima, la hora de las tiendas del recorrido. */
function todayInLima() {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date())
}

test.describe.configure({ mode: "serial" })
test.use({ locale: "es-PE", timezoneId: "America/Lima" })

const ids = { yape: "", reparto: "", variant: "" }
const orders = { carla: {} as Json, lucero: {} as Json }

test.beforeAll(async () => {
  await as("rosa")
  ids.yape = (
    await call("POST", "/payment-methods", {
      name: "Yape del cajón",
      typeCode: "68",
      collection: "proof",
    })
  ).method.id
  ids.reparto = (
    await call("POST", "/delivery-methods", {
      name: "Reparto del cajón",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1200,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await call("POST", "/products", {
      name: "Zapatilla del cajón",
      listPriceCents: 8900,
      options: [{ name: "Talla", values: ["40"] }],
    })
  ).product.id as string
  ids.variant = (await call("GET", `/products/${product}`)).product.variants[0].id
  await call("POST", `/variants/${ids.variant}/movements`, { kind: "entry", quantity: 6 })
  const order = async (customerName: string) =>
    (
      await call("POST", "/orders", {
        customerName,
        customerPhone: "+51 912 345 507",
        channel: "instagram",
        address: "Jr. Colón 230, Callao",
        lines: [{ variantId: ids.variant, quantity: 1 }],
        deliveryMethodId: ids.reparto,
        paymentMethodId: ids.yape,
        deliverOn: todayInLima(),
      })
    ).order as Json
  const receipt = async (id: string, cents: number) => {
    const form = new FormData()
    form.set("amountCents", String(cents))
    form.set("captura", new File([PNG, crypto.randomUUID()], "captura.png", { type: "image/png" }))
    return (await call("POST", `/orders/${id}/receipt`, undefined, form)).order as Json
  }
  // Carla mandó la captura de su Yape: espera a una persona (S/ 89 + S/ 12 = S/ 101).
  orders.carla = await order("Carla Cajón")
  await receipt(orders.carla.id, orders.carla.totalCents)
  // Lucero pagó y sale hoy con Kevin: toca empacarlo.
  orders.lucero = await order("Lucero Cajón")
  const paid = await receipt(orders.lucero.id, orders.lucero.totalCents)
  const payment = (paid.payments as Json[]).find((p) => p.status === "to_confirm")
  await call("POST", `/orders/${orders.lucero.id}/payments/${payment?.id}/review`, {
    decision: "confirm",
  })
  await call("POST", `/orders/${orders.lucero.id}/courier`, { courier: { name: "Kevin" } })
})

test.afterAll(async () => {
  await as("rosa")
  for (const o of Object.values(orders))
    await fetch(`${API}/orders/${o.id}/cancel`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${((await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }).token}`,
        origin: WEB,
        "content-type": "application/json",
      },
      body: JSON.stringify({ reason: "Fin del recorrido" }),
    })
  await call("PATCH", `/payment-methods/${ids.yape}`, { isActive: false })
  await call("PATCH", `/delivery-methods/${ids.reparto}`, { isActive: false })
})

test("la fila abre el pedido al lado y de ahí su página; «Confirmar el pago» confirma lo que llegó y Sofi cobra lo que falta", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/orders`)
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible()
  // Sin tarjetas de cifras arriba: las etapas con su número y «Te toca · N» en el encabezado.
  await expect(page.getByRole("button", { name: /^Te toca · \d+$/ })).toBeVisible()
  await expect(page.getByRole("region", { name: "Las cifras de hoy" })).toHaveCount(0)
  const row = page.getByRole("row").filter({ hasText: `${orders.carla.number} · Carla Cajón` })
  await expect(row.getByText("Pago por confirmar")).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-lista-escritorio")
  await row.getByText(`${orders.carla.number} · Carla Cajón`).click()
  // Al lado: la lista sigue a la vista, con su fila marcada, y cerrar la deja como estaba.
  const beside = surface(page, `Pedido ${orders.carla.number}`)
  await expect(beside).toBeVisible()
  await expect(page).toHaveURL(/\/orders\?/)
  await expect(row).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-al-lado-escritorio")
  // Con el teclado también: Escape lo cierra, el foco vuelve a su pedido y Enter lo abre otra vez.
  const link = row.getByRole("link", { name: `${orders.carla.number} · Carla Cajón` })
  await page.keyboard.press("Escape")
  await expect(beside).toHaveCount(0)
  await expect(link).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(beside).toBeVisible()
  await beside.getByRole("button", { name: /^Más: corregir el pedido/ }).click()
  await page.getByRole("menuitem", { name: "Ver la página del pedido" }).click()
  await expect(page).toHaveURL(new RegExp(`/orders/${orders.carla.id}$`))
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.carla.number} · Carla Cajón`, level: 1 }),
  ).toBeVisible()
  // El seguimiento siempre a la vista, con quién hizo cada cosa y lo que falta.
  const followUp = page.getByRole("region", { name: "El seguimiento" })
  await expect(followUp.getByText("Lo que falta")).toBeVisible()
  await expect(followUp.getByText(/sin enviar/i).first()).toBeVisible()
  await expect(page.getByRole("list", { name: "Pasos del pedido" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-pagina-escritorio")

  // Con el teclado: Enter abre el cajón con la acción en el suyo; Escape los cierra y el foco
  // vuelve al botón.
  const confirm = page.getByRole("button", { name: "Confirmar el pago" })
  await confirm.focus()
  await page.keyboard.press("Enter")
  const drawer = page.getByRole("dialog", { name: `Pedido ${orders.carla.number}` })
  const pay = actionSheet(page, "Confirmar el pago")
  await expect(pay.getByText("¿Cuánto llegó?")).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(pay).toHaveCount(0)
  if (await drawer.isVisible()) await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(confirm).toBeFocused()

  await confirm.click()
  await expect(pay.getByRole("img", { name: "Captura del pago" })).toBeVisible()
  await expect(pay.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  // «Corregir lo anotado» (la captura revisada): lo que se tecleó mal; sigue por confirmar y
  // vuelve a «Confirmar el pago».
  await pay.getByRole("button", { name: "Corregir lo anotado" }).click()
  const fix = actionSheet(page, "Corregir lo anotado")
  await fix.getByLabel("Número de operación (opcional)").fill("0482114")
  await fix.getByRole("button", { name: "Guardar" }).click()
  await expect(page.getByText("Corregido: el pago sigue por confirmar")).toBeVisible()
  await expect(pay.getByText("¿Cuánto llegó?")).toBeVisible()
  // A 390 px, en su propia pestaña, los botones se leen enteros, con su monto, y ninguno se sale
  // de su caja. El texto va centrado y se corta por los dos lados: se mide él, no `scrollWidth`.
  const phone = await page.context().newPage()
  await phone.setViewportSize(PHONE)
  await phone.goto(`${BASE}/orders/${orders.carla.id}`)
  await phone.getByRole("button", { name: "Confirmar el pago" }).first().click()
  const small = actionSheet(phone, "Confirmar el pago")
  await expect(small.getByRole("button", { name: /^Confirmar el pago · S/ })).toBeVisible()
  await expect(small.getByRole("button", { name: "Corregir lo anotado" })).toBeVisible()
  await phone.waitForTimeout(500)
  const cut = await small.getByRole("button").evaluateAll((buttons) =>
    buttons
      // La captura es una foto que se toca: su letrero va encima, no adentro.
      .filter((b) => !b.querySelector("img"))
      .filter((b) => {
        const text = document.createRange()
        text.selectNodeContents(b)
        const { paddingLeft, paddingRight } = getComputedStyle(b)
        const room =
          b.clientWidth - Number.parseFloat(paddingLeft) - Number.parseFloat(paddingRight)
        const box = b.parentElement?.getBoundingClientRect()
        return (
          text.getBoundingClientRect().width > room + 1 ||
          (box ? b.getBoundingClientRect().right > box.right + 1 : false)
        )
      })
      .map((b) => b.textContent),
  )
  expect(cut, "botones cortados").toEqual([])
  await phone.close()
  await pay.getByLabel("¿Cuánto llegó?").fill("74")
  // El monto que falta se dice una vez, en «Faltarían»; la frase dice qué pasa con él.
  await expect(pay.getByText("Faltarían", { exact: true })).toBeVisible()
  await expect(pay.getByText(/^S\/\s27$/).first()).toBeVisible()
  await expect(
    pay.getByText("Se confirma lo que llegó. Lo que falta queda en el saldo y Sofi deja el aviso", {
      exact: false,
    }),
  ).toBeVisible()
  await expect(pay.getByText(/Te falta pagar S\/\s27/)).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-cuanto-llego-escritorio")
  await pay.getByRole("button", { name: "Confirmar el pago · S/ 74" }).click()
  await expect(pay).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(
    page.getByText(
      /Pago confirmado\. Los S\/\s27 que faltan quedan en el saldo, con el aviso de Sofi para cobrarlos\./,
    ),
  ).toBeVisible()
  await expect(page.getByText("Falta cobrar S/ 27")).toBeVisible()
  const back = await call("GET", `/orders/${orders.carla.id}`)
  expect(back.order.balance).toMatchObject({ confirmedCents: 7400, dueCents: 2700 })
})

test("«Te toca · N» abre las tarjetas; empacar se confirma en el cajón y se deshace", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/orders`)
  await page.getByRole("button", { name: /^Te toca · \d+$/ }).click()
  await expect(page).toHaveURL(/my_turn=yes/)
  const list = page.getByRole("dialog", { name: /^Te toca · \d+$/ })
  const card = list.getByRole("listitem").filter({ hasText: "Lucero Cajón" })
  await expect(card.getByText("Empácalo: sale hoy")).toBeVisible()
  await shot(page, "pedido-te-toca-escritorio")
  await card.getByRole("button", { name: "Empacar: Lucero Cajón" }).click()
  const drawer = page.getByRole("dialog", { name: `Pedido ${orders.lucero.number}` })
  const pack = actionSheet(page, "Empacar")
  await expect(pack.getByText(/Míralos antes de cerrar la caja/)).toBeVisible()
  // Escape cierra la acción y el pedido: se vuelve a «Te toca».
  await page.keyboard.press("Escape")
  await expect(pack).toHaveCount(0)
  if (await drawer.isVisible()) await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(list).toBeVisible()

  await card.getByRole("button", { name: "Empacar: Lucero Cajón" }).click()
  await pack.getByRole("button", { name: "Empacar", exact: true }).click()
  await expect(pack).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await expect(page.getByText("Empacado", { exact: true })).toBeVisible()
  await expect(list).toBeVisible()
  expect((await call("GET", `/orders/${orders.lucero.id}`)).order.step).toBe("to_ship")
  await shot(page, "pedido-empacado-escritorio")
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Deshacer" }).click()
  await expect(page.getByText("Deshecho: vuelve a «Preparando»")).toBeVisible()
  await expect
    .poll(async () => (await call("GET", `/orders/${orders.lucero.id}`)).order.step)
    .toBe("preparing")
})

test("al terminar una acción se vuelve a donde se estaba: al pedido abierto o a la lista", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/orders`)
  const row = page.getByRole("row").filter({ hasText: `${orders.lucero.number} · Lucero Cajón` })
  const drawer = surface(page, `Pedido ${orders.lucero.number}`)
  const pack = actionSheet(page, "Empacar")
  const undo = async () => {
    await call("POST", `/orders/${orders.lucero.id}/packed/undo`, {})
    await page.reload()
    await expect(row).toBeVisible()
  }
  // Desde el botón de su fila: al terminar, la lista.
  await row.getByRole("button", { name: /^Empacar/ }).click()
  await pack.getByRole("button", { name: "Empacar", exact: true }).click()
  await expect(pack).toHaveCount(0)
  await expect(drawer).toHaveCount(0)
  await undo()
  // Con el pedido abierto: al terminar, el mismo pedido, ya empacado.
  await row.getByRole("link", { name: `${orders.lucero.number} · Lucero Cajón` }).click()
  await expect(drawer).toBeVisible()
  await drawer.getByRole("button", { name: "Empacar", exact: true }).click()
  await pack.getByRole("button", { name: "Empacar", exact: true }).click()
  await expect(pack).toHaveCount(0)
  await expect(drawer).toBeVisible()
  await expect(drawer.getByRole("button", { name: "Empacar", exact: true })).toHaveCount(0)
  // El botón que la abrió ya no está: el foco sigue en el pedido, en lo que viene ahora.
  await expect(drawer.getByRole("region", { name: /^(Te toca|Sigue solo)$/ })).toBeFocused()
  // Cerrarlo deja la lista, sin pasos de más en el historial.
  await page.keyboard.press("Escape")
  await expect(drawer).toHaveCount(0)
  await expect(page).toHaveURL(/\/orders$/)
  await undo()
})

test("la etapa y los filtros quedan en la dirección", async ({ page }) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/orders`)
  await page.getByRole("tab", { name: /^Por preparar/ }).click()
  await expect(page).toHaveURL(/view=to_prepare/)
  await page.getByRole("button", { name: /^Día/ }).click()
  await page.getByRole("option", { name: /^Sale hoy/ }).click()
  await expect(page).toHaveURL(/day=today/)
  await page.keyboard.press("Escape")
  // Carla también sale hoy, pero falta cobrarle: «Cobro: Pagado» la deja fuera.
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toBeVisible()
  await page.getByRole("button", { name: /^Cobro/ }).click()
  await page.getByRole("option", { name: /^Pagado/ }).click()
  await expect(page).toHaveURL(/charge=paid/)
  await page.keyboard.press("Escape")
  await expect(page.getByRole("row").filter({ hasText: "Lucero Cajón" })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole("tab", { name: /^Por preparar/ })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(page.getByRole("row").filter({ hasText: "Lucero Cajón" })).toBeVisible()
  await expect(page.getByRole("row").filter({ hasText: "Carla Cajón" })).toHaveCount(0)
  await shot(page, "pedido-filtros-escritorio")
})

test("a 390 px con el dedo, el botón de una fila abre el cajón y no actúa solo", async ({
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
  await page.goto(`${WEB}${BASE}/orders`)
  await expect(page.getByRole("heading", { name: "Pedidos", level: 1 })).toBeVisible()
  // En el celular, «Te toca · N» va bajo el título, a la vista.
  await expect(page.getByRole("button", { name: /^Te toca · \d+$/ })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-lista-telefono")
  await page
    .getByRole("button", { name: `Empacar: Lucero Cajón, pedido ${orders.lucero.number}` })
    .tap()
  const drawer = page.getByRole("dialog", { name: `Pedido ${orders.lucero.number}` })
  const pack = actionSheet(page, "Empacar")
  await expect(pack.getByText(/Míralos antes de cerrar la caja/)).toBeVisible()
  // Los botones van fijos abajo, en el cajón de la acción; nada se empacó todavía.
  await expect(pack.getByRole("button", { name: "Empacar", exact: true })).toBeVisible()
  expect((await call("GET", `/orders/${orders.lucero.id}`)).order.step).toBe("preparing")
  await noSideScroll(page)
  await shot(page, "pedido-cajon-telefono")
  // Cerrar la acción vuelve al pedido; cerrar el pedido, a la lista.
  await pack.getByRole("button", { name: "Cerrar" }).tap()
  await expect(pack).toHaveCount(0)
  await drawer
    .getByRole("button", { name: /^Volver|^Cerrar/ })
    .first()
    .tap()
  await expect(drawer).toHaveCount(0)
  await page.getByText(`${orders.carla.number} · Carla Cajón`).tap()
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.carla.number} · Carla Cajón`, level: 1 }),
  ).toBeVisible()
  await noSideScroll(page)
  await shot(page, "pedido-pagina-telefono")
  await context.close()
})

/** El lugar de la lista, exacto y quieto: lo mismo un segundo después, cuando ya se refrescó. */
async function sameplace(page: Page, place: number) {
  const now = () => page.evaluate(() => Math.round(window.scrollY))
  await expect.poll(now, { message: "vuelve a la misma altura" }).toBe(place)
  await page.waitForTimeout(1_000)
  expect(await now(), "y no se mueve al refrescarse").toBe(place)
}

test("a 390 px, al volver de un pedido la lista sigue donde estaba", async ({ browser }) => {
  await as("rosa")
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
    locale: "es-PE",
    timezoneId: "America/Lima",
    reducedMotion: "reduce",
  })
  const page = await context.newPage()
  // Una lista larga, como la de una tienda real: los pedidos de siempre, repetidos antes de ellos.
  // Con pocos, la espera ya mide lo mismo que la lista y no se vería si pierde su lugar.
  let slow = 0
  await page.route(/\/api\/stores\/[^/]+\/orders\?/, async (route) => {
    const response = await route.fetch()
    const body = (await response.json()) as { orders: { id: string }[] }
    const copies = Array.from({ length: 30 }, (_, n) => {
      const order = body.orders[n % body.orders.length]!
      return { ...order, id: `${order.id}-${n}` }
    })
    if (slow) await new Promise((done) => setTimeout(done, slow))
    await route.fulfill({ response, json: { ...body, orders: [...copies, ...body.orders] } })
  })
  await page.goto(`${WEB}${BASE}/orders?view=all`)
  const last = page.locator('a[id^="order-"]').last()
  await expect(last).toBeVisible()
  const toTheEnd = () =>
    expect(async () => {
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
      const place = await page.evaluate(() => window.scrollY)
      expect(place, "la lista se desliza").toBeGreaterThan(2000)
    }).toPass({ timeout: 10_000 })
  for (const back of ["Volver a Pedidos", "Atrás"]) {
    await toTheEnd()
    const place = await page.evaluate(() => Math.round(window.scrollY))
    await last.tap()
    await expect(page).toHaveURL(/\/orders\/[0-9a-f-]{36}$/)
    // En el celular se sale con la flecha junto al título; hace lo mismo que «Volver a Pedidos».
    const link = page.getByRole("button", { name: "Volver a Pedidos" })
    await expect(link).toBeVisible()
    // Su página empieza arriba: solo se repone el lugar al volver.
    expect(await page.evaluate(() => window.scrollY)).toBe(0)
    if (back === "Atrás") await page.goBack()
    else await link.tap()
    await expect(page).toHaveURL(/\/orders\?view=all$/)
    await expect(last).toBeInViewport()
    // Exacto, no solo a la vista: al volver la lista se refresca en silencio, y la barra
    // «Actualizando…» que aparecía y se iba arriba la dejaba 49 px más arriba.
    await sameplace(page, place)
  }
  // Tras un buen rato en el pedido, la lista ya no está guardada: se carga otra vez y, al
  // aparecer, queda en el mismo lugar.
  await page.clock.install()
  await toTheEnd()
  await last.tap()
  const link = page.getByRole("button", { name: "Volver a Pedidos" })
  await expect(link).toBeVisible()
  await page.clock.fastForward("10:00")
  slow = 400
  await link.tap()
  await expect(page).toHaveURL(/\/orders\?view=all$/)
  await expect(last).toBeInViewport()
  await context.close()
})
