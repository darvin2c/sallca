import assert from "node:assert/strict"
import test from "node:test"
import {
  addLine,
  cartAmounts,
  centsOf,
  changeVariant,
  choiceAt,
  dayFor,
  daysOf,
  freeDelivery,
  freeNoteOf,
  hoursText,
  limitFor,
  orderPath,
  paymentOptions,
  placePriceText,
  productQuantity,
  samePayment,
  setQuantity,
  totalOf,
  zoneAt,
} from "../src/lib/cart.ts"

const lines = [
  { variantId: "a", quantity: 1 },
  { variantId: "b", quantity: 19 },
]

test("el límite descuenta solo lo que ya lleva de esa variante, salvo al editarla", () => {
  const last = { id: "a", left: 1 }
  assert.equal(limitFor()(last), 1)
  assert.equal(limitFor(lines)(last), 0)
  assert.equal(limitFor(lines)({ id: "a", left: 3 }), 2)
  assert.equal(limitFor(lines)({ id: "b", left: null }), 1)
  assert.equal(limitFor(lines, "a")(last), 1)
  assert.equal(limitFor(lines, "a")({ id: "b", left: null }), 1)
})

test("un lugar llena el distrito o la zona de esa forma de entrega, y donde no llega ninguna", () => {
  const place = {
    district: { code: "150140", name: "Santiago de Surco" },
    zones: { reparto: "Media", anillos: "Hasta 12 km", lejos: null },
  }
  const zones = [{ name: "Media", priceCents: 1200, districts: [] }]
  assert.deepEqual(choiceAt(place, { id: "reparto", zoneBy: "district" }), { district: "150140" })
  assert.deepEqual(choiceAt(place, { id: "anillos", zoneBy: "zone" }), { zone: "Hasta 12 km" })
  assert.deepEqual(choiceAt(place, { id: "lejos", zoneBy: "district" }), {
    district: null,
    zone: null,
  })
  // El precio único y las zonas que solo tienen nombre no las decide el lugar.
  assert.deepEqual(choiceAt(place, { id: "fijo", zoneBy: null }), {})
  assert.deepEqual(choiceAt(place, { id: "nombres", zoneBy: "zone" }), {})
  assert.equal(zoneAt(place, { id: "reparto", zones }).priceCents, 1200)
  assert.equal(zoneAt(place, { id: "lejos", zones }), null)
  assert.equal(zoneAt(place, { id: "fijo", zones }), undefined)
})

test("al cambiar el distrito, Sofi y el carrito muestran solo el envío de la nueva cotización", () => {
  const quote = { subtotalCents: 7120, deliveryCents: 1200, totalCents: 8320, freeFromCents: null }
  const cart = { lines, order: null, subtotalCents: 7120, quote }
  assert.equal(cartAmounts(cart, null).totalCents, 8320)
  const pending = cartAmounts(cart, null, null)
  assert.equal(pending.deliveryCents, null)
  assert.equal(pending.deliveryPending, true)
  assert.equal(pending.totalCents, 7120)
  const next = { ...quote, deliveryCents: 1500, totalCents: 8620 }
  assert.equal(cartAmounts(cart, null, next).totalCents, 8620)
  assert.equal(totalOf({ ...cart, quote: null, defaultQuote: next }), 8620)
  const order = { ...quote, discountCents: 500, totalCents: 7820 }
  assert.equal(cartAmounts({ ...cart, order }, null, next).totalCents, 7820)
})

test("una variante no se repite y no pasa de 20", () => {
  assert.deepEqual(addLine(lines, { variantId: "b", quantity: 5 })[1], {
    variantId: "b",
    quantity: 20,
  })
  assert.equal(addLine(lines, { variantId: "c", quantity: 1 }).length, 3)
  assert.deepEqual(setQuantity(lines, "a", 0), [lines[1]])
})

test("cambiar a una variante que ya estaba junta las dos", () => {
  assert.deepEqual(changeVariant(lines, "a", "b"), [{ variantId: "b", quantity: 20 }])
  assert.deepEqual(changeVariant(lines, "a", "c")[0], { variantId: "c", quantity: 1 })
})

test("cambiar cantidad y talla a la vez suma lo que ya había de la otra talla", () => {
  const items = [
    { variantId: "a", quantity: 1 },
    { variantId: "b", quantity: 3 },
  ]
  assert.deepEqual(changeVariant(items, "a", "b", 2), [{ variantId: "b", quantity: 5 }])
  assert.deepEqual(changeVariant(items, "a", "a", 2), [{ variantId: "a", quantity: 2 }, items[1]])
})

test("solo ofrece pagar al recibir cuando la cotización lo permite, con o sin adelanto", () => {
  const methods = [{ collection: "proof" }, { collection: "link" }, { collection: "on_delivery" }]
  assert.deepEqual(paymentOptions(methods, null), [])
  assert.deepEqual(paymentOptions(methods, { onDeliveryAdvanceCents: null }), methods.slice(0, 2))
  assert.deepEqual(paymentOptions(methods, { onDeliveryAdvanceCents: 0 }), methods)
  assert.deepEqual(paymentOptions(methods, { onDeliveryAdvanceCents: 1000 }), methods)
})

test("la barra del envío gratis sale de la cotización", () => {
  const quote = { subtotalCents: 7500, deliveryCents: 1000, totalCents: 8500, freeFromCents: 10000 }
  assert.deepEqual(freeDelivery(quote), { missingCents: 2500, ratio: 0.75 })
  assert.deepEqual(freeDelivery({ ...quote, deliveryCents: 0 }), { missingCents: 0, ratio: 1 })
  assert.equal(freeDelivery({ ...quote, freeFromCents: null }), null)
  assert.equal(freeDelivery(null), null)
})

