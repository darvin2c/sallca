import { readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { ACTION_WORDS, APPOINTMENT_WORDS, CHAT_SHORTCUTS, SELL } from "./action-words"
import { APPOINTMENT_ACTIONS, ORDER_ACTIONS } from "./my-turn"

/**
 * Una acción, una forma: el mismo nombre en su botón, el título de su ventana y su confirmación, y
 * la misma respuesta, se haga desde donde se haga. Los textos viven en `action-words.ts`; ninguna
 * pantalla los vuelve a escribir (ni sus nombres de antes, que decían lo mismo de otra manera).
 */
const SRC = join(__dirname, "..")

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return sources(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : []
  })
}

const code = sources(SRC)
  .filter((path) => !path.endsWith("action-words.ts"))
  .map((path) => ({ path, text: readFileSync(path, "utf8") }))

/** Los nombres de antes para lo mismo: no deben volver a ninguna pantalla. */
const RETIRED = [
  "Ver y confirmar el pago",
  "Ver y confirmar",
  "Ver y decidir",
  "Revisar el pago",
  "Revisé el pago con tarjeta",
  "Guardar lo que vi",
  "Marcar entregado",
  "Cobrar y entregar",
  "Elegir cómo sale",
  "Cambiar repartidor",
  "Otro día u horario",
  "Pasar a otro día",
  "Anotar una captura",
  "Anotar la captura",
  "Anotar un pedido",
  "Anotarle un pedido",
  "Ya está resuelto",
  "Repartidor cambiado",
  "Perdonar el cargo",
  "Dar el sí",
  "Comparar",
  "Registrar una entrada",
  "Ir a Dinero",
  "Repetir pedido",
  "Nueva venta",
  "Revisar y guardar",
  "Responder y guardar en la ficha",
  "Responder y proponer para la ficha",
  "Recibí lo que trae de vuelta",
  "Pasar a…",
  "Pedir un cambio o devolución",
  "No hacer el cambio",
  "No hacer la devolución",
]

describe("una acción, una forma", () => {
  it("cada acción del pedido tiene su nombre y su respuesta", () => {
    for (const action of ORDER_ACTIONS) {
      expect(ACTION_WORDS[action].name.length).toBeGreaterThan(2)
      expect(ACTION_WORDS[action].done.length).toBeGreaterThan(2)
    }
  })

  it("cada acción de la cita tiene el nombre que decidió el dueño y su respuesta", () => {
    for (const action of APPOINTMENT_ACTIONS) {
      expect(APPOINTMENT_WORDS[action].name.length).toBeGreaterThan(2)
      expect(APPOINTMENT_WORDS[action].done.length).toBeGreaterThan(2)
    }
    expect(Object.values(APPOINTMENT_WORDS).map((w) => w.name)).toEqual(
      expect.arrayContaining([
        "Agendar cita",
        "Cambiar la hora",
        "Cancelar cita",
        "Llegó",
        "Atendida",
        "No vino",
        "Confirmar asistencia",
      ]),
    )
  })

  it("ninguna pantalla escribe un nombre de acción por su cuenta", () => {
    const names = [
      ...Object.values(ACTION_WORDS).map((w) => w.name),
      ...Object.values(CHAT_SHORTCUTS).map((w) => w.name),
      ...Object.values(APPOINTMENT_WORDS).map((w) => w.name),
      SELL,
    ]
      // «No se entregó» también es el nombre de un paso del pedido, no solo de la acción.
      .filter((name) => name.length > 8 && name !== "No se entregó")
    const found = code.flatMap(({ path, text }) =>
      names
        .filter((name) => text.includes(`"${name}"`) || new RegExp(`>\\s*${name}\\s*<`).test(text))
        .map((name) => `${path.slice(SRC.length + 1)}: «${name}»`),
    )
    expect(found).toEqual([])
  })

  it("los nombres de antes no vuelven", () => {
    const found = code.flatMap(({ path, text }) =>
      RETIRED.filter(
        (name) =>
          text.includes(`"${name}"`) ||
          text.includes(`"${name}…"`) ||
          new RegExp(`>\\s*${name}\\s*<`).test(text),
      ).map((name) => `${path.slice(SRC.length + 1)}: «${name}»`),
    )
    expect(found).toEqual([])
  })
})
