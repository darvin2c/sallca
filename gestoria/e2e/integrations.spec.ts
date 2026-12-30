import { expect, test } from "@playwright/test"
import { ACCOUNT, API_PORT, STORE_ID } from "./environment"

const BASE = `/s/${STORE_ID}/settings`
const MP = `${BASE}/integrations/mercado-pago`
const CULQI = `${BASE}/integrations/culqi`
test.describe.configure({ mode: "serial" })
test("lo conectado arriba, «Agregar conexión» con lo demás, «Cambiar a esta» y Cobros que lleva aquí", async ({
  page,
}) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  const mp = (over: Record<string, unknown> = {}) => ({
    provider: "mercadopago",
    state: "conectada",
    mode: "test",
    account: "Cuenta QA",
    hint: "4512",
    inUse: true,
    trialPaid: true,
    ...over,
  })
  // Lo que responde el servidor de las pasarelas de la tienda (cada estado, sin tocar la base).
  let current: { inUse: string | null; gateways: Record<string, unknown>[] } = {
    inUse: null,
    gateways: [],
  }
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways$/, (route) =>
    route.fulfill({ json: current }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/culqi$/, (route) =>
    route.fulfill({ json: { available: true, connection: null, trial: null } }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/izipay$/, (route) =>
    route.fulfill({ json: { available: true, connection: null, trial: null } }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways\/niubiz$/, (route) =>
    route.fulfill({ json: { available: true, methods: [], connection: null, trial: null } }),
  )
  await page.route(/\/api\/stores\/[^/]+\/payment-link$/, (route) =>
    route.fulfill({
      json: {
        available: true,
        accountDoor: true,
        connection: null,
        openLinks: 0,
        trial: null,
        method: null,
      },
    }),
  )
  // Instagram y Messenger de la tienda: Messenger se cayó porque cambió la contraseña de Facebook.
  const permissions = {
    facebookPublish: false,
    instagramPublish: false,
    facebookInsights: false,
    instagramInsights: false,
    ads: false,
    adAccountId: null,
  }
  await page.route(/\/api\/stores\/[^/]+\/social-channels$/, (route) =>
    route.fulfill({
      json: {
        buttons: { instagram: true, messenger: true, messengerPublish: false },
        lines: [
          {
            channel: "messenger",
            name: "Calzados Rosa",
            accountId: "100200300",
            via: "facebook",
            connectedWith: "button",
            connectedAt: "2026-11-20T15:00:00.000Z",
            connectedByName: "Rosa",
            verified: false,
            lost: { at: "2026-12-01T16:21:00.000Z", reason: "password_changed" },
            permissions,
          },
        ],
      },
    }),
  )
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    // Lienzo «Cobros sin país», tablero 05: arriba solo lo conectado; lo demás, en «Agregar conexión».
    for (const [gateway, label, action] of [
      [null, null, null],
      [mp({ trialPaid: false }), "Falta un paso", "Terminar"],
      [mp(), "Modo prueba", "Ver"],
      [mp({ mode: "live" }), "Conectado", "Ver"],
      [mp({ state: "vencida", mode: "live" }), "Se cayó", "Reconectar"],
    ] as const) {
      current = gateway
        ? { inUse: "mercadopago", gateways: [gateway] }
        : { inUse: null, gateways: [] }
      await page.goto(`${BASE}/integrations`)
      await expect(page.getByRole("heading", { name: "Integraciones", level: 1 })).toBeVisible()
      // Sin cuadros vacíos ni dos listas de pasarelas.
      await expect(page.getByText("Cobras en línea con")).toHaveCount(0)
      await expect(page.getByText("Otras pasarelas")).toHaveCount(0)
      await expect(page.getByText("Conectado · 0")).toHaveCount(0)
      // Lienzo «Conectar WhatsApp, Instagram y Messenger», tablero 03: las tres filas siempre.
      const chats = page.getByRole("region", { name: "Tus chats con clientas" })
      for (const channel of ["WhatsApp", "Instagram", "Messenger"])
        await expect(chats.getByRole("heading", { name: channel, exact: true })).toBeVisible()
      await expect(chats.getByText("Se cayó", { exact: true })).toBeVisible()
      await expect(
        chats.getByRole("link", { name: "Volver a conectar Messenger" }),
      ).toHaveAttribute("href", `${BASE}/integrations/messenger`)
      if (gateway && label && action) {
        const connected = page.getByRole("region", { name: "Para cobrar en línea" })
        const row = connected
          .getByRole("listitem")
          .filter({ has: page.getByRole("heading", { name: "Mercado Pago", exact: true }) })
        await expect(row.getByText(label, { exact: true })).toBeVisible()
        const link = row.getByRole("link", { name: `${action} Mercado Pago` })
        await expect(link).toHaveAttribute("href", MP)
        const size = await link.boundingBox()
        expect(size?.height).toBeGreaterThanOrEqual(44)
        await link.click()
        await expect(
          page.getByRole("heading", { name: "Mercado Pago", exact: true, level: 1 }),
        ).toBeVisible()
        // En el celular, la flecha junto al título hace lo de la miga.
        if (width < 768) await page.getByRole("button", { name: "Volver a Integraciones" }).click()
        else
          await page
            .getByRole("navigation", { name: "Ubicación" })
            .getByRole("link", { name: "Integraciones", exact: true })
            .click()
        await expect(page).toHaveURL(new RegExp(`${BASE}/integrations$`))
      }
      // «Agregar conexión» trae las pasarelas que faltan, cada una con dónde cobra.
      await page.goto(`${BASE}/integrations?connect=gateway`)
      // Desde Cobros se abren solo las pasarelas, con su título.
      const add = page.getByRole("dialog", {
        name: gateway ? "Cambiar de pasarela" : "Elige tu pasarela",
      })
      await expect(add.getByText("Para conversar con tus clientas")).toHaveCount(0)
      const gateways = add.getByRole("region", { name: "Para cobrar en línea" })
      const verb = gateway ? "Cambiar a esta" : "Conectar"
      await expect(gateways.getByRole("link", { name: `${verb} Culqi` })).toHaveAttribute(
        "href",
        CULQI,
      )
      await expect(gateways.getByRole("link", { name: `${verb} Izipay` })).toHaveAttribute(
        "href",
        `${BASE}/integrations/izipay`,
      )
      await expect(gateways.getByRole("link", { name: `${verb} Niubiz` })).toHaveAttribute(
        "href",
        `${BASE}/integrations/niubiz`,
      )
      await expect(gateways.getByText("Cobra en Perú.").first()).toBeVisible()
      if (gateway) {
        await expect(gateways.getByText(/Ya cobras con Mercado Pago/)).toBeVisible()
        await expect(gateways.getByText("Mercado Pago", { exact: true })).toHaveCount(0)
      } else
        await expect(gateways.getByRole("link", { name: "Conectar Mercado Pago" })).toHaveAttribute(
          "href",
          MP,
        )
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      )
    }
    // Dos conectadas de verdad: se ve la que cobra; la otra, en «Agregar conexión», con
    // «Cambiar a esta», que pide confirmar.
    current = {
      inUse: "mercadopago",
      gateways: [
        mp({ mode: "live" }),
        mp({ provider: "culqi", mode: "live", account: null, inUse: false }),
      ],
    }
    await page.goto(`${BASE}/integrations`)
    await expect(
      page
        .getByRole("region", { name: "Para cobrar en línea" })
        .getByRole("heading", { name: "Culqi", exact: true }),
    ).toHaveCount(0)
    await page.goto(`${BASE}/integrations?connect=gateway`)
    await page
      .getByRole("dialog", { name: "Cambiar de pasarela" })
      .getByRole("button", { name: "Cambiar a esta Culqi" })
      .click()
    await expect(page.getByText("¿Cobrar con Culqi?")).toBeVisible()
    await expect(page.getByText(/Dejas de cobrar con Mercado Pago y pasas a Culqi/)).toBeVisible()
    await page.getByRole("button", { name: "Cancelar" }).click()
    await page.goto(`${BASE}/payment-methods`)
    await expect(page.getByRole("link", { name: "Cambiar de pasarela" })).toHaveAttribute(
      "href",
      `${BASE}/integrations?connect=gateway`,
    )
    await expect(page.getByRole("button", { name: /Conectar|Desconectar/ })).toHaveCount(0)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  }
})
test("Ventas no abre la lista ni las páginas de conexión", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/lucia`, { method: "POST" })
  const { token } = (await (await fetch(`${ACCOUNT}/api/auth/token`)).json()) as { token: string }
  // El estado del link también lo usan los pedidos de Ventas; conectar y desconectar exigen configuración.
  for (const [resource, method] of [
    ["payment-link/connect", "POST"],
    ["payment-link", "DELETE"],
    ["payment-gateways/culqi/keys", "POST"],
    ["payment-gateways/culqi", "DELETE"],
    ["payment-gateways/in-use", "PUT"],
    ["whatsapp", "GET"],
    ["social-channels", "GET"],
    ["meta-app", "GET"],
    ["social-channels/instagram/login", "POST"],
  ] as const) {
    const response = await fetch(
      `http://127.0.0.1:${API_PORT}/api/stores/${STORE_ID}/${resource}`,
      {
        method,
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        ...(method === "POST" || method === "PUT"
          ? {
              body: JSON.stringify({
                mode: "test",
                provider: "culqi",
                publicKey: "pk_test_abcdefgh",
                secretKey: "sk_test_abcdefgh",
              }),
            }
          : {}),
      },
    )
    expect(response.status).toBe(403)
  }
  for (const path of [
    "integrations",
    "integrations/whatsapp",
    "integrations/instagram",
    "integrations/messenger",
    "integrations/instagram/own-app",
    "integrations/mercado-pago",
    "integrations/culqi",
  ]) {
    await page.goto(`${BASE}/${path}`)
    await expect(page.getByText("Esto lo cambian el Dueño y el Administrador")).toBeVisible()
    await expect(page.getByRole("button", { name: /Conectar|Desconectar/ })).toHaveCount(0)
  }
})

