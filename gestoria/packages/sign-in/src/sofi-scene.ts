// La escena de Sofi viva de la entrada: el mismo globo de vidrio y la misma luz de la web
// (`@gestoria/sofi/shader`) dibujados en un lienzo WebGL. Se importa de forma dinámica desde
// `sofi-viva.tsx`, después del formulario, para que three.js no retrase el primer pintado.
import { SOFI_GREEN } from "@gestoria/sofi/palette"
import { glowFragment, glowVertex, sofiFragment, sofiUniforms, sofiVertex } from "@gestoria/sofi/shader"
import {
  AdditiveBlending,
  IcosahedronGeometry,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLRenderer,
} from "three"

export interface SofiSceneOptions {
  /** El lado de la marca (computadora): Sofi más grande y un poco arriba. Si no, el hueco del celular. */
  desktop: boolean
  /** Sin movimiento (`prefers-reduced-motion`): un solo cuadro, sin bucle. */
  still: boolean
}

/** Campos donde se escribe: ahí mira Sofi. Casillas y botones no cuentan. */
const NOT_TEXT = new Set(["checkbox", "radio", "button", "submit", "reset", "file", "image", "range", "color", "hidden"])

function typingField(): HTMLInputElement | null {
  const el = document.activeElement
  return el instanceof HTMLInputElement && !NOT_TEXT.has(el.type) ? el : null
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))

/**
 * Monta a Sofi dentro de `box` (el lado de la marca o el hueco del celular) y devuelve cómo
 * soltarla. Devuelve `null` si no hay WebGL o falla: la entrada sigue igual, sin Sofi.
 */
