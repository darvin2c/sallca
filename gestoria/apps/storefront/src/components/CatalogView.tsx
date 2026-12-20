import { money } from "@gestoria/app/money"
import { ClockBoxes, clockText, useFlashLeft } from "@gestoria/app/storefront/flash"
import {
  ModelCard,
  plainClick,
  ResumeOrder,
  ShopAsks,
  ShopFrame,
} from "@gestoria/app/storefront/shop"
import { VpSlide } from "@gestoria/app/storefront/slide"
import { Search, Zap } from "lucide-react"
import { type ReactNode, useEffect, useState } from "react"
import {
  type Catalog,
  type CatalogProduct,
  cardBadgeOf,
  catalogAsks,
  categoriesOf,
  type Filters,
  filterProducts,
  filtersOf,
  GROUPS,
  homeHref,
  NO_FILTERS,
  type PromotionInfo,
  sizesOf,
} from "../lib/catalog"
import { choiceQuery } from "../lib/choice"
import { Notice, useStorefront, whatsapp } from "./useStorefront"

/** Con pocos productos, la lista se recorre de un vistazo: buscar y filtrar solo harían ruido. */
const MANY = 6

/** Un filtro es un enlace: sin JavaScript carga la página filtrada; con él, cambia ahí mismo. */
function FilterLink({
  to,
  on = false,
  className,
  onGo,
  children,
  label,
}: {
  to: Filters
  on?: boolean
  className: string
  onGo: (next: Filters) => void
  children: ReactNode
  label?: string
}) {
  return (
    <a
      href={homeHref(to)}
      className={className}
      data-on={on || undefined}
      aria-current={on ? "true" : undefined}
      aria-label={label}
      onClick={(event) => {
        if (plainClick(event)) onGo(to)
      }}
    >
      {children}
    </a>
  )
}

/**
 * La franja de arriba cuando hay relámpago: cuántas ofertas hay y cuánto falta para que termine la
 * primera (la hora la dice el servidor). Al tocarla, la vitrina muestra solo las ofertas.
 */
function FlashBand({ products, go }: { products: CatalogProduct[]; go: (next: Filters) => void }) {
  const flashes = products.flatMap((p) => (p.available && p.sale?.flash ? [p.sale.flash] : []))
  const first = flashes.sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt))[0]
  if (!first) return null
  return <FlashBandBody count={flashes.length} first={first} go={go} />
}

function FlashBandBody({
  count,
  first,
  go,
}: {
  count: number
  first: NonNullable<NonNullable<CatalogProduct["sale"]>["flash"]>
  go: (next: Filters) => void
}) {
  const left = useFlashLeft(first)
  if (left <= 0) return null
  return (
    <FilterLink to={{ ...NO_FILTERS, group: "sale" }} className="sh-band" onGo={go}>
      <Zap size={16} aria-hidden />
      {count === 1 ? "Oferta relámpago" : `${count} ofertas relámpago`} ·{" "}
      {count === 1 ? "termina en" : "la primera termina en"}
      <ClockBoxes endsAt={first.endsAt} left={left} />
    </FilterLink>
  )
}

/**
 * La cabecera de la página de una promoción (el link de Meta): su nombre y hasta cuándo, con el
 * contador a la hora del servidor. Si terminó lo dice y los precios que se ven son los de hoy (D18).
 */
function PromoBanner({ promotion }: { promotion: PromotionInfo }) {
  const left = useFlashLeft(promotion)
  const over = promotion.state === "ended" || (promotion.state === "active" && left <= 0)
  const countdown = promotion.state === "active" && promotion.flash && !over
  return (
    <p className="sh-band" data-state={over ? "ended" : promotion.state}>
      {over ? (
        `Esta promoción terminó el ${promotion.endsOn}. Los precios que ves son los de hoy.`
      ) : promotion.state === "scheduled" ? (
        `Empieza el ${promotion.startsOn}.`
      ) : (
        <>
          {countdown ? (
            <>
              <Zap size={16} aria-hidden /> Termina en{" "}
              <time dateTime={promotion.endsAt}>{clockText(left)}</time> ·{" "}
            </>
          ) : null}
          {promotion.endsText.charAt(0).toUpperCase() + promotion.endsText.slice(1)}
        </>
      )}
    </p>
  )
}

