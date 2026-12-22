import { createFileRoute } from "@tanstack/react-router"
import { AgendaPage } from "../../../../agenda"
import { agendaSearch } from "../../../../lib/agenda"

/** La Agenda: el día, la vista, quién atiende y la cita abierta van en la dirección. */
export const Route = createFileRoute("/_signed-in/s/$id/agenda")({
  validateSearch: agendaSearch,
  component: AgendaPage,
})
