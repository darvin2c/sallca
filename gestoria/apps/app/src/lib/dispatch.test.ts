import { describe, expect, it } from "vitest"
import {
  type BoardCourier,
  boardCharge,
  courierBoard,
  type Delivery,
  dayButton,
  dayTitle,
  dispatchSearch,
  followLine,
  itemLine,
  mondayOf,
  noticeLink,
  noticeText,
  onceEach,
  pickupLine,
  progressOf,
  stageColumns,
  stageOf,
  weekOf,
  weekRange,
  whereText,
} from "./dispatch"
import { chargeLabel } from "./orders"

const paid = {
  confirmedCents: 15200,
  pendingCents: 0,
  dueCents: 0,
  overCents: 0,
  paid: true,
  refundedCents: 0,
}
const due = (cents: number, confirmed = 0) => ({
  confirmedCents: confirmed,
  pendingCents: 0,
  dueCents: cents,
  overCents: 0,
  paid: false,
  refundedCents: 0,
})

const TODAY = "2026-11-26"

const delivery = (over: Partial<Delivery> = {}): Delivery => ({
  id: over.number ?? "0150",
  day: TODAY,
  number: "0150",
  state: "to_ship",
  step: "preparing",
  customerName: "Valeria Soto",
  deliveryType: "DeliveryModeOwnFleet",
  deliveryZone: "Lima Sur",
  point: null,
  deliverOn: TODAY,
  late: false,
  slot: { start: 540, end: 780, label: "9–13 h" },
  courierId: "kevin",
  courierName: "Kevin",
  agency: null,
  tracking: null,
  totalCents: 15200,
  paymentCollection: "proof",
  balance: paid,
  charge: "paid",
  doorCents: 0,
  change: null,
  tripCents: 0,
  pickup: null,
  movable: true,
  item: { productName: "Zapatilla urbana", variantName: "38", quantity: 1, more: 0 },
  photoId: null,
  missed: null,
  toDo: null,
  next: null,
  ...over,
})

const courier = (over: Partial<BoardCourier> = {}): BoardCourier => ({
  id: "kevin",
  name: "Kevin",
  perSlot: null,
  absent: [],
  doorCents: 0,
  ...over,
})

const money = (cents: number) => `S/ ${cents / 100}`

describe("las etapas del día", () => {
  const pack = { kind: "pack" } as unknown as Delivery["toDo"]
  const pay = { kind: "payment" } as unknown as Delivery["toDo"]
  it("cada pedido en una sola columna: lo que te toca primero, empacar en «Por empacar»", () => {
    const list = [
      delivery({ number: "1", step: "preparing", toDo: pack }),
      delivery({ number: "2", step: "to_confirm", toDo: pay }),
      delivery({ number: "3", step: "to_ship" }),
      delivery({ number: "4", step: "on_the_way" }),
      delivery({ number: "5", step: "returning" }),
      delivery({ number: "6", step: "delivered" }),
      // Entregado, pero algo te toca (la devolución): va en «Te toca» y su columna lo nombra.
      delivery({ number: "7", step: "delivered", toDo: pay }),
      delivery({ number: "8", step: "to_pay" }),
    ]
    const columns = stageColumns(list)
    expect(columns.map((c) => [c.title, c.deliveries.map((d) => d.number)])).toEqual([
      ["Te toca en entregas", ["2", "7"]],
      ["Por empacar", ["1", "8"]],
      ["Listas para salir", ["3"]],
      ["En camino", ["4", "5"]],
      ["Entregadas", ["6"]],
    ])
    expect(columns.map((c) => c.elsewhere.map((d) => d.number))).toEqual([[], ["2"], [], [], ["7"]])
    expect(stageOf(delivery({ step: "picked_up" }))).toBe("done")
  })

  it("en la semana, un pedido que salió en dos días queda en el último", () => {
    const list = [
      delivery({ number: "1", day: "2026-11-25" }),
      delivery({ number: "2", day: "2026-11-25" }),
      delivery({ number: "1", day: "2026-11-27" }),
    ]
    expect(onceEach(list).map((d) => `${d.number}/${d.day}`)).toEqual([
      "2/2026-11-25",
      "1/2026-11-27",
    ])
  })

  it("la barra cuenta lo entregado sobre todo lo del día, con lo que dice el servidor", () => {
    expect(
      progressOf({ delivered: 14, picked_up: 1, on_the_way: 3, returning: 2, preparing: 18 }),
    ).toEqual({ total: 38, delivered: 15, onTheWay: 3, returning: 2 })
  })
})

