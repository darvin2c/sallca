import {
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
} from "react"
import type { LngLat } from "../lib/zones"
import { hasWebGL2 } from "../map/open"
import { locate } from "./locate"
import {
  chosen,
  isOf,
  landed,
  linkIn,
  type PlaceAt,
  type PlaceOption,
  pinWords,
  ROUGH_METERS,
  typed,
  type Where,
  type Written,
} from "./pin"

/**
 * El campo de la dirección (ADR 0266): se escribe, se elige de la lista, se pega un link de Google
 * Maps o se usa la ubicación del equipo. La lista ayuda y nunca obliga: lo escrito vale tal cual.
 */

/** Lo que responde el servidor: el de la tienda (`/places/…`) o el del carrito de la web. */
export interface AddressApi {
  search: (text: string) => Promise<{ places: PlaceOption[] }>
  at: (
    input: { point: LngLat } | { link: string } | { start: string | null },
  ) => Promise<{ place: PlaceAt | null; message: string | null }>
}

const WAIT_MS = 350
const MIN_TEXT = 3

/** Si este equipo puede dibujar el mapa. Se sabe recién en el navegador. */
export function useCanMap(): boolean {
  const [can, setCan] = useState(false)
  useEffect(() => setCan(hasWebGL2()), [])
  return can
}

export interface AddressOption {
  place: PlaceOption | null
  title: string
  detail: string
}

