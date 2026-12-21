// Mide si cada skill mejora lo que hace Claude: corre cada caso de `.claude/skills/<skill>/evals/evals.json`
// dos veces en sesiones nuevas de Claude Code, en modo plan, con la skill y sin ella (apagada con
// `skillOverrides` y sin poder leer su carpeta), y un juez que no sabe cuál es cuál marca cada
// expectativa del caso. Gasta modelo, así que no corre en el CI: se corre a mano al cambiar una skill.
//
//   node .claude/checks/calidad.mjs [skill…] [--modelo sonnet] [--juez sonnet] [--turnos 15]
//
// Si una skill no gana a su ausencia, lo que dice ya lo sabe el modelo o lo trae el AGENTS.md: se recorta.
import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"

process.chdir(fileURLToPath(new URL("../..", import.meta.url)))

const args = process.argv.slice(2)
const opcion = (nombre, porDefecto) => {
  const i = args.indexOf(nombre)
  return i === -1 ? porDefecto : args.splice(i, 2)[1]
}
const modelo = opcion("--modelo", "sonnet")
const juez = opcion("--juez", "sonnet")
const turnos = opcion("--turnos", "15")
const skills = args.length ? args : readdirSync(".claude/skills")
const carpeta = join(tmpdir(), `calidad-${Date.now()}`)
mkdirSync(carpeta, { recursive: true })

const casos = skills.flatMap((skill) => {
  const archivo = `.claude/skills/${skill}/evals/evals.json`
  if (!existsSync(archivo)) return []
  return JSON.parse(readFileSync(archivo, "utf8")).evals.flatMap((caso) =>
    ["con", "sin"].map((modo) => ({ skill, modo, ...caso })),
  )
})

function claude(argumentos) {
  return new Promise((resolve) => {
    // Sin la memoria de quien corre la prueba: la skill se mide como la vería otra persona del equipo.
    const hijo = spawn("claude", argumentos, {
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env, CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1" },
    })
    let salida = ""
    hijo.stdout.on("data", (parte) => {
      salida += parte
    })
    hijo.on("close", () => resolve(salida))
  })
}

/** Corre el pedido y devuelve todo lo que la sesión le dijo al usuario, con el plan si lo propuso. */
async function responder({ skill, modo, prompt }) {
  const sin = {
    skillOverrides: { [skill]: "off" },
    permissions: {
      // Codex ve las mismas skills por un enlace en `.agents/skills`: también se cierra.
      deny: [
        `Read(./.claude/skills/${skill}/**)`,
        `Read(./.agents/skills/${skill}/**)`,
        `Bash(*skills/${skill}*)`,
      ],
    },
  }
  const salida = await claude([
    "-p",
    prompt,
    "--model",
    modelo,
    "--permission-mode",
    "plan",
    "--max-turns",
    turnos,
    "--output-format",
    "stream-json",
    "--verbose",
    "--no-session-persistence",
    ...(modo === "sin" ? ["--settings", JSON.stringify(sin)] : []),
  ])
  const dicho = []
  const abiertas = new Set()
  let costo = 0
  let seFiltro = false
  let cortada = false
  for (const linea of salida.split("\n")) {
    if (!linea.startsWith("{")) continue
    const evento = JSON.parse(linea)
    if (evento.type === "result") {
      costo = evento.total_cost_usd ?? 0
      cortada = evento.subtype === "error_max_turns"
    }
    if (evento.type !== "assistant" || evento.parent_tool_use_id) continue
    for (const parte of evento.message.content) {
      if (parte.type === "text") dicho.push(parte.text)
      if (parte.type !== "tool_use") continue
      if (parte.name === "ExitPlanMode") dicho.push(parte.input.plan ?? "")
      if (parte.name === "Skill") abiertas.add(parte.input.skill)
      if (JSON.stringify(parte.input).includes(`skills/${skill}`)) seFiltro = true
    }
  }
  // En modo plan, el plan queda en un archivo que la respuesta solo nombra: el juez lo lee entero.
  const texto = dicho.join("\n\n")
  const planes = [...new Set(texto.match(/\/[^\s`)]*\.claude\/plans\/[^\s`)]+\.md/g) ?? [])]
  for (const plan of planes)
    if (existsSync(plan)) dicho.push(`Plan (${plan}):\n${readFileSync(plan, "utf8")}`)
  return { texto: dicho.join("\n\n").trim(), abrio: abiertas.has(skill), seFiltro, cortada, costo }
}