describe("los repartidores del día", () => {
  it("sin repartidor por cómo sale; una columna por quien lleva algo; aparte el libre y el que no viene", () => {
    const list = [
      delivery({ number: "1" }),
      delivery({ number: "2", step: "delivered" }),
      delivery({ number: "3", courierId: null, courierName: null }),
      delivery({ number: "4", courierId: null, courierName: null, deliveryType: "ParcelService" }),
      delivery({ number: "5", courierId: null, courierName: null, deliveryType: "OnSitePickup" }),
    ]
    const couriers = [
      courier(),
      courier({ id: "jhon", name: "Jhon" }),
      courier({ id: "lucia", name: "Lucía", absent: [TODAY] }),
    ]
    const board = courierBoard(list, couriers, TODAY)
    expect(board.columns.map((c) => [c.courier.name, c.deliveries.length, c.done])).toEqual([
      ["Kevin", 2, 1],
    ])
    expect([board.none.home, board.none.pickup, board.none.agency].map((l) => l.length)).toEqual([
      1, 1, 1,
    ])
    expect(board.free.map((c) => c.name)).toEqual(["Jhon"])
    expect(board.away.map((c) => c.name)).toEqual(["Lucía"])
  })
})

describe("la tarjeta", () => {
  it("el cobro va aparte de la etapa y no repite «Pagado»", () => {
    expect(chargeLabel(delivery(), money)).toEqual({ text: "Pagado", tone: "ok" })
    expect(chargeLabel(delivery({ step: "paid" }), money)).toBeNull()
    expect(
      chargeLabel(
        delivery({ balance: due(22900), charge: "on_delivery", paymentCollection: "on_delivery" }),
        money,
      ),
    ).toEqual({ text: "Al recibir S/ 229", tone: "due" })
    expect(chargeLabel(delivery({ balance: due(2700, 7400), charge: "due" }), money)).toEqual({
      text: "Falta S/ 27",
      tone: "due",
    })
    expect(
      chargeLabel(delivery({ balance: { ...due(0), pendingCents: 7400 }, charge: "due" }), money),
    ).toEqual({ text: "Por confirmar S/ 74", tone: "due" })
  })

  it("lo que lleva y dónde: la franja, quién y la zona; la agencia con su número", () => {
    expect(itemLine(delivery())).toBe("Zapatilla urbana · 38")
    expect(
      itemLine(
        delivery({ item: { productName: "Botín", variantName: "Única", quantity: 2, more: 1 } }),
      ),
    ).toBe("Botín × 2 · +1")
    expect(whereText(delivery())).toBe("9–13 h · Kevin · Lima Sur")
    expect(whereText(delivery({ courierName: null }))).toBe("9–13 h · sin repartidor · Lima Sur")
    expect(
      whereText(
        delivery({ deliveryType: "ParcelService", agency: "Olva Courier", tracking: "8841207" }),
      ),
    ).toBe("Olva Courier · N.º 8841207")
  })

  it("lo que sigue solo dice quién lo hace y cuándo", () => {
    expect(followLine(delivery({ step: "delivered" }))).toBe("Entregado por Kevin.")
    expect(
      followLine(
        delivery({
          step: "to_ship",
          next: {
            actor: "courier",
            name: "Kevin",
            when: "Al salir",
            at: null,
            text: "Marca «Salió» y queda el aviso para Valeria.",
            step: "on_the_way",
          },
        }),
      ),
    ).toBe("Sigue solo: Kevin marca «Salió» y queda el aviso para Valeria.")
    expect(
      followLine(
        delivery({
          step: "paid",
          next: {
            actor: "gestoria",
            name: "gestorIA",
            when: "El viernes 28 a las 8 a. m.",
            at: "2026-11-28T13:00:00.000Z",
            text: "Pasa a Preparando. Ya tiene a Kevin.",
            step: "preparing",
          },
        }),
      ),
    ).toBe("Sigue solo: el viernes 28 a las 8 a. m., gestorIA pasa a Preparando. Ya tiene a Kevin.")
    // Si el texto ya dice quién, no se repite.
    expect(
      followLine(
        delivery({
          step: "to_pay",
          next: {
            actor: "customer",
            name: "Valeria",
            when: "Cuando pague",
            at: null,
            text: "Valeria paga y manda su captura.",
            step: "to_confirm",
          },
        }),
      ),
    ).toBe("Sigue solo: Valeria paga y manda su captura.")
  })
})

