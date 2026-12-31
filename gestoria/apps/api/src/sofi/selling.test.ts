/**
 * Cómo vende Sofi (tablero 21), sin base: la oferta llega una sola vez, no se mejora, vence a la
 * hora que le dijo y nunca va con pago al recibir; lo que sabe de la clienta para elegir qué
 * ofrecer, y lo que no puede decir para vender («hablé con la tienda», «te la separo»).
 */
import { describe, expect, it } from "vitest"
import { questionKey } from "../questions.js"
import { openAIModel } from "./model.js"
import { dateWords, statusWords, valueText } from "./product-sheet.js"
import { checkReply, claimsInvented, offersOnDelivery } from "./review.js"
import {
  asksCatalog,
  asksForOther,
  asksOnDelivery,
  asksOthers,
  asksToHold,
  asksToPay,
  cannotPayWith,
  customerStory,
  offerOf,
  productLinkOf,
  staysInChat,
  withoutEcho,
} from "./sofi.js"
import {
  asksToStop,
  bargainProblem,
  cutAtSentence,
  namesValue,
  offeredIn,
  offerProblem,
  sameAddress,
  saysPaid,
  sellingParts,
  usedIn,
  withoutOf,
} from "./tools.js"

const now = new Date("2026-11-26T20:00:00Z")
const tomorrow = new Date(now.getTime() + 86_400_000)
const negotiated = (marginUsedCents: number) => ({ negotiated: true, marginUsedCents })

describe("la oferta de Sofi", () => {
  it("sin negociar no hay nada que frenar, ni con pago al recibir", () => {
    expect(offerProblem(null, now, { negotiated: false, marginUsedCents: 0 }, "on_delivery")).toBe(
      null,
    )
  })

  it("la primera oferta se puede hacer con link o captura, pero no con pago al recibir", () => {
    expect(offerProblem(null, now, negotiated(1000), "link")).toBeNull()
    expect(offerProblem(null, now, negotiated(1000), "proof")).toBeNull()
    expect(offerProblem(null, now, negotiated(1000), "on_delivery")).toContain("pago al recibir")
  })

  it("una sola vez: si insiste, la misma o una que ceda menos, nunca más", () => {
    const offer = { cededCents: 1000, expiresAt: tomorrow }
    // Ana eligió el envío gratis en vez de S/ 10 menos: cede lo mismo.
    expect(offerProblem(offer, now, negotiated(1000), "link")).toBeNull()
    expect(offerProblem(offer, now, negotiated(500), "link")).toBeNull()
    expect(offerProblem(offer, now, negotiated(1500), "link")).toContain("no se mejora")
  })

  it("vencido el plazo, no se renueva sola", () => {
    const offer = { cededCents: 1000, expiresAt: new Date(now.getTime() - 60_000) }
    expect(offerProblem(offer, now, negotiated(1000), "link")).toContain("venció")
  })

  it("se lee de sus respuestas: lo más que cedió y el plazo de la primera vez", () => {
    const first = new Date("2026-11-27T23:40:00Z")
    expect(offerOf([])).toBeNull()
    expect(
      offerOf([
        { tools: [] },
        { offer: { cededCents: 1000, expiresAt: first.toISOString() } },
        { offer: { cededCents: 500, expiresAt: "2026-11-28T10:00:00Z" } },
        { offer: { cededCents: "mucho" } },
      ]),
    ).toEqual({ cededCents: 1000, expiresAt: first })
  })
})

describe("lo que sabe de la clienta", () => {
  const day = 86_400_000
  const order = (state: string, daysAgo: number, marginUsedCents = 0, test = false) => ({
    state,
    createdAt: new Date(now.getTime() - daysAgo * day),
    marginUsedCents,
    test,
  })

  it("primera compra: lo que no se pagó o se anuló no cuenta", () => {
    expect(customerStory([], now, false)).toContain("Primera compra")
    expect(customerStory([order("to_pay", 0), order("cancelled", 3)], now, false)).toContain(
      "Primera compra",
    )
  })

  it("compra seguido: dos compras en los últimos tres meses", () => {
    const story = customerStory([order("delivered", 35), order("delivered", 5)], now, false)
    expect(story).toContain("Ya compró 2 veces; la última, hace 5 días.")
    expect(story).toContain("Compra seguido.")
  })

  it("siempre pide rebaja: en todas sus compras se le cedió algo", () => {
    const story = customerStory(
      [order("delivered", 200, 900), order("delivered", 100, 500)],
      now,
      false,
    )
    expect(story).toContain("Siempre pide rebaja")
    expect(story).not.toContain("Compra seguido")
  })

  it("lo de prueba no cuenta en una conversación de verdad", () => {
    expect(customerStory([order("delivered", 2, 0, true)], now, false)).toContain("Primera compra")
    expect(customerStory([order("delivered", 2, 0, true)], now, true)).toContain("una vez")
  })
})