test("un error de consulta permite reintentar sin inventar una caída", async ({ page }) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  await page.route(/\/api\/stores\/[^/]+\/payment-gateways$/, (route) =>
    route.fulfill({ status: 503, json: { error: "No se pudo consultar las pasarelas" } }),
  )
  await page.goto(`${BASE}/integrations`)
  await expect(page.getByRole("button", { name: /Reintentar/ }).first()).toBeVisible({
    timeout: 20000,
  })
  await expect(page.getByText("Se cayó", { exact: true })).toHaveCount(0)
})

test("cada chat se conecta con un botón que lleva su nombre; Facebook solo se avisa debajo", async ({
  page,
}) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  // La ventana de Meta no se abre aquí: nada sale a la red.
  await page.route("https://connect.facebook.net/**", (route) => route.abort())
  let on = true
  let lines: Record<string, unknown>[] = []
  await page.route(/\/api\/stores\/[^/]+\/whatsapp$/, (route) =>
    route.fulfill({
      json: {
        available: true,
        pilotAvailable: true,
        pilot: null,
        facebook: on ? { appId: "1", configId: "2", graphVersion: "v25.0" } : null,
        pasteAllowed: false,
        connected: null,
        lost: null,
        revoked: false,
      },
    }),
  )
  await page.route(/\/api\/stores\/[^/]+\/social-channels$/, (route) =>
    route.fulfill({
      json: { buttons: { instagram: on, messenger: on, messengerPublish: false }, lines },
    }),
  )
  for (const enabled of [true, false]) {
    on = enabled
    for (const [path, name] of [
      ["whatsapp", "WhatsApp"],
      ["instagram", "Instagram"],
      ["messenger", "Messenger"],
    ] as const) {
      await page.goto(`${BASE}/integrations/${path}`)
      const guide = page.getByRole("link", { name: `Conectar ${name}`, exact: true })
      const ownApp = page.getByRole("link", { name: "Conectar con tu propia app de Meta" })
      if (enabled || path === "whatsapp") {
        const button = page.getByRole("button", { name: `Conectar ${name}`, exact: true })
        await expect(button).toBeVisible()
        await expect(button).toBeEnabled({ enabled })
        await expect(guide).toHaveCount(0)
        await expect(ownApp).toBeVisible()
        await expect(page.getByText("Muy pronto")).toHaveCount(enabled ? 0 : 1)
      } else {
        // Sin el botón de Meta, el mismo botón abre la guía que ya funciona, y no se ofrece dos veces.
        await expect(guide).toBeVisible()
        await expect(page.getByText("Muy pronto")).toHaveCount(0)
        await expect(ownApp).toHaveCount(0)
        await expect(page.getByText("Vas a crear tu propia app en Meta")).toBeVisible()
        await expect(page.getByText("No tengo página de Facebook")).toBeVisible()
        await guide.click()
        await expect(page).toHaveURL(new RegExp(`${BASE}/integrations/${path}/own-app$`))
        await page.getByRole("link", { name: `Volver a ${name}` }).click()
        await expect(guide).toBeVisible()
      }
      await expect(page.getByRole("button", { name: /Facebook/ })).toHaveCount(0)
      // Sin el botón de Meta no se abre ninguna ventana: no se anuncia.
      await expect(page.getByText(`Facebook, porque ${name} es de Meta`)).toHaveCount(
        enabled ? 1 : 0,
      )
    }
  }
  // Se conectó con Facebook, se cayó y ese botón ya no está: vuelve por la guía, y se dice.
  lines = [
    {
      channel: "messenger",
      name: "Calzados Rosa",
      accountId: "100200300",
      via: "facebook",
      connectedWith: "button",
      connectedAt: "2026-11-20T15:00:00.000Z",
      connectedByName: "Rosa",
      verified: true,
      lost: { at: "2026-12-01T16:21:00.000Z", reason: "password_changed" },
      permissions: {
        facebookPublish: false,
        instagramPublish: false,
        facebookInsights: false,
        instagramInsights: false,
        ads: false,
        adAccountId: null,
      },
    },
  ]
  await page.goto(`${BASE}/integrations/messenger`)
  await expect(page.getByRole("link", { name: "Volver a conectar", exact: true })).toHaveAttribute(
    "href",
    `${BASE}/integrations/messenger/own-app`,
  )
  await expect(page.getByText(/Se abre la guía para conectarlo con tu propia app/)).toBeVisible()
})

