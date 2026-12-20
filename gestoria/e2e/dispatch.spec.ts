import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Locator, type Page, test } from "@playwright/test"
import {
  ACCOUNT,
  API_PORT,
  actionSheet,
  STORE_ID,
  surface,
  WEB,
  type Who,
  withoutWebGL2,
} from "./environment"

/**
 * Despachos y Caja en un navegador (lienzo de Despachos; antes, «gestorIA como odentIA», tableros
 * 6, 17, 23 y 24), contra su servidor y su base de verdad:
 * - El día por etapas: «Te toca en entregas» (Ana, con su pago por confirmar), «Por empacar» por
 *   franja (Jorge, que no se entregó, con su motivo y su cobro; Valeria, de 14 a 18 h) y lo demás.
 *   Cada pedido una sola vez por vista; los filtros, «Repartidores», «Mapa» y la semana.
 * - «Cambiar el día» con el teclado y a 390 px, desde el ⋯ del cajón: Valeria pasa a mañana.
 * - «Salió» y «Cobrar y entregar» desde el cajón: lo cobrado en efectivo queda a nombre de Kevin y
 *   en Caja se recibe con «Recibí», con la diferencia escrita.
 * - El Yape de Ana se confirma en el mismo paso de entregar: sin pago confirmado no se entrega.
 * - «Avisar» abre el WhatsApp con el mensaje y queda «enviado por usted».
 * Cada pantalla en escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve("capturas")
const DESKTOP = { width: 1366, height: 860 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
const API = `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}`

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  // Lo que se ve, sin `fullPage`: estirar la página para la foto mueve el deslizador de días.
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

/** Quién entra con la cuenta de mentira. */
async function as(who: Who) {
  const response = await fetch(`${ACCOUNT}/__como/${who}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

// biome-ignore lint/suspicious/noExplicitAny: el recorrido lee respuestas JSON de forma libre
type Json = Record<string, any>

async function send(method: string, path: string, body?: unknown | FormData): Promise<Json> {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const form = body instanceof FormData
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      origin: WEB,
      ...(body === undefined || form ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }),
  })
  const json = (await response.json()) as Json
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

const MORNING = { start: 9 * 60, end: 13 * 60 }
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

test.describe.configure({ mode: "serial" })

const setup = { efectivo: "", yape: "", reparto: "", variant: "", today: "" }
const orders = {
  jorge: { id: "", number: "" },
  valeria: { id: "", number: "" },
  ana: { id: "", number: "" },
  fatima: { id: "", number: "" },
}

/** La tarjeta de un pedido en Despachos: cada pedido sale una sola vez por vista. */
const cardOf = (page: Page, number: string): Locator =>
  page.locator("[data-delivery]").filter({ hasText: number })

/** El cajón del pedido, abierto encima o al lado. */
const drawerOf = (page: Page, number: string): Locator => surface(page, `Pedido ${number}`)

/**
 * Terminada la acción, el pedido que ya estaba abierto sigue abierto y actualizado (se vuelve a
 * donde se estaba): se cierra para seguir con las entregas.
 */
async function closeOrder(page: Page, number: string) {
  const drawer = drawerOf(page, number)
  await expect(drawer).toBeVisible()
  await drawer
    .getByRole("button", { name: /^Volver|^Cerrar/ })
    .first()
    .click()
  await expect(drawer).toHaveCount(0)
}

/**
 * Abre lo que se pide en el cajón: el botón de «Te toca» si es lo que toca (el ⋯ ya no lo repite)
 * o, si no, esa corrección del ⋯.
 */
async function fromMenu(page: Page, number: string, item: string) {
  const drawer = drawerOf(page, number)
  const more = drawer.getByRole("button", { name: `Más: corregir el pedido ${number}` })
  const main = drawer
    .getByRole("region", { name: "Te toca" })
    .getByRole("button", { name: item, exact: true })
  await expect(more.or(main).first()).toBeVisible()
  if (await main.isVisible()) return main.click()
  await more.click()
  await page.getByRole("menuitem", { name: item, exact: true }).click()
}

test.beforeAll(async () => {
  await as("rosa")
  await send("PATCH", "/time-slots", { slots: [MORNING, AFTERNOON] })
  setup.efectivo = (
    await send("POST", "/payment-methods", {
      name: "Efectivo en la puerta",
      typeCode: "10",
      collection: "on_delivery",
    })
  ).method.id
  setup.yape = (
    await send("POST", "/payment-methods", {
      name: "Yape a la tienda",
      typeCode: "68",
      collection: "proof",
    })
  ).method.id
  setup.reparto = (
    await send("POST", "/delivery-methods", {
      name: "Reparto propio",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
      acceptsPayOnDelivery: true,
    })
  ).method.id
  const product = (
    await send("POST", "/products", {
      name: "Botín de cuero",
      listPriceCents: 15900,
      options: [{ name: "Talla", values: ["40"] }],
    })
  ).product.id as string
  setup.variant = (await send("GET", `/products/${product}`)).product.variants[0].id
  await send("POST", `/variants/${setup.variant}/movements`, { kind: "entry", quantity: 5 })
  // Otros recorridos (Entregas) cambian quién paga el viaje fallido: aquí, la primera vez, la tienda.
  await send("PATCH", "/delivery/rules", { failedTrip: "first_store" })
  setup.today = (await send("GET", "/dispatch")).today
  // Botín S/ 159 + envío S/ 10 = S/ 169, en efectivo al recibir.
  const make = async (customerName: string) => {
    const order = (
      await send("POST", "/orders", {
        customerName,
        customerPhone: "+51 987 654 321",
        channel: "whatsapp",
        address: "Av. Sáenz Peña 820, Callao",
        lines: [{ variantId: setup.variant, quantity: 1 }],
        deliveryMethodId: setup.reparto,
        paymentMethodId: setup.efectivo,
        deliverOn: setup.today,
      })
    ).order as Json
    return { id: order.id as string, number: order.number as string }
  }
  orders.jorge = await make("Jorge Salinas")
  orders.valeria = await make("Valeria Soto")
  orders.ana = await make("Ana Torres")
  await send("POST", `/orders/${orders.jorge.id}/reschedule`, {
    deliverOn: setup.today,
    slot: MORNING,
    courier: { name: "Kevin" },
  })
  await send("POST", `/orders/${orders.jorge.id}/shipped`, {})
  await send("POST", `/orders/${orders.jorge.id}/not-delivered`, {
    reason: "No contestó",
    deliverOn: setup.today,
  })
  await send("POST", `/orders/${orders.valeria.id}/reschedule`, {
    deliverOn: setup.today,
    slot: AFTERNOON,
    courier: { name: "Kevin" },
  })
  // Fátima eligió Yape y todavía no paga: sale hoy con su etapa, «Por pagar», para verla venir.
  orders.fatima = {
    ...(await (async () => {
      const order = (
        await send("POST", "/orders", {
          customerName: "Fátima Rojas",
          customerPhone: "+51 987 654 322",
          channel: "whatsapp",
          address: "Av. Angamos 1550, Surquillo",
          lines: [{ variantId: setup.variant, quantity: 1 }],
          deliveryMethodId: setup.reparto,
          paymentMethodId: setup.yape,
          deliverOn: setup.today,
        })
      ).order as Json
      return { id: order.id as string, number: order.number as string }
    })()),
  }
  // Ana mandó su Yape al número de la tienda: espera a una persona.
  const receipt = new FormData()
  receipt.set("amountCents", "16900")
  receipt.set("methodId", setup.yape)
  await send("POST", `/orders/${orders.ana.id}/receipt`, receipt)
})

test.afterAll(async () => {
  await as("rosa")
  await send("POST", `/orders/${orders.jorge.id}/cancel`, { reason: "Fin del recorrido" })
  await send("POST", `/orders/${orders.fatima.id}/cancel`, { reason: "Fin del recorrido" })
  // Las franjas, los medios y el reparto se quitan: los demás recorridos arman los suyos.
  await send("PATCH", "/time-slots", { slots: [] })
  for (const id of [setup.efectivo, setup.yape])
    await send("PATCH", `/payment-methods/${id}`, { isActive: false })
  await send("PATCH", `/delivery-methods/${setup.reparto}`, { isActive: false })
})

test("el día por etapas: lo que te toca, lo que no se entregó en su franja, los filtros y Kevin", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/dispatch`)
  await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()
  // Hoy, en la fila de arriba, con «Día | Semana» y las vistas «Mapa · Etapas · Repartidores»;
  // Etapas es la de siempre.
  await expect(page.getByText(/^Hoy, /)).toBeVisible()
  await expect(page.getByRole("tab", { name: "Día", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(page.getByRole("tab", { name: "Etapas", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )

  // Las columnas, en su orden; lo que te toca primero.
  const columns = [
    "Te toca en entregas",
    "Por empacar",
    "Listas para salir",
    "En camino",
    "Entregadas",
  ]
  await expect(page.getByRole("region", { name: /^Entregadas/ })).toBeVisible()
  const titles = await page.getByRole("heading", { level: 2 }).allTextContents()
  expect(titles.map((t) => columns.find((c) => t.startsWith(c)))).toEqual(columns)
  const todo = page.getByRole("region", { name: /^Te toca en entregas/ })
  const pack = page.getByRole("region", { name: /^Por empacar/ })

  const ana = todo.locator("[data-delivery]").filter({ hasText: orders.ana.number })
  // El cobro lo dice el nombre de la tarjeta (ya no se pinta en ella; el cajón lo muestra).
  await expect(ana.getByRole("button", { name: /Por confirmar S\/ 169/ })).toBeVisible()
  await expect(ana.getByRole("button", { name: "Confirmar el pago: Ana Torres" })).toBeVisible()
  // Jorge no se entregó: su nuevo día es hoy y lo que toca es empacarlo otra vez, con su motivo,
  // su repartidor y su cobro; «Cambiar el día» sigue en el ⋯ del cajón.
  const jorge = pack.locator("[data-delivery]").filter({ hasText: orders.jorge.number })
  // Ya se prepara otra vez: lo de antes va en gris, «Antes no se entregó: No contestó».
  await expect(jorge).toContainText("Antes no se entregó: No contestó")
  await expect(jorge).toContainText("Kevin")
  await expect(jorge.getByRole("button", { name: /Al recibir S\/ 169/ })).toBeVisible()
  await expect(jorge.getByRole("button", { name: "Empacar: Jorge Salinas" })).toBeVisible()
  // «Por empacar» va en el orden de las franjas (con más de 10, además, con la franja de título,
  // como el prototipo).
  const afternoon = pack.locator("[data-delivery]").filter({ hasText: orders.valeria.number })
  await expect(afternoon).toContainText("14–18 h")
  await expect(afternoon).toContainText("Preparando")
  const lines = await pack.locator("[data-delivery]").allTextContents()
  const at = (slot: string) => lines.findIndex((t) => t.includes(slot))
  expect(at("9–13 h")).toBeGreaterThanOrEqual(0)
  expect(at("14–18 h")).toBeGreaterThan(at("9–13 h"))
  await shot(page, "despachos-dia-escritorio")

  // «Filtros» filtra el día; tocar la opción otra vez lo quita.
  await page.getByRole("button", { name: "Filtros", exact: true }).click()
  await page.getByRole("button", { name: /^Por pagar/ }).click()
  await expect(page).toHaveURL(/step=to_pay/)
  await page.keyboard.press("Escape")
  await expect(cardOf(page, orders.fatima.number)).toBeVisible()
  await expect(cardOf(page, orders.valeria.number)).toHaveCount(0)
  await page.getByRole("button", { name: "Filtros: 1 puestos" }).click()
  await page.getByRole("button", { name: "Limpiar", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(cardOf(page, orders.valeria.number)).toBeVisible()

  // Filtrar por Kevin deja lo suyo: Valeria y Jorge, no Ana.
  await page.getByRole("button", { name: "Filtros", exact: true }).click()
  await page.getByRole("button", { name: /^Kevin [0-9]+$/ }).click()
  await page.keyboard.press("Escape")
  await expect(cardOf(page, orders.valeria.number)).toBeVisible()
  await expect(cardOf(page, orders.jorge.number)).toBeVisible()
  await expect(cardOf(page, orders.ana.number)).toHaveCount(0)
  await page.getByRole("button", { name: "Filtros: 1 puestos" }).click()
  await page.getByRole("button", { name: "Limpiar", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(cardOf(page, orders.ana.number)).toBeVisible()

  // «Repartidores»: Kevin con sus paradas y lo que cobra en la puerta; Ana, sin repartidor.
  await page.getByRole("tab", { name: "Repartidores", exact: true }).click()
  const kevin = page.getByRole("region", { name: "Kevin", exact: true })
  await expect(kevin.locator("[data-delivery]")).toHaveCount(2)
  await expect(kevin).toContainText("Cobra en la puerta")
  await expect(page.getByRole("region", { name: /^Sin repartidor/ })).toContainText("Ana Torres")

  await page.setViewportSize(PHONE)
  await page.getByRole("tab", { name: "Etapas", exact: true }).click()
  await expect(jorge).toBeVisible()
  await noSideScroll(page)
  await shot(page, "despachos-dia-telefono")

  // Ventas entrega pero no ve Caja.
  await as("lucia")
  await page.setViewportSize(DESKTOP)
  await page.reload()
  await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()
  await expect(page.getByRole("link", { name: "Caja" })).toHaveCount(0)
})

test("el diseño nuevo: Etapas, Repartidores y Mapa, la semana, «Te toca» en el cajón y cada pedido una vez", async ({
  page,
}) => {
  await as("rosa")
  await withoutWebGL2(page)
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto(`${BASE}/dispatch`)
  await expect(page.getByRole("region", { name: /^Entregadas/ })).toBeVisible()
  const view = (name: string) => page.getByRole("tab", { name, exact: true })

  // Cada pedido sale una sola vez por vista: Etapas no repite a nadie. Lo que te toca (Ana) sale en
  // «Te toca en entregas»; la columna de su etapa no lo repite ni lo nombra.
  for (const number of Object.values(orders).map((o) => o.number))
    await expect(cardOf(page, number)).toHaveCount(1)
  await expect(
    page.getByRole("region", { name: /^Por empacar/ }).getByText(/más en Te toca/),
  ).toHaveCount(0)
  await expect(
    page
      .getByRole("region", { name: /^Te toca en entregas/ })
      .locator("[data-delivery]")
      .filter({ hasText: orders.ana.number }),
  ).toHaveCount(1)
  await expect(view("Etapas")).toHaveAttribute("aria-selected", "true")

  // Repartidores: el botón queda seleccionado y la vista, en la dirección; Kevin con lo suyo.
  await view("Repartidores").click()
  await expect(view("Repartidores")).toHaveAttribute("aria-selected", "true")
  await expect(view("Etapas")).toHaveAttribute("aria-selected", "false")
  await expect(page).toHaveURL(/show=couriers/)
  await expect(page.getByRole("region", { name: "Kevin", exact: true })).toContainText(
    orders.jorge.number,
  )
  for (const number of Object.values(orders).map((o) => o.number))
    await expect(cardOf(page, number)).toHaveCount(1)

  // A 1024 px la barra pasa a dos filas: el tablero llena lo que queda y la página no se desliza.
  for (const size of [
    { width: 1024, height: 768 },
    { width: 1440, height: 850 },
  ]) {
    await page.setViewportSize(size)
    await expect
      .poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight))
      .toBe(0)
  }

  // Mapa: el botón, la dirección y los dos paneles; sin WebGL2 queda el mapa sencillo.
  await view("Mapa").click()
  await expect(view("Mapa")).toHaveAttribute("aria-selected", "true")
  await expect(page).toHaveURL(/show=map/)
  await expect(page.getByLabel("Mapa de las entregas del día")).toBeVisible()
  await expect(page.getByRole("complementary", { name: "Pedidos" })).toBeVisible()
  await expect(page.getByRole("complementary", { name: "Repartidores" })).toBeVisible()
  await noSideScroll(page)
  await shot(page, "despachos-dia-mapa-1440")
  await view("Etapas").click()
  await expect(view("Etapas")).toHaveAttribute("aria-selected", "true")
  await expect(page).not.toHaveURL(/show=/)

  // La semana: siete días, hoy resaltado con sus entregas; sin las vistas del día.
  await page.getByRole("tab", { name: "Semana", exact: true }).click()
  await expect(page).toHaveURL(/view=week/)
  await expect(page.getByRole("tab", { name: "Semana", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(view("Etapas")).toHaveCount(0)
  await expect(
    page.getByRole("button", { name: /^Abrir el día .*, hoy: \d+ entregas?/ }),
  ).toBeVisible()
  await expect(cardOf(page, orders.ana.number)).toHaveCount(1)
  await noSideScroll(page)
  await shot(page, "despachos-semana-1440")
  // Tocar la cabeza de hoy vuelve a ese día.
  await page.getByRole("button", { name: /^Abrir el día .*, hoy: / }).click()
  await expect(page).not.toHaveURL(/view=week/)
  await expect(view("Etapas")).toBeVisible()

  // Abrir un pedido desde su tarjeta: el cajón con «Te toca» y lo que toca (confirmar el Yape).
  await cardOf(page, orders.ana.number)
    .getByRole("button", { name: /^Abrir: Ana Torres/ })
    .click()
  const drawer = drawerOf(page, orders.ana.number)
  const toDo = drawer.getByRole("region", { name: "Te toca" })
  await expect(toDo).toBeVisible()
  // La caja dice qué pasa y tiene un solo botón; el formulario se abre aparte.
  await expect(toDo.getByRole("button", { name: /^Confirmar el pago/ })).toBeVisible()
  // Sin chat de venta (el pedido se anotó a mano), «Escribirle» no aparece; «Cambiar el pedido», sí.
  await expect(drawer.getByRole("button", { name: "Escribirle" })).toHaveCount(0)
  await expect(drawer.getByRole("button", { name: "Cambiar el pedido" })).toBeVisible()
  await shot(page, "despachos-te-toca-1440")

  // Abierto sin pedir nada, primero se ve la caja y después se pulsa su botón: nada se abre solo.
  await page.goto(`${BASE}/dispatch?order=${orders.ana.id}`)
  const box = drawerOf(page, orders.ana.number).getByRole("region", { name: "Te toca" })
  await expect(box).toContainText("Confirma el Yape a la tienda de Ana")
  await expect(
    page.getByRole("button", { name: "Confirmar el pago · S/ 169", exact: true }),
  ).toHaveCount(0)
  await box.getByRole("button", { name: "Confirmar el pago" }).click()
  await expect(
    page.getByRole("button", { name: "Confirmar el pago · S/ 169", exact: true }),
  ).toBeVisible()
  await expect(page).toHaveURL(/action=confirm/)
})

test("«Te toca» de la Bandeja trae el chat de un pedido de Entregas, las sin chat y el volver", async ({
  page,
}) => {
  await as("rosa")
  // Eliana sí tiene chat (de la Bandeja) y su Yape espera confirmación; Ana, a mano, no tiene chat.
  const { conversationId } = (await (
    await fetch(`${ACCOUNT}/__inbox?hilo=entregas&nombre=Eliana%20de%20Entregas`, {
      method: "POST",
    })
  ).json()) as { conversationId: string }
  let elena = { id: "", number: "" }
  try {
    const order = (
      await send("POST", "/orders", {
        customerName: "Eliana de Entregas",
        customerPhone: "+51 987 654 323",
        channel: "messenger",
        address: "Jr. Lampa 120, Lima",
        lines: [{ variantId: setup.variant, quantity: 1 }],
        deliveryMethodId: setup.reparto,
        paymentMethodId: setup.yape,
        deliverOn: setup.today,
        conversationId,
      })
    ).order as Json
    elena = { id: order.id as string, number: order.number as string }
    const receipt = new FormData()
    receipt.set("amountCents", "16900")
    receipt.set("methodId", setup.yape)
    await send("POST", `/orders/${elena.id}/receipt`, receipt)

    // La columna de Despachos (Etapas, hoy): cuántas tarjetas tiene «Te toca en entregas».
    await page.setViewportSize({ width: 1440, height: 850 })
    await page.goto(`${BASE}/dispatch`)
    const column = page.getByRole("region", { name: /^Te toca en entregas/ })
    await expect(column.locator("[data-delivery]").filter({ hasText: elena.number })).toHaveCount(1)
    await expect(
      column.locator("[data-delivery]").filter({ hasText: orders.ana.number }),
    ).toHaveCount(1)
    const cards = await column.locator("[data-delivery]").count()
    expect(cards).toBeGreaterThanOrEqual(2)

    // En la Bandeja, «Te toca» trae el chat de Eliana con su paso y lo que toca; los pedidos sin
    // chat se cuentan abajo, con el enlace a Entregas.
    await page.goto(`${BASE}/inbox`)
    await expect(page.getByRole("tab", { name: /^Te toca/ })).toHaveAttribute(
      "aria-selected",
      "true",
    )
    const chats = page.getByRole("button", { name: /Eliana de Entregas/ })
    await expect(chats).toHaveCount(1)
    await expect(chats.first()).toContainText("Pago por confirmar: Confirmar el pago")
    const more = page.getByRole("link", { name: /más sin chat: míralas en Entregas ›$/ })
    await expect(more).toBeVisible()

    // Abrir el chat enseña el pedido de la misma columna.
    await chats.first().click()
    await expect(page.getByRole("region", { name: "Mensajes" })).toContainText("sandalias")
    await expect(page.getByRole("region", { name: "Cómo va" })).toContainText("Pago")

    // El enlace lleva a Despachos.
    await more.click()
    await expect(page).toHaveURL(/\/dispatch/)
    await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()

    // De Despachos al chat y de vuelta: «Volver a Entregas» deja la pantalla como estaba.
    await cardOf(page, elena.number)
      .getByRole("button", { name: /^Abrir: Eliana/ })
      .click()
    await drawerOf(page, elena.number).getByRole("button", { name: "Escribirle" }).click()
    await expect(page).toHaveURL(/\/inbox\?.*from=dispatch/)
    await expect(page.getByRole("region", { name: "Mensajes" })).toContainText("sandalias")
    await page.getByRole("button", { name: /^Volver a Entregas/ }).click()
    await expect(page).toHaveURL(/\/dispatch/)
    await expect(page.getByRole("heading", { name: "Entregas", level: 1 })).toBeVisible()
  } finally {
    if (elena.id) await send("POST", `/orders/${elena.id}/cancel`, { reason: "Fin del recorrido" })
    await fetch(`${ACCOUNT}/__inbox`, { method: "DELETE" })
  }
})

test("«Cambiar el día» con el teclado, a 390 px: Valeria pasa a mañana, de 9 a 13 h", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  const valeria = cardOf(page, orders.valeria.number)
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).focus()
  await page.keyboard.press("Enter")
  // Tocar la tarjeta abre su cajón sin acción: «Te toca» dice lo que toca (empacar) con su botón;
  // «Cambiar el día» está en su ⋯.
  const drawer = drawerOf(page, orders.valeria.number)
  const toca = drawer.getByRole("region", { name: "Te toca" })
  await expect(toca.getByRole("button", { name: "Empacar", exact: true })).toBeVisible()
  const more = drawer.getByRole("button", {
    name: `Más: corregir el pedido ${orders.valeria.number}`,
  })
  await more.focus()
  await page.keyboard.press("Enter")
  const item = page.getByRole("menuitem", { name: "Cambiar el día", exact: true })
  await expect(item).toBeVisible()
  await item.press("Enter")
  // «Cambiar el día» abre su caja con las opciones cortas; otra franja va en «Elegir otro día», que
  // trae ahí mismo el formulario entero.
  const quick = actionSheet(page, "Cambiar el día")
  await expect(quick.getByRole("heading", { name: "Cambiar el día", exact: true })).toBeVisible()
  await quick.getByRole("button", { name: /^Elegir otro día/ }).press("Enter")
  const move = actionSheet(page, "Cambiar el día")
  await expect(move).toBeVisible()
  await move.getByRole("button", { name: "Mañana", exact: true }).press("Enter")
  await expect(move.getByRole("button", { name: "Mañana", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  )
  await move.getByRole("radio", { name: "9–13 h", exact: true }).press("Space")
  await expect(move.getByRole("radio", { name: "9–13 h", exact: true })).toBeChecked()
  // «Que Sofi le avise» viene marcada, con el texto a la vista.
  await expect(move.getByRole("checkbox", { name: "Que Sofi le avise" })).toBeChecked()
  await noSideScroll(page)
  await shot(page, "despachos-pasar-a-telefono")
  await move.getByRole("button", { name: "Cambiar el día", exact: true }).press("Enter")
  await expect(move).toHaveCount(0)
  // El pedido ya estaba abierto: se vuelve a él, con su día nuevo, y «Volver» deja la lista.
  await expect(drawer).toBeVisible()
  await drawer
    .getByRole("button", { name: /^Volver|^Cerrar/ })
    .first()
    .press("Enter")
  await expect(drawer).toHaveCount(0)
  await expect(
    page.locator("[data-delivery]").filter({ hasText: orders.valeria.number }),
  ).toHaveCount(0)
  await page.goto(`${BASE}/dispatch?day=${addDays(setup.today, 1)}`)
  // Mañana, en «Por empacar», en la franja de 9 a 13 h.
  await expect(
    page
      .getByRole("region", { name: /^Por empacar/ })
      .locator("[data-delivery]")
      .filter({ hasText: orders.valeria.number }),
  ).toContainText("9–13 h")
  await noSideScroll(page)
  await shot(page, "despachos-manana-telefono")
})

test("«Salió», «Cobrar y entregar» y «Recibí» en Caja, con la diferencia escrita", async ({
  page,
}) => {
  await as("rosa")
  // «Salió» se ofrece con el pedido empacado: se empaca antes, por la API.
  await send("POST", `/orders/${orders.valeria.id}/packed`, {})
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/dispatch?view=day&day=${addDays(setup.today, 1)}`)
  const valeria = cardOf(page, orders.valeria.number)
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).click()
  await fromMenu(page, orders.valeria.number, "Salió")
  // Cada acción va en su propio cajón, encima del pedido.
  // Se llama igual que el botón que la abrió.
  const ship = actionSheet(page, "Salió")
  await expect(ship.getByRole("heading", { name: "Salió", exact: true })).toBeVisible()
  await ship.getByRole("button", { name: "Salió", exact: true }).click()
  await expect(ship).toHaveCount(0)
  await closeOrder(page, orders.valeria.number)
  await expect(valeria.getByText("En camino")).toBeVisible()
  await valeria.getByRole("button", { name: /^Abrir: Valeria Soto/ }).click()
  await fromMenu(page, orders.valeria.number, "Entregar")
  const deliver = actionSheet(page, "Entregar")
  await expect(deliver.getByRole("heading", { name: "Entregar", exact: true })).toBeVisible()
  await expect(deliver.getByLabel("Cobraste")).toHaveValue("169")
  await expect(deliver.getByText("Suma S/ 169: es lo que falta.")).toBeVisible()
  // Menos de lo que falta no se entrega.
  await deliver.getByLabel("Cobraste").fill("150")
  await expect(deliver.getByText("Faltan S/ 19: sin todo el pago no se entrega.")).toBeVisible()
  await deliver.getByRole("button", { name: "Entregar · cobré S/ 150" }).click()
  await expect(deliver.getByText("Lo cobrado tiene que sumar S/ 169.")).toBeVisible()
  await deliver.getByLabel("Cobraste").fill("169")
  await shot(page, "despachos-cobrar-escritorio")
  await deliver.getByRole("button", { name: "Entregar · cobré S/ 169" }).click()
  await expect(deliver).toHaveCount(0)
  await closeOrder(page, orders.valeria.number)

  await page.goto(`${BASE}/cash`)
  await expect(page.getByRole("heading", { name: "Caja", level: 1 })).toBeVisible()
  const kevin = page.getByRole("listitem").filter({ hasText: "Kevin · te entrega S/ 169" })
  await expect(kevin).toContainText(`${orders.valeria.number} · Valeria Soto`)
  await shot(page, "caja-por-recibir-escritorio")
  await page.setViewportSize(PHONE)
  await noSideScroll(page)
  await shot(page, "caja-por-recibir-telefono")
  await kevin.getByRole("button", { name: "Recibir S/ 169" }).click()
  // Lo recibido no se deshace: siempre en un cajón aparte, nunca en la columna.
  const receive = page.getByRole("dialog", { name: "Recibir de Kevin" })
  await expect(receive.getByLabel("Contaste")).toHaveValue("169")
  await receive.getByLabel("Contaste").fill("160")
  await expect(receive.getByText(/Faltan S\/\s9 frente a lo que cobró en efectivo\./)).toBeVisible()
  // Sin motivo no se recibe: nadie lo elige por la persona.
  await receive.getByRole("button", { name: "Recibir S/ 160 · faltan S/ 9" }).click()
  await expect(receive.getByText("Elige por qué no cuadra")).toBeVisible()
  await receive.getByRole("radio", { name: "Otro motivo" }).click()
  await receive.getByLabel("Escribe el motivo").fill("Faltó el vuelto")
  await noSideScroll(page)
  await shot(page, "caja-recibi-telefono")
  await receive.getByRole("button", { name: "Recibir S/ 160 · faltan S/ 9" }).click()
  await expect(receive).toHaveCount(0)
  await expect(page.getByText("Kevin · te entrega")).toHaveCount(0)
  const received = page.getByRole("region", { name: "Recibido" })
  await expect(received).toContainText("Faltó S/ 9 de S/ 169")
  await expect(received).toContainText("«Faltó el vuelto»")
  await page.setViewportSize(DESKTOP)
  await noSideScroll(page)
  await shot(page, "caja-recibido-escritorio")
})

test("el Yape de Ana se confirma en el mismo paso de entregar", async ({ page }) => {
  await as("rosa")
  // «Marcar entregado» se ofrece con el pedido empacado: se empaca antes, por la API.
  await send("POST", `/orders/${orders.ana.id}/packed`, {})
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  const ana = cardOf(page, orders.ana.number)
  await ana.getByRole("button", { name: /^Abrir: Ana Torres/ }).click()
  await fromMenu(page, orders.ana.number, "Entregar")
  // Antes de entregar, el pago por confirmar, en el mismo cajón.
  const deliver = actionSheet(page, /^(Entregar|Confirmar el pago)$/)
  await expect(deliver).toContainText("Yape a la tienda · S/ 169")
  await expect(deliver.getByRole("button", { name: "Entregar", exact: true })).toBeDisabled()
  await noSideScroll(page)
  await shot(page, "despachos-confirmar-pago-telefono")
  // Se confirma con «Confirmar el pago», en el mismo cajón: la captura y lo que llegó. Confirmado,
  // el cajón vuelve a «Entregado».
  await deliver.getByRole("button", { name: "Confirmar el pago" }).click()
  await deliver.getByRole("button", { name: "Confirmar el pago · S/ 169" }).click()
  await expect(deliver.getByRole("button", { name: "Entregar", exact: true })).toBeEnabled()
  await deliver.getByRole("button", { name: "Entregar", exact: true }).click()
  await expect(deliver).toHaveCount(0)
  await closeOrder(page, orders.ana.number)
  // Entregada, pasa a su columna, en una línea (el cobro ya no se pinta en ella: quedó confirmado).
  await expect(
    page
      .getByRole("region", { name: /^Entregadas/ })
      .getByRole("button", { name: /^Abrir: Ana Torres, pedido .*\. Entregado\./ }),
  ).toBeVisible()
  await expect(page.getByRole("region", { name: /^Te toca en entregas/ })).not.toContainText(
    "Ana Torres",
  )
})

test("«Avisar» abre el WhatsApp con el mensaje y queda «enviado por usted»", async ({
  page,
  context,
}) => {
  await as("rosa")
  // «Avisarle» se ofrece con el pedido empacado: se empaca antes, por la API.
  await send("POST", `/orders/${orders.jorge.id}/packed`, {})
  // El WhatsApp no se abre de verdad: se contesta aquí.
  await context.route("https://wa.me/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "WhatsApp" }),
  )
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/dispatch`)
  await cardOf(page, orders.jorge.number)
    .getByRole("button", { name: /^Abrir: Jorge Salinas/ })
    .click()
  await fromMenu(page, orders.jorge.number, "Avisarle desde tu WhatsApp")
  const notice = actionSheet(page, "Avisar a Jorge Salinas")
  await expect(notice.getByRole("heading", { name: "Avisar a Jorge Salinas" })).toBeVisible()
  const text = notice.getByLabel("El mensaje")
  await expect(text).toHaveValue(
    // El monto lleva el espacio que no se corta de Intl, entre «S/» y la cifra.
    new RegExp(
      String.raw`^Hola Jorge, tu pedido ${orders.jorge.number} sale hoy entre 9 y 13 h\. Te lo lleva Kevin\. Al recibir pagas S/\s169\.$`,
    ),
  )
  await noSideScroll(page)
  await shot(page, "despachos-avisar-telefono")
  const opened = context.waitForEvent("page")
  await notice.getByRole("button", { name: "Abrir WhatsApp con el aviso" }).click()
  const whatsapp = await opened
  await expect.poll(() => whatsapp.url()).toContain("https://wa.me/51987654321?text=")
  await whatsapp.close()
  await expect(notice).toHaveCount(0)
  await closeOrder(page, orders.jorge.number)

  await cardOf(page, orders.jorge.number)
    .getByRole("button", { name: /^Abrir: Jorge Salinas/ })
    .click()
  await fromMenu(page, orders.jorge.number, "Ver la página del pedido")
  // La página del pedido: el aviso dice que lo envió la persona, nunca que llegó.
  await expect(
    page.getByRole("heading", { name: `Pedido ${orders.jorge.number} · Jorge Salinas`, level: 1 }),
  ).toBeVisible()
  const sheet = page.getByRole("region", { name: "El seguimiento" })
  await expect(sheet).toContainText("enviado por usted desde su WhatsApp")
  await noSideScroll(page)
  await shot(page, "despachos-avisado-telefono")
})

/** El día `days` después de `day` (ISO 8601). */
function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}
test("el mapa del día muestra a los repartidores, en el celular y en escritorio", async ({
  page,
}) => {
  await as("rosa")
  await withoutWebGL2(page)
  // Punto controlado para recorrer el mapa sin depender de un teléfono ni de la hora de la prueba.
  await page.route("**/dispatch/couriers-live", (route) =>
    route.fulfill({
      json: [
        {
          id: "kevin",
          name: "Kevin",
          phone: null,
          lat: -12.1,
          lng: -77.02,
          recordedAt: new Date().toISOString(),
          pausedAt: null,
          reason: null,
          accuracy: 120,
          mocked: false,
          batteryLow: true,
          stops: [
            {
              code: "0052",
              name: "Rocío",
              zone: "Surco",
              currency: "PEN",
              charge: "paid",
              due: 0,
              point: [-77.02, -12.1],
            },
          ],
        },
      ],
    }),
  )
  await page.setViewportSize({ width: 390, height: 850 })
  await page.goto(`${BASE}/dispatch?show=map`)
  const map = page.getByRole("tab", { name: "Mapa", exact: true })
  await expect(map).toHaveAttribute("aria-selected", "true")
  expect((await map.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByLabel("Mapa de las entregas del día")).toBeVisible()
  // En el celular el mapa llena la pantalla, sin desplazar la página; abajo «Pedidos · N» lleva a
  // Etapas y la pastilla de cada repartidor, a su columna en Repartidores.
  const toStages = page.getByRole("button", { name: /^Pedidos, \d+: .*Ver en Etapas$/ })
  await expect(toStages).toBeVisible()
  expect((await toStages.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  await expect(page.getByRole("button", { name: "Acercar" })).toBeVisible()
  await noSideScroll(page)
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight),
  ).toBeLessThanOrEqual(1)
  await toStages.click()
  await expect(map).toHaveAttribute("aria-selected", "false")
  await expect(page).not.toHaveURL(/show=/)

  // El día de prueba no trae puntos: se les pone uno a las tres últimas entregas (la última es de lo
  // entregado, plegado), para tocarlas en el mapa.
  await page.route(/\/dispatch\?day=/, async (route) => {
    const response = await route.fetch()
    const board = await response.json()
    board.deliveries.slice(-3).forEach((d: { point: [number, number] | null }, i: number) => {
      d.point = [-77.03 + i * 0.01, -12.1 - i * 0.01]
    })
    await route.fulfill({ response, json: board })
  })
  // En escritorio grande, el mismo mapa con sus dos paneles; Kevin, con su estado en vivo.
  await page.setViewportSize({ width: 1440, height: 850 })
  await page.goto(`${BASE}/dispatch?show=map`)
  const couriers = page.getByRole("complementary", { name: "Repartidores" })
  await expect(
    couriers.getByRole("button", { name: "Ver solo la ruta de Kevin", exact: true }),
  ).toBeVisible()
  await expect(page.getByLabel("Mapa de las entregas del día")).toBeVisible()
  await expect(page.getByRole("button", { name: "Acercar" })).toBeVisible()
  await expect(page.getByRole("button", { name: "Alejar" })).toBeVisible()
  await noSideScroll(page)
  // Tocar a Kevin deja en «Pedidos» solo su ruta, con «Ver todas»; tocarlo otra vez también vuelve.
  const kevin = couriers.getByRole("button", { name: "Ver solo la ruta de Kevin", exact: true })
  const orders = page.getByRole("complementary", { name: "Pedidos" })
  await expect(
    couriers.getByText("Toca a un repartidor para ver su ruta en Pedidos."),
  ).toBeVisible()
  await kevin.click()
  await expect(kevin).toHaveAttribute("aria-pressed", "true")
  await expect(orders.getByRole("heading", { name: /^Ruta de Kevin/ })).toBeVisible()
  await expect(couriers.getByText("Toca a un repartidor para ver su ruta en Pedidos.")).toHaveCount(
    0,
  )
  await orders.getByRole("button", { name: "Ver todas" }).click()
  await expect(orders.getByRole("heading", { name: /^Ruta de Kevin/ })).toHaveCount(0)
  await expect(kevin).toHaveAttribute("aria-pressed", "false")
  await kevin.click()
  await kevin.click()
  await expect(orders.getByRole("heading", { name: /^Ruta de Kevin/ })).toHaveCount(0)

  // Un toque en un punto del mapa abre su pedido al lado de «Pedidos», que sigue a la vista (nada
  // salta): la lista baja hasta su fila y la marca. «Repartidores» se recoge en su píldora.
  const pins = page.locator("[data-stop]")
  await expect(pins.first()).toBeVisible()
  const stop = await pins.first().getAttribute("data-stop")
  await pins.first().click({ force: true })
  await expect(page).toHaveURL(new RegExp(`order=${stop}`))
  await expect(page.getByRole("region", { name: /^Pedido / })).toBeVisible()
  await expect(orders).toBeVisible()
  const row = page.locator(`[data-delivery="${stop}"]`)
  await expect(row).toHaveAttribute("data-selected", "true")
  await expect(row).toBeInViewport()
  await expect(couriers).toHaveCount(0)
  const reopen = page.getByRole("button", { name: "Abrir el panel Repartidores" })
  await expect(reopen).toBeVisible()
  const mapBox = await page.getByLabel("Mapa de las entregas del día").boundingBox()
  expect(mapBox?.width).toBeGreaterThan(200)
  await reopen.click()
  await expect(couriers).toBeVisible()
  // En una pantalla de 1280 caben «Pedidos», el pedido y el mapa, porque el menú está angosto. Con el
  // menú abierto no: «Pedidos» se recoge en su píldora para que el punto se vea, y vuelve al tener
  // espacio.
  await page.setViewportSize({ width: 1280, height: 850 })
  await expect(orders).toBeVisible()
  await page.getByRole("button", { name: "Expandir el panel lateral" }).click()
  await expect(orders).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Abrir el panel Pedidos/ })).toBeVisible()
  await page.getByRole("button", { name: "Contraer el panel lateral" }).click()
  await expect(orders).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 850 })
  // Minimizado, un punto lo vuelve a abrir en su fila.
  await page.getByRole("button", { name: "Minimizar el panel Pedidos" }).click()
  await expect(orders).toHaveCount(0)
  await expect(page.getByRole("button", { name: /^Abrir el panel Pedidos/ })).toBeVisible()
})
