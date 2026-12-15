/**
 * Las etiquetas del mapa del día sin pisarse: cada vez que el mapa se mueve se mide la caja de cada
 * una en pantalla y, si choca con otra ya puesta, se oculta y queda solo su pin. Se ponen primero
 * la parada marcada, luego las que tienen algo que te toca y después el resto. Pasar el mouse,
 * enfocar o tocar el pin la muestra encima de todo (las clases de `CROWDED`). Las que llevan
 * `data-quiet` ya vienen ocultas y no se tocan.
 */

/** La etiqueta a la vista. */
const SHOWN = ["flex"]
/** La que chocaba: solo se ve al pasar el mouse o con el foco en su pin. */
const CROWDED = ["hidden", "group-hover:flex", "group-focus-visible:flex"]

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const overlaps = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/**
 * Cuáles se ven: recorre por prioridad (menor primero; a igual, en el orden dado) y deja fuera la
 * que choca con una ya puesta. Devuelve los índices que quedan a la vista.
 */
export function placeLabels(boxes: { box: Box; priority: number }[]): Set<number> {
  const order = boxes.map((_, i) => i).sort((a, b) => boxes[a]!.priority - boxes[b]!.priority)
  const placed: Box[] = []
  const shown = new Set<number>()
  for (const i of order) {
    const { box } = boxes[i]!
    if (placed.some((p) => overlaps(p, box))) continue
    placed.push(box)
    shown.add(i)
  }
  return shown
}

/** Mide y oculta las que chocan entre las etiquetas (`[data-label]`) de estos pines. */
export function declutter(pins: HTMLElement[]) {
  const labels = pins.flatMap((pin) => {
    const label = pin.querySelector<HTMLElement>("[data-label]")
    // La callada (en el celular, la que no está marcada) solo se ve al pasar o enfocar su pin.
    if (label?.hasAttribute("data-quiet")) return []
    return label ? [{ label, priority: Number(pin.dataset.priority ?? 2) }] : []
  })
  // Todas a la vista para medirlas; después se ocultan las que chocan, en la misma vuelta.
  for (const { label } of labels) {
    label.classList.remove(...CROWDED)
    label.classList.add(...SHOWN)
  }
  const shown = placeLabels(
    labels.map(({ label, priority }) => ({ box: label.getBoundingClientRect(), priority })),
  )
  labels.forEach(({ label }, i) => {
    if (shown.has(i)) return
    label.classList.remove(...SHOWN)
    label.classList.add(...CROWDED)
  })
}

/** Llama a `run` a lo más una vez por cuadro mientras el mapa se mueve. */
export function eachFrame(run: () => void) {
  let queued = 0
  return () => {
    if (queued) return
    queued = requestAnimationFrame(() => {
      queued = 0
      run()
    })
  }
}