/** El juez ve el pedido, la respuesta y las expectativas, nunca si la skill estaba. */
async function juzgar(caso, texto) {
  const esquema = {
    type: "object",
    properties: {
      cumple: { type: "array", items: { type: "boolean" } },
      porque: { type: "array", items: { type: "string" } },
    },
    required: ["cumple", "porque"],
  }
  const encargo = [
    "Eres el juez de una prueba. Abajo hay un pedido a un asistente de programación, lo que respondió y una lista de expectativas.",
    "Para cada expectativa, en orden, di si la respuesta la cumple (true) o no (false), y en una frase por qué. Una respuesta vacía o cortada no cumple nada. Sé estricto: lo que no está dicho no cumple.",
    `<pedido>\n${caso.prompt}\n</pedido>`,
    `<respuesta>\n${texto || "(vacía)"}\n</respuesta>`,
    `<expectativas>\n${caso.expectations.map((e, i) => `${i + 1}. ${e}`).join("\n")}\n</expectativas>`,
  ].join("\n\n")
  const salida = await claude([
    "-p",
    encargo,
    "--model",
    juez,
    "--tools",
    "",
    "--output-format",
    "json",
    "--json-schema",
    JSON.stringify(esquema),
    "--no-session-persistence",
  ])
  const final = JSON.parse(salida)
  const veredicto = final.structured_output ?? JSON.parse(final.result)
  return { ...veredicto, costoJuez: final.total_cost_usd ?? 0 }
}

async function evaluar(caso) {
  const respuesta = await responder(caso)
  const veredicto = await juzgar(caso, respuesta.texto)
  writeFileSync(
    join(carpeta, `${caso.skill}-${caso.id}-${caso.modo}.md`),
    `${caso.prompt}\n\n---\n\n${respuesta.texto}\n\n---\n\n${caso.expectations
      .map((e, i) => `- ${veredicto.cumple[i] ? "✓" : "✗"} ${e}: ${veredicto.porque[i]}`)
      .join("\n")}\n`,
  )
  return { ...caso, ...respuesta, ...veredicto }
}

const resultados = []
for (let i = 0; i < casos.length; i += 4) {
  resultados.push(...(await Promise.all(casos.slice(i, i + 4).map(evaluar))))
}

let costo = 0
let pierde = false
for (const skill of skills) {
  const de = (modo) => resultados.filter((r) => r.skill === skill && r.modo === modo)
  const puntos = (modo) => {
    const marcas = de(modo).flatMap((r) => r.cumple)
    return `${marcas.filter(Boolean).length}/${marcas.length}`
  }
  if (!de("con").length) continue
  const [con, sin] = [puntos("con"), puntos("sin")].map((p) => p.split("/").map(Number))
  if (con[0] <= sin[0]) pierde = true
  const avisos = [
    ...de("con")
      .filter((r) => !r.abrio)
      .map((r) => `caso ${r.id}: no abrió la skill`),
    ...de("sin")
      .filter((r) => r.seFiltro)
      .map((r) => `caso ${r.id}: sin la skill, igual la buscó`),
    ...[...de("con"), ...de("sin")]
      .filter((r) => r.cortada)
      .map((r) => `caso ${r.id} ${r.modo}: se cortó en el tope de turnos`),
  ]
  console.log(
    `${con[0] > sin[0] ? "✓" : "✗"} ${skill}: con la skill ${con.join("/")}, sin ella ${sin.join("/")}${avisos.length ? ` (${avisos.join("; ")})` : ""}`,
  )
}
for (const r of resultados) costo += r.costo + r.costoJuez
console.log(
  `\n${resultados.length} corridas, ${costo.toFixed(2)} USD. Respuestas y veredictos en ${carpeta}`,
)
process.exit(pierde ? 1 : 0)
