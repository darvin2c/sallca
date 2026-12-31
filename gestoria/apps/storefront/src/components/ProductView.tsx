import { type Choice, type Showcase, variantOf } from "@gestoria/app/storefront/lib"
import { ProductShop } from "@gestoria/app/storefront/shop-product"
import { useEffect, useState } from "react"
import { limitFor, productQuantity } from "../lib/cart"
import { choiceOf, choiceQuery } from "../lib/choice"
import { leaveNote, listPath } from "../lib/notes"
import { addedWords, Notice, useStorefront, whatsapp } from "./useStorefront"

/** La página pública de un producto, con las mismas piezas de la vista previa del panel. */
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
  const [list, setList] = useState("/")
  const { cart, live, addProduct, adding, added, notice, ask, dismiss } = useStorefront(link)

  useEffect(() => {
    setList(listPath(document.referrer, window.location.origin))
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setChoice(choiceOf(page, params, first))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [page, first])

  // Agregado: vuelve a donde estaba mirando, con su pedido a la vista, por si quiere algo más.
  useEffect(() => {
    if (!added) return
    leaveNote(link, addedWords(added))
    window.location.assign(list)
  }, [added, link, list])

  const choose = (next: Choice) => {
    setChoice(next)
    dismiss()
    window.history.replaceState(null, "", `${window.location.pathname}${choiceQuery(next)}`)
  }

  const chat = (prompt: string | null = null, send = false) =>
    ask("El chat todavía no está disponible en esta página.", "chat", {
      store: link,
      productId: product.id,
      variantId: variantOf(page, choice)?.id ?? null,
      ...choice,
      prompt,
      send,
    })

  return (
    <div className="sf-page">
      <ProductShop
        page={page}
        choice={choice}
        onChoose={choose}
        onEdit={dismiss}
        limit={limitFor(live?.orderCode ? undefined : live?.lines)}
        onWant={(id, quantity) => addProduct(page, id, quantity)}
        onBuy={(id, quantity) => addProduct(page, id, quantity, true)}
        onChat={(text) => chat(text ?? null, Boolean(text))}
        onRestock={(prompt) => chat(prompt, true)}
        onWhatsApp={() => whatsapp(store, link, product.name)}
        onOpenCart={() =>
          ask("Tu pedido todavía no se puede abrir en esta página.", "cart", { store: link })
        }
        adding={adding || added !== null}
        cart={{
          count: cart.count,
          productQuantity: live?.orderCode ? 0 : productQuantity(live?.lines, product.id),
          totalCents: cart.totalCents,
          free: live ? live.free : undefined,
          deliveryPending: live?.deliveryPending ?? false,
        }}
        deal={
          live?.heldUntil ? { label: "Tu pedido está por pagar", expiresAt: live.heldUntil } : null
        }
        homeHref="/"
        backHref={list}
        productHref={(slugOrId: string) => `/${slugOrId}`}
        sheets={<Notice text={notice} store={store} onClose={dismiss} />}
      />
    </div>
  )
}