describe("los días y la dirección", () => {
  it("la semana va de lunes a domingo", () => {
    expect(mondayOf("2026-11-26")).toBe("2026-11-23")
    expect(mondayOf("2026-11-29")).toBe("2026-11-23")
    expect(mondayOf("2026-11-30")).toBe("2026-11-30")
    expect(weekOf("2026-11-26")).toHaveLength(7)
    expect(weekRange("2026-11-23").toLowerCase()).toBe("23 – 29 nov")
    expect(weekRange("2026-11-30").toLowerCase()).toBe("30 nov – 6 dic")
    expect(dayTitle("2026-11-26", TODAY)).toBe("Jueves 26 de noviembre · hoy")
    expect(dayButton("2026-11-26", TODAY)).toBe("Hoy, jue 26 nov")
    expect(dayButton("2026-11-27", TODAY)).toBe("Mañana, vie 27 nov")
    expect(dayButton("2026-11-30", TODAY)).toBe("Lun 30 nov")
  })

  it("lee de la dirección solo lo que entiende", () => {
    expect(
      dispatchSearch({ day: "2026-11-27", view: "mes", show: "x", courier: "none", x: "1" }),
    ).toEqual({ day: "2026-11-27", courier: "none" })
    expect(dispatchSearch({ view: "week", show: "map", how: "agency" })).toEqual({
      view: "week",
      show: "map",
      how: "agency",
    })
    expect(dispatchSearch({ how: "moto" })).toEqual({})
    expect(dispatchSearch({ dia: "mañana" })).toEqual({})
  })

  it("las direcciones de antes llevan a lo de ahora", () => {
    expect(dispatchSearch({ center: "map" })).toEqual({ show: "map" })
    expect(dispatchSearch({ view: "street" })).toEqual({ show: "map" })
    expect(dispatchSearch({ sort: "courier" })).toEqual({ show: "couriers" })
  })
})

describe("«Avisar»", () => {
  it("escribe cuándo sale, quién lo lleva y lo que paga al recibir", () => {
    const jorge = delivery({
      customerName: "Jorge Paredes",
      number: "0142",
      balance: due(20400),
    })
    expect(noticeText(jorge, TODAY, money)).toBe(
      "Hola Jorge, tu pedido 0142 sale hoy entre 9 y 13 h. Te lo lleva Kevin. Al recibir pagas S/ 204.",
    )
    const mariela = delivery({
      customerName: "Mariela Ríos",
      number: "0156",
      state: "on_the_way",
      deliveryType: "ParcelService",
      agency: "Shalom",
      tracking: "77812",
    })
    expect(noticeText(mariela, TODAY, money)).toBe(
      "Hola Mariela, tu pedido 0156 va en camino por Shalom. Número de envío: 77812.",
    )
  })

  it("abre el WhatsApp con el texto; sin un número que se pueda leer, no hay enlace", () => {
    expect(noticeLink("987 654 321", "Hola", "PE")).toBe("https://wa.me/51987654321?text=Hola")
    expect(noticeLink("987 654 321", "Hola", null)).toBeNull()
    expect(noticeLink(null, "Hola", "PE")).toBeNull()
  })
})

describe("el pago contra entrega y los recojos", () => {
  it("lo que vuelve dice el viaje a su saldo; un recojo sin cobro, «Sin cobro»", () => {
    expect(boardCharge(delivery({ step: "returning", tripCents: 1000 }), money)).toEqual({
      text: "Viaje S/ 10 a su saldo",
      tone: "danger",
    })
    expect(boardCharge(delivery({ step: "at_store", tripCents: 0 }), money)).toBeNull()
    const kiara = delivery({
      step: "to_pick_up",
      pickup: { kind: "return", back: "Zapatilla de lona negra 39", reason: "Me quedó grande" },
    })
    expect(boardCharge(kiara, money)).toEqual({ text: "Sin cobro", tone: "ok" })
    expect(pickupLine(kiara)).toBe("Devolución · Zapatilla de lona negra 39")
    expect(
      pickupLine(
        delivery({ pickup: { kind: "cambio", back: "Sandalia dorado 37", reason: null } }),
      ),
    ).toBe("Lleva una y recoge otra: Sandalia dorado 37")
    // Ya hecho el viaje, el cambio dice lo que recogió; el recojo de hoy, quién y cuándo.
    expect(
      pickupLine(
        delivery({
          step: "delivered",
          pickup: { kind: "cambio", back: "Sandalia dorado 37", reason: null },
        }),
      ),
    ).toBe("Cambio · recogió Sandalia dorado 37")
    expect(followLine(kiara)).toBe("Sigue solo: Kevin lo recoge de 9–13 h y le toma una foto.")
    // Lo demás, como en Pedidos.
    expect(boardCharge(delivery(), money)).toEqual({ text: "Pagado", tone: "ok" })
  })
})
