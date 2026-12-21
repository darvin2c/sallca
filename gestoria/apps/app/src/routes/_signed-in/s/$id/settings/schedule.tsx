import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { SchedulePage } from "../../../../../schedule-settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/schedule")({
  component: inConfig(SchedulePage),
})
