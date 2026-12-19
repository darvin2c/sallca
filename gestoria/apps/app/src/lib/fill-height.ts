/**
 * Lo que llena lo que queda de la ventana (la Bandeja, el tablero de Entregas): mide a qué altura
 * empieza y lo deja en `--fill-top`, para que su alto sea «la ventana menos lo de arriba» aunque la
 * barra de filtros pase a dos filas o llegue un aviso. Un número fijo se queda corto en cuanto lo de
 * arriba cambia, y la página entera se desliza. Se usa como `ref` del elemento o de su caja.
 */
export function fillHeight(el: HTMLElement | null) {
  if (!el) return
  const measure = () => {
    const top = `${Math.round(el.getBoundingClientRect().top + window.scrollY)}px`
    if (el.style.getPropertyValue("--fill-top") !== top) el.style.setProperty("--fill-top", top)
  }
  measure()
  // Lo de arriba cambia de alto: se mira cada caja que lo contiene, porque al achicarse el documento
  // puede seguir midiendo lo mismo (la página ocupa la ventana como mínimo).
  const observer = new ResizeObserver(measure)
  for (let box = el.parentElement; box; box = box.parentElement) observer.observe(box)
  window.addEventListener("resize", measure)
  return () => {
    observer.disconnect()
    window.removeEventListener("resize", measure)
  }
}
