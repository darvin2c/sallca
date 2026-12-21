#!/usr/bin/env node
// Instala los plugins de programación que este proyecto enciende, si faltan en esta computadora.
// Lo corre el hook SessionStart de .claude/settings.json al abrir Claude Code, solo en una carpeta en
// la que se confió. Claude Code registra solo los catálogos de `extraKnownMarketplaces`, pero un plugin
// encendido únicamente en el settings del proyecto no se descarga: habría que correr
// `claude plugin install` en cada computadora («Herramientas de contexto», en docs/development.md).
// Se instala con alcance de proyecto desde la carpeta principal del repositorio, que vale para todas sus
// copias de trabajo, y queda activo desde la sesión siguiente. Quien no lo quiera lo apaga en su
// .claude/settings.local.json (`"enabledPlugins": { "<id>": false }`), y este paso lo respeta.
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/** Los plugins que el proyecto enciende y fija en un catálogo, menos los que la persona apagó. */
export function requeridos(proyecto, local = {}) {
  const catalogos = proyecto.extraKnownMarketplaces ?? {}
  return Object.entries(proyecto.enabledPlugins ?? {})
    .filter(([id, encendido]) => encendido === true && catalogos[id.split("@")[1]])
    .filter(([id]) => local.enabledPlugins?.[id] !== false)
    .map(([id]) => {
      const catalogo = id.split("@")[1]
      const { repo, url, ref } = catalogos[catalogo].source
      return { id, catalogo, origen: ref ? `${repo ?? url}@${ref}` : (repo ?? url) }
    })
}

/** De los requeridos, los que no están instalados y activos en esta carpeta (`claude plugin list --json`). */
export function faltan(lista, instalados) {
  const activos = new Set(instalados.filter((p) => p.enabled).map((p) => p.id))
  return lista.filter((p) => !activos.has(p.id))
}

function leer(archivo) {
  try {
    return JSON.parse(readFileSync(archivo, "utf8"))
  } catch {
    return {}
  }
}

function correr(programa, args, cwd) {
  return execFileSync(programa, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 120_000,
  })
}

function decir(mensaje) {
  console.log(JSON.stringify({ systemMessage: mensaje }))
}

function principal() {
  const dir = process.env.CLAUDE_PROJECT_DIR || process.cwd()
  const lista = requeridos(
    leer(join(dir, ".claude/settings.json")),
    leer(join(dir, ".claude/settings.local.json")),
  )
  if (lista.length === 0) return
  const falta = faltan(lista, JSON.parse(correr("claude", ["plugin", "list", "--json"], dir)))
  if (falta.length === 0) return

  // La carpeta principal del repositorio: una instalación de proyecto hecha ahí vale en sus copias.
  const raiz = dirname(
    correr("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], dir).trim(),
  )
  // Instalar también escribe el interruptor en el settings de la carpeta principal. Ese interruptor ya
  // vive en cada rama; si la carpeta principal está en una que no lo tiene, se devuelve como estaba.
  const settings = ".claude/settings.json"
  const limpio = correr("git", ["status", "--porcelain", "--", settings], raiz).trim() === ""
  const conocidos = new Set(
    JSON.parse(correr("claude", ["plugin", "marketplace", "list", "--json"], raiz)).map(
      (m) => m.name,
    ),
  )
  const hechos = []
  const fallos = []
  for (const p of falta) {
    try {
      if (!conocidos.has(p.catalogo)) {
        correr("claude", ["plugin", "marketplace", "add", p.origen, "--scope", "project"], raiz)
        conocidos.add(p.catalogo)
      }
      correr("claude", ["plugin", "install", p.id, "--scope", "project"], raiz)
      hechos.push(p.id)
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
  if (limpio && correr("git", ["status", "--porcelain", "--", settings], raiz).trim() !== "")
    correr("git", ["checkout", "--", settings], raiz)

  const partes = []
  if (hechos.length > 0)
    partes.push(`Instalé ${hechos.join(" y ")}: quedan activos desde la próxima sesión.`)
  if (fallos.length > 0)
    partes.push(
      `No pude instalar ${fallos.join("; ")}. Los comandos a mano están en docs/development.md, «Herramientas de contexto».`,
    )
  decir(partes.join(" "))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    principal()
  } catch (e) {
    // Nunca frena la sesión: sin la CLI o sin git, se dice y se sigue.
    decir(
      `No pude revisar los plugins del proyecto (${String(e.message).split("\n")[0]}). Los comandos a mano están en docs/development.md.`,
    )
  }
}
