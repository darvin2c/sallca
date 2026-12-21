import { createFileRoute } from "@tanstack/react-router"
import { NewProductPage } from "../../../../../new-product"
import { NewServicePage } from "../../../../../new-service"
import { useStoreContext } from "../../../../../stores"

// «Nuevo producto» (tablero 03) y «Cargar muchos» (ADR 0236): antes de la ficha, que toma cualquier nombre.
// Una tienda de servicios abre la misma página con lo de un servicio.
function NewCatalogPage() {
  const { store } = useStoreContext()
  const { draft } = Route.useSearch()
  return store.sells === "services" ? <NewServicePage key={draft} /> : <NewProductPage />
}

export const Route = createFileRoute("/_signed-in/s/$id/catalog/new")({
  validateSearch: (s: Record<string, unknown>): { draft?: string } =>
    typeof s.draft === "string" && s.draft ? { draft: s.draft } : {},
  component: NewCatalogPage,
})