test("«Conectar WhatsApp»: lo que devuelve la ventana de Meta llega al servidor y la página pasa a conectada", async ({
  page,
}) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  // La ventana de Meta, simulada con el aviso de su versión 5. La primera vez se cierra con la X en
  // la última pantalla: Meta avisa la cuenta, pero no da el permiso.
  await page.route("https://connect.facebook.net/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      headers: { "access-control-allow-origin": "*" },
      body: `
        let times = 0
        window.FB = {
          init() {},
          login(done, options) {
            const fresh = Boolean(options.extras.features)
            setTimeout(() => window.dispatchEvent(new MessageEvent("message", {
              origin: "https://www.facebook.com",
              data: JSON.stringify({
                type: "WA_EMBEDDED_SIGNUP",
                event: fresh ? "FINISH" : "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING",
                data: {
                  phone_number_id: "1379498931910941",
                  is_on_biz_app: !fresh,
                  messaging_account_ids: ["2200330044005500"],
                  primary_waac_ids: [],
                  business_id: "3300440055006600",
                },
              }),
            })), 200)
            times += 1
            const first = times === 1
            setTimeout(() => done({ authResponse: first ? null : { code: "codigo-de-la-ventana" } }), 400)
          },
        }
        window.fbAsyncInit()
      `,
    }),
  )
  let connected = false
  await page.route(/\/api\/stores\/[^/]+\/whatsapp$/, (route) =>
    route.fulfill({
      json: {
        available: true,
        facebook: { appId: "1", configId: "2", graphVersion: "v25.0" },
        pasteAllowed: false,
        connected: connected
          ? {
              displayNumber: "+51 987 654 321",
              verifiedName: "Calzados Rosa",
              hint: "abcd",
              connectedAt: new Date().toISOString(),
              connectedWith: "facebook",
              businessApp: false,
            }
          : null,
        lost: null,
        revoked: false,
      },
    }),
  )
  const sent: unknown[] = []
  await page.route(/\/api\/stores\/[^/]+\/whatsapp\/signup$/, (route) => {
    sent.push(route.request().postDataJSON())
    connected = true
    return route.fulfill({ json: { displayNumber: "+51 987 654 321", registered: true } })
  })
  await page.goto(`${BASE}/integrations/whatsapp`)
  await page.getByRole("radio", { name: /Un número nuevo/ }).click()
  await page.getByRole("button", { name: "Conectar WhatsApp", exact: true }).click()
  await expect(page.getByRole("alert")).toContainText("cerraste la ventana sin tocar el último")
  expect(sent).toHaveLength(0)
  await page.getByRole("button", { name: "Volver a intentar" }).click()
  await expect(page.getByText("+51 987 654 321 quedó conectado")).toBeVisible()
  expect(sent).toEqual([
    {
      code: "codigo-de-la-ventana",
      wabaId: "2200330044005500",
      phoneNumberId: "1379498931910941",
      businessApp: false,
      number: "new",
    },
  ])
})

