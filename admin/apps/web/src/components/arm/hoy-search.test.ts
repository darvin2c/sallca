import { describe, expect, it } from "vitest"
import { demosSearchOf, reportsSearchOf, todaySearchOf } from "./hoy-search"

describe("la dirección de Hoy, Reportes y Demos", () => {
  it("lleva siempre cada clave, aunque falte o no sirva", () => {
    expect(Object.keys(todaySearchOf({}))).toEqual(["ver", "app"])
    expect(Object.keys(reportsSearchOf({}))).toEqual(["pestana", "meses"])
    expect(Object.keys(demosSearchOf({}))).toEqual(["producto", "demo"])
  })

  it("descarta lo que la API no entiende", () => {
    expect(todaySearchOf({ ver: "todas", app: "¿cuál?" })).toEqual({
      ver: undefined,
      app: undefined,
    })
    expect(reportsSearchOf({ pestana: "costos", meses: 7 })).toEqual({
      pestana: undefined,
      meses: undefined,
    })
  })

  it("lee lo que sirve", () => {
    expect(todaySearchOf({ ver: "mias", app: "gestoria" })).toEqual({
      ver: "mias",
      app: "gestoria",
    })
    expect(demosSearchOf({ demo: "abc", producto: "medical" })).toEqual({
      producto: "medical",
      demo: "abc",
    })
  })

  it("los meses del embudo llegan como número o como texto; 6 es el de siempre y no se escribe", () => {
    expect(reportsSearchOf({ meses: 12 }).meses).toBe(12)
    expect(reportsSearchOf({ meses: "3" }).meses).toBe(3)
    expect(reportsSearchOf({ meses: 6 }).meses).toBeUndefined()
    expect(reportsSearchOf({ pestana: "prevision" }).pestana).toBe("prevision")
    expect(reportsSearchOf({ pestana: "alta" }).pestana).toBe("alta")
  })
})