/**
 * La portada (lienzo V18): a la izquierda, qué busca y su talla; a la derecha, los productos con
 * sus colores y tallas a la mano. Es también la página de una promoción, con su nombre y su plazo.
 */
export function CatalogView({
  catalog,
  initial,
  promotion,
}: {
  catalog: Catalog
  initial: Filters
  /** Es la página de una promoción: su cabecera y sus productos, sin filtros. */
  promotion?: PromotionInfo
}) {
  const { store, products } = catalog
  const link = store.link ?? ""
  const [filters, setFilters] = useState(initial)
  const { cart, live, notice, ask, dismiss } = useStorefront(link)

  useEffect(() => {
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setFilters(filtersOf(params))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [])

  const go = (next: Filters, mode: "push" | "replace" = "push") => {
    setFilters(next)
    if (mode === "push") window.scrollTo(0, 0)
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", homeHref(next))
  }

  const categories = store.categories?.length ? store.categories : categoriesOf(products)
  const groups = GROUPS.filter((g) => products.some(g.has))
  const shelf = filterProducts(products, filters)
  const applied = (["q", "category", "group", "size"] as const).filter((key) => filters[key].trim())
  const filtered = applied.length > 0
  const sizes = sizesOf(products)
  const many = products.length > MANY
  // Donde no hay tallas (una pastelería, una librería) no se habla de «modelos».
  const thing = sizes.length ? "modelo" : "producto"
  const same = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) === 0

  const openOrder = () =>
    ask("Tu pedido todavía no se puede abrir en esta página.", "cart", { store: link })
  const chat = (prompt: string | null = null, send = false) =>
    ask("El chat todavía no está disponible en esta página.", "chat", {
      store: link,
      productId: null,
      variantId: null,
      color: null,
      size: filters.size || null,
      prompt,
      send,
    })

  const turn = promotion
    ? promotion.name
    : filtered
      ? shelf.length
        ? `${thing === "modelo" ? "Modelos" : "Productos"} disponibles`
        : "Sin resultados"
      : cart.count
        ? `Agregar otro ${thing}`
        : "¿Qué buscas?"
  const chips = (key: "category" | "group", value: string, label: string) => {
    const on = same(filters[key], value)
    return (
      <FilterLink
        key={`${key}-${value}`}
        className="sh-chip"
        to={{ ...filters, [key]: on ? "" : value }}
        on={on}
        onGo={go}
      >
        {label}
      </FilterLink>
    )
  }

  return (
    <div className="sf-page">
      <ShopFrame
        store={store}
        first="pick"
        turnLevel="h1"
        turn={turn}
        turnAside={
          promotion ? (
            <a className="sh-back" href="/">
              Ver toda la tienda
            </a>
          ) : null
        }
        homeHref="/"
        onGoHome={promotion ? undefined : () => go(NO_FILTERS)}
        onWhatsApp={() => whatsapp(store, link)}
        pick={
          <div className="sh-filter">
            {cart.count > 0 ? (
              <ResumeOrder
                label={
                  live?.orderCode
                    ? `Pedido ${live.orderCode}${live.heldUntilText ? `, separado hasta ${live.heldUntilText}` : ""}`
                    : undefined
                }
                count={cart.count}
                totalText={
                  cart.totalCents === null
                    ? null
                    : `${money(cart.totalCents, store.currency)}${live?.deliveryPending ? " + envío" : ""}`
                }
                onOpen={openOrder}
              />
            ) : null}
            {promotion ? <PromoBanner promotion={promotion} /> : null}
            {many && !promotion ? (
              <search>
                <form
                  className="sh-search"
                  action="/"
                  method="get"
                  onSubmit={(event) => {
                    event.preventDefault()
                    event.currentTarget.querySelector("input")?.blur()
                  }}
                >
                  <button type="submit" aria-label="Buscar">
                    <Search size={18} aria-hidden />
                  </button>
                  <input
                    type="search"
                    name="q"
                    value={filters.q}
                    maxLength={80}
                    placeholder={`Buscar un ${thing}`}
                    aria-label="Buscar en la tienda"
                    autoComplete="off"
                    enterKeyHint="search"
                    onChange={(event) => go({ ...filters, q: event.target.value }, "replace")}
                  />
                </form>
              </search>
            ) : null}
            {many && !promotion && categories.length + groups.length > 1 ? (
              <nav aria-label="Categorías y ofertas">
                <VpSlide
                  label="Categorías y ofertas"
                  kind="chips"
                  active={filters.category || filters.group}
                >
                  {groups.map((g) => chips("group", g.id, g.label))}
                  {categories.map((c) => chips("category", c, c))}
                </VpSlide>
              </nav>
            ) : null}
            {!promotion && (sizes.length > 1 || filtered) ? (
              <div className="sh-line">
                <b>{sizes.length > 1 ? "Mi talla" : null}</b>
                {filtered ? (
                  <FilterLink className="sh-link under" to={NO_FILTERS} onGo={go}>
                    Ver todo
                  </FilterLink>
                ) : null}
              </div>
            ) : null}
            {!promotion && sizes.length > 1 ? (
              <VpSlide label="Mi talla" kind="sizes" active={filters.size}>
                {sizes.map((size) => {
                  const on = same(filters.size, size)
                  return (
                    <FilterLink
                      key={size}
                      className="sh-size"
                      to={{ ...filters, size: on ? "" : size }}
                      on={on}
                      label={on ? `Quitar la talla ${size}` : `Ver lo que hay en talla ${size}`}
                      onGo={go}
                    >
                      {size}
                    </FilterLink>
                  )
                })}
              </VpSlide>
            ) : null}
          </div>
        }
        lead={
          <>
            {!promotion && !filtered ? (
              <>
                {/* La portada de «Tu marca» acompaña solo mientras no hay fotos que mostrar. */}
                {store.cover && !products.some((p) => p.photo) ? (
                  <img className="sh-cover" src={store.cover} alt="" fetchPriority="high" />
                ) : null}
                {/* Con pocos productos, cada oferta relámpago ya se ve con su propio contador. */}
                {many ? <FlashBand products={products} go={go} /> : null}
              </>
            ) : null}
            {shelf.length ? (
              <section
                className={`sh-rack${shelf.length === 1 ? " one" : many ? " many" : ""}`}
                aria-label={thing === "modelo" ? "Modelos" : "Productos"}
              >
                {shelf.map((product, index) => (
                  <ModelCard
                    key={product.id}
                    product={product}
                    currency={store.currency}
                    size={filters.size}
                    badge={cardBadgeOf(product)}
                    eager={index < 4}
                    hrefOf={(choice) => `/${product.slug}${choiceQuery(choice)}`}
                  />
                ))}
              </section>
            ) : (
              <div className="sh-none" role="status">
                <b>
                  {products.length
                    ? filters.q.trim()
                      ? `No encontramos «${filters.q.trim()}».`
                      : "No hay nada con esos filtros."
                    : promotion
                      ? "Los productos de esta promoción no están en la web."
                      : "Pronto habrá productos aquí."}
                </b>
                <span>
                  {products.length
                    ? "Prueba con otra búsqueda u otra talla, o pregúntale a Sofi."
                    : `Pregúntale a Sofi por lo que buscas o escríbele a ${store.name}.`}
                </span>
              </div>
            )}
          </>
        }
        more={
          <ShopAsks
            asks={catalogAsks(catalog)}
            onAsk={(text) => chat(text, true)}
            className="narrow"
          />
        }
        sheets={<Notice text={notice} store={store} onClose={dismiss} />}
      />
    </div>
  )
}