test("con tu propia app: la guía dice qué permisos marcar, la clave deja elegir la página y la cuenta de anuncios", async ({
  page,
}) => {
  await fetch(`${ACCOUNT}/__como/rosa`, { method: "POST" })
  await page.route(/\/api\/stores\/[^/]+\/meta-app$/, (route) =>
    route.fulfill({
      json: {
        state: "verified",
        appId: "5550000011112222",
        webhookUrl: "https://api.gestoria24.com/webhooks/meta/ejemplo",
        verifyToken: "codigo-de-ejemplo",
      },
    }),
  )
  const sent: Record<string, string>[] = []
  let connected: "messenger" | "instagram" | null = null
  await page.route(/\/api\/stores\/[^/]+\/social-channels$/, (route) =>
    route.fulfill({
      json: {
        buttons: { instagram: false, messenger: false, messengerPublish: false },
        lines: connected
          ? [
              {
                channel: connected,
                name: connected === "messenger" ? "Calzados Rosa" : "@calzadosrosa",
                accountId: "100200300",
                via: "facebook",
                connectedWith: "own_app",
                connectedAt: "2026-12-20T15:00:00.000Z",
                connectedByName: "Rosa",
                verified: true,
                lost: null,
                permissions: {
                  facebookPublish: true,
                  instagramPublish: true,
                  facebookInsights: true,
                  instagramInsights: true,
                  ads: false,
                  adAccountId: null,
                },
              },
            ]
          : [],
      },
    }),
  )
  await page.route(/\/api\/stores\/[^/]+\/social-channels\/(messenger|instagram)$/, (route) => {
    const body = route.request().postDataJSON() as Record<string, string>
    sent.push(body)
    if (!body.pageId)
      return route.fulfill({
        json: {
          connected: false,
          pages: [
            { id: "100200300", name: "Calzados Rosa", takenByOtherStore: false },
            { id: "100200301", name: "Otra página", takenByOtherStore: true },
          ],
        },
      })
    connected = route.request().url().endsWith("instagram") ? "instagram" : "messenger"
    return route.fulfill({ json: { connected: true } })
  })
  await page.route(/\/api\/stores\/[^/]+\/meta\/ad-accounts$/, (route) =>
    route.fulfill({
      json: [{ id: "act_42", name: "Anuncios Rosa", currency: "PEN", canAdvertise: true }],
    }),
  )
  for (const [width, channel] of [
    [1440, "messenger"],
    [390, "instagram"],
  ] as const) {
    connected = null
    sent.length = 0
    await page.setViewportSize({ width, height: 900 })
    await page.goto(`${BASE}/integrations/${channel}/own-app`)
    const step = page.getByRole("listitem").filter({ hasText: "Pega tu clave y conecta" })
    for (const permission of ["pages_manage_metadata", "ads_management", "ads_read"])
      await expect(step.getByText(permission, { exact: true })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`guia-${width}.png`), fullPage: true })
    await page.getByRole("button", { name: "Pegar la clave" }).click()
    await expect(page.getByRole("heading", { name: "Tu clave de Meta" })).toBeVisible()
    await page.getByLabel("Clave que no vence").fill("clave-de-ejemplo-del-usuario-del-sistema")
    await page.getByRole("button", { name: "Comprobar y conectar" }).click()
    await page.getByRole("button", { name: "Conectar esta página" }).click()
    await expect(page.getByText("Elige la página de tu tienda.")).toBeVisible()
    await expect(page.getByRole("radio", { name: /Otra página/ })).toBeDisabled()
    await page.getByRole("radio", { name: "Calzados Rosa" }).click()
    await page.screenshot({ path: test.info().outputPath(`clave-${width}.png`) })
    await page.getByRole("button", { name: "Conectar esta página" }).click()
    // Sin Messenger, la cuenta de anuncios se elige desde Instagram.
    const allowed = page.getByTestId(`meta-permissions-${channel}`)
    await expect(allowed).toBeVisible()
    expect(sent.map((body) => body.pageId)).toEqual([undefined, "100200300"])
    // Falta elegir la cuenta, no un permiso: no manda a generar otra clave.
    await expect(allowed.getByText("Falta la cuenta")).toBeVisible()
    await expect(allowed.getByText("Sin permiso")).toHaveCount(0)
    await expect(allowed.getByRole("link", { name: "pégala en la guía" })).toBeVisible()
    await page.screenshot({ path: test.info().outputPath(`permisos-${width}.png`), fullPage: true })
    await allowed.getByRole("button", { name: "Elegir cuenta de anuncios" }).click()
    await page.getByRole("combobox", { name: "Cuenta de anuncios" }).click()
    await expect(page.getByRole("option", { name: /Anuncios Rosa · PEN/ })).toBeVisible()
    await page.keyboard.press("Escape")
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
  }
})
