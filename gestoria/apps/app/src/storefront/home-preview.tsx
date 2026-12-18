import { ShoppingBag } from "lucide-react"
import { money } from "../lib/store"
import type { Showcase } from "../lib/storefront"
import { brandStyle, SofiOrb } from "./frames"
import { VpHeader } from "./product"

/**
 * La portada de la tienda en línea, en pequeño y sin tocar, para «Así lo ve tu clienta» de Tu
 * marca: los productos de `GET /storefront/:link` con las clases de la vitrina (`storefront.css`),
 * las mismas de `apps/storefront` (`CatalogView`). La marca es la elegida aún sin guardar.
 */

/** Lo que la portada usa de cada producto del catálogo público. */
export interface HomeProduct {
  id: string
  name: string
  description?: string
  category: string | null
  priceCents: number
  listCents: number
  from: boolean
  sale: object | null
  available: boolean
  colors: { value: string }[]
  photo: { storefront: string } | null
}

export interface HomeCatalog {
  store: Showcase["store"]
  products: HomeProduct[]
}

function Price({ product, currency }: { product: HomeProduct; currency: string }) {
  return (
    <>
      {product.from ? <small style={{ fontSize: "0.6em", fontWeight: 600 }}>Desde </small> : null}
      {money(product.priceCents, currency)}
      {product.priceCents < product.listCents ? <s>{money(product.listCents, currency)}</s> : null}
    </>
  )
}

export function StoreHomePreview({ store, products }: HomeCatalog) {
  const onSale = products.filter((product) => product.available)
  const hero = (onSale.length ? onSale : products)[0]
  const photo = hero?.photo?.storefront ?? store.cover
  return (
    <div className="vv vp con-barra" style={{ ...brandStyle(store.color), height: "100%" }}>
      <div
        className="tienda"
        style={{ position: "absolute", inset: 0, overflowY: "auto", scrollbarWidth: "none" }}
      >
        {/* Solo se mira: se desplaza, pero nada se toca. */}
        <div inert>
          <VpHeader store={store} longSubtitle />
          <main className="vp-main">
            <div className="vit">
              {hero || store.cover ? (
                <section className="stage">
                  <div className="media">
                    {photo ? (
                      <img src={photo} alt="" />
                    ) : (
                      <ShoppingBag className="size-16 opacity-30" aria-hidden="true" />
                    )}
                    {hero ? (
                      <span className="tag">
                        {hero.sale ? "Oferta de hoy" : (hero.category ?? "Destacado")}
                      </span>
                    ) : null}
                  </div>
                  <div className="info">
                    {hero ? (
                      <>
                        <div className="vp-row">
                          <h1>{hero.name}</h1>
                          <span className="vp-price">
                            <Price product={hero} currency={store.currency} />
                          </span>
                        </div>
                        <p className="vp-muted">
                          {[hero.colors[0]?.value, hero.description].filter(Boolean).join(" · ")}
                        </p>
                        <div className="dos">
                          <span className="vp-btn">Lo quiero</span>
                          <span className="vp-btn line">Ver detalle</span>
                        </div>
                      </>
                    ) : (
                      <h1>{store.name}</h1>
                    )}
                  </div>
                </section>
              ) : null}
              <div className="cat">
                {products.length > 0 ? (
                  products.slice(0, 6).map((product) => (
                    <div key={product.id} className="card2">
                      <span className="ph">
                        {product.photo ? (
                          <img src={product.photo.storefront} alt="" loading="lazy" />
                        ) : (
                          <ShoppingBag className="size-12 opacity-30" aria-hidden="true" />
                        )}
                      </span>
                      <b className="card2-name">{product.name}</b>
                      <span className="pr">
                        <Price product={product} currency={store.currency} />
                      </span>
                    </div>
                  ))
                ) : (
                  <div className="nada">
                    <b>Pronto habrá productos aquí.</b>
                  </div>
                )}
              </div>
            </div>
          </main>
        </div>
      </div>
      <div className="vp-bar" inert>
        <span className="sofi-tap ancho">
          <SofiOrb size={48} />
          <span>
            <b>¿Dudas? Pregúntale a Sofi</b>
            <small>Responde con lo que dice {store.name}</small>
          </span>
        </span>
      </div>
    </div>
  )
}
