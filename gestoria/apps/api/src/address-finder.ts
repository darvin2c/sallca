import { kmBetween, type LngLat } from "./geo/geo.js"

/**
 * El buscador de direcciones (ADR 0266): propone calles mientras se escribe y dice en qué calle cae
 * un punto. Solo ayuda a poner el pin: el distrito y el precio los calcula gestorIA (`places.ts`),
 * nunca el buscador. Hoy es Geoapify, con datos de OpenStreetMap; otro proveedor es otra función con
 * esta misma forma. Sin clave, sin red o pasado el tope contesta null y queda el campo de siempre.
 */
export interface FoundAddress {
  /** El nombre del lugar, si lo tiene («Centro Comercial …»). */
  name: string | null
  street: string
  /** El número (y lo que sigue) que trae el mapa o que escribió la persona; vacío si no hay. */
  number: string
  point: LngLat
  /** «street»: la calle, no la puerta. «area»: solo el distrito o la urbanización. */
  kind: "door" | "street" | "area"
}

export interface SearchNear {
  point: LngLat
  /** El país donde se busca (ISO 3166-1 alfa-2, en minúsculas); null: en cualquiera. */
  country: string | null
}

export interface AddressFinder {
  /** Null: no se pudo buscar. Una lista vacía: no encontró nada. */
  search(text: string, near: SearchNear): Promise<FoundAddress[] | null>
  /** La calle de un punto, sin número: el del mapa puede ser el de la casa de al lado. */
  streetAt(point: LngLat): Promise<string | null>
}

/** Lo gratis son 3,000 al día. Se deja margen: el conteo vuelve a cero si el servidor se reinicia. */
const DAILY_CREDITS = 2_800
const DAY = 24 * 60 * 60_000
const CACHED = 2_000
/** Más lejos que esto, la calle más cercana ya no es la suya. */
const STREET_METERS = 80

interface GeoapifyResult {
  lat?: number
  lon?: number
  name?: string
  street?: string
  housenumber?: string
  city?: string
  district?: string
  suburb?: string
  result_type?: string
  /** En metros, del punto que se preguntó. */
  distance?: number
}

/**
 * El número que escribió la persona, con lo que sigue («1250 dpto 302»): el mapa casi nunca lo
 * tiene y no se puede perder al elegir la calle. En «Av. 28 de Julio 345» es 345, no 28; y donde no
 * hay número, su manzana y su lote («Mz B Lt 12») o su kilómetro.
 */
export function numberIn(text: string, street: string): string {
  const ofStreet = new Set(street.toLowerCase().split(/\s+/))
  const found = [
    ...text.matchAll(
      /(?<=^|[\s,#])(?:mz|lt|(?:manzana|lote|km)\b|(?:[a-z]-?)?\d{1,5}(?:-?[a-z])?(?=$|[\s,]))/gi,
    ),
  ].find((match) => !ofStreet.has(match[0].toLowerCase()))
  if (!found) return ""
  // Después de la coma suele venir el distrito, que se escribe aparte; con un número es de la puerta.
  return text
    .slice(found.index)
    .split(",")
    .filter((part, i) => i === 0 || /\d/.test(part))
    .join(",")
    .trim()
}

function foundOf(r: GeoapifyResult, text: string): FoundAddress | null {
  if (typeof r.lat !== "number" || typeof r.lon !== "number") return null
  const point: LngLat = [r.lon, r.lat]
  const place = r.result_type === "amenity" || r.result_type === "building"
  const name = place && r.name && r.name !== r.street ? r.name : null
  if (r.street)
    return {
      name,
      street: r.street,
      number: r.housenumber ?? (place ? "" : numberIn(text, r.street)),
      point,
      kind: r.housenumber || place ? "door" : "street",
    }
  const street = r.name ?? r.suburb ?? r.district ?? r.city
  return street ? { name, street, number: "", point, kind: place ? "door" : "area" } : null
}

export function geoapifyFinder(
  key: string,
  options: { fetcher?: typeof fetch; now?: () => number; dailyCredits?: number } = {},
): AddressFinder {
  const fetcher = options.fetcher ?? fetch
  const now = options.now ?? Date.now
  const limit = options.dailyCredits ?? DAILY_CREDITS
  const cache = new Map<string, { at: number; results: GeoapifyResult[] }>()
  let day = 0
  let used = 0

  async function ask(path: string, params: Record<string, string>) {
    const query = new URLSearchParams({ ...params, lang: "es", format: "json" })
    const id = `${path}?${query}`
    const kept = cache.get(id)
    if (kept && now() - kept.at < DAY) return kept.results
    const today = Math.floor(now() / DAY)
    if (today !== day) {
      day = today
      used = 0
    }
    if (used >= limit) return null
    used++
    query.set("apiKey", key)
    try {
      const response = await fetcher(`https://api.geoapify.com/v1/geocode/${path}?${query}`, {
        signal: AbortSignal.timeout(4_000),
      })
      if (!response.ok) {
        // Solo que falló: ni la dirección ni la clave van al registro.
        console.warn(`gestoria-api: el buscador de direcciones respondió ${response.status}.`)
        return null
      }
      const results = ((await response.json()) as { results?: GeoapifyResult[] }).results ?? []
      if (cache.size >= CACHED) cache.delete(cache.keys().next().value!)
      cache.set(id, { at: now(), results })
      return results
    } catch {
      return null
    }
  }

  return {
    async search(text, near) {
      const results = await ask("autocomplete", {
        text,
        limit: "5",
        // Con dos decimales (cerca de 1 km): alcanza para ordenar y no dice dónde está la tienda.
        bias: `proximity:${near.point.map((n) => n.toFixed(2)).join(",")}`,
        ...(near.country ? { filter: `countrycode:${near.country}` } : {}),
      })
      if (!results) return null
      const seen = new Set<string>()
      return results.flatMap((r) => {
        const found = foundOf(r, text)
        const id = found && `${found.street}|${found.point.map((n) => n.toFixed(3)).join()}`
        if (!found || !id || seen.has(id)) return []
        seen.add(id)
        return [found]
      })
    },
    async streetAt(point) {
      const results = await ask("reverse", {
        lat: point[1].toFixed(5),
        lon: point[0].toFixed(5),
        limit: "3",
      })
      const nearest = results?.find((r) => {
        if (!r.street || typeof r.lat !== "number" || typeof r.lon !== "number") return false
        return (r.distance ?? kmBetween(point, [r.lon, r.lat]) * 1000) <= STREET_METERS
      })
      return nearest?.street ?? null
    },
  }
}
