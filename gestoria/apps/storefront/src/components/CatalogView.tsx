import { money } from "@gestoria/app/money"
import { ClockBoxes, clockText, remainingText, useFlashLeft } from "@gestoria/app/storefront/flash"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import {
  type Choice,
  firstChoice,
  mediaFor,
  needsSize,
  type Showcase,
  shownPrice,
  soldOutOf,
  storeBenefits,
  storeFreeFrom,
  variantOf,
} from "@gestoria/app/storefront/lib"
import {
  type FreeNote,
  focusSizes,
  VpCartButton,
  VpFooter,
  VpFreeBar,
  VpHeader,
  VpProductOptions,
  VpSheet,
  VpSofiBubble,
} from "@gestoria/app/storefront/product"
import { ChevronDown, ChevronLeft, ChevronRight, ShoppingBag, X, Zap } from "lucide-react"
import { type MouseEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { limitFor, productQuantity } from "../lib/cart"
import {
  type Catalog,
  type CatalogProduct,
  cardBadgeOf,
  categoriesOf,
  type Filters,
  filterProducts,
  filtersOf,
  GROUPS,
  homeHref,
  NO_FILTERS,
  type PromotionInfo,
  sizesOf,
  storyTagOf,
} from "../lib/catalog"
import { ambiguousVariant, choiceOf, choiceQuery } from "../lib/choice"
import { AddedSheet, Notice, useStorefront, whatsapp } from "./useStorefront"

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
}

/** Un filtro es un enlace: sin JavaScript carga la página filtrada; con él, cambia ahí mismo. */
function FilterLink({
  to,
  on,
  className = "",
  onGo,
  children,
  label,
}: {
  to: Filters
  on: boolean
  className?: string
  onGo: (next: Filters) => void
  children: ReactNode
  label?: string
}) {
  const go = (event: MouseEvent) => {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onGo(to)
  }
  return (
    <a
      href={homeHref(to)}
      className={cn(className, on && "on")}
      aria-current={on ? "true" : undefined}
      aria-label={label}
      onClick={go}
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
    <FilterLink
      to={{ ...NO_FILTERS, group: "sale" }}
      on={false}
      className="sf-flash-band"
      onGo={go}
    >
      <span className="sf-band-text">
        <Zap size={16} aria-hidden />{" "}
        {count === 1 ? "Oferta relámpago" : `${count} ofertas relámpago`} ·{" "}
        {count === 1 ? "termina en" : "la primera termina en"}
      </span>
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
    <section className="sf-flash-band sf-promo" data-state={over ? "ended" : promotion.state}>
      <h1>{promotion.name}</h1>
      {over ? (
        <p>Esta promoción terminó el {promotion.endsOn}. Los precios que ves son los de hoy.</p>
      ) : promotion.state === "scheduled" ? (
        <p>Empieza el {promotion.startsOn}.</p>
      ) : (
        <p>
          {countdown ? (
            <>
              ⚡ Termina en <time dateTime={promotion.endsAt}>{clockText(left)}</time> ·{" "}
            </>
          ) : null}
          {promotion.endsText.charAt(0).toUpperCase() + promotion.endsText.slice(1)}
        </p>
      )}
      <a href="/" className="sf-promo-all">
        Ver toda la tienda
      </a>
    </section>
  )
}

/** El contador propio de cada producto en relámpago, a la hora del servidor. */
function CardClock({
  flash,
}: {
  flash: NonNullable<NonNullable<CatalogProduct["sale"]>["flash"]>
}) {
  const left = useFlashLeft(flash)
  if (left <= 0) return null
  return <ClockBoxes endsAt={flash.endsAt} left={left} />
}

