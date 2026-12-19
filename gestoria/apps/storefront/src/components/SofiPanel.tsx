import { money } from "@gestoria/app/money"
import { FormattedText } from "@gestoria/app/storefront/formatted"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { VpCartButton, VpWhatsAppIcon } from "@gestoria/app/storefront/product"
import { ArrowLeft, ShoppingBag, X } from "lucide-react"
import { type SyntheticEvent, useEffect, useLayoutEffect, useRef, useState } from "react"
import { type ChatDetail, EVENTS, request } from "../lib/events"
import { newId } from "../lib/new-id"
import { useStorefront } from "./useStorefront"
import "./sofi-panel.css"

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
  code: string | null
  whatsapp: string | null
  messages: Message[]
}

const RETRIES = 5

// Un borrador del chat web puede acompañar a la clienta entre páginas de su tienda.
// El de la conversación privada se queda en el panel y nunca pasa a otra sesión.
const draftKey = (link: string) => `gestoria-web-draft:${link}`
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
 * Sofi dentro de la tienda (tablero 16 y `vitrina.src.html`): pantalla entera en celular y panel de
 * 384 px a toda la altura desde 900 px que corre la tienda sin taparla, mostrando la tarjeta viva
 * del mismo carrito.
 */
export function SofiPanel({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const { live } = useStorefront(link)
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<string | null>(null)
  const [mine, setMine] = useState<Private | null>(null)
  const [view, setView] = useState<View>({ status: "ready", messages: [] })
  const [text, setText] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState<Draft | null>(null)
  const [chat, setChat] = useState<"loading" | "ready" | "error">("loading")
  const held = useRef<Draft | null>(null)
  const keep = (draft: Draft | null) => {
    held.current = draft
    if (chat === "ready" && !mine) saveWebDraft(link, draft)
  }
  const title = useRef<HTMLHeadingElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const suggestions =
    live?.cartOpen || live?.count
      ? ["¿Cuándo llega?", "¿Cómo puedo pagar?"]
      : [from ? "¿Qué opciones hay?" : "Ayúdame a elegir", "¿Cuánto cuesta el envío?"]

  useEffect(() => {
    const asked = (event: Event) => {
      const detail = (event as CustomEvent<ChatDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      if (!open) opener.current = document.activeElement as HTMLElement | null
      setFrom(detail.productId)
      setText((now) => now || detail.prompt || "")
      if (open) input.current?.focus()
      setOpen(true)
    }
    window.addEventListener(EVENTS.chat, asked)
    return () => window.removeEventListener(EVENTS.chat, asked)
  }, [link, open])

  // En pantalla completa el teclado se queda con Sofi. Al ensanchar la ventana vuelve a
  // estar disponible la tienda, junto al chat, sin mover el scroll a otro contenedor.
  useLayoutEffect(() => {
    if (!open) return
    const root = document.documentElement
    const wide = window.matchMedia("(min-width: 900px)")
    const surfaces = document.querySelectorAll<HTMLElement>(".vp.flow:not([inert])")
    const resize = () => {
      for (const surface of surfaces) surface.inert = !wide.matches
    }
    root.classList.add("sofi-open")
    resize()
    wide.addEventListener("change", resize)
    const target = wide.matches ? input : title
    target.current?.focus({ preventScroll: true })
    const close = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      )
        setOpen(false)
    }
    window.addEventListener("keydown", close)
    return () => {
      wide.removeEventListener("change", resize)
      window.removeEventListener("keydown", close)
      root.classList.remove("sofi-open")
      for (const surface of surfaces) surface.inert = false
      if (!root.classList.contains("cart-open") || opener.current?.closest(".sf-checkout"))
        opener.current?.focus({ preventScroll: true })
    }
  }, [open])

  useEffect(() => {
    if (!open || chat !== "loading") return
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
          setView({ status: "ready", messages: (own as Private).messages })
        } else {
          if (own?.private !== false) throw new Error()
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
        setStatus("No pudimos abrir la conversación. Tu mensaje sigue aquí.")
        setChat("error")
      }
    })()
    return () => controller.abort()
  }, [open, chat, link])

  // biome-ignore lint/correctness/useExhaustiveDependencies: al abrir o recibir contenido nuevo se muestra el final del chat.
  useEffect(() => {
    const box = list.current
    if (box) box.scrollTop = box.scrollHeight
  }, [view.messages.length, live?.count, open])

  const hide = () => setOpen(false)

  const deliver = async (draft: Draft, tries = 0) => {
    setBusy(true)
    setStatus("Enviando… Sofi puede tardar un momento.")
    try {
      const next = await post<View>(mine ? "/api/chat/private" : "/api/chat", {
        ...draft,
        productId: from,
      })
      setText((now) => (now.trim() === draft.text ? "" : now))
      if (held.current?.id === draft.id) keep(null)
      setView(next)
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
    if (!message || busy || chat !== "ready") return
    const draft = held.current
    const next = draft?.text === message ? draft : { id: newId(), text: message }
    keep(next)
    if (said) setText(said)
    void deliver(next)
  }

  const follow = async () => {
    if (mine) {
      const digits = mine.whatsapp?.replace(/\D/g, "") ?? ""
      const greeting = mine.code
        ? `Hola, sigo con mi pedido ${mine.code}.`
        : "Hola, sigo con nuestra conversación."
      window.location.assign(`https://wa.me/${digits}?text=${encodeURIComponent(greeting)}`)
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

  const fallbackWa = store.contact.some((c) => c.id === "whatsapp")
  const canFollow = mine
    ? (mine.whatsapp?.replace(/\D/g, "").length ?? 0) >= 8
    : Boolean(view.whatsapp || fallbackWa)

  return (
    <aside
      className="vv vp sf-sofi"
      style={brandStyle(store.color)}
      aria-label={`Sofi, de ${store.name}`}
      hidden={!open}
    >
      <div className="sp">
        <header className="sp-cab">
          <button
            type="button"
            className="sp-x sp-back"
            onClick={hide}
            aria-label={live?.cartOpen ? "Volver al carrito" : "Volver a la vitrina"}
          >
            <ArrowLeft size={20} aria-hidden="true" />
          </button>
          <SofiOrb size={54} mood={(live?.count ?? 0) > 0 ? "happy" : "attentive"} />
          <div>
            <h2 className="disp" tabIndex={-1} ref={title}>
              Sofi
            </h2>
            <small>de {store.name}</small>
          </div>
          <button
            type="button"
            className="sp-x fin sp-close"
            onClick={hide}
            aria-label="Cerrar a Sofi"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </header>

        {mine ? <p className="sp-nota">Tu misma conversación de WhatsApp</p> : null}

        <div className="chat" ref={list} role="log" aria-live="polite">
          {chat === "loading" ? (
            <p role="status" className="vp-muted">
              Abriendo la conversación…
            </p>
          ) : chat === "error" ? null : view.messages.length === 0 ? (
            <div className="msg so">
              <Text
                text={
                  live?.cartOpen
                    ? "¿Tienes dudas sobre la entrega o el pago? Te ayudo con tu pedido."
                    : from
                      ? "¿Qué te gustaría saber de este producto?"
                      : "¡Hola! Soy Sofi. Cuéntame qué buscas y te ayudo a elegir."
                }
              />
            </div>
          ) : (
            <>
              {view.messages.map((m, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: la conversación solo crece al final
                <div key={i} className={m.author === "customer" ? "msg me" : "msg so"}>
                  {/* Lo de Sofi y del equipo, con su formato (negrita, listas); lo de la clienta, tal cual. */}
                  {m.author === "customer" ? (
                    <Text text={m.text} />
                  ) : (
                    <FormattedText value={m.text} links className="space-y-1.5" />
                  )}
                </div>
              ))}
            </>
          )}

          {live && live.count > 0 && live.lines.length > 0 && chat === "ready" ? (
            <div className="tarj">
              <div className="cab">
                <b>Tu carrito</b>
                <span className="vp-muted">
                  {live.count === 1 ? "1 unidad" : `${live.count} unidades`}
                </span>
              </div>
              {live.lines.length === 1 &&
                live.lines.map((line) => (
                  <div key={line.variantId} className="vp-it">
                    {line.photo ? (
                      <img src={line.photo} alt="" />
                    ) : (
                      <span className="vp-it-ph">
                        <ShoppingBag className="size-5 opacity-30" aria-hidden="true" />
                      </span>
                    )}
                    <div>
                      <b>{line.productName}</b>
                      {line.variantName || line.quantity > 1 ? (
                        <p className="vp-muted">
                          {[
                            line.variantName,
                            line.quantity > 1 ? `${line.quantity} unidades` : null,
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </p>
                      ) : null}
                    </div>
                    {line.unitCents !== null ? (
                      <b>{money(line.unitCents * line.quantity, live.currency)}</b>
                    ) : null}
                  </div>
                ))}
              {live.lines.length > 1 &&
              live.subtotalCents !== null &&
              (live.discountCents > 0 || live.deliveryCents) ? (
                <div className="vp-row">
                  <span>Productos</span>
                  <span>{money(live.subtotalCents, live.currency)}</span>
                </div>
              ) : null}
              {live.discountCents > 0 ? (
                <div className="vp-row">
                  <span>Oferta de Sofi</span>
                  <span>−{money(live.discountCents, live.currency)}</span>
                </div>
              ) : null}
              {live.deliveryCents !== null && live.deliveryCents > 0 ? (
                <div className="vp-row">
                  <span>Envío</span>
                  <span>{money(live.deliveryCents, live.currency)}</span>
                </div>
              ) : null}
              {live.cartOpen ? (
                <div className="vp-row">
                  <span>{live.deliveryPending ? "Subtotal" : "Total"}</span>
                  <b>{live.totalCents !== null ? money(live.totalCents, live.currency) : "—"}</b>
                </div>
              ) : (
                <VpCartButton
                  totalCents={live.totalCents}
                  currency={live.currency}
                  deliveryPending={live.deliveryPending}
                  onClick={() => {
                    if (!request("cart", { store: link })) {
                      window.location.assign("/?cart=1")
                      return
                    }
                    if (window.innerWidth < 900) hide()
                  }}
                />
              )}
            </div>
          ) : null}
        </div>

        <footer className="sp-pie">
          {status ? (
            <p className="sp-status" role="status">
              {status}
            </p>
          ) : null}
          {chat === "error" ? (
            <button
              type="button"
              className="vp-link"
              onClick={() => {
                setStatus("")
                setChat("loading")
              }}
            >
              Volver a intentar
            </button>
          ) : null}
          {waiting && !busy ? (
            <button
              type="button"
              className="vp-link"
              onClick={() => void deliver(waiting, RETRIES)}
            >
              Pedir la respuesta otra vez
            </button>
          ) : null}
          {!mine && chat === "ready" && !busy && !text.trim() && !view.messages.length ? (
            <div className="chips2">
              {suggestions.map((s) => (
                <button key={s} type="button" onClick={() => send(undefined, s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <form className="escribe" onSubmit={send}>
            <input
              id="sofi-q"
              ref={input}
              maxLength={1000}
              value={text}
              placeholder="Escríbele a Sofi"
              aria-label="Escríbele a Sofi"
              autoComplete="off"
              onChange={(e) => {
                const now = e.target.value
                setText(now)
                const draft = held.current
                if (draft?.text !== now.trim())
                  keep(now.trim() ? { id: newId(), text: now.trim() } : null)
              }}
            />
            <button
              type="submit"
              disabled={busy || chat !== "ready" || !text.trim()}
              aria-label="Enviar"
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M3 20.5 22 12 3 3.5v6.6L15 12 3 13.9z" />
              </svg>
            </button>
          </form>
          {chat === "ready" && canFollow ? (
            <button type="button" className="wsp" onClick={() => void follow()}>
              <VpWhatsAppIcon />
              Seguir por WhatsApp
            </button>
          ) : null}
        </footer>
      </div>
    </aside>
  )
}
