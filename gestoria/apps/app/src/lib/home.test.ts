import { describe, expect, it } from "vitest"
import {
  argosLines,
  argosWaitingText,
  byWhen,
  firstName,
  greeting,
  isStoreLevel,
  listText,
  longDay,
  sameText,
  type ToDoItem,
} from "./home"

describe("el saludo y el día, con la hora de la tienda", () => {
  it("saluda según la hora de Lima, aunque el equipo esté en otra", () => {
    // 15:30 UTC son las 10:30 en Lima; 20:00 UTC, las 15:00; 03:00 UTC, las 22:00 del día antes.
    expect(greeting("America/Lima", new Date("2026-11-26T15:30:00Z"))).toBe("Buenos días")
    expect(greeting("America/Lima", new Date("2026-11-26T20:00:00Z"))).toBe("Buenas tardes")
    expect(greeting("America/Lima", new Date("2026-11-27T03:00:00Z"))).toBe("Buenas noches")
  })

  it("dice el día entero y el primer nombre", () => {
    expect(longDay("2026-11-25")).toBe("Miércoles 25 de noviembre")
    expect(longDay("2026-12-01")).toBe("Martes 1 de diciembre")
    expect(firstName("  Rosa Quispe ")).toBe("Rosa")
  })
})

describe("las listas", () => {
  it("junta los nombres como se dicen", () => {
    expect(listText([])).toBe("")
    expect(listText(["Yape"])).toBe("Yape")
    expect(listText(["Yape", "Plin"])).toBe("Yape y Plin")
  })
})

describe("«Te toca»", () => {
  const payment: ToDoItem = {
    kind: "payment",
    when: "now",
    orderId: "o-1",
    number: "0154",
    customer: "Camila Ríos",
    amountCents: 14900,
    method: "Yape",
    byLink: false,
    at: "2026-11-26T15:00:00Z",
    totalCents: 10000,
    confirmedCents: 0,
    paymentId: "p-1",
  }
  const same: ToDoItem = {
    kind: "same",
    when: "today",
    reason: "nombre",
    a: { id: "c-1", name: "Mariela Ríos" },
    b: { id: "c-2", name: "Mariela Ríos" },
    more: 0,
  }

  it("va en ahora, hoy y sin apuro, sin los tiempos vacíos", () => {
    expect(byWhen([same, payment]).map((g) => g.when)).toEqual(["now", "today"])
    expect(byWhen([])).toEqual([])
  })

  it("pregunta si son la misma clienta con lo que las hace parecidas", () => {
    expect(sameText(same as Extract<ToDoItem, { kind: "same" }>)).toBe(
      "¿Las dos fichas de Mariela Ríos son la misma clienta?",
    )
    expect(
      sameText({
        ...(same as Extract<ToDoItem, { kind: "same" }>),
        reason: "telefono",
        b: { id: "c-3", name: "Mari R." },
        more: 2,
      }),
    ).toBe(
      "¿Mari R. es la misma clienta que Mariela Ríos? Tienen el mismo teléfono. Hay 2 parejas más por mirar.",
    )
  })
})

describe("lo de Argos en «Te toca»", () => {
  it("sin nada que decidir, o para Ventas (null), no hay líneas", () => {
    expect(argosLines(null)).toEqual([])
    expect(argosLines(undefined)).toEqual([])
    expect(argosLines({ waiting: null })).toEqual([])
  })

  it("muestra las campañas que esperan el sí", () => {
    const lines = argosLines({
      waiting: { campaigns: 2, briefs: 5 },
    })
    expect(lines.map((l) => l.kind)).toEqual(["argos_si"])
    const first = lines[0]
    if (first?.kind !== "argos_si") throw new Error("falta la línea del sí")
    expect(argosWaitingText(first)).toBe(
      "2 campañas esperan tu sí · 5 clientas. Lo demás sale solo.",
    )
    expect(argosWaitingText({ kind: "argos_si", campaigns: 1, briefs: 1 })).toBe(
      "1 campaña espera tu sí · 1 clienta. Lo demás sale solo.",
    )
  })
})

describe("lo de un pedido que se queda en «Tu tienda» de la Bandeja", () => {
  it("el agotado sin avisar, porque puede no tener chat; lo demás va en la fila de su clienta", () => {
    const stock = { kind: "stock", orderId: "o-1", number: "0170", customer: "Ana" } as const
    expect(isStoreLevel({ ...stock, when: "now", unpaid: true })).toBe(true)
    expect(isStoreLevel({ ...stock, when: "today" })).toBe(false)
  })
})
