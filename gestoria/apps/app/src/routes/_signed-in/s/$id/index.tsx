import { createFileRoute, redirect } from "@tanstack/react-router"

// La tienda abre en la Bandeja (lienzo de la Bandeja): Inicio pasó a su fila «Tu tienda». Recién
// creada (`?created=1`), abre en «Tu tienda», con el aviso de su vitrina y lo que falta para vender.
export const Route = createFileRoute("/_signed-in/s/$id/")({
  beforeLoad: ({ params, search }) => {
    const created = (search as Record<string, unknown>).created
    throw redirect({
      to: "/s/$id/inbox",
      params: { id: params.id },
      search: created === 1 || created === "1" ? { view: "store", created: 1 } : {},
      replace: true,
    })
  },
})
