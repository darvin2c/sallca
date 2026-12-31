import { describe, expect, it } from "vitest"
import {
  chosen,
  landed,
  linkIn,
  noNumber,
  type Pin,
  type PlaceAt,
  type PlaceOption,
  pinWords,
  safePoint,
  splitPoint,
  tellsPlace,
  typed,
  withPoint,
} from "./pin"

const facts = {
  point: [-76.9925, -12.1308] as [number, number],
  district: { code: "150140", name: "Santiago de Surco" },
  zones: { propio: "Media" },
}
const street: PlaceOption = {
  ...facts,
  title: "Avenida Caminos del Inca",
  detail: "Santiago de Surco · solo la calle",
  text: "Avenida Caminos del Inca 1250",
  street: "Avenida Caminos del Inca",
  kind: "street",
}
const here: PlaceAt = { ...facts, street: "Avenida Caminos del Inca" }
const empty = { text: "", pin: null }
const said = (pin: Pin, text: string, asked = false, map = true) =>
  pinWords(pin, text, { where: "web", map, asked })
    .map((w) => w.text)
    .join(" ")

describe("la dirección y su pin", () => {
  it("un pin que nadie confirmó se ve, pero no se manda al repartidor", () => {
    const found = chosen(street, "caminos del inca 1250")
    expect(found.text).toBe("Avenida Caminos del Inca 1250")
    expect(safePoint(found.pin)).toBeNull()
    expect(said(found.pin!, found.text)).toBe(
      "Encontramos la calle, no el número. Mueve el pin hasta tu puerta.",
    )
    const own = landed({ ...here, street: null }, "own", { text: "Mz. B Lt. 12", pin: null })
    expect([safePoint(own.pin), tellsPlace(own.pin), own.text]).toEqual([
      null,
      false,
      "Mz. B Lt. 12",
    ])
    const moved = landed(here, "moved", found)
    expect(safePoint(moved.pin)).toEqual(facts.point)
    expect(moved.text).toBe("Avenida Caminos del Inca 1250")
    expect(said(moved.pin!, moved.text)).toBe("✓ Listo: el repartidor va a este punto.")
    expect(safePoint(chosen({ ...street, kind: "door" }, "").pin)).toEqual(facts.point)
  })

  it("«Usar mi ubicación» llena la calle y pide el número, sin borrar lo que ella escribió", () => {
    const gps = landed(here, "gps", empty)
    expect(gps.text).toBe("Avenida Caminos del Inca ")
    expect(noNumber(gps.pin, gps.text)).toBe(true)
    expect(said(gps.pin!, gps.text)).toBe(
      "Esta es tu calle. Falta tu número. Mueve el pin si no es tu puerta.",
    )
    expect(said(gps.pin!, gps.text, true)).toBe(
      "Esta es tu calle. Mueve el pin si no es tu puerta.",
    )
    const done = typed("Avenida Caminos del Inca 1250", gps.pin)
    expect(done.pin).toBe(gps.pin)
    expect(noNumber(done.pin, done.text)).toBe(false)

    const hers = landed(here, "gps", { text: "Mz. B Lt. 12", pin: null })
    expect(hers.text).toBe("Mz. B Lt. 12")
    // La misma calle conserva su número; otra que salió de la búsqueda se cambia.
    expect(landed(here, "gps", chosen(street, "")).text).toBe("Avenida Caminos del Inca 1250")
    const other = { ...street, text: "Jirón Gamarra 650", street: "Jirón Gamarra" }
    expect(landed(here, "link", chosen(other, "")).text).toBe("Avenida Caminos del Inca ")
  })

  it("al mover el pin cambia la calle solo si la puso gestorIA", () => {
    const gps = landed(here, "gps", empty)
    const next = { ...here, street: "Jirón Monterrey" }
    expect(landed(next, "moved", gps).text).toBe("Jirón Monterrey ")
    expect(landed(next, "moved", { ...gps, text: `${gps.text}1250` }).text).toBe(
      "Avenida Caminos del Inca 1250",
    )
    // Sin la calle de ese punto, se queda la que había y sigue faltando el número.
    const blind = landed({ ...here, street: null }, "moved", gps)
    expect(noNumber(blind.pin, blind.text)).toBe(true)
  })

  it("al escribir otra dirección, el pin de la anterior no se queda", () => {
    const found = chosen(street, "")
    expect(typed("Avenida Caminos del Inca 1250 dpto 302", found.pin).pin).toBe(found.pin)
    expect(typed("Jr. Gam", found.pin).pin).toBeNull()
    // Acomodado a mano, sigue mientras sea la misma dirección escrita de otra forma.
    const moved = landed(here, "moved", found)
    expect(typed("Av. Caminos del Inca 1250 dpto 3", moved.pin).pin).toBe(moved.pin)
    expect(typed("Avenida Larco 500", moved.pin).pin).toBeNull()
    // El mismo distrito, el mismo piso o la misma calle no son la misma puerta.
    const saved = splitPoint(
      "Av. Los Olivos 345 dpto 302, Surco · https://www.google.com/maps?q=-12.1,-77",
    ).pin
    expect(typed("Avenida Los Olivos 345 dpto 303", saved).pin).toBe(saved)
    expect(typed("Jr. Los Pinos 812 dpto 302, Surco", saved).pin).toBeNull()
    expect(typed("Av. Los Olivos 812, Surco", saved).pin).toBeNull()
    // De un pedido que solo tenía el distrito, escribir la calle no quita su punto.
    const bare = splitPoint("Villa El Salvador · https://www.google.com/maps?q=-12.1,-77").pin
    expect(typed("Mz. B Lt. 12, Villa El Salvador", bare).pin).toBe(bare)
    const lot = splitPoint("Los Pinos Mz B Lt 12 · https://www.google.com/maps?q=-12.1,-77").pin
    expect(typed("Los Pinos Mz C Lt 12", lot).pin).toBeNull()
    expect(typed("Avenida Caminos del Inca 12505", found.pin).pin).toBeNull()
    expect(
      typed("", splitPoint("Av. Larco 1 · https://www.google.com/maps?q=-12.1,-77").pin).pin,
    ).toBeNull()
    // Su ubicación sigue siendo donde está, aunque corrija el nombre de la calle.
    const gps = landed(here, "gps", empty)
    expect(typed("Mz. B Lt. 12", gps.pin).pin).toBe(gps.pin)
  })

  it("una ubicación con mucho error lo dice y no pone el distrito", () => {
    const rough = landed({ ...here, street: null }, "rough", empty, 2100)
    expect([safePoint(rough.pin), tellsPlace(rough.pin)]).toEqual([null, false])
    expect(said(rough.pin!, "")).toBe(
      "Tu ubicación es aproximada: puede fallar por 2 km. Escribe tu dirección o mueve el pin hasta tu puerta.",
    )
    expect(said(rough.pin!, "", false, false)).not.toContain("pin")
  })
})

