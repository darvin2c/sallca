import { createFileRoute } from "@tanstack/react-router"
import { InventoryPage, inventorySearch } from "../../../../../inventory"
import { ProductsOnly } from "../../../../../services-redirect"

// Catálogo › Inventario (lienzo del kardex): lo que vale lo que hay y todos los movimientos.
// En una tienda de servicios no hay stock: lleva al Catálogo.
export const Route = createFileRoute("/_signed-in/s/$id/catalog/inventory")({
  validateSearch: inventorySearch,
  component: () => (
    <ProductsOnly to="catalog">
      <InventoryPage />
    </ProductsOnly>
  ),
})
