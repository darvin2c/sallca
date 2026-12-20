import type { Showcase } from "../lib/storefront"
import { ModelCard, PreviewDock, type ShelfProduct, ShopFrame } from "./shop"

/**
 * La portada de la tienda en línea, en pequeño y sin tocar, para «Así lo ve tu clienta» de Tu
 * marca: los productos de `GET /storefront/:link` con las mismas piezas de la web (`shop.tsx`). La
 * marca es la elegida aún sin guardar.
 */
export interface HomeCatalog {
  store: Showcase["store"]
  products: ShelfProduct[]
}

export function StoreHomePreview({ store, products }: HomeCatalog) {
  return (
    // Solo se mira: nada se toca.
    <div inert style={{ height: "100%" }}>
      <ShopFrame
        store={store}
        mode="phone"
        first="pick"
        turn="¿Qué buscas?"
        dock={<PreviewDock />}
        lead={
          <>
            {store.cover && !products.some((p) => p.photo) ? (
              <img className="sh-cover" src={store.cover} alt="" />
            ) : null}
            {products.length ? (
              <div className="sh-rack">
                {products.slice(0, 4).map((product) => (
                  <ModelCard key={product.id} product={product} currency={store.currency} />
                ))}
              </div>
            ) : (
              <div className="sh-none">
                <b>Pronto habrá productos aquí.</b>
              </div>
            )}
          </>
        }
      />
    </div>
  )
}
