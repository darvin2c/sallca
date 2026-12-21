import { describe, expect, it } from "vitest"
import { ORANGE, sofiPalette, storeInitials } from "./sofi-palette"

const spread = (channels: number[]) => Math.max(...channels) - Math.min(...channels)

describe("los colores de Sofi", () => {
  it("sin color de tienda, o con el de gestorIA, es el verde de la web", () => {
    expect(sofiPalette(null)).toBe(ORANGE)
    expect(sofiPalette("#25d366")).toBe(ORANGE)
    // Los valores con que se ve la Sofi de la web: cambiarlos la cambia en todas sus páginas.
    expect(ORANGE).toEqual({
      color: "#25d366",
      body: "#26d968",
      deep: "#129a46",
      light: "#b4f5c8",
      bounce: [0.15, 0.83, 0.42],
      rim: [0.5, 0.95, 0.68],
      caustic: [0.72, 1, 0.55],
      floor: [0.07, 0.34, 0.17],
      tint: [1, 1, 1],
      tintAmount: 0,
    })
  })

  it("con el color de la tienda, todos los tonos salen de él", () => {
    const green = sofiPalette("#1f7a4d")
    expect(green.color).toBe("#1f7a4d")
    expect(green.tintAmount).toBe(0.75)
    for (const hex of [green.body, green.deep, green.light]) expect(hex).toMatch(/^#[0-9a-f]{6}$/)
    for (const [r, g] of [green.bounce, green.rim, green.floor, green.tint])
      expect(g).toBeGreaterThan(r)
  })

  it.each(["#000000", "#ffffff", "#777777"])(
    "un color sin tono (%s) no se tiñe de rojo",
    (color) => {
      const gray = sofiPalette(color)
      for (const channels of [gray.bounce, gray.rim, gray.caustic, gray.floor, gray.tint])
        expect(spread(channels)).toBeLessThan(0.001)
    },
  )

  it("la caja lleva las iniciales de la tienda", () => {
    expect(storeInitials("Calzados Rosa")).toBe("CR")
    expect(storeInitials("  hoja  viva  perú ")).toBe("HV")
    expect(storeInitials("Ñandú")).toBe("Ñ")
    expect(storeInitials("✨ Dulces & Más")).toBe("DM")
    expect(storeInitials("")).toBe("")
  })
})
