import { createFileRoute, redirect } from "@tanstack/react-router"
import { demosSearchOf } from "../../components/arm/hoy-search"

/** Las demos son una vista de Agenda (ADR 0264): los enlaces de antes llevan ahí. */
export const Route = createFileRoute("/_app/demos")({
  validateSearch: demosSearchOf,
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/agenda", search: { ver: "demos", ...search }, replace: true })
  },
})
