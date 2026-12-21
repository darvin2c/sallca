import { mkdirSync } from "node:fs"
import { resolve } from "node:path"
import { expect, type Page, test } from "@playwright/test"
import { ACCOUNT, API_PORT, WEB } from "./environment"

/**
 * «Cancelar el plan» del Dueño (decisión del dueño, 20 dic 2026), en una tienda propia para no
 * detener a Sofi en las demás: dice qué se cobra y qué pasa antes de confirmar, «Seguir con el
 * plan» no cambia nada, al confirmar queda «Cancelación pedida» hasta que la administración lo
 * dice y, cancelada, la tienda sigue abierta con «Volver a mi plan». Escritorio y 390 px.
 */

const API = `http://127.0.0.1:${API_PORT}`
const SHOTS = resolve("capturas")
const PHONE = { width: 390, height: 844 }

test.describe.configure({ mode: "serial" })

let storeId = ""
let headers: Record<string, string> = {}

async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { ...headers, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true)
  return (text ? JSON.parse(text) : {}) as T
}

/** Lo que diría la administración del plan de la tienda (el arnés vuelve a preguntar). */
async function adminSays(status: "active" | "canceled") {
  const response = await fetch(`${ACCOUNT}/__plan/${storeId}/${status}`, { method: "POST" })
  expect(response.ok).toBe(true)
}

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true })
  await page.screenshot({ path: resolve(SHOTS, `${name}.png`), fullPage: true })
}

test.beforeAll(async () => {
  await fetch(`${ACCOUNT}/__como/paola`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  headers = { origin: WEB, authorization: `Bearer ${token}` }
  await api("GET", "/api/me")
  const created = await api<{ store: { id: string } }>("POST", "/api/stores", {
    name: "Bolsos Paola",
    link: "bolsos-paola",
    currency: "PEN",
    country: "PE",
  })
  storeId = created.store.id
  // Sofi encendida, para ver que el plan la detiene.
  await api("PATCH", `/api/stores/${storeId}/sofi/status`, { enabled: true })
  await adminSays("active")
})

test.beforeEach(async () => {
  await fetch(`${ACCOUNT}/__como/paola`, { method: "POST" })
})

test("dice lo que se cobra antes de confirmar y «Seguir con el plan» no cambia nada", async ({
  page,
}) => {
  await page.goto(`/s/${storeId}/settings/plan`)
  const section = page.getByRole("region", { name: "Cancelar el plan" })
  await expect(section).toContainText("Se cobra solo lo que Sofi ya usó")
  await expect(section).toContainText("Tu tienda sigue abierta")
  await section.getByRole("button", { name: "Cancelar el plan" }).click()
  const dialog = page.getByRole("alertdialog", { name: "¿Cancelar el plan?" })
  await expect(dialog).toContainText("No se cobra la cuota de este mes ni ninguna otra")
  // El cobro del arnés está por pagar: se dice que sigue pendiente.
  await expect(dialog).toContainText("Lo que ya debes (USD 23.80) sigue pendiente")
  // Con la cifra de hoy: lo que pasó del saldo.
  await expect(dialog).toContainText("hoy, USD 9 sin impuestos")
  await shot(page, "1440-cancelar-plan-confirmar")
  await dialog.getByRole("button", { name: "Seguir con el plan" }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText("Cancelación pedida")).toHaveCount(0)
})

test("en el celular: al confirmar queda pedida, y cancelada la tienda sigue abierta", async ({
  page,
}) => {
  await page.setViewportSize(PHONE)
  await page.goto(`/s/${storeId}/settings/plan`)
  await page
    .getByRole("region", { name: "Cancelar el plan" })
    .getByRole("button", { name: "Cancelar el plan" })
    .click()
  const dialog = page.getByRole("alertdialog", { name: "¿Cancelar el plan?" })
  await shot(page, "390-cancelar-plan-confirmar")
  await dialog.getByRole("button", { name: "Cancelar el plan" }).click()
  await expect(dialog).toHaveCount(0)
  // La respuesta está en la tarjeta del plan, a la vista: pedida, sin topes ni cierre de mes.
  const card = page.locator("#plan-tarjeta")
  await expect(card.getByText("Cancelación pedida", { exact: true })).toBeInViewport()
  await expect(card).toContainText("falta que gestorIA lo confirme")
  await expect(card.getByText("Ese día sale tu cobro.")).toHaveCount(0)
  // Ya pedida, no se ofrece otra vez.
  await expect(page.getByRole("region", { name: "Cancelar el plan" })).toHaveCount(0)
  // La tarjeta queda a la vista, sin el aviso encima.
  await expect(page.getByText("Pediste cancelar el plan.")).toBeHidden({ timeout: 10_000 })
  await shot(page, "390-cancelar-plan-pedida")

  // La administración la cancela: lo dice el plan, Sofi no atiende y se puede volver.
  await adminSays("canceled")
  await page.reload()
  await expect(page.getByText("Cancelación pedida", { exact: true })).toHaveCount(0)
  await expect(card.getByText("Cancelada", { exact: true })).toBeVisible()
  await expect(card).toContainText("no habrá cuotas nuevas")
  // El cobro del arnés sigue por pagar: se dice cuánto y dónde.
  await expect(card).toContainText("sigue en «Por pagar»")
  await expect(page.getByRole("button", { name: "Volver a mi plan" })).toBeVisible()
  // Sin más cobros: no se dice cuándo cierra el mes ni se ofrece otro tope.
  await expect(page.getByText("Ese día sale tu cobro.")).toHaveCount(0)
  await expect(page.getByRole("button", { name: /Pedir (otro|un) tope/ })).toHaveCount(0)
  await shot(page, "390-cancelar-plan-cancelada")
  // Sofi: el aviso dice por qué y su tarjeta no dice que atiende.
  await page.goto(`/s/${storeId}/sofi`)
  await expect(page.getByText(/se pidió cancelar el plan de la tienda/)).toBeVisible()
  await expect(page.getByText("Detenida", { exact: true })).toBeVisible()
  await shot(page, "390-cancelar-plan-sofi")
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, "1440-cancelar-plan-sofi")
  await page.goto(`/s/${storeId}/settings/plan`)
  await expect(card.getByText("Cancelada", { exact: true })).toBeVisible()
  await shot(page, "1440-cancelar-plan-cancelada")
  // La tienda sigue abierta: sus pedidos se ven.
  await page.goto(`/s/${storeId}/orders`)
  await expect(page.getByRole("heading", { name: "Pedidos" }).first()).toBeVisible()
})
