import { describe, expect, it } from "vitest"
import { SOFI_GREEN } from "./palette"

describe("paleta de Sofi", () => {
  it("el verde por defecto es el de gestorIA y no tiñe la película fina", () => {
    expect(SOFI_GREEN.color).toBe("#25d366")
    expect(SOFI_GREEN.tintAmount).toBe(0)
    for (const c of [...SOFI_GREEN.bounce, ...SOFI_GREEN.rim, ...SOFI_GREEN.caustic, ...SOFI_GREEN.floor]) {
      expect(c).toBeGreaterThanOrEqual(0)
      expect(c).toBeLessThanOrEqual(1)
    }
  })
})
