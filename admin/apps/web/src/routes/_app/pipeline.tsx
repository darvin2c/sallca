import { createFileRoute, redirect } from "@tanstack/react-router"
import { clientsSearchOf } from "../../lib/list-search"

/** El Embudo es el tablero de Clientes (ADR 0263): los enlaces de antes llevan ahí. */
export const Route = createFileRoute("/_app/pipeline")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...clientsSearchOf({
      vista: search.pestana === "alta" ? "en_alta" : undefined,
      producto: search.producto,
      responsable: search.responsable,
      ver: search.vista === "lista" ? undefined : "tablero",
    }),
  }),
  beforeLoad: ({ search }) => {
    throw redirect({ to: "/clients", search, replace: true })
  },
})
