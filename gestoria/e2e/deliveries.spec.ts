import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import {
  ACCOUNT,
  API_PORT,
  choose,
  STORE_ID,
  surface,
  WEB,
  type Who,
  withoutWebGL2,
} from "./environment"

/**
 * Entregas con el mapa real (lienzo «Entregas con un mapa real»), en un navegador contra su
 * servidor y su base de verdad. Las teselas de OpenFreeMap se bloquean a propósito: a los 3 segundos
 * queda nuestro fondo propio, y el recorrido no depende de la red de afuera.
 * - Rosa pone su punto con «Usar mi ubicación» (Gamarra, La Victoria), gestorIA propone cuatro zonas
 *   y ella cambia un precio y confirma.
 * - Pasa Surco a otra zona desde «Distritos», con el buscador, y lo deshace.
 * - Con el teclado, llega al mapa y abre un distrito con Enter.
 * - Cambia el envío gratis en «Reglas» viendo «Así lo dirá Sofi» antes de guardar.
 * - Prueba una dirección con sus coordenadas y corrige el distrito.
 * - Vende para enviar eligiendo la dirección de la lista: la zona se pone sola (ADR 0266). Con el
 *   link de la clienta, el pedido guarda además su punto.
 * - Pregunta a Sofi por el envío gratis, abre «Por qué» y «Cambiar».
 * - En el teléfono, la lista primero y «Ver en el mapa» a pantalla completa.
 * En escritorio y a 390 px, sin desborde. Las capturas van a `gestoria/e2e/capturas/`.
 */

const SHOTS = resolve(process.env.CAPTURAS ?? "capturas")
const DESKTOP = { width: 1440, height: 900 }
const PHONE = { width: 390, height: 844 }
const BASE = `/s/${STORE_ID}`
/** Jr. Gamarra 650, La Victoria. */
const GAMARRA = { latitude: -12.0655, longitude: -77.015 }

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

