// Mide si cada skill se abre cuando debe y no se abre cuando no: corre los pedidos de
// `.claude/skills/<skill>/evals/disparo.json` en sesiones nuevas de Claude Code, en modo plan, y mira
// si la sesión usa la herramienta Skill con esa skill. Gasta modelo, así que no corre en el CI: se
// corre a mano al cambiar una `description` o la tabla «Primero, la skill» de AGENTS.md.
//
//   node .claude/checks/disparo.mjs [skill…] [--modelo sonnet] [--veces 1]
//
// Lo que la skill hace una vez abierta (evals/evals.json, con lo esperado de cada caso) se mide aparte,
// con skill-creator, comparando con la skill y sin ella.
import { spawn } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

process.chdir(fileURLToPath(new URL("../..", import.meta.url)))

const args = process.argv.slice(2)
const opcion = (nombre, porDefecto) => {
  const i = args.indexOf(nombre)
  return i === -1 ? porDefecto : args.splice(i, 2)[1]
}
const modelo = opcion("--modelo", "sonnet")
const veces = Number(opcion("--veces", "1"))
const skills = args.length ? args : readdirSync(".claude/skills")

const casos = skills.flatMap((skill) => {
  const archivo = `.claude/skills/${skill}/evals/disparo.json`
  if (!existsSync(archivo)) return []
  return JSON.parse(readFileSync(archivo, "utf8")).flatMap((caso) =>
    Array.from({ length: veces }, () => ({ skill, ...caso })),
  )
})

/** Corre un pedido y devuelve las skills que abrió y lo que costó. */
function correr(pedido) {
  return new Promise((resolve) => {
    const hijo = spawn(
      "claude",
      [
        "-p",
        pedido,
        "--model",
        modelo,
        "--permission-mode",
        "plan",
        "--max-turns",
        "3",
        "--output-format",
        "stream-json",
        "--verbose",
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    )
    let salida = ""
    hijo.stdout.on("data", (parte) => (salida += parte))
    hijo.on("close", () => {
      const abiertas = []
      let costo = 0
      for (const linea of salida.split("\n")) {
        let evento
        try {
          evento = JSON.parse(linea)
        } catch {
          continue
        }
        if (evento.type === "result") costo = evento.total_cost_usd ?? 0
        for (const parte of evento.message?.content ?? [])
          if (parte.type === "tool_use" && parte.name === "Skill") abiertas.push(parte.input?.skill)
      }
      resolve({ abiertas, costo })
    })
  })
}

// Cuatro a la vez: más satura la cuota y no acorta mucho.
const resultados = []
let siguiente = 0
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (siguiente < casos.length) {
      const caso = casos[siguiente++]
      const { abiertas, costo } = await correr(caso.query)
      const abrio = abiertas.includes(caso.skill)
      resultados.push({ ...caso, abiertas, costo, bien: abrio === caso.should_trigger })
    }
  }),
)

let costo = 0
for (const skill of skills) {
  const suyos = resultados.filter((r) => r.skill === skill)
  if (!suyos.length) continue
  console.log(`${skill}: ${suyos.filter((r) => r.bien).length}/${suyos.length}`)
  for (const r of suyos.filter((r) => !r.bien))
    console.log(
      `  ${r.should_trigger ? "no se abrió" : "se abrió sin deber"}: «${r.query}» (abrió: ${r.abiertas.join(", ") || "nada"})`,
    )
}
for (const r of resultados) costo += r.costo
const bien = resultados.filter((r) => r.bien).length
console.log(`Total: ${bien}/${resultados.length} con ${modelo}, ${costo.toFixed(2)} USD`)
process.exit(bien === resultados.length ? 0 : 1)
