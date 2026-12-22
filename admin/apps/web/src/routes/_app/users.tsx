import { createFileRoute, redirect } from "@tanstack/react-router"

/** Los usuarios son una vista de Soporte (ADR 0264): los enlaces de antes llevan ahí. */
export const Route = createFileRoute("/_app/users")({
  beforeLoad: () => {
    throw redirect({ to: "/support", search: { pestana: "usuarios" }, replace: true })
  },
})