export function mountSofi(box: HTMLElement, { desktop, still }: SofiSceneOptions): (() => void) | null {
  const canvas = document.createElement("canvas")
  canvas.className = "sofi-viva"
  canvas.setAttribute("aria-hidden", "true")

  let renderer: WebGLRenderer | null = null
  let stopped = false
  const geometries: { dispose(): void }[] = []
  const materials: { dispose(): void }[] = []
  const cleanups: (() => void)[] = []

  function release() {
    if (stopped) return
    stopped = true
    for (const undo of cleanups) undo()
    for (const g of geometries) g.dispose()
    for (const m of materials) m.dispose()
    // Suelta el contexto WebGL: el navegador solo permite unos pocos a la vez.
    renderer?.dispose()
    renderer?.forceContextLoss()
    canvas.remove()
  }

  try {
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true })
    renderer.setClearColor(0, 0)
    // Un shader que no compila o un contexto perdido: se quita a Sofi y la entrada sigue igual.
    renderer.debug.onShaderError = release
    canvas.addEventListener("webglcontextlost", release)
    box.prepend(canvas)

    const scene = new Scene()
    const camera = new OrthographicCamera(-1, 1, 1, -1, -2000, 2000)
    camera.position.z = 1000

    const uniforms = sofiUniforms(still, SOFI_GREEN)
    const globeGeometry = new IcosahedronGeometry(1, 40)
    const globeMaterial = new ShaderMaterial({
      vertexShader: sofiVertex,
      fragmentShader: sofiFragment,
      uniforms,
      transparent: true,
    })
    const globe = new Mesh(globeGeometry, globeMaterial)
    scene.add(globe)

    const aura = {
      uColor: { value: new Vector3().fromArray(SOFI_GREEN.bounce) },
      uFuerza: { value: 0.34 },
      uPre: { value: 1 },
    }
    const haloGeometry = new PlaneGeometry(1, 1)
    const haloMaterial = new ShaderMaterial({
      vertexShader: glowVertex,
      fragmentShader: glowFragment,
      uniforms: aura,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
    })
    const halo = new Mesh(haloGeometry, haloMaterial)
    halo.position.z = -400
    scene.add(halo)
    geometries.push(globeGeometry, haloGeometry)
    materials.push(globeMaterial, haloMaterial)

    let w = 0
    let h = 0
    function resize() {
      w = box.clientWidth
      h = box.clientHeight
      if (!w || !h || !renderer) return
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
      renderer.setSize(w, h, false)
      camera.left = -w / 2
      camera.right = w / 2
      camera.top = h / 2
      camera.bottom = -h / 2
      camera.updateProjectionMatrix()
      if (still) frame(performance.now())
    }

    let pointer: { x: number; y: number } | null = null
    const gaze = { x: 0, y: 0 }
    const turn = { x: 0, y: 0 }
    const spring = { s: 1, v: 0 }
    let eyes = 1
    let nextBlink = 1.8
    let blink = 0
    let nextJump = 3
    let jump = 0
    let last = performance.now()
    let visible = true
    let enter = still ? 1 : 0

    function frame(t: number) {
      if (stopped || !renderer || !w || !h) return
      const dt = Math.min((t - last) / 1000, 1 / 20)
      last = t
      const R = desktop ? Math.min(w * 0.235, h * 0.2) : h * 0.36
      const rect = box.getBoundingClientRect()
      const cx = rect.left + w / 2
      const cy = rect.top + h * (desktop ? 0.47 : 0.5)

      let tx = Math.sin(t / 2100) * 0.35
      let ty = Math.sin(t / 2900) * 0.2
      // Mira lo que la persona hace: el campo donde escribe, siguiendo las letras, o el puntero.
      const field = typingField()
      let target = pointer
      if (field) {
        const c = field.getBoundingClientRect()
        target = { x: c.left + Math.min(c.width - 20, 16 + field.value.length * 8), y: c.top + c.height / 2 }
      }
      if (target) {
        const reach = Math.max(R * 3, 160)
        tx = clamp((target.x - cx) / reach, -1, 1)
        ty = clamp(-(target.y - cy) / reach, -1, 1)
      }
      // Con la contraseña tapada y el foco en ella, cierra los ojos.
      const closed = field?.type === "password"
      if (closed) {
        tx *= 0.3
        ty = -0.25
      }
      const smooth = still ? 1 : 1 - Math.exp(-dt * 6)
      gaze.x += (tx - gaze.x) * smooth
      gaze.y += (ty - gaze.y) * smooth
      uniforms.uMira.value.set(gaze.x, gaze.y)
      turn.x += (-gaze.y * 0.2 - turn.x) * smooth
      turn.y += (gaze.x * 0.3 - turn.y) * smooth

      if (!still) {
        nextBlink -= dt
        if (nextBlink <= 0) {
          blink = 1
          nextBlink = Math.random() < 0.2 ? 0.25 : 2.2 + Math.random() * 3
        }
        blink = Math.max(0, blink - dt * 7.5)
        nextJump -= dt
        if (nextJump <= 0 && !jump) {
          jump = 1
          spring.v -= 2.6
          nextJump = 5 + Math.random() * 4
        }
        jump = Math.max(0, jump - dt * 1.7)
        spring.v += (-260 * (spring.s - 1) - 2 * Math.sqrt(260) * 0.25 * spring.v) * dt
        spring.s += spring.v * dt
        enter += (1 - enter) * (1 - Math.exp(-dt * 5))
      }
      eyes += ((closed ? 0 : 1) - eyes) * (still ? 1 : 1 - Math.exp(-dt * 14))
      uniforms.uParpadeo.value = eyes * (1 - Math.sin(blink * Math.PI))
      const s = clamp(spring.s, 0.6, 1.45)
      uniforms.uAplasta.value.set(1 / Math.sqrt(s), s)
      uniforms.uTiempo.value = still ? 1.2 : t / 1000

      const lift = jump > 0 && jump < 0.82 ? Math.sin((jump / 0.82) * Math.PI) : 0
      const float = still ? 0 : Math.sin(t / 1300) * R * 0.07
      globe.position.set(
        still ? 0 : Math.sin(t / 2600) * R * 0.1,
        (desktop ? h * 0.03 : 0) + float + lift * R * 0.2,
        0,
      )
      globe.scale.setScalar(R * enter)
      globe.rotation.set(turn.x, turn.y, still ? 0 : Math.sin(t / 1500) * 0.09)
      halo.position.set(globe.position.x, globe.position.y - R * 0.1, -400)
      halo.scale.setScalar(R * 4.2)
      renderer.render(scene, camera)
    }

    resize()
    const listen = <K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(type, fn, { passive: true })
      cleanups.push(() => window.removeEventListener(type, fn))
    }
    listen("resize", resize)
    listen("pointermove", (e) => {
      pointer = { x: e.clientX, y: e.clientY }
    })
    const onLeave = () => {
      pointer = null
    }
    document.documentElement.addEventListener("pointerleave", onLeave)
    cleanups.push(() => document.documentElement.removeEventListener("pointerleave", onLeave))

    if (still) {
      // Quieta: un cuadro nuevo solo cuando cambia lo que mira (campo, contraseña tapada).
      const redraw = () => frame(performance.now())
      for (const type of ["focusin", "focusout", "input", "click"] as const) {
        document.addEventListener(type, redraw)
        cleanups.push(() => document.removeEventListener(type, redraw))
      }
    } else {
      // No dibuja si no se ve (fuera de pantalla o pestaña oculta).
      const observer = new IntersectionObserver(([entry]) => {
        visible = entry?.isIntersecting ?? true
        last = performance.now()
      })
      observer.observe(canvas)
      cleanups.push(() => observer.disconnect())
      let raf = 0
      const loop = (t: number) => {
        raf = requestAnimationFrame(loop)
        if (visible && !document.hidden) frame(t)
      }
      raf = requestAnimationFrame(loop)
      cleanups.push(() => cancelAnimationFrame(raf))
    }
  } catch {
    release()
    return null
  }
  return release
}
