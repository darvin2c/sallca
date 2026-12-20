// Escribe los recorridos de pstack que usa una entrega. Claude Code lo corre al abrir la skill y
// pega lo que sale en su texto: pedido como un paso más, las sesiones nuevas se lo saltaban.
// Nunca sale con error: un comando que falla impide abrir la skill entera.
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

const config = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
const versions = join(config, "plugins/cache/cursor-plugins/pstack")
const newest = existsSync(versions)
  ? readdirSync(versions)
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
      .at(-1)
  : undefined
const root = newest && join(versions, newest)
const playbook = (name) => join(root, "skills/poteto-mode/playbooks", `${name}.md`)

if (root && ["feature", "bug-fix"].every((name) => existsSync(playbook(name)))) {
  console.log(readFileSync(playbook("feature"), "utf8").trim())
  console.log(`\n${readFileSync(playbook("bug-fix"), "utf8").trim()}`)
  console.log(`\n\`<pstack>\` es ${root}`)
} else {
  console.log(
    "pstack no está instalado en esta computadora. Díselo al usuario en una línea, con los comandos de «Herramientas de contexto» de `docs/development.md`, y sigue con las etapas.",
  )
}
