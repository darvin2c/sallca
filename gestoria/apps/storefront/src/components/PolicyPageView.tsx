import type { Showcase } from "@gestoria/app/storefront/lib"
import { CustomerReturns, PolicyText } from "@gestoria/app/storefront/returns"
import { BackLink, ShopFrame } from "@gestoria/app/storefront/shop"
import { Notice, useStorefront } from "./useStorefront"

/**
 * Las páginas «Cambios y devoluciones» y «Garantía» de la tienda en línea: arriba el resumen exacto
 * de la política (el mismo que ve en la ficha y en su pedido) y, debajo, el texto largo que se
 * escribió con ella. Nunca se pinta HTML: solo texto, con lo importante en negrita.
 */
export type PolicyPageKind = "returns" | "warranty"

export const POLICY_TITLES: Record<PolicyPageKind, string> = {
  returns: "Cambios y devoluciones",
  warranty: "Garantía",
}

export function PolicyPageView({
  store,
  kind,
}: {
  store: Showcase["store"]
  kind: PolicyPageKind
}) {
  const policy = store.returns
  const link = store.link ?? ""
  const { cart, ask, notice, dismiss } = useStorefront(link)
  if (!policy) return null
  const blocks = store.policyPages?.[kind] ?? null
  const other: PolicyPageKind = kind === "returns" ? "warranty" : "returns"
  const exceptions = kind === "warranty" ? (store.warrantyExceptions ?? []) : []
  return (
    <div className="sf-page">
      <ShopFrame
        store={store}
        first="lead"
        turn={POLICY_TITLES[kind]}
        turnLevel="h1"
        turnAside={<BackLink href="/">Ver productos</BackLink>}
        homeHref="/"
        orderCount={cart.count}
        onOpenOrder={() =>
          ask("Tu pedido todavía no está disponible en esta página.", "cart", { store: link })
        }
        pick={
          <div className="sh-form">
            <a className="sh-link under" href={`/${other}`}>
              {kind === "returns"
                ? "¿Te llegó fallado? Mira la garantía"
                : "¿No te quedó o no te gustó? Mira los cambios"}
            </a>
          </div>
        }
        lead={
          <div className="sh-read">
            <CustomerReturns policy={policy} part={kind} open />
            {blocks?.length ? (
              <article>
                {blocks.map((block, i) =>
                  block.kind === "h" ? (
                    // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
                    <h2 key={i}>
                      <PolicyText text={block.text} />
                    </h2>
                  ) : (
                    // biome-ignore lint/suspicious/noArrayIndexKey: el texto no cambia de orden
                    <p key={i}>
                      <PolicyText text={block.text} />
                    </p>
                  ),
                )}
              </article>
            ) : null}
            {exceptions.length ? (
              <section className="sh-read-more">
                <h2>Productos con otra garantía</h2>
                <ul>
                  {exceptions.map((w, i) => (
                    // biome-ignore lint/suspicious/noArrayIndexKey: la lista no cambia de orden
                    <li key={i}>
                      <b>
                        {w.name} ·{" "}
                        {w.until ?? (w.on ? "con garantía propia" : "se vende sin garantía")}
                      </b>
                      <p>
                        <PolicyText text={w.text} />
                      </p>
                      {w.more ? <small>{w.more}</small> : null}
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}
          </div>
        }
        sheets={<Notice text={notice} store={store} onClose={dismiss} />}
      />
    </div>
  )
}
