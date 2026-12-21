import { type ReactNode, useEffect, useRef, useState } from "react"
import "./sofi-viva.css"

/**
 * Sofi, la vendedora por WhatsApp, viva en la entrada (lienzo «Entrar a la tienda, con Sofi»,
 * dic 2026): el lado de la marca estaba vacío y ahora lo recibe la misma Sofi de la web, en
 * movimiento. Mira el campo donde se escribe y, si no, el puntero; cierra los ojos con la
 * contraseña tapada; con el movimiento apagado se queda quieta. Es solo adorno (`aria-hidden`):
 * three.js carga después del formulario y, sin WebGL o si algo falla, la entrada queda igual.
 */

const DESKTOP = "(min-width: 768px)"
const STILL = "(prefers-reduced-motion: reduce)"

/** Espera a que el navegador esté libre para no competir con el formulario. */
function afterForm(run: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(run, { timeout: 1500 })
    return () => window.cancelIdleCallback(id)
  }
  const id = window.setTimeout(run, 200)
  return () => window.clearTimeout(id)
}

/**
 * Monta la escena en la caja que da `find` solo si ese lado (computadora o celular) es el que se ve:
 * el otro no carga three.js ni abre un contexto WebGL.
 */
function useSofi(find: () => HTMLElement | null, desktop: boolean) {
  const [shown, setShown] = useState(false)
  // `find` viene del render y no cambia lo que hace; el efecto solo depende de `desktop`.
  const findRef = useRef(find)
  findRef.current = find

  useEffect(() => {
    const query = window.matchMedia(DESKTOP)
    const sync = () => setShown(query.matches === desktop)
    sync()
    query.addEventListener("change", sync)
    return () => query.removeEventListener("change", sync)
  }, [desktop])

  useEffect(() => {
    if (!shown) return
    let cancelled = false
    let release: (() => void) | null = null
    const cancelWait = afterForm(() => {
      void import("./sofi-scene")
        .then(({ mountSofi }) => {
          const box = findRef.current()
          if (cancelled || !box) return
          release = mountSofi(box, { desktop, still: window.matchMedia(STILL).matches })
        })
        .catch(() => {
          // Sin three.js (red caída): la entrada sigue sin Sofi.
        })
    })
    return () => {
      cancelled = true
      cancelWait()
      release?.()
    }
  }, [shown, desktop])
}

/** El saludo y a Sofi en el lado de la marca (computadora). Va en `below` de `AuthSplit`. */
export function SofiSide() {
  const ref = useRef<HTMLDivElement>(null)
  useSofi(() => ref.current?.closest("aside") ?? null, true)
  return (
    <div ref={ref} className="sofi-saludo flex flex-col gap-1 text-[var(--identity-ink)]">
      <b className="text-[clamp(28px,2.7vw,42px)] leading-[1.05] font-extrabold tracking-[-0.03em]">
        ¡Hola! Soy Sofi.
      </b>
      <span className="text-[clamp(16px,1.2vw,19px)] text-[var(--auth-soft)]">
        Tu vendedora por WhatsApp.
      </span>
    </div>
  )
}

/** El hueco de 112 px arriba del formulario en el celular. Va en `mobileAside` de `AuthSplit`. */
export function SofiGap() {
  const ref = useRef<HTMLDivElement>(null)
  useSofi(() => ref.current, false)
  return <div ref={ref} className="sofi-hueco" aria-hidden="true" />
}

/** Las dos mitades de Sofi para `AuthSplit`: `<AuthSplit {...sofiAside}>`. */
export const sofiAside: { below: ReactNode; mobileAside: ReactNode } = {
  below: <SofiSide />,
  mobileAside: <SofiGap />,
}
