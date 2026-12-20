import { FormattedText } from "@gestoria/app/storefront/formatted"
import { brandStyle } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { ShopAsks, SofiFace } from "@gestoria/app/storefront/shop"
import { ArrowUp, X } from "lucide-react"
import { type SyntheticEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type ChatDetail, EVENTS, type PersonDetail, request } from "../lib/events"
import { newId } from "../lib/new-id"
import { takeNote } from "../lib/notes"
import { useStorefront } from "./useStorefront"

interface Message {
  author: "customer" | "sofi" | "person"
  text: string
  at: string
}
interface View {
  status: "ready" | "pending" | "person"
  whatsapp?: boolean
  messages: Message[]
}
interface Draft {
  id: string
  text: string
}
interface Private {
  private: true
  /** Con el enlace del pago ve la conversación completa; desde la tienda, solo lo de la web. */
  full: boolean
  whatsapp: string | null
  messages: Message[]
}

const RETRIES = 5

const EXPIRED =
  "Este enlace ya venció. Abre el último que te mandé por WhatsApp para ver tu compra."

// Un borrador del chat web puede acompañar a la clienta entre páginas de su tienda.
// El de la conversación privada se queda en la página y nunca pasa a otra sesión.
const draftKey = (link: string) => `gestoria-web-draft:${link}`
const shownKey = (link: string) => `gestoria-web-talk:${link}`
function webDraft(link: string): Draft | null {
  try {
    const draft = JSON.parse(sessionStorage.getItem(draftKey(link)) ?? "null")
    return typeof draft?.id === "string" && typeof draft.text === "string" ? draft : null
  } catch {
    return null
  }
}
function saveWebDraft(link: string, draft: Draft | null) {
  try {
    if (draft) sessionStorage.setItem(draftKey(link), JSON.stringify(draft))
    else sessionStorage.removeItem(draftKey(link))
  } catch {
    // Sin almacenamiento el borrador vive mientras la página esté abierta.
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? "No se pudo enviar.")
    error.name = "Rejected"
    throw error
  }
  return data as T
}

function statusOf(view: View, personal: boolean) {
  if (view.status === "person")
    return personal
      ? "El equipo de la tienda te responde por WhatsApp."
      : "Para hablar con el equipo de la tienda, sigue por WhatsApp."
  return view.status === "pending" ? "Tu mensaje llegó. Sofi todavía no responde." : ""
}

