// Escribe los recorridos de pstack que usa una entrega. Claude Code lo corre al abrir la skill y
// pega lo que sale en su texto: pedido como un paso más, las sesiones nuevas se lo saltaban.
// Nunca sale con error: un comando que falla impide abrir la skill entera. Por eso cualquier cosa
// que falte o no se pueda leer termina en el mismo aviso.
import { readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

function recorrido() {
  const config = process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude")
  // La versión instalada la dice Claude; en la caché pueden quedar carpetas de versiones viejas.
  const { plugins } = JSON.parse(
    readFileSync(join(config, "plugins/installed_plugins.json"), "utf8"),
  )
  const [{ installPath }] = plugins["pstack@cursor-plugins"].toSorted((a, b) =>
    b.lastUpdated.localeCompare(a.lastUpdated),
  )
  const playbook = (name) =>
    readFileSync(join(installPath, "skills/poteto-mode/playbooks", `${name}.md`), "utf8").trim()
  return `${playbook("feature")}\n\n${playbook("bug-fix")}\n\n\`<pstack>\` es ${installPath}`
}

let texto
try {
  texto = recorrido()
} catch {
  texto =
    "pstack no está instalado en esta computadora. Díselo al usuario en una línea, con los comandos de «Herramientas de contexto» de `docs/development.md`, y sigue con las etapas."
}
console.log(texto)