describe("lo que no dice para vender", () => {
  it("no dice que habló con la tienda ni que separa el producto", () => {
    expect(claimsInvented("Hablé con la tienda y te consiguió el envío gratis")).toBe(true)
    expect(claimsInvented("Le pregunté al dueño y te lo deja en S/ 119")).toBe(true)
    expect(claimsInvented("Mi jefa me autorizó S/ 10 menos")).toBe(true)
    expect(claimsInvented("Te la separo hasta mañana")).toBe(true)
    // Nada se separa sin pagar, tampoco con el pedido armado (ADR 0265).
    expect(claimsInvented("Te lo separamos hasta mañana")).toBe(true)
    expect(claimsInvented("Tu pedido queda separado hasta mañana a las 6 p. m.")).toBe(true)
    expect(claimsInvented("Te los guardo hasta el viernes")).toBe(true)
    expect(claimsInvented("No te lo separo: es de quien lo paga primero")).toBe(false)
    expect(claimsInvented("Lo tengo reservado para ti")).toBe(true)
    expect(claimsInvented("Te guardo uno hasta el sábado")).toBe(true)
    expect(claimsInvented("No lo tengo separado, linda")).toBe(false)
    expect(claimsInvented("Te lo dejé en el carrito")).toBe(false)
    for (const holds of [
      "Listo, te lo separé.",
      "Te lo guardé",
      "Te lo separaré mañana",
      "Te separo ese, linda",
      "Te separo dos",
      "Te lo voy a separar",
      "Te lo puedo guardar hasta mañana",
      "Puedo separártelo",
      "Queda separadito",
      "Tu botín queda reservado",
      "Te lo separo hasta que pagues",
    ])
      expect(claimsInvented(holds), holds).toBe(true)
    for (const fine of [
      "Ya tengo guardada tu dirección",
      "Te guardo la boleta",
      "Te separo el resumen",
      "El envío va separado del precio",
      "Nunca te lo separo",
      "No puedo separártelo",
      "No te lo puedo guardar",
      "Nada queda separado hasta que pagues",
      "Ningún producto queda separado",
      "Queda separado apenas lo pagas",
    ])
      expect(claimsInvented(fine), fine).toBe(false)
    // En servicios la hora sí se guarda.
    expect(claimsInvented("Te reservo la hora de las 3", true)).toBe(false)
    expect(claimsInvented("Hablé con la dueña y te la reservo", true)).toBe(true)
    expect(claimsInvented("La tienda no separa productos: lo aseguras al pagarlo")).toBe(false)
  })

  it("«Le pregunto a la tienda y te escribo» sí: es lo que va a hacer, no algo que ya pasó", () => {
    expect(claimsInvented("No lo tengo confirmado. Le pregunto a la tienda y te escribo.")).toBe(
      false,
    )
  })

  it("«te consigo» y el plazo sí", () => {
    expect(
      claimsInvented(
        "Te consigo el envío gratis o S/ 10 menos, tú eliges, si lo pagas hasta mañana",
      ),
    ).toBe(false)
    expect(claimsInvented("Una persona del equipo revisa tu captura y te aviso")).toBe(false)
  })
})

describe("lo que le ofreció en un turno", () => {
  const trace = {
    offers: [
      { totalCents: 12900, cededCents: 1000 },
      { totalCents: 10900, cededCents: 3000 },
    ],
  }

  it("cuenta lo que dijo, no lo que solo probó con cotizar", () => {
    expect(offeredIn(trace, [12900])).toBe(1000)
    expect(offeredIn(trace, [12900, 10900])).toBe(3000)
  })

  it("sin un total dicho, cuenta lo que menos cede; sin negociar, nada", () => {
    expect(offeredIn(trace, [1000])).toBe(1000)
    expect(offeredIn({ offers: [] }, [12900])).toBeNull()
  })
})