export function useAddress({
  api,
  written,
  onChange,
  where,
  canMap,
  searches = true,
  start = null,
  own = "pin",
}: {
  api: AddressApi
  written: Written
  onChange: (next: Written) => void
  where: Where
  canMap: boolean
  /** Sin sugerencias: el punto ya se sabe por otro lado. */
  searches?: boolean
  /** El distrito ya elegido: ahí empieza «Lo marco yo». */
  start?: string | null
  /** «Lo marco yo en el mapa»: con el pin de aquí, en otro mapa de la pantalla, o no se ofrece. */
  own?: "pin" | { detail: string; onPick: () => void } | null
}) {
  const last = useRef({ api, written, onChange, start })
  last.current = { api, written, onChange, start }
  // Una respuesta que llega tarde no pisa lo que la persona hizo después.
  const turn = useRef(0)
  useEffect(() => () => void turn.current++, [])
  const input = useRef<HTMLInputElement>(null)
  /** Lo que se busca: solo lo que la persona acaba de escribir. */
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<{ text: string; places: PlaceOption[] } | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const put = useCallback((next: Written) => {
    last.current.written = next
    last.current.onChange(next)
  }, [])

  const ask = useCallback(
    async (
      input: Parameters<AddressApi["at"]>[0],
      then: (place: PlaceAt, now: Written) => Written,
    ): Promise<boolean> => {
      const mine = ++turn.current
      setBusy(true)
      setProblem(null)
      try {
        const { place, message } = await last.current.api.at(input)
        if (mine !== turn.current) return false
        if (place) put(then(place, last.current.written))
        setProblem(message)
        return place !== null
      } catch {
        // Sin respuesta se queda lo que ya se sabía: el punto, y lo escrito.
        if (mine === turn.current && !("point" in input))
          setProblem(
            "link" in input
              ? "No pudimos abrir ese link. Escribe la dirección."
              : "No pudimos abrir el mapa. Vuelve a intentarlo.",
          )
        return false
      } finally {
        if (mine === turn.current) setBusy(false)
      }
    },
    [put],
  )

  /** Al final de la calle, para escribir el número. */
  const toNumber = useCallback(() => {
    // Ya tiene su lugar: volver al campo no abre la lista encima del mapa.
    setQuery("")
    requestAnimationFrame(() => {
      const el = input.current
      el?.focus({ preventScroll: true })
      el?.setSelectionRange(el.value.length, el.value.length)
    })
  }, [])

  const follow = useCallback(
    async ({ link, rest }: { link: string; rest: string }) => {
      setOpen(false)
      if (await ask({ link }, (place) => landed(place, "link", { text: rest, pin: null })))
        toNumber()
    },
    [ask, toNumber],
  )

  useEffect(() => {
    if (!searches || query.trim().length < MIN_TEXT) return
    let alive = true
    const timer = setTimeout(() => {
      const pasted = linkIn(query)
      if (pasted) return void follow(pasted)
      last.current.api.search(query.trim()).then(
        ({ places }) => alive && setFound({ text: query, places }),
        () => alive && setFound({ text: query, places: [] }),
      )
    }, WAIT_MS)
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [query, searches, follow])

  const write = (text: string) => {
    turn.current++
    setBusy(false)
    setProblem(null)
    const next = typed(text, written.pin)
    put(next)
    // Agrega su número o su departamento: es la misma dirección, no hay nada que buscar.
    const same = isOf(next.pin, text)
    setQuery(same ? "" : text)
    setOpen(!same)
  }

  const close = () => setOpen(false)

  const mark = () => {
    close()
    void ask({ start: last.current.start }, (place, now) => landed(place, "own", now))
  }

  const choose = async (option: AddressOption) => {
    if (!option.place) {
      if (own === "pin") return mark()
      close()
      return own?.onPick()
    }
    close()
    let place = option.place
    const text = last.current.written.text
    // Siguió escribiendo después de esa búsqueda: el número se lee otra vez, no se pierde.
    if (place.kind === "street" && found && found.text !== text) {
      const mine = ++turn.current
      const again = await last.current.api.search(text.trim()).catch(() => null)
      if (mine !== turn.current) return
      place = again?.places.find((p) => p.street === place.street) ?? place
    }
    turn.current++
    setProblem(null)
    put(chosen(place, text))
    setQuery("")
  }

  /** Sin elegir de la lista: abre el link o toma la primera dirección. */
  const first = async () => {
    const text = last.current.written.text.trim()
    const pasted = linkIn(text)
    setQuery("")
    if (pasted) return follow(pasted)
    close()
    const mine = ++turn.current
    setBusy(true)
    setProblem(null)
    const answer = await last.current.api.search(text).catch(() => null)
    if (mine !== turn.current) return
    setBusy(false)
    const place = answer?.places[0]
    if (place) put(chosen(place, text))
    else
      setProblem(
        answer
          ? "No encontramos esa dirección. Agrega el distrito, o pega su link de Google Maps."
          : "No pudimos buscar esa dirección. Vuelve a intentarlo.",
      )
  }

  const fromHere = async () => {
    close()
    const mine = ++turn.current
    setBusy(true)
    setProblem(null)
    try {
      const { point, accuracy } = await locate()
      if (mine !== turn.current) return
      const from = accuracy > ROUGH_METERS ? "rough" : "gps"
      const known: PlaceAt = { point, district: null, zones: {}, street: null }
      const before = last.current.written
      put(landed(known, from, before, accuracy))
      const ok = await ask({ point }, (place, now) =>
        // Lo que había antes de tocar el botón dice si la calle la puso gestorIA.
        landed(place, from, now.text === before.text ? before : now, accuracy),
      )
      if (ok) toNumber()
    } catch (error) {
      if (mine !== turn.current) return
      setBusy(false)
      setProblem(`${(error as Error).message}: escribe tu dirección.`)
    }
  }

  const move = (point: LngLat) => {
    const { pin } = last.current.written
    if (!pin) return
    // El punto cambia ya; su distrito y su calle, cuando responde el servidor.
    put(landed({ ...pin, point, street: null }, "moved", last.current.written))
    void ask({ point }, (place, now) => landed(place, "moved", now))
  }

  const text = written.text
  const options: AddressOption[] =
    searches && open && text.trim().length >= MIN_TEXT && !linkIn(text)
      ? [
          ...(found?.places ?? []).map((place) => ({
            place,
            title: place.title,
            detail: place.detail,
          })),
          ...(canMap && own
            ? [
                {
                  place: null,
                  title: "Lo marco yo en el mapa",
                  detail:
                    own === "pin"
                      ? `Se guarda «${text.trim()}» tal como lo escribiste`
                      : own.detail,
                },
              ]
            : []),
        ]
      : []

  return {
    input,
    write,
    close,
    reopen: () => setOpen(query.trim().length >= MIN_TEXT),
    choose,
    first,
    fromHere,
    move,
    options,
    /** La lista todavía es de lo escrito antes. */
    stale: found !== null && found.text !== text,
    busy,
    problem,
    words: (asked = false) =>
      written.pin ? pinWords(written.pin, text, { where, map: canMap, asked }) : [],
  }
}

export type Address = ReturnType<typeof useAddress>

/** Las clases de cada pantalla: la app y la tienda en línea no comparten hoja de estilos. */
export interface AddressLook {
  list: string
  option: string
  on: string
  words: string
  detail: string
  price?: string
  /** El envío gratis, como en la lista de distritos. */
  free?: string
  foot: string
}

/**
 * El campo con su lista (combobox de WAI-ARIA 1.2, como el del distrito): flechas para moverse,
 * Enter para elegir la primera o la marcada, y Escape para cerrar.
 */
export function AddressCombo({
  address,
  look,
  value,
  price,
  field,
}: {
  address: Address
  look: AddressLook
  value: string
  /** Lo que cuesta llegar ahí. */
  price?: (place: PlaceOption) => string | null
  field: (
    props: InputHTMLAttributes<HTMLInputElement> & { ref: Ref<HTMLInputElement> },
  ) => ReactNode
}) {
  const listId = useId()
  const [active, setActive] = useState(-1)
  const { options } = address
  const shown = options.length > 0
  const on = Math.min(active, options.length - 1)
  const pick = (option: AddressOption) => {
    setActive(-1)
    void address.choose(option)
  }
  return (
    <>
      {field({
        ref: address.input,
        role: "combobox",
        autoComplete: "off",
        spellCheck: false,
        "aria-autocomplete": "list",
        "aria-expanded": shown,
        "aria-controls": shown ? listId : undefined,
        "aria-activedescendant": shown && on >= 0 ? `${listId}-${on}` : undefined,
        value,
        onChange: (e) => {
          setActive(-1)
          address.write(e.target.value)
        },
        onFocus: address.reopen,
        onBlur: address.close,
        onKeyDown: (e) => {
          if (!shown) {
            // Con la lista cerrada, la flecha la vuelve a abrir, como en el distrito.
            if (e.key === "ArrowDown") {
              e.preventDefault()
              address.reopen()
            }
            return
          }
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault()
            const step = e.key === "ArrowDown" ? 1 : -1
            setActive(
              on < 0 && step < 0
                ? options.length - 1
                : (on + step + options.length) % options.length,
            )
          } else if (e.key === "Enter") {
            // Sin una dirección que elegir, Enter sigue con lo escrito.
            const option = options[on] ?? (options[0]?.place ? options[0] : null)
            if (!option) return
            e.preventDefault()
            // La lista es de lo que escribió antes: se busca lo de ahora.
            if (on < 0 && address.stale) void address.first()
            else pick(option)
          } else if (e.key === "Escape") {
            e.preventDefault()
            e.stopPropagation()
            address.close()
          }
        },
      })}
      {shown ? (
        // biome-ignore lint/a11y/noStaticElementInteractions: solo evita que el campo pierda el foco
        <div className={look.list} onMouseDown={(e) => e.preventDefault()}>
          <div id={listId} role="listbox" aria-label="Direcciones">
            {options.map((option, i) => {
              const cost = option.place && price?.(option.place)
              return (
                <button
                  type="button"
                  key={`${option.title}-${option.detail}`}
                  id={`${listId}-${i}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i === on}
                  className={`${look.option} ${i === on ? look.on : ""}`}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(option)}
                >
                  <span className={look.words}>
                    <span>{option.title}</span>
                    <small className={look.detail}>{option.detail}</small>
                  </span>
                  {cost ? (
                    <b className={cost === "Gratis" ? look.free : look.price}>{cost}</b>
                  ) : null}
                </button>
              )
            })}
          </div>
          {/* Los distritos son nuestros; el buscador de calles pide que se le nombre. */}
          {options.some((o) => o.place && o.place.kind !== "area") ? (
            <p className={look.foot}>Geoapify · © OpenStreetMap</p>
          ) : null}
        </div>
      ) : null}
      <span className="sr-only" aria-live="polite">
        {shown ? `${options.length} ${options.length === 1 ? "opción" : "opciones"}` : ""}
      </span>
    </>
  )
}
