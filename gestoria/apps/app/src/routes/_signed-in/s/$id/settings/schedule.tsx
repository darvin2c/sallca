import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { SchedulePage } from "../../../../../schedule-settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/schedule")({
  // `de`: de quién se abre el horario (el enlace de Equipo); sin él, el del local.
  validateSearch: (search: Record<string, unknown>): { de?: string } =>
    typeof search.de === "string" && search.de ? { de: search.de } : {},
  component: inConfig(SchedulePage),
})
