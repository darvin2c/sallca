#!/usr/bin/env node
// Un PR que arregla un error trae la prueba que lo reproduce (`odentia-entrega`, «Probar»). Corre en
// el job `alcance` de .github/workflows/ci.yml, solo en un PR: si su título empieza con `fix` y
// cambia código de clinics/, gestoria/, shared/ o admin/ sin cambiar ninguna prueba (unitaria o
// E2E), el CI falla y dice por qué. Si de verdad no se puede probar (un texto, un estilo), el PR lo
// dice en una línea propia de su descripción, «Sin prueba: <motivo>», y queda como aviso.
// En 63 arreglos medidos el 21 dic 2026, la prueba que falla se escribió primero solo una vez.
//
// Variables: TITULO y CUERPO (los del PR, leídos al correr: editar la descripción y volver a correr
// basta) y SHA (la unión que prueba GitHub, por defecto HEAD).
// Uso local: TITULO='fix(x): y' node scripts/ci-prueba-del-arreglo.mjs
import { execFileSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const CODIGO = /^(clinics|gestoria|shared|admin)\/.+\.(ts|tsx|js|jsx|mjs|cjs|sql|astro|css)$/
const PRUEBA = /\.(test|spec)\.[cm]?[jt]sx?$/
const ARREGLO = /^fix(\(|!|:)/i
// El motivo es propio: copiar «<motivo>» del mensaje no cuenta.
const SIN_PRUEBA = /^Sin prueba: *(?!<motivo>)\S/m

/**
 * Qué pasa con un PR según su título, su descripción, lo que cambia (`archivos`) y lo que agrega o
 * modifica (`nuevos`, por defecto lo mismo): una prueba borrada o movida no prueba el arreglo.
 */
export function decidir({ titulo = "", cuerpo = "", archivos = [], nuevos = archivos }) {
  if (!ARREGLO.test(titulo.trim())) return { pasa: true, motivo: "no es un arreglo" }
  const codigo = archivos.filter((f) => CODIGO.test(f) && !PRUEBA.test(f))
  if (codigo.length === 0) return { pasa: true, motivo: "no cambia código" }
  if (nuevos.some((f) => PRUEBA.test(f))) return { pasa: true, motivo: "trae su prueba" }
  if (SIN_PRUEBA.test(cuerpo ?? ""))
    return { pasa: true, aviso: true, motivo: "sin prueba, con su motivo en la descripción" }
  return {
    pasa: false,
    motivo:
      `Este arreglo cambia código (${codigo.slice(0, 3).join(", ")}${codigo.length > 3 ? "…" : ""}) ` +
      "sin una prueba que reproduzca el error. Suma la prueba que falla sin el arreglo; si de verdad " +
      "no se puede probar, di por qué en una línea de la descripción del PR, «Sin prueba: <motivo>», " +
      "y vuelve a correr el CI («Re-run failed jobs»): lee la descripción de ese momento.",
  }
}

/** Lo que cambia el PR, en la unión que prueba GitHub contra su primer padre (el main). */
function cambiosDelPr(filtro) {
  const sha = process.env.SHA || "HEAD"
  const padres = execFileSync("git", ["rev-list", "--parents", "-n", "1", sha], {
    encoding: "utf8",
  })
    .trim()
    .split(" ")
  const base = padres.length === 3 ? padres[1] : `${sha}^`
  return execFileSync("git", ["diff", "--name-only", "--no-renames", ...filtro, base, sha], {
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const r = decidir({
    titulo: process.env.TITULO,
    cuerpo: process.env.CUERPO,
    archivos: cambiosDelPr([]),
    nuevos: cambiosDelPr(["--diff-filter=AM"]),
  })
  if (!r.pasa) {
    console.error(`::error title=El arreglo no trae su prueba::${r.motivo}`)
    process.exit(1)
  }
  if (r.aviso) console.log(`::warning title=Arreglo sin prueba::${r.motivo}`)
  console.log(`Prueba del arreglo: ${r.motivo}`)
}
