import { createFileRoute } from "@tanstack/react-router"
import { SellPage } from "../../../../sell"
import { ProductsOnly } from "../../../../services-redirect"

export const Route = createFileRoute("/_signed-in/s/$id/sell")({
  component: () => (
    <ProductsOnly to="inbox">
      <SellPage />
    </ProductsOnly>
  ),
})