describe("lo que lee de la ficha", () => {
  it("cada dato del rubro en palabras, con su unidad", () => {
    expect(
      valueText({ key: "horma", label: "Cómo calza", type: "option", needed: true }, "Normal"),
    ).toBe("Normal")
    expect(
      valueText(
        {
          key: "plantilla",
          label: "Largo de la plantilla",
          type: "by_size",
          unit: "cm",
          needed: false,
        },
        { "37": 23.5, "38": 24 },
      ),
    ).toBe("37: 23,5 cm; 38: 24 cm")
    expect(
      valueText(
        {
          key: "medidas",
          label: "Medidas",
          type: "table",
          columns: ["Pecho", "Largo"],
          unit: "cm",
          needed: true,
        },
        { M: [50, null] },
      ),
    ).toBe("M: Pecho 50 cm")
    expect(
      valueText({ key: "x", label: "X", type: "text", needed: false }, { noAplica: true }),
    ).toBe("No aplica")
    expect(valueText({ key: "x", label: "X", type: "text", needed: false }, undefined)).toBeNull()
    expect(dateWords("2026-12-05")).toBe("5 de diciembre")
    expect(dateWords("2028-06")).toBe("junio de 2028")
  })

  it("cada estado con lo que dice Sofi; disponible no dice nada", () => {
    const row = { status: null, statusDays: null, statusPerDay: null, statusDate: null }
    expect(statusWords(row)).toBeNull()
    expect(statusWords({ ...row, status: "made_to_order", statusDays: 5 })).toContain(
      "te la consigo en 5 días",
    )
    expect(statusWords({ ...row, status: "limited_capacity", statusPerDay: 3 })).toContain(
      "No confirmes que hay cupo",
    )
    expect(statusWords({ ...row, status: "presale", statusDate: "2026-12-05" })).toContain(
      "Llega el 5 de diciembre",
    )
    expect(statusWords({ ...row, status: "clearance" })).toContain("precio final")
  })

  it("qué usó: lo que leyó y está en lo que escribió", () => {
    const facts = [
      { label: "Cómo calza: normal", target: "datos", words: ["normal"] },
      { label: "Stock negra 38: 2", target: "stock", words: ["negra", "38", "2"] },
      { label: "Stock blanca 38: 0", target: "stock", words: ["blanca", "38", "0"] },
      { label: "Foto de «negra»", target: "fotos", words: [] },
    ]
    expect(usedIn({ facts }, "Calza normal. La negra 38: me quedan 2.")).toEqual([
      { label: "Cómo calza: normal", target: "datos" },
      { label: "Stock negra 38: 2", target: "stock" },
      { label: "Foto de «negra»", target: "fotos" },
    ])
  })

  it("dos preguntas iguales, sin tildes ni signos, son una sola", () => {
    expect(questionKey("¿Destiñe al lavarla?")).toBe(questionKey("destine al lavarla"))
    expect(questionKey("¿Destiñe?")).not.toBe(questionKey("¿Se encoge?"))
  })
})

describe("la ficha que vende, como la lee Sofi (lienzo «La ficha que vende», D1)", () => {
  it("los puntos aparte y el párrafo entero, sin el corte de 400 letras", () => {
    const long = `${"Un mocasín que va con todo. ".repeat(20)}Fin.`
    const out = sellingParts(`${long}\n\n- *Cuero* liso con brillo\n- Suela de goma`, "whatsapp")
    expect(out.points).toEqual(["Cuero liso con brillo", "Suela de goma"])
    expect(out.text.length).toBeGreaterThan(400)
    expect(out.text.length).toBeLessThanOrEqual(700)
    expect(out.text.endsWith(".")).toBe(true)
  })

  it("corta donde termina una frase, o en una palabra con «…»", () => {
    expect(cutAtSentence("Corto.", 50)).toBe("Corto.")
    expect(cutAtSentence("Primera frase larga. Segunda frase que no entra", 30)).toBe(
      "Primera frase larga.",
    )
    expect(cutAtSentence("unasolapalabramuylarga y otra", 20)).toBe("unasolapalabramuylar…")
    // Sin una marca abierta: «*oferta limitada…», no.
    expect(cutAtSentence("Llévalo hoy con *oferta limitada de temporada*", 34)).toBe(
      "Llévalo hoy con oferta limitada…",
    )
  })
})

