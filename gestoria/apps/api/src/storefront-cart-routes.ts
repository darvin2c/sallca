import type { Context, Env, Hono } from "hono"
import { z } from "zod"
import { placeAtInput, placeSearchInput } from "./places.js"
import { clientIp, createRateLimit } from "./rate-limit.js"
import {
  bookFromCart,
  bookingQuery,
  cartBookingInput,
  publicAvailability,
} from "./storefront-booking.js"
import {
  abandonCartOrder,
  CHAT_CART,
  cartAbandonInput,
  cartDeliveryInput,
  cartLinesInput,
  cartOrderInput,
  cartPlaces,
  cartQuoteInput,
  createCart,
  hashOf,
  newCartInput,
  orderCart,
  quoteCart,
  readCart,
  type StorefrontCartDeps,
  setCartDelivery,
  setCartLines,
} from "./storefront-cart.js"
import { StoreError } from "./stores.js"

const MINUTE = 60_000
const LINK = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Las rutas del carrito de la vitrina. Las llama el servidor de la vitrina (sin CORS ni cookies);
 * la clave del carrito va en `Authorization: Bearer`, nunca en la dirección. Como el que llama
 * puede ser siempre el mismo servidor, los topes chicos van por tienda y por carrito, no por IP.
 */
export function registerStorefrontCartRoutes<E extends Env>(
  app: Hono<E>,
  deps: StorefrontCartDeps,
) {
  const byIp = createRateLimit({ max: 600, windowMs: MINUTE })
  const byStore = createRateLimit({ max: 1_200, windowMs: MINUTE })
  const newByStore = createRateLimit({ max: 120, windowMs: MINUTE })
  // Pedir tiene su propio tope: cada pedido le llega a la tienda.
  const ordersByCart = createRateLimit({ max: 10, windowMs: 10 * MINUTE })
  const ordersByStore = createRateLimit({ max: 120, windowMs: 10 * MINUTE })
  // Las citas llevan el suyo: llenar la agenda no deja sin comprar a quien pide productos.
  const bookingsByStore = createRateLimit({ max: 60, windowMs: 10 * MINUTE })

  // Cada búsqueda gasta de lo gratis de gestorIA: pasado el tope queda el campo de siempre.
  const placesByIp = createRateLimit({ max: 80, windowMs: 10 * MINUTE })
  const placesByCart = createRateLimit({ max: 80, windowMs: 10 * MINUTE })
  const placesByStore = createRateLimit({ max: 800, windowMs: 24 * 60 * MINUTE })

  const hold = (...allowed: boolean[]) => {
    if (allowed.includes(false))
      throw new StoreError(429, "TOO_MANY", "Demasiados intentos seguidos. Prueba en un momento.")
  }
  const bodyOf = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
    }
    return schema.parse(raw)
  }
  const of = (c: Context) =>
    [
      c.req.param("link") ?? "",
      c.req.param("cartId") ?? "",
      /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "",
    ] as const

  // Las horas libres de un servicio (tienda de servicios): sin cuenta, sin caché.
  app.use("/public/stores/:link/availability", async (c, next) => {
    c.header("cache-control", "private, no-store")
    c.header("referrer-policy", "no-referrer")
    c.header("x-content-type-options", "nosniff")
    c.header("x-robots-tag", "noindex, nofollow")
    hold(
      byIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)),
      byStore.hit(c.req.param("link") ?? ""),
    )
    await next()
  })
  app.get("/public/stores/:link/availability", async (c) =>
    c.json(
      await publicAvailability(
        deps.ownerDb,
        c.req.param("link"),
        bookingQuery.parse(c.req.query()),
        deps.now?.(),
      ),
    ),
  )

  const base = "/public/stores/:link/carts"
  app.use(`${base}/*`, async (c, next) => {
    c.header("cache-control", "private, no-store")
    c.header("referrer-policy", "no-referrer")
    c.header("x-content-type-options", "nosniff")
    c.header("x-robots-tag", "noindex, nofollow")
    hold(
      byIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)),
      byStore.hit(c.req.param("link") ?? ""),
    )
    await next()
  })
  app.post(base, async (c) => {
    const input = await bodyOf(c, newCartInput)
    const link = c.req.param("link") ?? ""
    hold(newByStore.hit(link))
    return c.json(await createCart(deps, link, input), 201)
  })
  app.get(`${base}/:cartId`, async (c) => c.json(await readCart(deps, ...of(c))))
  app.put(`${base}/:cartId/lines`, async (c) =>
    c.json(await setCartLines(deps, ...of(c), await bodyOf(c, cartLinesInput))),
  )
  app.put(`${base}/:cartId/delivery`, async (c) =>
    c.json(await setCartDelivery(deps, ...of(c), await bodyOf(c, cartDeliveryInput))),
  )
  app.post(`${base}/:cartId/quote`, async (c) =>
    c.json(await quoteCart(deps, ...of(c), await bodyOf(c, cartQuoteInput))),
  )
  // Buscar una dirección o ubicar un punto: por POST, para que nunca vaya en la URL.
  app.post(`${base}/:cartId/places`, async (c) => {
    const input = await bodyOf(c, z.union([placeSearchInput, placeAtInput]))
    const [link, cartId, key] = of(c)
    // El de la tienda, al final: quien ya pasó el suyo no gasta el de todos.
    const allowed = () =>
      placesByIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)) &&
      placesByCart.hit(cartId === CHAT_CART ? hashOf(key) : cartId) &&
      placesByStore.hit(link)
    return c.json(await cartPlaces(deps, link, cartId, key, input, allowed))
  })
  app.post(`${base}/:cartId/orders`, async (c) => {
    const input = await bodyOf(c, cartOrderInput)
    const [link, cartId, key] = of(c)
    // Solo cuenta lo que tiene forma de carrito: inventar claves no llena ni vacía los topes.
    const chat = cartId === CHAT_CART
    if (!LINK.test(link) || !(chat || UUID.test(cartId)))
      throw new StoreError(404, "NOT_FOUND", "No encontramos ese pedido.")
    // Con la sesión del chat, el tope es de esa sesión, no de todas.
    hold(ordersByCart.hit(chat ? hashOf(key) : cartId), ordersByStore.hit(link))
    const result = await orderCart(deps, link, cartId, key, input)
    return c.json(result, result.created ? 201 : 200)
  })
  // Agendar una cita: como pedir, con su tope por carrito y por tienda (cada una separa una hora).
  app.post(`${base}/:cartId/appointments`, async (c) => {
    const input = await bodyOf(c, cartBookingInput)
    const [link, cartId, key] = of(c)
    const chat = cartId === CHAT_CART
    if (!LINK.test(link) || !(chat || UUID.test(cartId)))
      throw new StoreError(404, "NOT_FOUND", "No encontramos esa cita.")
    hold(ordersByCart.hit(chat ? hashOf(key) : cartId), bookingsByStore.hit(link))
    const result = await bookFromCart(deps, link, cartId, key, input)
    return c.json(result, result.created ? 201 : 200)
  })
  app.post(`${base}/:cartId/abandon`, async (c) =>
    c.json(await abandonCartOrder(deps, ...of(c), await bodyOf(c, cartAbandonInput))),
  )
}
