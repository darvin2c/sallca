#!/usr/bin/env node
// Instala los plugins de programación que este proyecto enciende, o los pone al día con el commit
// fijado, si hace falta en esta computadora. Lo corre el hook SessionStart de .claude/settings.json al
// abrir Claude Code, solo en una carpeta en la que se confió. Claude Code registra los catálogos de
// `extraKnownMarketplaces`, pero no descarga un plugin encendido únicamente en el settings del
// proyecto: habría que correr `claude plugin install` en cada computadora («Herramientas de contexto»,
// en docs/development.md), y nadie se enteraría de que un PR subió el commit fijado.
// Se instala con alcance de proyecto desde la carpeta principal del repositorio, que vale para todas
// sus copias de trabajo, y queda activo desde la sesión siguiente. Un plugin ya instalado y apagado
// (en el settings.local.json, con `claude plugin disable` o donde sea) se deja apagado.
import { execFileSync } from "node:child_process"
import { closeSync, openSync, readFileSync, statSync, unlinkSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const SETTINGS = ".claude/settings.json"
// Bajar un catálogo grande puede tardar: Claude Code se da 120 s para refrescarlo.
const POR_COMANDO = 120_000
export const EN_TOTAL = 250_000 // menos que el `timeout` del hook en .claude/settings.json

/** Los plugins que el proyecto enciende y fija en un catálogo, menos los que la persona apagó. */
export function requeridos(proyecto, local = {}) {
  const catalogos = proyecto.extraKnownMarketplaces ?? {}
  return Object.entries(proyecto.enabledPlugins ?? {})
    .filter(([id, encendido]) => encendido === true && catalogos[id.split("@")[1]])
    .filter(([id]) => local.enabledPlugins?.[id] !== false)
    .map(([id]) => {
      const catalogo = id.split("@")[1]
      const { repo, url, ref } = catalogos[catalogo].source
      const fuente = repo ?? url
      return { id, catalogo, fuente, ref, origen: ref ? `${fuente}@${ref}` : fuente }
    })
}

/**
 * Lo que falta hacer con cada requerido. Cuenta como instalado el que lo está para todo el usuario o
 * para una de estas `carpetas` (la principal y la actual), esté encendido o no; el catálogo está al
 * día si apunta a la misma fuente y al mismo commit que el proyecto.
 */
export function pendientes(lista, instalados, catalogos, carpetas) {
  return lista.flatMap((p) => {
    const cat = catalogos.find((c) => c.name === p.catalogo)
    const alDia = Boolean(cat) && (cat.repo ?? cat.url) === p.fuente && cat.ref === p.ref
    const instalado = instalados.some(
      (i) => i.id === p.id && (i.scope === "user" || carpetas.includes(i.projectPath)),
    )
    return instalado && alDia ? [] : [{ ...p, alDia, instalado }]
  })
}

/**
 * Instala o pone al día lo pendiente y devuelve qué decirle a la persona ("" si nada). `correr` corre un
 * programa y devuelve su salida; se pasa por fuera para poder probarlo sin tocar la computadora.
 */
export function instalar({ dir, raiz, lista, correr, fin = Date.now() + EN_TOTAL }) {
  const json = (args) => JSON.parse(correr("claude", args, dir, POR_COMANDO))
  const falta = pendientes(
    lista,
    json(["plugin", "list", "--json"]),
    json(["plugin", "marketplace", "list", "--json"]),
    [raiz, dir],
  )
  if (falta.length === 0) return ""

  // Instalar también escribe el interruptor en el settings de la carpeta principal. Ese interruptor ya
  // vive en cada rama: si la carpeta principal está en una que no lo tiene, se devuelve como estaba.
  const estado = () => correr("git", ["status", "--porcelain", "--", SETTINGS], raiz).trim()
  const antes = estado()
  const hechos = []
  const fallos = []
  try {
    for (const p of falta) {
      const queda = fin - Date.now()
      if (queda < 5_000) {
        fallos.push(`${p.id}: no alcanzó el tiempo`)
        continue
      }
      const plazo = Math.min(POR_COMANDO, queda)
      try {
        if (!p.alDia)
          correr(
            "claude",
            ["plugin", "marketplace", "add", p.origen, "--scope", "project"],
            raiz,
            plazo,
          )
        const accion = p.instalado ? "update" : "install"
        correr("claude", ["plugin", accion, p.id, "--scope", "project"], raiz, plazo)
        hechos.push(p.instalado ? `puse al día ${p.id} con el commit fijado` : `instalé ${p.id}`)
      } catch (e) {
        fallos.push(
          `${p.id}: ${
            String(e.stderr || e.message)
              .trim()
              .split("\n")[0]
          }`,
        )
      }
    }
  } finally {
    const despues = antes === "" ? estado() : ""
    if (despues.startsWith("??")) correr("git", ["clean", "-fq", "--", SETTINGS], raiz)
    else if (despues !== "") correr("git", ["checkout", "--", SETTINGS], raiz)
  }

  const partes = []
  if (hechos.length > 0)
    partes.push(
      `Plugins del proyecto: ${hechos.join(", ")}. Quedan activos desde la próxima sesión.`,
    )
  if (fallos.length > 0)
    partes.push(
      `No pude con ${fallos.join("; ")}. Los comandos a mano están en docs/development.md, «Herramientas de contexto».`,
    )
  return partes.join(" ")
}

function leer(archivo) {
  try {
    return JSON.parse(readFileSync(archivo, "utf8"))
  } catch {
    return {}
  }
}

function correr(programa, args, cwd, timeout = POR_COMANDO) {
  return execFileSync(programa, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout,
    // En Windows, `claude` instalado con npm es un .cmd, que solo corre a través de la consola.
    shell: process.platform === "win32",
  })
}

/** Una sola sesión instala a la vez; si otra lo está haciendo (o lo dejó hace poco), esta no hace nada. */
function conCandado(gitComun, hacer) {
  const candado = join(gitComun, "claude-plugins.lock")
  try {
    closeSync(openSync(candado, "wx"))
  } catch {
    if (Date.now() - statSync(candado).mtimeMs < 10 * 60_000) return ""
    unlinkSync(candado)
    closeSync(openSync(candado, "wx"))
  }
  try {
    return hacer()
  } finally {
    unlinkSync(candado)
  }
}

function principal() {
  const fin = Date.now() + EN_TOTAL
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd()
  const lista = requeridos(
    leer(join(dir, SETTINGS)),
    leer(join(dir, ".claude/settings.local.json")),
  )
  if (lista.length === 0) return ""
  const gitComun = correr(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    dir,
  ).trim()
  // La carpeta principal del repositorio: una instalación de proyecto hecha ahí vale en sus copias.
  const raiz = dirname(gitComun)
  // Lo que no falta se mira sin candado, para que abrir una sesión no espere a otra.
  if (pendientes(lista, ...listas(dir), [raiz, dir]).length === 0) return ""
  return conCandado(gitComun, () => instalar({ dir, raiz, lista, correr, fin }))
}

function listas(dir) {
  const json = (args) => JSON.parse(correr("claude", args, dir))
  return [json(["plugin", "list", "--json"]), json(["plugin", "marketplace", "list", "--json"])]
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  let mensaje = ""
  try {
    mensaje = principal()
  } catch (e) {
    // Nunca frena la sesión: sin la CLI, sin git o fuera de un repositorio, se dice y se sigue.
    mensaje = `No pude revisar los plugins del proyecto (${String(e.message).split("\n")[0]}). Los comandos a mano están en docs/development.md.`
  }
  if (mensaje) console.log(JSON.stringify({ systemMessage: mensaje }))
}
