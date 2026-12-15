// @vitest-environment jsdom
import { describe, expect, it } from "vitest"
import { declutter, placeLabels } from "./declutter"

const box = (left: number, top: number, width = 100, height = 30) => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
})

describe("placeLabels", () => {
  it("la que choca con una ya puesta se oculta; manda la prioridad, no el orden", () => {
    const shown = placeLabels([
      { box: box(0, 0), priority: 2 },
      { box: box(50, 10), priority: 0 },
      { box: box(300, 0), priority: 2 },
      { box: box(60, 20), priority: 1 },
    ])
    expect([...shown].sort()).toEqual([1, 2])
  })
})

describe("declutter", () => {
  it("oculta la etiqueta que choca, que vuelve al pasar el mouse o enfocar su pin", () => {
    const pin = (priority: string, left: number) => {
      const el = document.createElement("button")
      el.dataset.priority = priority
      const label = document.createElement("span")
      label.dataset.label = ""
      label.getBoundingClientRect = () => box(left, 0) as DOMRect
      el.append(label)
      return el
    }
    const pins = [pin("2", 0), pin("0", 40), pin("2", 500)]
    declutter(pins)
    const classes = pins.map((p) => p.querySelector("span")?.className)
    expect(classes[0]).toBe("hidden group-hover:flex group-focus-visible:flex")
    expect(classes[1]).toBe("flex")
    expect(classes[2]).toBe("flex")
  })
})
