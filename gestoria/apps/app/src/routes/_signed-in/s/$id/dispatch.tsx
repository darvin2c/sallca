import { createFileRoute } from "@tanstack/react-router"
import { DispatchPage } from "../../../../dispatch"
import { dispatchSearch } from "../../../../lib/dispatch"
import { ProductsOnly } from "../../../../services-redirect"

// Despachos y Caja (entrega 3): qué sale, cuándo y quién lo lleva, y el efectivo del día.
// Despachos: el día (o su semana) y sus filtros en la dirección («?day=…&courier=…&step=…»).
// En una tienda de servicios, lo que se entrega no existe: lleva a la Agenda.
export const Route = createFileRoute("/_signed-in/s/$id/dispatch")({
  validateSearch: dispatchSearch,
  component: () => (
    <ProductsOnly to="agenda">
      <DispatchPage />
    </ProductsOnly>
  ),
})