/** El destacado y el catálogo abren las mismas opciones, con la talla que ya se eligió. */
function QuickBuySheet({
  product,
  preferredSize,
  inCart,
  limit,
  onOpenCart,
  adding,
  notice,
  currency,
  onClose,
  onEdit,
  onAdd,
  onChat,
}: {
  product: CatalogProduct
  preferredSize: string
  inCart: number
  limit: ReturnType<typeof limitFor>
  onOpenCart: () => void
  adding: boolean
  notice: string | null
  currency: string
  onClose: () => void
  onEdit: () => void
  onAdd: (page: Showcase, variantId: string, quantity: number) => void
  onChat: (productId: string, prompt?: string) => void
}) {
  const [page, setPage] = useState<Showcase | null>(null)
  const [failed, setFailed] = useState(false)
  const [choice, setChoice] = useState<Choice>({ color: null, size: null })
  const [quantity, setQuantity] = useState(1)
  const sizesRef = useRef<HTMLFieldSetElement>(null)

  useEffect(() => {
    let alive = true
    setPage(null)
    setFailed(false)
    setQuantity(1)
    fetch(`/api/product/${product.id}`)
      .then((r) => (r.ok ? (r.json() as Promise<Showcase>) : null))
      .then((loaded) => {
        if (!alive) return
        if (!loaded) {
          setFailed(true)
          return
        }
        setChoice(
          choiceOf(loaded, new URLSearchParams({ size: preferredSize }), firstChoice(loaded)),
        )
        setPage(loaded)
      })
      .catch(() => {
        if (alive) setFailed(true)
      })
    return () => {
      alive = false
    }
  }, [product.id, preferredSize])

  const picked = page ? variantOf(page, choice) : undefined
  const shown = page ? shownPrice(page, choice, quantity + inCart) : null
  const ready = Boolean(picked?.available)
  const full = picked?.available && limit(picked) === 0
  const photo = page ? mediaFor(page, choice.color).photos[0]?.thumbnail : product.photo?.thumbnail
  const unitCents = shown?.priceCents ?? product.priceCents
  const colLabel = (page?.product.columnLabel ?? "talla").toLowerCase()
  const soldOut = page ? soldOutOf(page, choice) : null
  // Sin tallas nunca se pide talla; con tallas y ninguna elegida, sí.
  const pending = page && needsSize(page) && !choice.size ? `Elige tu ${colLabel}` : null
  const idleLabel = soldOut ? "Pregúntale a Sofi" : (pending ?? "No disponible por ahora")

  return (
    <VpSheet title="Elige las opciones" busy={adding} onClose={onClose}>
      <div className="mini">
        {photo ? (
          <img src={photo} alt="" />
        ) : (
          <span className="mini-ph">
            <ShoppingBag className="size-8 opacity-30" aria-hidden="true" />
          </span>
        )}
        <div>
          <h1>{product.name}</h1>
          <span className="vp-price">
            {money(unitCents, currency)}
            {quantity > 1 ? " c/u" : ""}
          </span>
        </div>
      </div>

      {failed ? (
        <>
          <p className="vp-muted">Abre el detalle del producto para ver todas sus opciones.</p>
          <a className="vp-btn" href={`/${product.slug}`}>
            Ver detalle
          </a>
        </>
      ) : !page ? (
        <p className="vp-muted">Cargando opciones…</p>
      ) : (
        <>
          <fieldset disabled={adding}>
            <VpProductOptions
              page={page}
              choice={choice}
              quantity={quantity}
              onChoose={setChoice}
              onQuantity={setQuantity}
              onEdit={onEdit}
              limit={limit}
              onChat={() => {
                onClose()
                onChat(product.id)
              }}
              sizesRef={sizesRef}
            />
          </fieldset>
          {notice ? (
            <p className="mal" role="alert">
              {notice}
            </p>
          ) : null}
          <div className="pie">
            <button
              type="button"
              disabled={adding}
              className={cn("vp-btn", soldOut ? "line" : !ready && "floja")}
              onClick={() => {
                if (full) {
                  onOpenCart()
                  return
                }
                if (soldOut) {
                  onClose()
                  onChat(
                    product.id,
                    `Busco ${product.name}. ${soldOut.label}. ¿Qué otras opciones hay?`,
                  )
                  return
                }
                if (!picked || !picked.available) {
                  const box = sizesRef.current
                  if (box) focusSizes(box)
                  return
                }
                onAdd(page, picked.id, quantity)
              }}
            >
              {adding
                ? "Agregando…"
                : full
                  ? "Ver carrito"
                  : ready
                    ? `Agregar al carrito · ${money(unitCents * quantity, currency)}`
                    : idleLabel}
            </button>
          </div>
        </>
      )}
    </VpSheet>
  )
}