describe("primero se paga: al recibir, solo a pedido de la clienta", () => {
  it.each([
    "¿Puedo pagar contra entrega?",
    "te pago cuando llegue",
    "Cuando me llegue te pago",
    "quiero pagar en efectivo",
    "Te yapeé 80 de adelanto, el resto al recibir",
    "¿puedo cancelar al motorizado?",
    "al recibir",
    "¿se paga a la entrega?",
    "pago al momento de la entrega",
    "¿cobran al entregar?",
    "¿puedo pagarle al delivery?",
    "al recibir nomás",
    "no tengo efectivo ahora, te pago cuando llegue",
    "¿el envío es contra entrega?",
    "pago el envío y el vestido al recibir",
    "Le pago los S/ 129 al repartidor cuando me lo entregue",
    "con delivery pago al recibir",
    "¿Con envío se paga al recibir?",
    "si es delivery pago al recibir",
    "el pedido con envio se paga al recibir?",
    "pago el envio, y lo demás al recibir",
  ])("lo pide: %s", (text) => expect(asksOnDelivery(text)).toBe(true))

  it.each([
    "ya los agregué pero cómo pago",
    "no tengo Yape",
    "no quiero pagar por adelantado",
    "¿cuándo llega?",
    "¿lo puedo cambiar al recibirlo?",
    "¿tienen tienda?",
    "no tengo efectivo",
    "no quiero contra entrega, te yapeo",
    "Ya te pagué, ¿cuándo llega a mi casa?",
    "¿el pago es seguro? quiero verlo en la tienda",
    "si pago hoy cuándo me llega",
    "¿si te pago por yape, me lo dejan en mi casa?",
    "no pago en efectivo, pago con yape",
    "¿Me confirmas si el reparto se paga al recibir o también se incluye en la transferencia?",
    "envío se paga al recibir?",
    "¿pago el flete cuando me lo entreguen?",
  ])("no lo pide: %s", (text) => expect(asksOnDelivery(text)).toBe(false))

  it("no dice que no hay otra forma de pagar si la tienda también cobra al recibir", () => {
    const known = {
      currency: "PEN",
      amounts: new Set<number>(),
      percents: new Set<number>(),
      paid: false,
    }
    for (const text of [
      "Solo puedo ofrecerte transferencia.",
      "No tenemos otro medio de pago.",
      "Por ahora solo aceptamos link.",
    ]) {
      expect(checkReply(text, { ...known, moreWays: true }), text).toHaveLength(1)
      expect(checkReply(text, known), text).toEqual([])
    }
    expect(
      checkReply("Solo me falta tu dirección para pasarte el pago.", { ...known, moreWays: true }),
    ).toEqual([])
  })

  it("un mensaje que lo ofrece sin que lo pida no sale; el flete de la agencia no es eso", () => {
    const known = {
      currency: "PEN",
      amounts: new Set([37000]),
      percents: new Set<number>(),
      paid: false,
    }
    const offer = "El total es S/ 370 y puedes pagar en efectivo al recibir."
    expect(checkReply(offer, { ...known, payFirst: true })).toHaveLength(1)
    expect(checkReply(offer, known)).toEqual([])
    for (const text of [
      "Total S/ 370. Puedes pagar por Yape o transferencia.",
      "El flete lo pagas al recoger en la agencia.",
      "Lo recibes mañana entre 1 y 9 p. m.",
      "Haz el pago y te aviso cuando llegue.",
      "Si pagas hoy, te llega mañana.",
    ])
      expect(checkReply(text, { ...known, payFirst: true })).toEqual([])
    expect(offersOnDelivery("También aceptamos contraentrega")).toBe(true)
  })
})

