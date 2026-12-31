import { describe, expect, it } from "vitest"
import { citaPathOf } from "./appointments"
import type { OrderToDo, TopicToDo } from "./home"
import {
  APPOINTMENT_ACTIONS,
  caseNextText,
  followText,
  ORDER_ACTIONS,
  serviceFollowText,
  serviceTaskOf,
  taskOf,
} from "./my-turn"

/** Lo que dice cada línea de «Te toca» y qué abre su botón: nunca actúa, abre el cajón. */
const money = (cents: number) => `S/ ${cents / 100}`
const today = "2026-11-28"

describe("«Te toca» de un pedido", () => {
  it("un Yape por confirmar dice lo que dice la captura y lo que pide el pedido", () => {
    const pago: OrderToDo = {
      kind: "payment",
      when: "now",
      orderId: "o-1",
      number: "0164",
      customer: "Carla Mendoza",
      amountCents: 7400,
      method: "Yape",
      byLink: false,
      at: "2026-11-28T15:00:00Z",
      totalCents: 10100,
      confirmedCents: 0,
      paymentId: "p-1",
    }
    expect(taskOf(pago, money, today)).toEqual({
      text: "Confirma el Yape de Carla: la captura dice S/ 74 y el pedido es S/ 101.",
      button: "Confirmar el pago",
      action: "confirm",
    })
    // Con una parte ya pagada, dice lo que ya pagó.
    expect(taskOf({ ...pago, amountCents: 2000, confirmedCents: 8000 }, money, today).text).toBe(
      "Confirma el Yape de Carla: la captura dice S/ 20 y el pedido es S/ 101; ya pagó S/ 80.",
    )
  })

  it("si la captura dice justo lo que falta, no repite las cifras", () => {
    const pago: OrderToDo = {
      kind: "payment",
      when: "now",
      orderId: "o-1",
      number: "0164",
      customer: "Carla Mendoza",
      amountCents: 10100,
      method: "Yape",
      byLink: false,
      at: "2026-11-28T15:00:00Z",
      totalCents: 10100,
      confirmedCents: 0,
      paymentId: "p-1",
    }
    expect(taskOf(pago, money, today).text).toBe(
      "Confirma el Yape de Carla: mira tu app y confirma lo que llegó.",
    )
    expect(taskOf({ ...pago, amountCents: 2100, confirmedCents: 8000 }, money, today).text).toBe(
      "Confirma el Yape de Carla por lo que faltaba: mira tu app y confirma lo que llegó.",
    )
  })

  it("empacar dice con quién sale; por agencia, después, su número de envío", () => {
    const pack: OrderToDo = {
      kind: "pack",
      when: "today",
      orderId: "o-2",
      number: "0166",
      customer: "Carmen Rojas",
      deliveryType: "DeliveryModeOwnFleet",
      courier: "Kevin",
      agency: null,
      slot: "2 a 6 p. m.",
      deliverOn: today,
    }
    expect(taskOf(pack, money, today)).toEqual({
      text: "Empácalo: sale hoy de 2 a 6 p. m. con Kevin.",
      button: "Empacar",
      action: "pack",
    })
    expect(
      taskOf(
        {
          kind: "shipping",
          when: "today",
          orderId: "o-3",
          number: "0170",
          customer: "Sofía Medina",
          agency: "Olva Courier",
          deliverOn: today,
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Salió", action: "shipped" })
  })

  it("sin stock: por pagar y sin avisarle, «Cambiar el pedido»; ya pagado, se ve el pedido", () => {
    const stock = { kind: "stock", orderId: "o-9", number: "0170", customer: "Ana Ríos" } as const
    const unpaid = taskOf(
      { ...stock, when: "now", unpaid: true, soldOut: ["Botín 39"] },
      money,
      today,
    )
    expect(unpaid).toMatchObject({ button: "Cambiar el pedido", action: "change" })
    expect(unpaid.text).toMatch(/Botín 39.*no le llegó a Ana: escríbele antes de que pague/)
    expect(taskOf({ ...stock, when: "today" }, money, today)).toMatchObject({ action: null })
  })

  it("sin repartidor libre, «Elegir cómo sale»; lo que no se entregó, «Cambiar el día»", () => {
    expect(
      taskOf(
        {
          kind: "courier",
          when: "today",
          orderId: "o-4",
          number: "0161",
          customer: "Fiorella Quispe",
          zone: "Los Olivos",
          slot: null,
          deliverOn: today,
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Elegir repartidor", action: "courier" })
    expect(
      taskOf(
        {
          kind: "not_delivered",
          when: "now",
          orderId: "o-5",
          number: "0160",
          customer: "Jorge Salas",
          reason: "No estaba",
          missedAt: "2026-11-27T20:00:00Z",
          deliverOn: "2026-11-29",
        },
        money,
        today,
      ),
    ).toMatchObject({ button: "Cambiar el día", action: "reschedule" })
  })
})

describe("«Te toca» de un cambio, una devolución o un reclamo", () => {
  it("la línea del caso es la del servidor, y su botón abre el paso en el cajón", () => {
    const vuelta: OrderToDo = {
      kind: "return_case",
      when: "now",
      caseId: "c-1",
      orderId: "o-7",
      exchangeId: null,
      number: "0147",
      customer: "Andrea Castillo",
      step: "approve",
      label: "Aprobar",
      title: "Cambio",
      text: "Cambio de Andrea: 37 → 38, mismo precio, lo recoge el repartidor. Dentro de tu política.",
      photoId: null,
      at: "2026-11-27T14:38:00Z",
    }
    expect(taskOf(vuelta, money, today)).toEqual({
      text: vuelta.text,
      button: "Aprobar",
      action: "approve",
    })
    // Cada paso del caso es una acción del cajón, con el mismo nombre.
    for (const step of ["approve", "decide", "receive", "review", "refund"] as const) {
      const task = taskOf({ ...vuelta, step, label: "Botón" }, money, today)
      expect(task.action).toBe(step)
      expect(ORDER_ACTIONS).toContain(task.action)
    }
    expect(taskOf({ ...vuelta, step: "refund", label: "Ya lo devolví" }, money, today).button).toBe(
      "Ya lo devolví",
    )
  })

  it("otra ubicación de la clienta se decide en «Cambiar el pedido», sin decir reclamo", () => {
    const task = taskOf(
      {
        kind: "topic",
        conversationId: "c1",
        question: false,
        address: true,
        when: "today",
        topicId: "t-2",
        orderId: "o-9",
        number: "CR-0067",
        customer: "Valeria Núñez",
        reason:
          "Cambio de dirección: CR-0067 va a Santiago de Surco y esta ubicación es de Villa El Salvador: el envío pasa de S/ 12 a S/ 15.",
        said: null,
        photoId: null,
        at: "2026-12-31T10:00:00Z",
      },
      money,
      today,
    )
    expect(task).toEqual({
      text: "Valeria mandó otra ubicación. CR-0067 va a Santiago de Surco y esta ubicación es de Villa El Salvador: el envío pasa de S/ 12 a S/ 15.",
      button: "Cambiar el pedido",
      action: "change",
    })
  })

  it("un reclamo dice de quién, de qué pedido y lo que dijo; sin pedido, también se abre", () => {
    const tema: TopicToDo = {
      kind: "topic",
      conversationId: "c1",
      question: false,
      when: "today",
      topicId: "t-1",
      orderId: "o-9",
      number: "0152",
      customer: "Lorena Díaz",
      reason: "La caja llegó aplastada.",
      said: "la caja vino toda chancada",
      photoId: null,
      at: "2026-11-28T10:00:00Z",
    }
    expect(taskOf(tema, money, today)).toEqual({
      text: "Reclamo de Lorena (pedido 0152): La caja llegó aplastada. «la caja vino toda chancada» Míralo y ciérralo con lo que se resolvió.",
      button: "Ver el reclamo",
      action: "topic",
    })
    expect(
      taskOf({ ...tema, orderId: null, number: null, customer: null, said: null }, money, today)
        .text,
    ).toBe("Reclamo: La caja llegó aplastada. Míralo y ciérralo con lo que se resolvió.")
  })
})

describe("lo que pasa cuando no le toca a quien mira", () => {
  it("«Sigue solo» si lo mueve gestorIA o Sofi; «Falta» si es otra persona del equipo", () => {
    const next = { name: "Sofi", when: "Hoy", at: null, step: null }
    expect(
      followText({
        step: "to_pay",
        cancelReason: null,
        missing: [{ ...next, actor: "sofi", text: "Le recuerda el link." }],
      }),
    ).toEqual({ label: "Sigue solo", text: "Sofi le recuerda el link." })
    expect(
      followText({
        step: "to_confirm",
        cancelReason: null,
        missing: [{ ...next, actor: "person", name: "Una persona", text: "Mira su app." }],
      }),
    ).toEqual({ label: "Falta", text: "Una persona: Mira su app." })
    expect(followText({ step: "cancelled", cancelReason: "Se arrepintió", missing: [] }).text).toBe(
      "Anulado: Se arrepintió",
    )
  })

  it("un entregado con su cambio o devolución dice cómo va", () => {
    const delivered = { step: "delivered" as const, cancelReason: null, missing: [] }
    const kase = { id: "c-1", kind: "return" as const, stage: "Devolución por revisar" }
    expect(followText({ ...delivered, cases: [{ ...kase, state: "received" }] })).toEqual({
      label: "Falta",
      text: "Devolución por revisar.",
    })
    expect(
      followText({ ...delivered, cases: [{ ...kase, state: "approved", stage: "Por recoger" }] }),
    ).toEqual({ label: "Sigue solo", text: "Por recoger." })
    expect(followText({ ...delivered, cases: [{ ...kase, state: "closed" }] }).text).toBe(
      "la devolución terminó.",
    )
    expect(followText({ ...delivered, cases: [] }).text).toBe("Entregado.")
  })

  it("con el caso leído, dice su paso siguiente con quién y cuándo", () => {
    const path = [
      {
        step: "requested" as const,
        label: "Solicitado",
        status: "done" as const,
        done: null,
        next: null,
      },
      {
        step: "returning" as const,
        label: "Por recoger",
        status: "current" as const,
        done: null,
        next: { name: "Kevin", when: "dom 29 nov" },
      },
    ]
    const kase = {
      id: "c-1",
      state: "approved" as const,
      way: "pickup" as const,
      path,
      agency: null,
      customer: { id: null, name: "Andrea Castillo" },
    }
    expect(caseNextText(kase)).toBe(
      "Kevin lo recoge el dom 29 nov; al llegar, pasa a «Te toca» para revisarlo.",
    )
    expect(caseNextText({ ...kase, way: "store" })).toBe(
      "Andrea lo trae a la tienda; al llegar, se anota con «Ya llegó».",
    )
    expect(
      followText(
        {
          step: "delivered",
          cancelReason: null,
          missing: [],
          cases: [{ id: "c-1", kind: "exchange", state: "approved", stage: "Por recoger" }],
        },
        kase,
      ),
    ).toEqual({
      label: "Sigue solo",
      text: "Kevin lo recoge el dom 29 nov; al llegar, pasa a «Te toca» para revisarlo.",
    })
  })
})

/** «Te toca» de una tienda de servicios: confirmar el pago, «Llegó» y «Atendida»; nada que empacar ni entregar. */
describe("«Te toca» de una cita", () => {
  const zone = "America/Lima"
  const cita = {
    state: "scheduled" as const,
    startsAt: "2026-12-21T15:00:00Z", // 10:00 en Lima
    arrivedAt: null,
    customerName: "Diego Flores",
    staffName: "Camila Rojas",
    orderState: "to_pay",
    balance: { paid: false, pendingCents: 0, dueCents: 8000, confirmedCents: 0 },
  }
  const at = (iso: string) => new Date(iso)

  it("un comprobante por confirmar toca primero", () => {
    const task = serviceTaskOf(
      { ...cita, balance: { ...cita.balance, pendingCents: 4000 } },
      money,
      at("2026-12-21T14:00:00Z"),
      zone,
    )
    expect(task).toEqual({
      text: "Confirma el pago de Diego: tiene S/ 40 por confirmar.",
      button: "Confirmar el pago",
      action: "confirm",
    })
    // Quien no confirma pagos no lo ve como suyo.
    expect(
      serviceTaskOf(
        { ...cita, balance: { ...cita.balance, pendingCents: 4000 } },
        money,
        at("2026-12-21T14:00:00Z"),
        zone,
        false,
      ),
    ).toMatchObject({ action: "arrived" })
  })

  it("«Llegó» toca el día de la cita, antes y después de su hora, con un solo botón", () => {
    expect(serviceTaskOf(cita, money, at("2026-12-21T15:10:00Z"), zone)).toMatchObject({
      button: "Llegó",
      action: "arrived",
    })
    // Antes de su hora, el mismo día, también.
    expect(serviceTaskOf(cita, money, at("2026-12-21T14:00:00Z"), zone)).toMatchObject({
      button: "Llegó",
      action: "arrived",
    })
    // Un día antes no toca: la cita sigue sola.
    expect(serviceTaskOf(cita, money, at("2026-12-20T14:00:00Z"), zone)).toBeNull()
    // Otro día tampoco: la de ayer no pide «Llegó» desde hoy.
    expect(serviceTaskOf(cita, money, at("2026-12-22T15:10:00Z"), zone)).toBeNull()
  })

  it("con la clienta ya en el local toca «Atendida»", () => {
    expect(
      serviceTaskOf(
        { ...cita, arrivedAt: "2026-12-21T15:05:00Z" },
        money,
        at("2026-12-21T15:30:00Z"),
        zone,
      ),
    ).toMatchObject({ button: "Atendida", action: "attended" })
  })

  it("nunca toca empacar ni entregar", () => {
    const buttons = [
      serviceTaskOf(cita, money, at("2026-12-21T15:10:00Z"), zone),
      serviceTaskOf(
        { ...cita, arrivedAt: "2026-12-21T15:05:00Z" },
        money,
        at("2026-12-21T16:00:00Z"),
        zone,
      ),
    ].map((task): string | undefined => task?.action)
    expect(buttons.some((action) => action === "pack" || action === "delivered")).toBe(false)
  })

  it("una cita atendida o cancelada no toca nada y dice cómo terminó", () => {
    for (const state of ["attended", "cancelled"] as const) {
      expect(serviceTaskOf({ ...cita, state }, money, at("2026-12-21T16:00:00Z"), zone)).toBeNull()
    }
    expect(
      serviceFollowText(
        { ...cita, attendance: "pending", cancelReason: "Avisó", state: "cancelled" },
        at("2026-12-21T16:00:00Z"),
        zone,
      ),
    ).toEqual({ label: "Sigue solo", text: "Cita cancelada: Avisó" })
  })

  it("«No vino» ofrece darle otra hora, sin decidir por la persona", () => {
    const task = serviceTaskOf(
      { ...cita, state: "no_show" },
      money,
      at("2026-12-21T16:00:00Z"),
      zone,
    )
    expect(task).toMatchObject({ button: "Cambiar la hora", action: "move" })
    expect(task?.text).not.toMatch(/debe|no hace falta/i)
  })

  it("una cita por venir sigue sola, con su hora y su asistencia", () => {
    const next = serviceFollowText(
      { ...cita, attendance: "pending", cancelReason: null },
      at("2026-12-21T14:00:00Z"),
      zone,
    )
    expect(next.label).toBe("Sigue solo")
    expect(next.text).toContain("Diego tiene cita hoy 10:00 con Camila")
    expect(next.text).toContain("asistencia se confirma con el recordatorio")
  })

  it("las acciones de la cita tienen su palabra", () => {
    expect(APPOINTMENT_ACTIONS).toEqual(
      expect.arrayContaining([
        "book",
        "move",
        "cancel",
        "arrived",
        "attended",
        "no_show",
        "confirm_attendance",
      ]),
    )
  })
})

describe("los pasos de la cita: Cita · Pago · Llegada · Atención", () => {
  const base = {
    state: "scheduled" as const,
    arrivedAt: null as string | null,
    orderState: "to_pay",
    advanceCents: 0,
    attendanceLabel: "Asistencia por confirmar",
    balance: { paid: false, pendingCents: 0, dueCents: 8000, confirmedCents: 0 },
  }
  const states = (cita: Parameters<typeof citaPathOf>[0]) =>
    Object.fromEntries(citaPathOf(cita).cells.map((c) => [c.label, c.status]))

  it("son cuatro, con esos nombres", () => {
    expect(citaPathOf(base).cells.map((c) => c.label)).toEqual([
      "Cita",
      "Pago",
      "Llegada",
      "Atención",
    ])
  })

  it("una cita por venir en el local espera su llegada", () => {
    expect(states(base)).toEqual({
      Cita: "done",
      Pago: "pending",
      Llegada: "current",
      Atención: "pending",
    })
    expect(citaPathOf(base).now).toBe("Asistencia por confirmar")
  })

  it("quien ya llegó sale del paso 1: toca la atención", () => {
    const llego = { ...base, arrivedAt: "2026-12-21T18:40:00Z" }
    expect(states(llego)).toEqual({
      Cita: "done",
      Pago: "pending",
      Llegada: "done",
      Atención: "current",
    })
    expect(citaPathOf(llego).now).toBe("Llegó")
  })

  it("una cita atendida y pagada no dice «Por cobrar» ni vuelve al paso 1", () => {
    const hecha = {
      ...base,
      state: "attended" as const,
      orderState: "delivered",
      balance: { paid: true, pendingCents: 0, dueCents: 0, confirmedCents: 8000 },
    }
    expect(states(hecha)).toEqual({ Cita: "done", Pago: "done", Llegada: "done", Atención: "done" })
    expect(citaPathOf(hecha).now).toBe("Atendida")
  })

  it("atendida con saldo: lo que sigue es el cobro, no la cita", () => {
    const debe = { ...base, state: "attended" as const }
    expect(states(debe)).toEqual({
      Cita: "done",
      Pago: "current",
      Llegada: "done",
      Atención: "done",
    })
    expect(citaPathOf(debe).now).toBe("Falta cobrar")
  })

  it("un pago por confirmar es el paso de ahora", () => {
    const pago = { ...base, balance: { ...base.balance, pendingCents: 4000 } }
    expect(states(pago).Pago).toBe("current")
    expect(citaPathOf(pago).now).toBe("Pago por confirmar")
  })

  it("con adelanto sin pagar, el pago va primero", () => {
    expect(states({ ...base, advanceCents: 4000 }).Pago).toBe("current")
  })

  it("«No vino» y cancelada no llegan a atenderse", () => {
    expect(states({ ...base, state: "no_show" as const })).toMatchObject({
      Llegada: "not_reached",
      Atención: "not_reached",
    })
    expect(Object.values(states({ ...base, state: "cancelled" as never }))).toEqual(
      Array(4).fill("not_reached"),
    )
  })
})

describe("«Te toca» de una cita: un solo botón, sin repetir «Cambiar la hora»", () => {
  const cita = {
    state: "scheduled" as const,
    startsAt: "2026-12-21T15:00:00Z",
    arrivedAt: null,
    customerName: "Valeria Soto",
    staffName: "Camila Rojas",
    orderState: "to_pay",
    balance: { paid: false, pendingCents: 0, dueCents: 8000, confirmedCents: 0 },
  }
  it("una cita atendida con saldo lo dice al seguir sola", () => {
    const next = serviceFollowText(
      { ...cita, state: "attended", attendance: "confirmed", cancelReason: null },
      new Date("2026-12-21T20:00:00Z"),
      "America/Lima",
      money,
    )
    expect(next.text).toBe("Cita atendida. Falta cobrar S/ 80.")
  })
})
