import { readFileSync } from "node:fs"
import { expect, it } from "vitest"
import {
  type CourierCashToday,
  type CourierMe,
  type CourierOrder,
  type CourierPairingCode,
  type CourierStore,
  type CourierToday,
  MISSED_CHOICES,
  PICKUP_CONDITIONS,
} from "./courier-view.js"

/**
 * La app de Reparto es de Flutter y no puede importar estos tipos: los dos lados leen el mismo
 * ejemplo (`apps/reparto-android/test/contract.json`). Si cambia un tipo, aquí no compila; si cambia
 * el ejemplo, `contract_test.dart` dice si la app lo sigue entendiendo.
 * Para reescribirlo: `CONTRACT=1 pnpm --filter @gestoria/api test courier-contract`.
 */
const store: CourierStore = {
  storeId: "s1",
  courierId: "k1",
  name: "Calzados Rosa",
  color: "#be185d",
  currency: "PEN",
  payCents: 800,
  team: false,
}
const line = { name: "Zapatilla Nube", variant: "Negra · 37", quantity: 2, photoId: "f1" }
const order: CourierOrder = {
  id: "o1",
  number: "0163",
  customerName: "Rocío Paredes",
  phone: "+51900000000",
  address: "Av. Los Ruiseñores 312 · https://www.google.com/maps?q=-12.043100,-76.971200",
  place: "Av. Los Ruiseñores 312",
  mapUrl: "https://www.google.com/maps/search/?api=1&query=-12.04310,-76.97120",
  zone: "Santa Anita",
  notes: "Puerta verde",
  trip: "route",
  agency: null,
  tracking: null,
  day: "2026-11-27",
  slot: "2 a 6 p. m.",
  step: "on_the_way",
  atDoor: true,
  totalCents: 15200,
  doorCents: 15200,
  paysWithCents: 20000,
  changeCents: 4800,
  dueCents: 15200,
  pendingCents: 0,
  confirmedCents: 0,
  waitingStore: false,
  link: "https://pago.test/1",
  lines: [line],
  doneAt: null,
  pickup: null,
  missed: { reason: "No estaba", back: false },
  failedTrip: { cents: 800, note: "Lo paga quien compra" },
}
const agency: CourierOrder = {
  ...order,
  id: "o2",
  phone: null,
  zone: null,
  trip: "agency",
  agency: "Shalom",
  tracking: "A-1",
  day: null,
  slot: null,
  step: "delivered",
  atDoor: false,
  doorCents: 0,
  paysWithCents: null,
  changeCents: null,
  link: null,
  lines: [{ ...line, photoId: null }],
  doneAt: "2026-11-27T19:12:00.000Z",
  pickup: { kind: "exchange", said: "Me quedó grande", back: [line], done: false },
  missed: null,
  failedTrip: null,
}
const example: {
  me: CourierMe
  newcomer: CourierMe
  today: CourierToday
  money: CourierCashToday
  pairing: CourierPairingCode
  conditions: readonly { value: string; label: string }[]
  missed: readonly { value: string; label: string }[]
} = {
  me: {
    person: { name: "Kevin Salas", email: "kevin@ejemplo.pe" },
    profile: { name: "Kevin Salas", vehicle: "Moto", plate: "ABC-123", photo: true },
    stores: [store, { ...store, storeId: "s2", color: null, payCents: null, team: true }],
  },
  newcomer: { person: { name: "", email: "kevin@ejemplo.pe" }, profile: null, stores: [] },
  today: {
    days: [
      {
        store,
        today: "2026-11-27",
        methods: [
          { id: "m1", name: "Efectivo", kind: "cash", phone: null, alias: null, holder: null },
          { id: "m2", name: "POS", kind: "pos", phone: null, alias: null, holder: null },
          {
            id: "m3",
            name: "Yape",
            kind: "yape",
            phone: "+51900000001",
            alias: null,
            holder: "Rosa Paredes",
          },
          {
            id: "m4",
            name: "Plin",
            kind: "plin",
            phone: null,
            alias: "rosa.pe",
            holder: "Rosa Paredes",
          },
        ],
        shippedAt: null,
        orders: [order, agency],
        sencilloCents: 4800,
        tomorrow: 3,
      },
    ],
  },
  money: {
    stores: [
      {
        store,
        today: "2026-11-27",
        collected: [
          {
            orderId: "o1",
            number: "0163",
            customerName: "Rocío Paredes",
            cents: 15200,
            at: "2026-11-27T19:12:00.000Z",
            received: false,
          },
        ],
        collectedCents: 15200,
        toHandOverCents: 15200,
        earlierCents: 0,
        receivedCents: 9000,
        handovers: [
          {
            id: "h1",
            at: "2026-11-27T16:00:00.000Z",
            expectedCents: 9500,
            receivedCents: 9000,
            differenceCents: -500,
          },
        ],
        posCents: 100,
        walletCents: 7500,
      },
    ],
  },
  pairing: { code: "K7M42QX9", expiresAt: "2026-11-27T19:12:00.000Z" },
  conditions: PICKUP_CONDITIONS,
  missed: MISSED_CHOICES,
}

it("la app de Reparto prueba con lo que hoy manda la API", async () => {
  const file = new URL("../../reparto-android/test/contract.json", import.meta.url)
  if (process.env.CONTRACT) {
    const { writeFileSync } = await import("node:fs")
    writeFileSync(file, `${JSON.stringify(example, null, 2)}\n`)
  }
  expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(example)
})
