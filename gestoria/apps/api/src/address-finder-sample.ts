import { type AddressFinder, geoapifyFinder } from "./address-finder.js"
import { kmBetween, type LngLat } from "./geo/geo.js"

/**
 * El buscador de direcciones de los recorridos y de la demo local: calles públicas de Lima, copiadas
 * de OpenStreetMap, sin la red. Pasa por la misma lectura que la respuesta de Geoapify.
 */
const STREETS: { street: string; housenumber?: string; name?: string; point: LngLat }[] = [
  { street: "Avenida Caminos del Inca", point: [-76.9923257, -12.1135896] },
  { street: "Avenida Caminos del Inca", point: [-76.9818849, -12.129755] },
  { street: "Avenida Caminos del Inca", point: [-76.9843611, -12.1389357] },
  {
    street: "Monterrey",
    housenumber: "170",
    name: "Centro Comercial Caminos del Inca",
    point: [-76.9915105, -12.1132967],
  },
  { street: "Avenida Primavera", point: [-76.991815, -12.1112873] },
  { street: "Avenida Primavera", point: [-76.9946365, -12.1111835] },
  { street: "Jirón Mariscal Agustín Gamarra", point: [-77.0135084, -12.064751] },
  { street: "Avenida Agustín Gamarra", housenumber: "650", point: [-77.156701, -12.06639] },
  { street: "Calle 12", point: [-76.9243914, -12.2194829] },
]

const words = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 3)

export const sampleFinder = (): AddressFinder =>
  geoapifyFinder("prueba", {
    fetcher: (async (input: string | URL | Request) => {
      const url = new URL(String(input))
      const near: LngLat = [
        Number(url.searchParams.get("lon")),
        Number(url.searchParams.get("lat")),
      ]
      const wanted = words(url.searchParams.get("text") ?? "")
      const found = url.pathname.endsWith("/reverse")
        ? // Una calle recorre varias cuadras: aquí cuenta como la más cercana hasta 600 m.
          STREETS.filter((s) => kmBetween(near, s.point) < 0.6)
            .sort((a, b) => kmBetween(near, a.point) - kmBetween(near, b.point))
            .map((s) => ({ ...s, distance: 10 }))
        : STREETS.filter((s) => {
            const has = words(`${s.street} ${s.name ?? ""}`)
            return wanted.length > 0 && wanted.every((w) => has.some((h) => h.startsWith(w)))
          })
      return Response.json({
        results: found.map(({ point: [lon, lat], ...s }) => ({
          ...s,
          lon,
          lat,
          result_type: s.name ? "amenity" : s.housenumber ? "building" : "street",
        })),
      })
    }) as typeof fetch,
  })