function Text({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)»])/)
  return (
    <p>
      {parts.map((part, i) =>
        part.startsWith("https://") ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: el orden del texto no cambia
          <a key={i} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  )
}

/**
 * Sofi, siempre a la vista (lienzo V18): su caja al pie de la columna izquierda en computadora y al
 * pie de la pantalla en el celular, con lo hablado encima. Nunca tapa la tienda: la página reserva
 * el alto que ocupa (`--dock`). Se cierra lo hablado, no a Sofi.
 */
export function SofiPanel({
  store,
  productId = null,
  asks = [],
}: {
  store: Showcase["store"]
  /** El producto de esta página: Sofi sabe de qué se habla. */
  productId?: string | null
  asks?: string[]
}) {
  const link = store.link ?? ""
  const { live } = useStorefront(link)
  const [mine, setMine] = useState<Private | null>(null)
  const [view, setView] = useState<View>({ status: "ready", messages: [] })
  const [shown, setShown] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  /** Lo que acaba de agregar: se va solo al abrir el pedido, donde ya se ve. */
  const [added, setAdded] = useState<string | null>(null)
  const [text, setText] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const [asked, setAsked] = useState<string | null>(null)
  const [waiting, setWaiting] = useState<Draft | null>(null)
  const [chat, setChat] = useState<"loading" | "ready" | "error">("loading")
  /** Cuántas veces cambió de quién es la compra: cada una vuelve a leer lo hablado. */
  const [turn, setTurn] = useState(0)
  const held = useRef<Draft | null>(null)
  const from = useRef(productId)
  const dock = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  const keep = (draft: Draft | null) => {
    held.current = draft
    if (chat === "ready" && !mine) saveWebDraft(link, draft)
  }
  const show = (on: boolean) => {
    setShown(on)
    try {
      if (on) sessionStorage.setItem(shownKey(link), "1")
      else sessionStorage.removeItem(shownKey(link))
    } catch {
      // Vale mientras la página esté abierta.
    }
  }

  // La página deja libre lo que ocupa la caja, también cuando crece con lo hablado.
  useLayoutEffect(() => {
    const el = dock.current
    if (!el) return
    const root = document.documentElement
    const size = new ResizeObserver(() => root.style.setProperty("--dock", `${el.offsetHeight}px`))
    size.observe(el)
    return () => size.disconnect()
  }, [])

  useEffect(() => {
    setAdded(takeNote(link))
    // En el celular, al cambiar de página lo hablado no vuelve a tapar el producto.
    try {
      setShown(
        sessionStorage.getItem(shownKey(link)) === "1" &&
          window.matchMedia("(min-width: 901px)").matches,
      )
    } catch {
      // Sin almacenamiento empieza cerrado.
    }
  }, [link])

  const cartOpen = Boolean(live?.cartOpen)
  useEffect(() => {
    if (cartOpen) setAdded(null)
  }, [cartOpen])

  // biome-ignore lint/correctness/useExhaustiveDependencies: cada cambio de persona vuelve a leer, aunque la lectura anterior siga en camino
  useEffect(() => {
    if (chat !== "loading") return
    const controller = new AbortController()
    const read = async (path: string) => {
      const response = await fetch(path, { signal: controller.signal })
      const data = await response.json()
      if (!response.ok) throw new Error(data?.error?.message)
      return data
    }
    void (async () => {
      try {
        // Una consulta privada fallida no autoriza a abrir otro chat con el borrador.
        const own = await read("/api/chat/private")
        if (own?.private) {
          setMine(own as Private)
          setStatus("")
          setView({ status: "ready", messages: (own as Private).messages })
        } else {
          if (own?.private !== false) throw new Error()
          setMine(null)
          if (own.expired) setNote(EXPIRED)
          const data = (await read("/api/chat")) as View
          if (held.current) saveWebDraft(link, held.current)
          else {
            held.current = webDraft(link)
            if (held.current) setText(held.current.text)
          }
          setView(data)
          setStatus(statusOf(data, false))
        }
        setChat("ready")
      } catch {
        if (controller.signal.aborted) return
        setChat("error")
      }
    })()
    return () => controller.abort()
  }, [chat, link, turn])

  // Cambió de quién es la compra: lo hablado es de otra persona y se vuelve a leer, también si la
  // primera lectura todavía iba en camino.
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<PersonDetail>).detail
      if (detail?.store !== link) return
      if (detail.how === "offline") {
        setNote("No pude abrir tu compra de WhatsApp por la señal. Toca otra vez para intentarlo.")
        return
      }
      if (detail.how === "expired") setNote(EXPIRED)
      else {
        setNote(null)
        setView({ status: "ready", messages: [] })
      }
      if (detail.how === "left") {
        // Lo que se escribió como otra persona no pasa a este chat.
        held.current = null
        setText("")
      }
      setChat("loading")
      setTurn((n) => n + 1)
    }
    window.addEventListener(EVENTS.person, changed)
    return () => window.removeEventListener(EVENTS.person, changed)
  }, [link])

  const deliver = async (draft: Draft, tries = 0) => {
    setBusy(true)
    setStatus("")
    setAsked(draft.text)
    setNote(null)
    setAdded(null)
    show(true)
    try {
      const next = await post<View>(mine ? "/api/chat/private" : "/api/chat", {
        ...draft,
        productId: from.current,
      })
      setText((now) => (now.trim() === draft.text ? "" : now))
      if (held.current?.id === draft.id) keep(null)
      setView(next)
      setAsked(null)
      setStatus(statusOf(next, Boolean(mine)))
      window.dispatchEvent(
        new CustomEvent("gestoria:storefront:cart-refresh", { detail: { store: link } }),
      )
      const still = next.status === "pending"
      setWaiting(still ? draft : null)
      if (still && tries < RETRIES) {
        setTimeout(() => void deliver(draft, tries + 1), 5_000)
        return
      }
    } catch (error) {
      setAsked(null)
      setText((now) => now || draft.text)
      setStatus(
        error instanceof Error && error.name === "Rejected"
          ? `${error.message} Tu mensaje sigue aquí.`
          : "No pudimos confirmar el envío. Tu mensaje sigue aquí: vuelve a tocar Enviar.",
      )
    }
    setBusy(false)
  }

  const send = (event?: SyntheticEvent, said?: string) => {
    event?.preventDefault()
    const message = (said ?? text).trim()
    if (!message || busy) return
    if (chat !== "ready") {
      // Todavía no abrió la conversación: el mensaje queda escrito, listo para enviar.
      setText(message)
      keep({ id: newId(), text: message })
      if (chat === "error") setChat("loading")
      return
    }
    const draft = held.current
    const next = draft?.text === message ? draft : { id: newId(), text: message }
    keep(next)
    void deliver(next)
  }

  const listen = useRef((_detail: ChatDetail) => {})
  listen.current = (detail) => {
    from.current = detail.productId ?? productId
    if (detail.prompt && detail.send) {
      send(undefined, detail.prompt)
      return
    }
    setText((now) => now || detail.prompt || "")
    if (view.messages.length) show(true)
    input.current?.focus()
  }
  useEffect(() => {
    const onAsk = (event: Event) => {
      const detail = (event as CustomEvent<ChatDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      listen.current(detail)
    }
    window.addEventListener(EVENTS.chat, onAsk)
    return () => window.removeEventListener(EVENTS.chat, onAsk)
  }, [link])

  // Se ve la última pregunta con su respuesta, desde el comienzo; lo anterior queda más arriba.
  // biome-ignore lint/correctness/useExhaustiveDependencies: al llegar un mensaje o volver a abrir lo hablado
  useEffect(() => {
    const box = list.current
    const last = [...(box?.querySelectorAll<HTMLElement>(".me") ?? [])].at(-1)
    if (box) box.scrollTop = last ? last.offsetTop - 4 : box.scrollHeight
  }, [view.messages.length, asked, shown])

  const follow = async () => {
    if (mine) {
      // Vuelve a su chat: no hace falta contarle a Sofi lo que ya sabe.
      window.location.assign(`https://wa.me/${mine.whatsapp?.replace(/\D/g, "") ?? ""}`)
      return
    }
    if (request("whatsapp", { store: link })) return
    try {
      const { url } = await post<{ url: string }>("/api/chat/whatsapp", {})
      window.location.assign(url)
    } catch {
      const fallback = store.contact.find((c) => c.id === "whatsapp")?.href
      if (fallback) window.location.assign(fallback)
      else setStatus("No pudimos abrir WhatsApp. Vuelve a intentarlo.")
    }
  }

  const canFollow = mine
    ? (mine.whatsapp?.replace(/\D/g, "").length ?? 0) >= 8
    : Boolean(view.whatsapp || store.contact.some((c) => c.id === "whatsapp"))
  const talking = shown && (view.messages.length > 0 || asked !== null)
  const problem = chat === "error" ? "No pudimos abrir tu conversación con Sofi." : status
  const told = note ?? added

  return (
    <aside
      className="vv vp sh sf-dock"
      style={brandStyle(store.color)}
      aria-label={`Sofi, de ${store.name}`}
    >
      <div className="sh-box">
        <div className="sh-dock" ref={dock}>
          <div className="sh-dock-in">
            <div className="sh-dock-col">
              {talking ? (
                <div className="sh-talk-top">
                  <span>
                    {mine?.full ? "Tu misma conversación de WhatsApp" : "Tu conversación con Sofi"}
                  </span>
                  <button
                    type="button"
                    className="x"
                    aria-label="Cerrar la conversación"
                    onClick={() => show(false)}
                  >
                    <X aria-hidden />
                  </button>
                </div>
              ) : null}
              <div
                className="sh-talk"
                ref={list}
                role="log"
                aria-label="Conversación con Sofi"
                // Con el teclado también se recorre lo hablado.
                // biome-ignore lint/a11y/noNoninteractiveTabindex: la caja se desplaza
                tabIndex={talking ? 0 : undefined}
              >
                {talking ? (
                  <>
                    {view.messages.map((m, i) => (
                      <div
                        // biome-ignore lint/suspicious/noArrayIndexKey: la conversación solo crece al final
                        key={i}
                        className={m.author === "customer" ? "sh-said me" : "sh-said"}
                      >
                        {/* Lo de Sofi y del equipo, con su formato (negrita, listas); lo de la clienta, tal cual. */}
                        {m.author === "customer" ? (
                          <Text text={m.text} />
                        ) : (
                          <FormattedText value={m.text} links className="space-y-1.5" />
                        )}
                      </div>
                    ))}
                    {asked &&
                    view.messages.findLast((m) => m.author === "customer")?.text !== asked ? (
                      <div className="sh-said me">
                        <Text text={asked} />
                      </div>
                    ) : null}
                    {busy ? (
                      <div className="sh-said wait">
                        <span className="sr-only">Sofi está escribiendo…</span>
                        <i aria-hidden />
                        <i aria-hidden />
                        <i aria-hidden />
                      </div>
                    ) : null}
                  </>
                ) : told ? (
                  <div className="sh-said note">
                    <p>{told}</p>
                    <button
                      type="button"
                      className="x"
                      aria-label="Cerrar el aviso"
                      onClick={() => {
                        setNote(null)
                        setAdded(null)
                      }}
                    >
                      <X aria-hidden />
                    </button>
                  </div>
                ) : null}
              </div>
              {problem || (waiting && !busy) || (!talking && view.messages.length > 0) ? (
                <p className="sh-dock-note" role="status">
                  {problem ? <span>{problem}</span> : null}
                  {chat === "error" ? (
                    <button type="button" onClick={() => setChat("loading")}>
                      Volver a intentar
                    </button>
                  ) : waiting && !busy ? (
                    <button type="button" onClick={() => void deliver(waiting, RETRIES)}>
                      Pedir la respuesta otra vez
                    </button>
                  ) : view.status === "person" && canFollow ? (
                    <button type="button" onClick={() => void follow()}>
                      Abrir WhatsApp
                    </button>
                  ) : null}
                  {!talking && view.messages.length > 0 ? (
                    <button type="button" onClick={() => show(true)}>
                      Ver lo que hablamos
                    </button>
                  ) : null}
                </p>
              ) : null}
              {!talking && !told && !view.messages.length && !cartOpen ? (
                <ShopAsks asks={asks} onAsk={(ask) => send(undefined, ask)} className="wide" />
              ) : null}
              <form className="sh-ask" onSubmit={send}>
                <SofiFace />
                <textarea
                  id="sofi-q"
                  ref={input}
                  rows={1}
                  maxLength={1000}
                  value={text}
                  placeholder="Escríbele a Sofi…"
                  aria-label="Escríbele a Sofi"
                  autoComplete="off"
                  enterKeyHint="send"
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault()
                      send()
                    }
                  }}
                  onChange={(event) => {
                    const now = event.target.value
                    setText(now)
                    const draft = held.current
                    if (draft?.text !== now.trim())
                      keep(now.trim() ? { id: newId(), text: now.trim() } : null)
                  }}
                />
                <button
                  type="submit"
                  className="sh-send"
                  disabled={busy || !text.trim()}
                  aria-label="Enviar"
                >
                  <ArrowUp aria-hidden />
                </button>
              </form>
            </div>
          </div>
        </div>
      </div>
    </aside>
  )
}