describe("lo que entiende y lo que manda con su respuesta", () => {
  it("«sin tacón» es lo que no quiere, con cualquier forma de decirlo", () => {
    expect(withoutOf("¿Sin tacón?")).toEqual(["taco"])
    expect(withoutOf("algo sin tacones y sin plataforma")).toEqual(["taco", "plataforma"])
    expect(withoutOf("botines con taco")).toEqual([])
    // Cualquier rubro: comida, ropa, cosmética.
    expect(withoutOf("¿tienes galletas sin azúcar o sin gluten?")).toEqual(["azucar", "gluten"])
    expect(withoutOf("un polo sin mangas")).toEqual(["manga"])
    for (const said of [
      "me quedé sin zapatos para la boda",
      "lo necesito mañana sin falta",
      "sin problema",
      "¿se puede sin tarjeta?",
      "estoy sin efectivo",
    ])
      expect(withoutOf(said), said).toEqual([])
  })

  it("reconoce que pide ver otros y que prefiere seguir por el chat", () => {
    for (const text of [
      "¿Me muestras otros?",
      "tienes más modelos?",
      "Hay otras porfa",
      "otros modelos",
    ])
      expect(asksOthers(text), text).toBe(true)
    for (const text of ["¿Tienes otra talla?", "Quiero otro par igual", "¿Hay más stock de la 38?"])
      expect(asksOthers(text), text).toBe(false)
    expect(staysInChat(["Hola", "mejor por aquí"])).toBe(true)
    expect(staysInChat(["no abro webs"])).toBe(true)
    expect(staysInChat(["mejor por aquí", "ya, pásame la página"])).toBe(false)
    expect(staysInChat(["¿Hacen envíos?"])).toBe(false)
  })

  it("«pago por Yape» todavía no es un pago; una foto, su operación o «ya pagué» sí", () => {
    const hers = (text: string, photo = false) => [{ author: "customer", text, photo }]
    for (const text of [
      "Pago por Yape al 987 654 321",
      "Cuando pague te aviso",
      "¿Cómo te pago?",
      "Sí, adelante",
      "Cancele mi pedido por favor",
      "¿Quieres que te mande la captura?",
    ])
      expect(saysPaid(hers(text)), text).toBe(false)
    for (const text of [
      "Ya pagué",
      "te yapee 80 de adelanto",
      "Hice la transferencia",
      "ya está pagado",
      "ya hice yape",
      "Listo, te envié el yape",
      "ya te mandé la plata",
      "ya cancelé",
      "Cancelé por Yape",
    ])
      expect(saysPaid(hers(text)), text).toBe(true)
    expect(saysPaid(hers("Listo, es la 0482113"), "0482113")).toBe(true)
    expect(saysPaid(hers("Aquí está"), "0482113")).toBe(false)
    expect(saysPaid(hers("", true))).toBe(true)
    expect(saysPaid([{ author: "sofi", text: "Cuando pagues, ya pagué" }])).toBe(false)
  })

  it("no ofrece una rebaja de céntimos", () => {
    const line = {
      listUnitCents: 13900,
      autoUnitCents: 12510,
      quantity: 1,
      gift: false,
    }
    const cede = (marginUsedCents: number, discountCents = marginUsedCents) =>
      bargainProblem({ pricesSaid: [12510], objection: "¿Un descuentito?" }, null, {
        negotiated: true,
        // biome-ignore lint/suspicious/noExplicitAny: solo lo que mira la regla
        lines: [line as any],
        marginCents: marginUsedCents * 2,
        marginUsedCents,
        discountCents,
      })?.reason ?? null
    expect(cede(5)).toBe("too_small")
    expect(cede(300)).toBeNull()
    // Un regalo o el envío no son una rebaja de céntimos, aunque cuesten poco.
    expect(cede(100, 0)).toBeNull()
  })

  it("la misma dirección escrita de otra forma no hace otro pedido; una que ella cambió, sí", () => {
    const createdAt = new Date("2026-12-31T10:00:00Z")
    const order = { address: "Av. Arequipa 2450, departamento 302", createdAt }
    const later = (text: string, location = false) => [
      { author: "customer", text, at: new Date("2026-12-31T10:05:00Z"), location },
    ]
    const reworded = "Av. Arequipa 2450, dpto. 302, Lince"
    expect(sameAddress(order, reworded, later("Sí, gracias. Les envío la captura"))).toBe(true)
    expect(sameAddress(order, "Av. Larco 500", later("Mejor a Av. Larco 500"))).toBe(false)
    expect(sameAddress(order, `${reworded}, piso 3`, later("Es el piso 3"))).toBe(false)
    expect(sameAddress(order, "Punto en el mapa", later("Mi ubicación", true))).toBe(false)
    // No escribió la calle, pero pidió otro lugar y el número es otro.
    const work = later("Mejor mándalo a mi trabajo, el de la vez pasada")
    expect(sameAddress(order, "Av. Larco 1301", work)).toBe(false)
    // Lo que escribió antes de anotarlo ya está en el pedido.
    const before = [
      { author: "customer", text: "Vivo en Lince", at: new Date("2026-12-31T09:00:00Z") },
    ]
    expect(sameAddress(order, reworded, before)).toBe(true)
  })

  it("reconoce que pide que se lo separen", () => {
    for (const text of [
      "¿Me separas una talla M?",
      "me lo guardas hasta el sábado?",
      "Sepárame uno porfa",
      "¿Lo pueden reservar?",
      "¿Me lo apartan?",
      "¿Pueden guardarme uno?",
      "¿Hacen reservas o separan con algo?",
    ])
      expect(asksToHold(text), text).toBe(true)
    for (const text of [
      "Aparte, ¿tienen medias?",
      "¿Cómo se guarda este sérum?",
      "¿Vienen por separado?",
      "Es para guardar mis cosas",
      "¿Cuántos litros guarda?",
      "¿El termo guarda el calor?",
      "¿Viene con guarda polvo?",
      "Me gusta. Aparte, ¿tienen medias?",
      "Quiero la talla M",
    ])
      expect(asksToHold(text), text).toBe(false)
  })

  it("pedir los datos para pagar no es pedir la baja", () => {
    for (const text of [
      "¿Me pasas el link o los datos para pagar por Yape? 😊",
      "Para, ya te pago",
      "¿Cuánto cuesta el envío a Surco?",
    ])
      expect(asksToStop(text), text).toBe(false)
    for (const text of [
      "ya no me mandes estas cosas porfa",
      "STOP",
      "Quiero darme de baja",
      "Dejen de escribirme",
      "Paren con esto",
      "Bórrame de su lista",
      "Me llegan demasiados mensajes",
      "Unsubscribe",
      "Déjenme en paz",
      "Quiero salir de la lista",
      "ni me escriban",
      "Anúlenme de su lista",
      "Olviden mi número",
      "Remuevan mi contacto",
      "Detengan los envíos",
      "Quiero suprimir mis datos",
      "Ya pues, qué pesados",
    ])
      expect(asksToStop(text), text).toBe(true)
  })

  it("las opciones no salen si el mensaje pregunta otra cosa", () => {
    const hours = ["10 a. m.–1 p. m.", "2–6 p. m."]
    for (const [text, options] of [
      ["El total es S/ 45. ¿Confirmas el pedido?", hours],
      ["El total es S/ 131. ¿Confirmas?", ["Yape", "Transferencia"]],
      ["El envío cuesta S/ 12. ¿Me compartes tu nombre, por favor?", ["nude", "rojo carmín"]],
      ["¿Me dices tu nombre y la dirección exacta para el envío?", hours],
    ] as const)
      expect(asksForOther(text, options), text).toBe(true)
    for (const [text, options] of [
      ["¿Qué talla usas?", ["38", "39"]],
      ["¿Me confirmas la talla?", ["38", "39"]],
      ["¿Me dices tu nombre y qué talla usas?", ["38", "39"]],
      ["¿Confirmas el pedido con Yape o transferencia?", ["Yape", "Transferencia"]],
      ["No lo tengo confirmado. ¿La prefieres blanca o negra?", ["Blanca", "Negra"]],
      ["Te dejo las tallas para que elijas 😊", ["38", "39"]],
      ["¿Confirmas tu pedido?", ["Sí, confirmo", "Cambiar algo"]],
      ["¿Te lo enviamos a tu dirección o lo recoges en tienda?", ["Envío", "Recojo"]],
    ] as const)
      expect(asksForOther(text, options), text).toBe(false)
  })

  it("un precio no nombra una talla", () => {
    expect(namesValue("¿Seguimos con tu pedido de S/ 89?", "S")).toBe(false)
    expect(namesValue("¿Tienes algo de $40?", "40")).toBe(false)
    expect(namesValue("La S, a S/ 89", "S")).toBe(true)
  })

  it("reconoce que no usa los medios de la tienda, con el nombre que ella les puso", () => {
    expect(cannotPayWith("No uso Yape ni transferencias", ["Yape"])).toBe(true)
    expect(cannotPayWith("no tengo tarjeta", [])).toBe(true)
    expect(cannotPayWith("No tengo sencillo", ["Yape"])).toBe(false)
    expect(cannotPayWith("¿Aceptan Yape?", ["Yape"])).toBe(false)
    expect(cannotPayWith("No tengo tarjeta ni Yape, solo Plin", ["Yape"])).toBe(true)
    // Ya dice con cuál sí: no se le pregunta otra vez.
    expect(cannotPayWith("No tengo tarjeta, ¿puedo pagar por Yape?", ["Yape"])).toBe(false)
    expect(cannotPayWith("no uso yape pero te hago transferencia", ["Yape", "Transferencia"])).toBe(
      false,
    )
  })

  it("no le habla a la clienta del sistema ni de sus herramientas", () => {
    const known = {
      currency: "PEN",
      amounts: new Set<number>(),
      percents: new Set<number>(),
      paid: false,
    }
    expect(checkReply("El sistema no me deja cotizarlo.", known)).toHaveLength(1)
    expect(checkReply("Eso no lo puedo bajar.", known)).toEqual([])
    // El de un producto sí se nombra.
    expect(checkReply("El sistema de amortiguación es de gel.", known)).toEqual([])
  })

  it("los asteriscos dobles no salen: el chat no los dibuja", () => {
    expect(withoutEcho("El total es **S/ 99**.")).toBe("El total es S/ 99.")
  })

  it("una línea repetida sale una vez; dos distintas, las dos", () => {
    expect(withoutEcho("¡Hola! Soy Sofi\n¡Hola! Soy Sofi")).toBe("¡Hola! Soy Sofi")
    expect(withoutEcho("Hola\n\n¿Qué buscas?")).toBe("Hola\n\n¿Qué buscas?")
  })

  it("«Ver en la tienda» sale una vez por producto y nunca al responder una duda", () => {
    const link = { productId: "11111111-1111-4111-8111-111111111111" }
    const at = (createdAt: Date) => [{ author: "sofi", detail: { storeLink: link }, createdAt }]
    const sent = at(new Date())
    expect(productLinkOf(link, [], ["¿Tienes botines?"])).toEqual(link)
    expect(productLinkOf(link, sent, ["¿Tienes botines?"])).toBeNull()
    expect(productLinkOf(link, [], ["¿Y tienes garantía?"])).toBeNull()
    expect(productLinkOf(link, sent, ["¿Me pasas otra vez el link?"])).toEqual(link)
    expect(productLinkOf(link, at(new Date(Date.now() - 90_000_000)), ["Hola"])).toEqual(link)
    expect(productLinkOf({ cart: true }, sent, ["¿Y el envío?"])).toEqual({ cart: true })
  })

  it("reconoce que pide el catálogo y que pregunta cómo pagar", () => {
    expect(["hola tienes catalogo?", "muéstrame todos los modelos"].every(asksCatalog)).toBe(true)
    expect(asksCatalog("¿tienes botines?")).toBe(false)
    expect(asksCatalog("¿todos los modelos tienen garantía?")).toBe(false)
    for (const said of [
      "ya los agregué pero como pago",
      "¿dónde pago?",
      "¿cómo se paga?",
      "¿a qué número yapeo?",
      "pásame tu yape",
    ])
      expect(asksToPay(said), said).toBe(true)
    for (const said of ["ya pagué", "quiero comprar unas sandalias", "¿para comprar al por mayor?"])
      expect(asksToPay(said), said).toBe(false)
  })
})

describe("el modelo ocupado", () => {
  it("un 429 espera lo que pide el proveedor y se intenta otra vez", async () => {
    const at: number[] = []
    const model = openAIModel({
      apiKey: "x",
      fetcher: async () => {
        at.push(performance.now())
        return at.length === 1
          ? Response.json(
              { error: { message: "Rate limit" } },
              { status: 429, headers: { "retry-after-ms": "120" } },
            )
          : Response.json({ choices: [{ message: { content: "Hola" } }] })
      },
    })
    expect((await model.complete({ messages: [] })).content).toBe("Hola")
    expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(110)
  })
})