describe("lo que se le dice a quien vende y a la tienda", () => {
  const say = (from: "gps" | "rough", where: "sale" | "store") => {
    const { text, pin } = landed(here, from, { text: "", pin: null }, 2100)
    return pinWords(pin as Pin, text, { where, map: true })
      .map((w) => w.text)
      .join(" ")
  }
  it("si no se supo la calle, el punto vale y se pide escribirla", () => {
    const { pin } = landed({ ...here, street: null }, "gps", { text: "", pin: null })
    const say = (where: "sale" | "web") =>
      pinWords(pin as Pin, "", { where, map: true })
        .map((w) => w.text)
        .join(" ")
    expect(say("sale")).toBe("✓ El repartidor va a este punto. Falta la calle y el número.")
    expect(say("web")).toBe("✓ El repartidor va a este punto. Falta tu calle y número.")
  })

  it("la ubicación que mandó la clienta llena la calle; la del local dice que es aproximada", () => {
    expect(say("gps", "sale")).toBe("Su ubicación puso el punto y la calle. Falta el número.")
    expect(say("rough", "store")).toBe(
      "Tu ubicación es aproximada: puede fallar por 2 km. Escribe tu dirección o mueve el pin hasta tu local.",
    )
  })
})

describe("la dirección como la guarda el pedido", () => {
  it("lleva su punto al final y se vuelve a separar igual", () => {
    const moved = landed(here, "moved", { text: "Av. Primavera 120", pin: null })
    const saved = withPoint("Av. Primavera 120", moved.pin)
    expect(saved).toBe("Av. Primavera 120 · https://www.google.com/maps?q=-12.130800,-76.992500")
    expect(withPoint(" ", moved.pin)).toMatch(/^Santiago de Surco · https:/)
    const back = splitPoint(saved)
    expect(back.text).toBe("Av. Primavera 120")
    expect(safePoint(back.pin)).toEqual(facts.point)
    expect(withPoint(back.text, back.pin)).toBe(saved)
    expect(withPoint("x".repeat(300), moved.pin)).toHaveLength(300)
    // Sin punto seguro va su distrito, una sola vez.
    const { pin } = chosen(street, "")
    expect(withPoint("Av. Primavera 120", pin)).toBe("Av. Primavera 120, Santiago de Surco")
    expect(withPoint("Av. Primavera 120, santiago de surco", pin)).toBe(
      "Av. Primavera 120, santiago de surco",
    )
    expect(withPoint("Av. Primavera 120", null)).toBe("Av. Primavera 120")
  })

  it("un enlace que no dice su punto se queda como lo escribieron", () => {
    const short = "Av. Primavera 120 · https://maps.app.goo.gl/k3Xy7"
    expect(splitPoint(short)).toEqual({ text: short, pin: null })
    expect(linkIn(short)).toEqual({
      link: "https://maps.app.goo.gl/k3Xy7",
      rest: "Av. Primavera 120",
    })
    expect(linkIn("-12.1308, -76.9925")).toEqual({ link: "-12.1308, -76.9925", rest: "" })
    expect(linkIn("Av. Primavera 120")).toBeNull()
  })
})