test("montos, horarios y dirección del pedido", () => {
  assert.equal(centsOf("300,5", "PEN"), 30050)
  assert.equal(centsOf("0", "PEN"), null)
  assert.equal(centsOf("S/ 3", "PEN"), null)
  assert.equal(
    hoursText({ days: [1, 2, 3, 4, 5], opens: 540, closes: 1080 }),
    "lun a vie · 9:00 a 18:00",
  )
  const path = "/order/abcdefghijklmnopqrstuv"
  assert.equal(orderPath(`https://rosa.gestoria24.com${path}`), path)
  assert.equal(orderPath("https://otro.ejemplo.com/cobro"), null)
  assert.equal(orderPath(null), null)
})

test("el total sale solo de lo calculado por el servidor", () => {
  assert.equal(totalOf(null), null)
  assert.equal(totalOf({ subtotalCents: 15900, quote: null, order: null }), 15900)
  assert.equal(
    totalOf({
      subtotalCents: 15900,
      quote: { subtotalCents: 15900, deliveryCents: 1200, totalCents: 17100, freeFromCents: 20000 },
      order: null,
    }),
    17100,
  )
})

test("el envío gratis no se promete antes de elegir el lugar ni donde no cuenta", () => {
  const quote = (deliveryCents, freeFromCents, subtotalCents = 21900) => ({
    subtotalCents,
    deliveryCents,
    totalCents: subtotalCents + deliveryCents,
    freeFromCents,
  })
  // Sin lugar elegido: «gratis desde», sin decir que ya es gratis.
  assert.deepEqual(freeNoteOf(null, false, 15000), { kind: "from", fromCents: 15000 })
  // Elegido y cuenta: gratis.
  assert.deepEqual(freeNoteOf(quote(0, 15000), true, 15000), {
    kind: "missing",
    missingCents: 0,
    ratio: 1,
  })
  // Elegido y no cuenta (la zona no tiene envío gratis): nada, aunque la tienda lo dé en otras.
  assert.equal(freeNoteOf(quote(1000, null), true, 15000), null)
  // Elegido y falta: cuánto.
  assert.equal(freeNoteOf(quote(1000, 30000), true, 15000).missingCents, 8100)
})

test("cada distrito dice lo que pagaría con este carrito", () => {
  const m = (c) => `S/ ${c / 100}`
  assert.equal(placePriceText({ priceCents: 1000, cents: 0 }, m), "Gratis")
  assert.equal(placePriceText({ priceCents: 1000, cents: 1000 }, m), "S/ 10")
  assert.equal(
    placePriceText({ priceCents: 1000, cents: 1000, freeNotHere: true }, m),
    "S/ 10 · aquí no hay envío gratis",
  )
})

test("el precio por cantidad toma solo las unidades del mismo producto, incluidas otras tallas", () => {
  const items = [
    { productId: "zapatilla", size: "38", quantity: 1 },
    { productId: "zapatilla", size: "39", quantity: 2 },
    { productId: "sandalia", size: "37", quantity: 4 },
  ]
  assert.equal(productQuantity(items, "zapatilla"), 3)
  assert.equal(productQuantity(items, "otro"), 0)
  assert.equal(productQuantity(undefined, "sandalia"), 0)
})

test("un cambio de carrito, costo, adelanto o medio de pago invalida la revisión abierta", () => {
  const seen = {
    cart: {
      id: "c",
      version: 2,
      quote: { totalCents: 14000, deliveryCents: 1000, onDeliveryAdvanceCents: 0 },
    },
    options: { payments: [{ id: "y", name: "Yape", kind: "wallet", collection: "proof" }] },
  }
  const updated = (change) => {
    const copy = structuredClone(seen)
    change(copy)
    return samePayment(seen, copy)
  }
  assert.ok(samePayment(seen, structuredClone(seen)))
  assert.equal(samePayment(seen, null), false)
  assert.ok(!updated((v) => v.cart.version++))
  assert.ok(!updated((v) => v.cart.quote.totalCents++))
  assert.ok(!updated((v) => v.cart.quote.deliveryCents++))
  assert.ok(!updated((v) => v.cart.quote.onDeliveryAdvanceCents++))
  assert.ok(!updated((v) => v.options.payments.pop()))
  assert.ok(
    !updated((v) => {
      v.cart.quote = null
    }),
  )
})

test("para recoger se ofrecen los días que abre la tienda, y al cambiar de entrega el día sigue valiendo", () => {
  const sunday = { date: "2026-12-20", label: "Mañana" }
  const monday = { date: "2026-12-21", label: "Lunes" }
  const options = { days: [sunday, monday] }
  const pickup = { days: [monday] }
  const route = { days: null }
  assert.deepEqual(daysOf(pickup, options), [monday])
  assert.deepEqual(daysOf(route, options), [sunday, monday])
  // Eligió el domingo para el reparto y cambia a recojo: pasa al primer día que abre.
  assert.equal(dayFor(pickup, options, sunday.date), monday.date)
  assert.equal(dayFor(route, options, monday.date), monday.date)
  assert.equal(dayFor(route, options, null), sunday.date)
  assert.equal(dayFor(pickup, null, null), monday.date)
  assert.equal(dayFor(undefined, null, sunday.date), null)
})
