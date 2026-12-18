import { describe, expect, it } from "vitest"
import { type AdAvailability, adsNotice, publishedIn, touchedText } from "./ads"

const can = (extra: Partial<AdAvailability> = {}): AdAvailability => ({
  connected: true,
  facebookPublish: true,
  instagramPublish: true,
  ads: true,
  adAccountId: "act_1",
  missing: [],
  ...extra,
})

describe("dónde está publicada una promoción", () => {
  it("sin publicar, no dice nada", () => {
    expect(publishedIn({ posts: [], viewed: null })).toBeNull()
  })
  it("las dos redes, en su orden y una sola vez cada una, con cuántas la vieron", () => {
    expect(
      publishedIn({
        posts: [
          { network: "instagram", state: "published" },
          { network: "facebook", state: "published" },
          { network: "facebook", state: "published" },
        ],
        viewed: 1840,
      }),
    ).toEqual({ where: "Facebook e Instagram", note: "La vieron 1,840" })
  })
  it("si una red no salió, lo dice en vez de esconderlo detrás de las vistas", () => {
    expect(
      publishedIn({
        posts: [
          { network: "facebook", state: "published" },
          { network: "instagram", state: "failed" },
        ],
        viewed: 10,
      }),
    ).toEqual({ where: "Facebook", note: "Instagram: no salió" })
  })
  it("solo programada: no se dice publicada", () => {
    expect(
      publishedIn({ posts: [{ network: "facebook", state: "scheduled" }], viewed: null }),
    ).toEqual({ where: "Programada", note: "En Facebook" })
  })
})

describe("lo que falta para anunciar", () => {
  it("con todo dado no avisa nada", () => expect(adsNotice(can())).toBeNull())
  it("sin conexión, ofrece conectar", () =>
    expect(adsNotice(can({ connected: false }))?.action).toBe("Conectar en Integraciones"))
  it("con una parte, nombra solo lo que falta", () =>
    expect(adsNotice(can({ ads: false, missing: ["usar tu cuenta de anuncios"] }))?.title).toBe(
      "Falta el permiso de usar tu cuenta de anuncios.",
    ))
})

it("cuenta en singular y en plural", () => {
  expect(touchedText(1)).toBe("1 lo tocó")
  expect(touchedText(310)).toBe("310 lo tocaron")
})