function ShelfCard({
  product,
  currency,
  selectedSize,
  eager,
  onQuick,
}: {
  product: CatalogProduct
  currency: string
  selectedSize: string
  eager: boolean
  onQuick: () => void
}) {
  const badge = cardBadgeOf(product)
  return (
    <article className="sf-item">
      <a
        className="card2"
        href={`/${product.slug}${choiceQuery({ color: null, size: selectedSize || null })}`}
      >
        <span className="ph">
          {product.photo ? (
            <img
              src={product.photo.storefront}
              alt=""
              width={600}
              height={750}
              loading={eager ? "eager" : "lazy"}
            />
          ) : (
            <ShoppingBag className="size-12 opacity-30" aria-hidden="true" />
          )}
          {badge ? <span className="badge2">{badge}</span> : null}
        </span>
        <b className="card2-name">{product.name}</b>
        <span className="pr">
          {product.from ? (
            <small style={{ fontFamily: "inherit", fontSize: "0.72em", fontWeight: 600 }}>
              Desde{" "}
            </small>
          ) : null}
          {money(product.priceCents, currency)}
          {product.priceCents < product.listCents ? (
            <s>{money(product.listCents, currency)}</s>
          ) : null}
        </span>
        {product.available && product.sale?.flash ? (
          <>
            <CardClock flash={product.sale.flash} />
            <span className="vp-muted">
              {remainingText(product.sale.flash) ?? product.sale.flash.endsText}
            </span>
          </>
        ) : null}
      </a>
      {product.available ? (
        <button
          type="button"
          className="vp-btn line"
          onClick={onQuick}
          aria-label={`Elegir opciones de ${product.name}`}
        >
          Elegir opciones
        </button>
      ) : null}
    </article>
  )
}