/** Lo que el recorrido arma o deja como estaba, por la API. */
async function call(method: string, path: string, body?: unknown) {
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  const response = await fetch(`http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, origin: WEB, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const json = await response.json()
  expect(response.ok, JSON.stringify(json)).toBe(true)
  return json
}

test.describe.configure({ mode: "serial" })

test.beforeEach(async ({ context }) => {
  // Sin el mapa de calles: se prueba el fondo propio y nada sale a otro dominio.
  await context.route(/tiles\.openfreemap\.org/, (route) => route.abort())
  await context.grantPermissions(["geolocation"])
  await context.setGeolocation(GAMARRA)
})

test("Rosa pone su punto, confirma las zonas que propone gestorIA y las ajusta", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  await page.goto(`${BASE}/settings/delivery`)
  await expect(page.getByRole("heading", { name: "Formas de entrega", level: 1 })).toBeVisible()

  // Sin zonas: «¿Desde dónde despachas?».
  const start = page.getByRole("region", { name: "¿Desde dónde despachas?" })
  await expect(start).toBeVisible()
  await start.getByRole("button", { name: "Usar mi ubicación" }).click()
  await expect(start).toContainText("Tu punto está en La Victoria")
  await expect(start.getByText("Sin el mapa de calles")).toBeVisible({ timeout: 10_000 })
  await shot(page, "entregas-punto-escritorio")
  await start.getByRole("button", { name: "Proponer mis zonas" }).click()

  // La propuesta: cuatro zonas de partida, con «No entrego ahí».
  const proposal = page.getByRole("region", { name: "Tus zonas, de la más cerca a la más lejos" })
  for (const name of ["Cerca", "Media", "Lejos", "Muy lejos"])
    await expect(proposal.getByLabel(`Precio de ${name}`)).toBeVisible()
  await expect(proposal).toContainText("No entrego ahí")
  await proposal.getByLabel("Precio de Cerca").fill("10")
  await shot(page, "entregas-propuesta-escritorio")
  await proposal.getByRole("button", { name: "Confirmar mis zonas" }).click()

  // Las zonas, con su precio, y Lince en la primera.
  const zones = page.getByRole("list", { name: "Zonas" }).first()
  await expect(zones).toContainText("Cerca")
  await expect(zones).toContainText("S/ 10")
  // Otro recorrido deja el reparto apagado, y confirmar las zonas no lo enciende solo: se enciende
  // aquí, confirmando.
  const turnOn = page.getByRole("button", { name: "Encender el reparto" })
  if (await turnOn.isVisible()) {
    await turnOn.click()
    await page.getByRole("button", { name: "Encender", exact: true }).click()
    await expect(page.getByRole("button", { name: "Apagar el reparto" })).toBeVisible()
  }
  await page.getByRole("tab", { name: "Distritos" }).click()
  await page.getByRole("combobox", { name: "Buscar un distrito" }).fill("Surco")
  await page.getByRole("option", { name: /Santiago de Surco/ }).click()
  const surco = surface(page, "Santiago de Surco")
  await surco.getByRole("radio", { name: /Lejos/ }).first().click()
  const move = surco.getByRole("button", { name: /^Pasar a Lejos · S\/ 15$/ })
  await expect(move).toBeVisible()
  await move.click()
  await expect(page.getByText(/Santiago de Surco: ahora Lejos/)).toBeVisible()
  await page.getByRole("button", { name: "Deshacer" }).click()

  // Con el teclado: Tab hasta el mapa, una flecha y Enter abren un distrito.
  const map = page.getByRole("application", { name: /Mapa de tus zonas de entrega/ })
  await map.focus()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("Enter")
  // El cajón del distrito (en escritorio, en la columna lateral), con sus zonas.
  const zoneChoice = page.getByRole("radiogroup", { name: /^Zona de / })
  await expect(zoneChoice).toBeVisible()
  await page.getByRole("button", { name: "Cancelar" }).click()
  await expect(zoneChoice).toHaveCount(0)

  // Una zona en su cajón: el precio de Media.
  await page.getByRole("tab", { name: "Zonas" }).click()
  await page.getByRole("button", { name: "Editar Media" }).click()
  const media = surface(page, "Media")
  await media.getByLabel("Precio").fill("13")
  await shot(page, "entregas-zona-escritorio")
  await media.getByRole("button", { name: "Guardar" }).click()
  await expect(media).toHaveCount(0)
  await expect(zones).toContainText("S/ 13")

  // «Reglas»: el envío gratis, con lo que dirá Sofi antes de guardar.
  await page.getByRole("button", { name: /Editar ?: Reglas/ }).click()
  const rules = surface(page, "Reglas")
  await rules.getByRole("radio", { name: "Gratis desde un monto" }).click()
  await rules.getByLabel("Desde una compra de").fill("150")
  await expect(rules.getByRole("region", { name: "Así lo dirá Sofi" })).toContainText("gratis")
  await shot(page, "entregas-reglas-escritorio")
  // El cajón y la tarjeta se llaman «Reglas»: el cajón se reconoce por su botón de guardar.
  const saveRules = page.getByRole("button", { name: "Guardar reglas" })
  await saveRules.click()
  await expect(saveRules).toHaveCount(0)
  await expect(page.getByRole("region", { name: "Reglas" })).toContainText("Desde S/ 150 de compra")

  // «Probar una dirección»: unas coordenadas en Miraflores, y corregir el distrito.
  const probe = page.getByRole("region", { name: "Probar una dirección" })
  await probe
    .getByRole("combobox", { name: "Distrito de la clienta o su link de Google Maps" })
    .fill("-12.1211, -77.0297")
  // Lo pegado se prueba solo, sin tocar «Probar».
  await expect(probe).toContainText("Miraflores")
  await probe.getByRole("button", { name: "¿No es ese distrito?" }).click()
  await probe.getByRole("combobox", { name: "El distrito de verdad" }).fill("Surquillo")
  await page.getByRole("option", { name: /Surquillo/ }).click()
  await expect(probe).toContainText("Distrito corregido por ti")

  // «Así lo dice Sofi»: el envío gratis, por qué y «Cambiar».
  const sofi = page.getByRole("region", { name: "Así lo dice Sofi" })
  await sofi
    .getByRole("button", { name: /gratis/ })
    .first()
    .click()
  await expect(sofi.getByRole("listitem").last()).toContainText(/gratis|Te faltan/)
  await sofi.getByRole("button", { name: "Por qué" }).last().click()
  await sofi
    .getByRole("button", { name: /Cambiar\s+Reglas/ })
    .first()
    .click()
  await expect(saveRules).toBeVisible()
  await page.keyboard.press("Escape")

  await noSideScroll(page)
  await shot(page, "entregas-completo-escritorio")
})

test("«Vender» para enviar: la dirección se elige de la lista y la zona se pone sola", async ({
  page,
}) => {
  await as("rosa")
  await page.setViewportSize(DESKTOP)
  const { method } = await call("POST", "/payment-methods", {
    name: "Plin",
    typeCode: "68",
    collection: "proof",
  })
  const { product } = await call("POST", "/products", {
    name: "Alpargata de la lista",
    listPriceCents: 12900,
  })
  const found = await call("GET", `/products/${product.id}`)
  await call("POST", `/variants/${found.product.variants[0].id}/movements`, {
    kind: "entry",
    quantity: 1,
  })
  await page.goto(`${BASE}/sell`)
  await page.getByRole("radio", { name: "Para enviar" }).check()
  await page.getByRole("button", { name: /^Alpargata de la lista, / }).click()
  await page.getByRole("button", { name: "Siguiente: la entrega" }).click()
  const sale = page.getByRole("complementary", { name: "La venta" })
  await sale.getByLabel("Nombre").fill("Clienta de la lista")
  await sale.getByRole("radio", { name: /^Reparto/ }).check()
  await expect(
    sale.getByRole("radio", { name: /^(Cerca|Media|Lejos)/, checked: true }),
  ).toHaveCount(0)

  const address = sale.getByRole("combobox", { name: "Dirección" })
  // Las calles se escriben; de la lista sale su distrito, que pone la zona.
  await address.fill("Av Caminos del Inca 1250, Surco")
  await page.getByRole("option", { name: /^Santiago de Surco/ }).click()
  await expect(address).toHaveValue(/^Av Caminos del Inca 1250, Surco/)
  await expect(sale.getByText("Solo encontramos el distrito.")).toBeVisible()
  const zone = sale.getByRole("radio", { name: /^(Cerca|Media|Lejos)/, checked: true })
  await expect(zone).toHaveCount(1)
  // Sin el fondo del mapa no hay calles que mirar: el mapa se quita y la dirección se escribe igual.
  await expect(sale.getByRole("group", { name: /^Mapa:/ })).toHaveCount(0)
  await shot(page, "vender-direccion-escritorio")

  // Su link pone el punto: ese sí se guarda con el pedido.
  await address.fill("Mz B Lt 12 https://www.google.com/maps?q=-12.219483,-76.924391")
  await expect(address).toHaveValue(/^Mz B Lt 12/)
  await expect(address).not.toHaveValue(/https/)
  await expect(sale.getByText("Solo encontramos el distrito.")).toHaveCount(0)
  await expect(zone).toHaveCount(1)
  await sale.getByRole("button", { name: "Plin" }).click()
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname.endsWith("/orders"),
  )
  await sale.getByRole("button", { name: /^Vender/ }).click()
  const { order } = await (await saved).json()
  expect(order.address).toBe("Mz B Lt 12 · https://www.google.com/maps?q=-12.219483,-76.924391")
  await noSideScroll(page)
  // Como estaba: los demás recorridos arman lo suyo.
  await call("POST", `/orders/${order.id}/cancel`, { reason: "Fin del recorrido" })
  await call("PATCH", `/payment-methods/${method.id}`, { isActive: false })
  await call("PATCH", `/products/${product.id}`, { status: { kind: "discontinued" } })
})

test("en el teléfono: la lista primero y el mapa a pantalla completa", async ({ page }) => {
  await as("rosa")
  await withoutWebGL2(page)
  await page.setViewportSize(PHONE)
  await page.goto(`${BASE}/settings/delivery`)
  await expect(page.getByRole("list", { name: "Zonas" }).first()).toContainText("Cerca")
  await noSideScroll(page)
  await shot(page, "entregas-telefono")
  await page.getByRole("button", { name: "Ver en el mapa" }).first().click()
  const full = page.getByRole("dialog", { name: "Tus zonas en el mapa" })
  await expect(full).toBeVisible()
  await expect(full.locator(".leaflet-container [data-district]").first()).toBeVisible()
  await expect(full.getByRole("list", { name: "Zonas" })).toContainText("Cerca")
  await shot(page, "entregas-mapa-telefono")
  await full.getByRole("button", { name: "Cerrar el mapa" }).click()
  await expect(full).toHaveCount(0)
})
