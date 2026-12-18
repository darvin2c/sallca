import { type Choice, type Showcase, variantOf } from "@gestoria/app/storefront/lib"
import { ProductPhone } from "@gestoria/app/storefront/product"
import { useEffect, useState } from "react"
import { limitFor, productQuantity } from "../lib/cart"
import { homeHref } from "../lib/catalog"
import { choiceOf, choiceQuery } from "../lib/choice"
import { AddedSheet, Notice, useStorefront, whatsapp } from "./useStorefront"

/**
 * La página pública de un producto, con las mismas piezas de la vista previa (`.vp.flow`): pasa a
 * computadora desde 900 px por CSS sin duplicar el árbol ni parpadear.
 */
export function ProductView({
  page,
  initial,
  first,
}: {
  page: Showcase
  initial: Choice
  first: Choice
}) {
  const { product, store } = page
  const link = store.link ?? ""
  const [choice, setChoice] = useState(initial)
  const { cart, live, addProduct, adding, added, clearAdded, notice, ask, dismiss } =
    useStorefront(link)

  useEffect(() => {
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setChoice(choiceOf(page, params, first))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [page, first])

  const choose = (next: Choice) => {
    setChoice(next)
    dismiss()
    window.history.replaceState(null, "", `${window.location.pathname}${choiceQuery(next)}`)
  }

  const chat = (
    unhandled = "El chat todavía no está disponible en esta página.",
    prompt: string | null = null,
  ) =>
    ask(unhandled, "chat", {
      store: link,
      productId: product.id,
      variantId: variantOf(page, choice)?.id ?? null,
      ...choice,
      prompt,
    })

  const openCart = () =>
    ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })

  return (
    <div className="sf-page">
      <ProductPhone
        page={page}
        choice={choice}
        onChoose={choose}
        onEdit={dismiss}
        limit={limitFor(live?.orderCode ? undefined : live?.lines)}
        onWant={(id, quantity = 1) => addProduct(page, id, quantity)}
        onChat={() => chat()}
        onRestock={(prompt) => chat(undefined, prompt)}
        onWhatsApp={() => whatsapp(store, link, product.name)}
        onOpenCart={openCart}
        adding={adding}
        cart={{
          count: cart.count,
          productQuantity: live?.orderCode ? 0 : productQuantity(live?.lines, product.id),
          totalCents: cart.totalCents,
          free: live ? live.free : undefined,
          deliveryPending: live?.deliveryPending ?? false,
        }}
        deal={live?.heldUntil ? { label: "Te lo separamos", expiresAt: live.heldUntil } : null}
        homeHref="/"
        productHref={(slugOrId: string) => `/${slugOrId}`}
        categoryHref={(category: string) => homeHref({ category })}
        flow
        sheets={
          <>
            <AddedSheet
              added={added}
              currency={store.currency}
              onClose={clearAdded}
              onOpenCart={openCart}
            />
            <Notice text={notice} store={store} onClose={dismiss} />
          </>
        }
      />
    </div>
  )
}