/** La portada de la tienda: historia destacada, beneficios, grupos, talla, categorías y estante. */
export function CatalogView({
  catalog,
  initial,
  promotion,
}: {
  catalog: Catalog
  initial: Filters
  /** Es la página de una promoción: su cabecera y sus productos, sin la historia ni los filtros. */
  promotion?: PromotionInfo
}) {
  const { store, products } = catalog
  const link = store.link ?? ""
  const [filters, setFilters] = useState(initial)
  const [storyIndex, setStoryIndex] = useState(0)
  const [quickProduct, setQuickProduct] = useState<CatalogProduct | null>(null)
  const { cart, live, adding, addProduct, added, clearAdded, notice, ask, dismiss } =
    useStorefront(link)

  useEffect(() => {
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setFilters(filtersOf(params))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [])

  useEffect(() => {
    if (added || live?.cartOpen) setQuickProduct(null)
  }, [added, live?.cartOpen])

  const quickBuy = (product: CatalogProduct) => {
    dismiss()
    setQuickProduct(product)
  }

  const go = (next: Filters, mode: "push" | "replace" = "push") => {
    setFilters(next)
    window.scrollTo(0, 0)
    window.history[mode === "push" ? "pushState" : "replaceState"](null, "", homeHref(next))
  }

  const categories = store.categories?.length ? store.categories : categoriesOf(products)
  const sizes = sizesOf(products)
  const groups = GROUPS.filter((g) => products.some(g.has))
  const shelf = filterProducts(products, filters)
  const filtered = Boolean(filters.q.trim() || filters.category || filters.size || filters.group)
  // El destacado no luce un agotado si hay otros que sí se pueden pedir.
  const onSale = products.filter((p) => p.available)
  const storyItems = (onSale.length ? onSale : products).slice(0, 6)
  const hero = storyItems[storyIndex % Math.max(1, storyItems.length)] ?? null
  const ResultTitle = filtered ? "h1" : "h2"
  const benefits = storeBenefits(store, (c) => money(c, store.currency))

  const selectedCategory = (value: string) =>
    filters.category.localeCompare(value, "es", { sensitivity: "base" }) === 0
  const toggle = (key: "category" | "group", value: string): Filters => ({
    ...filters,
    [key]: filters[key].localeCompare(value, "es", { sensitivity: "base" }) === 0 ? "" : value,
  })

  const openCart = () =>
    ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })
  const chat = (productId: string | null = null, prompt: string | null = null) =>
    ask("El chat todavía no está disponible en esta página.", "chat", {
      store: link,
      productId,
      variantId: null,
      color: null,
      size: filters.size || null,
      prompt,
    })

  // Feliz cuando ya agregó algo (como en el prototipo); si no, atenta.
  const sofiMood = cart.count > 0 ? "happy" : "attentive"
  const freeFrom = storeFreeFrom(store)
  const freeNote: FreeNote | null = live
    ? live.free
    : freeFrom
      ? { kind: "from", fromCents: freeFrom }
      : null

  return (
    <div className="sf-page">
      <div className="vv vp flow con-barra" style={brandStyle(store.color)}>
        <div className="tienda">
          <VpHeader
            store={store}
            longSubtitle
            homeHref="/"
            onGoHome={promotion ? undefined : () => go(NO_FILTERS)}
            searchQuery={promotion ? undefined : filters.q}
            onSearch={promotion ? undefined : (q) => go({ ...filters, q }, "replace")}
            sofiContext="Te ayudo a elegir"
            sofiMood={sofiMood}
            onChat={() => chat(null)}
            cartCount={cart.count}
            cartTotalCents={cart.totalCents}
            onOpenCart={openCart}
          />

          <main className="vp-main">
            <div className="vit">
              {promotion ? (
                <PromoBanner promotion={promotion} />
              ) : !filtered ? (
                <FlashBand products={products} go={go} />
              ) : null}

              {live?.heldUntilText && cart.count > 0 ? (
                <VpSofiBubble>
                  {live.customerName
                    ? `${live.customerName}, tu pedido sigue separado`
                    : "Tu pedido sigue separado"}{" "}
                  hasta {live.heldUntilText}.{" "}
                  <button type="button" className="vp-link en" onClick={openCart}>
                    Ver carrito
                  </button>
                </VpSofiBubble>
              ) : null}

              {cart.count > 0 && freeNote ? (
                <VpFreeBar currency={store.currency} note={freeNote} />
              ) : null}

              {hero && !promotion && !filtered ? (
                <section className="stage" aria-label="Destacados">
                  <div className="media">
                    {hero.photo ? (
                      <img
                        key={hero.id}
                        src={hero.photo.storefront}
                        alt={hero.name}
                        fetchPriority="high"
                      />
                    ) : store.cover ? (
                      <img src={store.cover} alt={store.name} />
                    ) : (
                      <ShoppingBag className="size-16 opacity-30" aria-hidden="true" />
                    )}
                    <span className="tag">{storyTagOf(hero)}</span>
                    {storyItems.length > 1 ? (
                      <span className="pasos">
                        <button
                          type="button"
                          aria-label="Producto anterior"
                          onClick={() =>
                            setStoryIndex((storyIndex - 1 + storyItems.length) % storyItems.length)
                          }
                        >
                          <ChevronLeft size={18} aria-hidden />
                        </button>
                        {storyIndex + 1} de {storyItems.length}
                        <button
                          type="button"
                          aria-label="Producto siguiente"
                          onClick={() => setStoryIndex((storyIndex + 1) % storyItems.length)}
                        >
                          <ChevronRight size={18} aria-hidden />
                        </button>
                      </span>
                    ) : null}
                  </div>
                  <div className="info" key={hero.id} aria-live="polite">
                    <span className="ceja">{storyTagOf(hero)}</span>
                    <div className="vp-row">
                      <h1>{hero.name}</h1>
                      <span className="vp-price">
                        {hero.from ? (
                          <small style={{ fontSize: "0.55em", fontWeight: 600 }}>Desde </small>
                        ) : null}
                        {money(hero.priceCents, store.currency)}
                        {hero.priceCents < hero.listCents ? (
                          <s>{money(hero.listCents, store.currency)}</s>
                        ) : null}
                      </span>
                    </div>
                    {hero.stateText || hero.description ? (
                      <p className="vp-muted">{hero.stateText || hero.description}</p>
                    ) : null}
                    <div className="dos">
                      <button
                        type="button"
                        className={cn("vp-btn", !hero.available && "line")}
                        disabled={!hero.available}
                        onClick={() => quickBuy(hero)}
                      >
                        {hero.available ? "Elegir opciones" : "Agotado"}
                      </button>
                      <a className="vp-btn line" href={`/${hero.slug}`}>
                        Ver detalle
                      </a>
                    </div>
                  </div>
                </section>
              ) : store.cover && !promotion && !filtered ? (
                <section className="stage">
                  <div className="media">
                    <img src={store.cover} alt={store.name} />
                  </div>
                  <div className="info">
                    <h1>{store.name}</h1>
                  </div>
                </section>
              ) : null}

              {benefits.length > 0 && !promotion && !filtered ? (
                <section className="benef" aria-label="Ventajas de la tienda">
                  {benefits.map((b) => (
                    <div key={b.title}>
                      <b>{b.title}</b>
                      <span>{b.sub}</span>
                    </div>
                  ))}
                </section>
              ) : null}

              {products.length > 0 ? (
                <>
                  {!promotion ? (
                    <div className="sf-filters">
                      <div className="sf-results">
                        <ResultTitle aria-live="polite">
                          {filtered
                            ? `${shelf.length} ${shelf.length === 1 ? "resultado" : "resultados"}`
                            : "Productos"}
                        </ResultTitle>
                        {sizes.length > 0 ? (
                          <label className="sf-size">
                            <select
                              value={filters.size}
                              aria-label="Filtrar por talla"
                              onChange={(e) => go({ ...filters, size: e.target.value })}
                            >
                              <option value="">Todas las tallas</option>
                              {sizes.map((size) => (
                                <option key={size} value={size}>
                                  Talla {size}
                                </option>
                              ))}
                            </select>
                            <ChevronDown size={16} aria-hidden />
                          </label>
                        ) : null}
                      </div>
                      {categories.length || groups.length ? (
                        <nav className="cats" aria-label="Categorías y ofertas">
                          <FilterLink
                            to={{ ...filters, category: "", group: "" }}
                            on={!filters.category && !filters.group}
                            onGo={go}
                          >
                            Todo
                          </FilterLink>
                          {categories.map((category) => (
                            <FilterLink
                              key={category}
                              to={toggle("category", category)}
                              on={selectedCategory(category)}
                              onGo={go}
                            >
                              {category}
                            </FilterLink>
                          ))}
                          {groups.map((g) => (
                            <FilterLink
                              key={g.id}
                              to={toggle("group", g.id)}
                              on={filters.group === g.id}
                              onGo={go}
                            >
                              {g.label}
                            </FilterLink>
                          ))}
                        </nav>
                      ) : null}
                      {filtered ? (
                        <nav className="sf-applied" aria-label="Filtros aplicados">
                          {(["q", "category", "group", "size"] as const).map((key) => {
                            const value = filters[key].trim()
                            if (!value) return null
                            const text =
                              key === "size"
                                ? `Talla ${value}`
                                : key === "group"
                                  ? (GROUPS.find((g) => g.id === value)?.label ?? value)
                                  : key === "q"
                                    ? `«${value}»`
                                    : value
                            return (
                              <FilterLink
                                key={key}
                                label={`Quitar ${text}`}
                                on={false}
                                to={{ ...filters, [key]: "" }}
                                onGo={go}
                              >
                                {text} <X size={15} aria-hidden />
                              </FilterLink>
                            )
                          })}
                          {Object.values(filters).filter(Boolean).length > 1 ? (
                            <FilterLink to={NO_FILTERS} on={false} onGo={go}>
                              Limpiar filtros
                            </FilterLink>
                          ) : null}
                        </nav>
                      ) : null}
                    </div>
                  ) : null}

                  <section className="cat" aria-label="Productos">
                    {shelf.length > 0 ? (
                      shelf.map((product, index) => (
                        <ShelfCard
                          key={product.id}
                          product={product}
                          onQuick={() => quickBuy(product)}
                          currency={store.currency}
                          selectedSize={filters.size}
                          eager={index < 4}
                        />
                      ))
                    ) : (
                      <div className="nada" role="status">
                        <b>
                          No encontramos{" "}
                          {filters.q.trim() ? `«${filters.q.trim()}»` : "productos con ese filtro"}.
                        </b>
                        <span className="vp-muted">
                          Prueba con otro filtro o pregúntale a Sofi.
                        </span>
                        <button
                          type="button"
                          className="vp-btn line"
                          style={{ width: "auto" }}
                          onClick={() =>
                            chat(
                              null,
                              filters.q.trim()
                                ? `Busco ${filters.q.trim()}${filters.size ? ` en talla ${filters.size}` : ""}. ¿Qué opciones hay?`
                                : null,
                            )
                          }
                        >
                          Pregúntale a Sofi
                        </button>
                      </div>
                    )}
                  </section>
                </>
              ) : (
                <div className="cat">
                  <div className="nada" role="status">
                    {!promotion && !store.cover ? <h1>{store.name}</h1> : null}
                    <b>
                      {promotion
                        ? "Los productos de esta promoción no están en la web."
                        : "Pronto habrá productos aquí."}
                    </b>
                    <span className="vp-muted">
                      Pregúntale a Sofi por lo que buscas o escríbele a {store.name}.
                    </span>
                    <button
                      type="button"
                      className="vp-btn line"
                      style={{ width: "auto" }}
                      onClick={() => chat(null)}
                    >
                      Pregúntale a Sofi
                    </button>
                  </div>
                </div>
              )}
            </div>
          </main>

          <VpFooter store={store} onWhatsApp={() => whatsapp(store, link)} />
        </div>

        <div className="vp-bar">
          {live?.heldUntilText && cart.count > 0 ? (
            <div className="bar-up2">⏱ Te lo separamos hasta {live.heldUntilText}</div>
          ) : null}
          {cart.count > 0 ? (
            <>
              <button
                type="button"
                className="sofi-tap salta"
                aria-label="Pregúntale a Sofi"
                onClick={() => chat(null)}
              >
                <SofiOrb size={46} mood={sofiMood} />
              </button>
              <VpCartButton
                totalCents={cart.totalCents}
                currency={store.currency}
                deliveryPending={live?.deliveryPending}
                onClick={openCart}
              />
            </>
          ) : (
            <button type="button" className="sofi-tap ancho salta" onClick={() => chat(null)}>
              <SofiOrb size={48} />
              <span>
                <b>Pregúntale a Sofi</b>
                <small>Te ayudo a elegir y a hacer tu pedido</small>
              </span>
            </button>
          )}
        </div>

        {quickProduct && !added && !live?.cartOpen ? (
          <QuickBuySheet
            product={quickProduct}
            preferredSize={filters.size}
            onOpenCart={openCart}
            limit={limitFor(live?.orderCode ? undefined : live?.lines)}
            inCart={live?.orderCode ? 0 : productQuantity(live?.lines, quickProduct.id)}
            adding={adding}
            notice={notice}
            onEdit={dismiss}
            currency={store.currency}
            onClose={() => {
              setQuickProduct(null)
              dismiss()
            }}
            onChat={(productId, prompt) => chat(productId, prompt ?? null)}
            onAdd={(page, id, quantity) => {
              if (ambiguousVariant(page, id)) setQuickProduct(null)
              addProduct(page, id, quantity)
            }}
          />
        ) : null}

        <AddedSheet
          added={added}
          currency={store.currency}
          onClose={clearAdded}
          onOpenCart={openCart}
        />

        <Notice text={quickProduct ? null : notice} store={store} onClose={dismiss} />
      </div>
    </div>
  )
}
