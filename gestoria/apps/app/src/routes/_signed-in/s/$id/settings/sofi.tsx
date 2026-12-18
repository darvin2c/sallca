import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { SofiPage, sofiSearch } from "../../../../../sofi"

export const Route = createFileRoute("/_signed-in/s/$id/settings/sofi")({
  // «?part=learned» abre «Lo que aprendió» (desde Reportes).
  validateSearch: sofiSearch,
  component: inConfig(SofiPage),
})
