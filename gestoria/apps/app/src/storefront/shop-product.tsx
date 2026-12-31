import { cn } from "@shared/ui/lib/utils"
import {
  ArrowRight,
  CreditCard,
  Maximize2,
  Play,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Truck,
} from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { money } from "../lib/store"
import {
  benefitsOf,
  type Choice,
  clock,
  mediaFor,
  needsSize,
  photoColorNotice,
  primaryDeliveryTitle,
  promotionFor,
  type Showcase,
  type ShowcaseDelivery,
  shownPrice,
  soldOutOf,
  storeFreeFrom,
  tierFor,
  variantOf,
} from "../lib/storefront"
import { FlashNote } from "./flash"
import { Clip, type FreeNote, spansOf, VpDescription, VpFreeBar, VpSheet } from "./product"
import { PolicyText } from "./returns"
import { useNow } from "./sheets"
import {
  BackLink,
  deliveryPrice,
  Fact,
  focusSizes,
  offText,
  PreviewDock,
  type QuantityLimit,
  ShopAsks,
  ShopFrame,
  type ShopMode,
  ShopOptions,
} from "./shop"
import { VpSlide } from "./slide"

export interface ProductPageProps {
  page: Showcase
  choice: Choice
  onChoose: (choice: Choice) => void
  onEdit?: () => void
  limit?: QuantityLimit
  /** «Agregar al pedido» con la variante y la cantidad elegidas. */
  onWant?: (variantId: string, quantity: number) => void
  /** «Comprar ahora»: lo agrega y sigue con la entrega. */
  onBuy?: (variantId: string, quantity: number) => void
  /** Lo que ya lleva en su pedido. */
  cart?: {
    count: number
    productQuantity?: number
    totalCents: number | null
    free?: FreeNote | null
    /** El total todavía no lleva el envío. */
    deliveryPending?: boolean
  }
  /** Lo acordado o por pagar que vence, con su reloj. */
  deal?: { label: string; expiresAt: string } | null
  /** El pedido ya pagado: la barra lo sigue. */
  order?: { number: string } | null
  onOpenCart?: () => void
  onOpenOrder?: () => void
  /** Escribirle a Sofi; con `ask`, ya con la pregunta hecha. */
  onChat?: (ask?: string) => void
  /** «Avísame cuando vuelva»: Sofi anota el aviso. */
  onRestock?: (prompt: string) => void
  onWhatsApp?: () => void
  adding?: boolean
  /** Las hojas de la vista previa o de la web. */
  sheets?: ReactNode
  homeHref?: string
  /** A dónde lleva «Volver» (la lista de la que vino); sin ella, la portada. */
  backHref?: string
  onGoHome?: () => void
  productHref?: (slugOrId: string) => string
}

/** Lo que se suele preguntar de este producto: lo que otras ya preguntaron y lo de siempre. */
export function productAsks(page: Showcase): string[] {
  const asked = page.product.answers.map((a) => a.question)
  const more = [
    /llega|env[ií]o|entrega/i.test(asked.join(" ")) ? null : "¿Cuándo llega?",
    needsSize(page) ? "¿Qué talla me queda?" : "¿Qué opciones hay?",
  ]
  return [...asked, ...more].filter((q): q is string => Boolean(q)).slice(0, 3)
}

/** Las zonas de reparto con su precio, sin salir del producto. */
function ZonesSheet({
  delivery,
  currency,
  onClose,
}: {
  delivery: ShowcaseDelivery
  currency: string
  onClose: () => void
}) {
  return (
    <VpSheet title={delivery.name} onClose={onClose}>
      <ul className="sh-zones">
        {delivery.zones.map((zone) => (
          <li key={zone.name}>
            <span>
              <b>{zone.name}</b>
              {zone.districts?.length ? <small>{zone.districts.join(", ")}</small> : null}
            </span>
            <b>{zone.priceCents ? money(zone.priceCents, currency) : "Gratis"}</b>
          </li>
        ))}
      </ul>
      {delivery.freeFromCents ? (
        <p className="sh-plain">Gratis desde {money(delivery.freeFromCents, currency)}.</p>
      ) : null}
    </VpSheet>
  )
}

function HeldFor({ label, until }: { label: string; until: string }) {
  const now = useNow()
  return (
    <p className="sh-told">
      {label} · vence en {clock(new Date(until).getTime() - now)}
    </p>
  )
}

function Gallery({
  page,
  choice,
  onZoom,
}: {
  page: Showcase
  choice: Choice
  /** La foto grande se abre con las demás ventanas: dentro del recuadro tomaría su recorte. */
  onZoom: (photo: { src: string; alt: string }) => void
}) {
  const { product } = page
  const [selected, setSelected] = useState(0)
  const { photos, videos } = mediaFor(page, choice.color)
  const items = [
    ...photos.slice(0, 1).map((photo) => ({ photo, video: null })),
    ...videos.slice(0, 1).map((video) => ({ photo: null, video })),
    ...photos.slice(1).map((photo) => ({ photo, video: null })),
  ]
  const current = items[selected] ?? items[0]
  const name = [product.name, choice.color].filter(Boolean).join(" ")
  const photo = current?.photo
  const notice = photoColorNotice(page, photo ?? undefined, choice.color)
  // Una foto apaisada o cuadrada llena el marco; una vertical se ve entera.
  const wide = photo?.width && photo.height ? photo.width >= photo.height : false
  return (
    <div className="sh-picture">
      {current?.video ? (
        <Clip src={current.video.video} poster={current.video.poster} controls />
      ) : photo ? (
        <button
          type="button"
          className="sh-zoom"
          aria-label={`Ampliar la foto de ${name}`}
          onClick={() => onZoom({ src: photo.storefront, alt: name })}
        >
          <img
            key={photo.id}
            className={cn(wide && "wide")}
            src={photo.storefront}
            alt={name}
            fetchPriority="high"
          />
          <Maximize2 aria-hidden />
        </button>
      ) : (
        <span className="none">
          <ShoppingBag className="size-16 opacity-30" aria-hidden />
        </span>
      )}
      {items.length > 1 ? (
        <fieldset className="sh-gallery" aria-label="Fotos">
          {items.map((item, i) => (
            <button
              key={(item.photo ?? item.video)!.id}
              type="button"
              aria-pressed={item === current}
              aria-label={item.video ? "Video" : `Foto ${i + 1}`}
              onClick={() => setSelected(i)}
            >
              <img loading="lazy" src={item.photo?.thumbnail ?? item.video!.poster} alt="" />
              {item.video ? <Play aria-hidden /> : null}
            </button>
          ))}
        </fieldset>
      ) : null}
      {notice ? <span className="sh-seen">{notice}</span> : null}
    </div>
  )
}

/**
 * La ficha (lienzo V18): a la izquierda se elige y se compra; a la derecha, la foto, el precio y
 * todo lo que hace falta para decidir, sin nada plegado. En el celular es una sola columna y
 * comprar queda siempre a la vista, sobre la caja de Sofi.
 */
function ProductSurface({ mode, ...props }: ProductPageProps & { mode: ShopMode }) {
  const { page, choice, onChoose, cart, deal, order, homeHref, productHref, onChat } = props
  const { product, store } = page
  const [quantity, setQuantity] = useState(1)
  const [zones, setZones] = useState<ShowcaseDelivery | null>(null)
  const [large, setLarge] = useState<{ src: string; alt: string } | null>(null)
  const sizes = useRef<HTMLDivElement>(null)

  const m = (cents: number) => money(cents, store.currency)
  const label = (product.columnLabel ?? "talla").toLocaleLowerCase("es")
  const asksSize = needsSize(page)
  const asksColor = product.colors.length > 1
  const units = quantity + (cart?.productQuantity ?? 0)
  const shown = shownPrice(page, choice, units)
  const picked = variantOf(page, choice)
  const full = Boolean(picked?.available && props.limit?.(picked) === 0)
  const ready = Boolean(picked?.available && !full)
  const soldOut = soldOutOf(page, choice)
  const canNotify = Boolean(props.onRestock ?? onChat)
  const tier = tierFor(page, choice, units)
  const promo = promotionFor(page, choice)
  const off = shown ? offText(shown.priceCents, shown.listCents) : null
  const { benefits, rest } = benefitsOf(product.descriptionBlocks)
  const occasions = product.occasions ?? []
  const freeFrom = storeFreeFrom(store)
  const count = cart?.count ?? 0

  const turn = order
    ? `Tu pedido ${order.number}`
    : asksColor && asksSize
      ? `Elige ${product.rowLabel.toLocaleLowerCase("es")} y ${label}`
      : asksSize
        ? `Elige tu ${label}`
        : asksColor
          ? `Elige ${product.rowLabel.toLocaleLowerCase("es") === "color" ? "el color" : product.rowLabel.toLocaleLowerCase("es")}`
          : "¿Cuántas unidades quieres?"

  const main = (
    text: string,
    onClick?: () => void,
    { alt = false, disabled = false }: { alt?: boolean; disabled?: boolean } = {},
  ) => (
    <button
      type="button"
      className={alt ? "sh-alt" : "sh-main"}
      disabled={props.adding || disabled}
      onClick={onClick}
    >
      {props.adding ? "Agregando…" : text}
    </button>
  )
  const buy = order ? (
    main("Sigue tu pedido", props.onOpenOrder)
  ) : full ? (
    main("Ver tu pedido", props.onOpenCart)
  ) : soldOut ? (
    main(
      canNotify ? "Avísame cuando vuelva" : "Agotado por ahora",
      () => (props.onRestock ? props.onRestock(soldOut.prompt) : onChat?.(soldOut.prompt)),
      { alt: true, disabled: !canNotify },
    )
  ) : !ready || !picked || !shown ? (
    asksSize && !choice.size ? (
      main(`Elige tu ${label}`, () => sizes.current && focusSizes(sizes.current))
    ) : (
      main("No disponible por ahora", undefined, { disabled: true })
    )
  ) : (
    <div className="sh-pair">
      <button
        type="button"
        className="sh-alt"
        disabled={props.adding}
        onClick={() => props.onWant?.(picked.id, quantity)}
      >
        {props.adding ? "Agregando…" : "Agregar al pedido"}
      </button>
      <button
        type="button"
        className="sh-main"
        disabled={props.adding}
        onClick={() => (props.onBuy ?? props.onWant)?.(picked.id, quantity)}
      >
        <span>Comprar ahora</span>
        <span className="amount">{m(shown.priceCents * quantity)}</span>
        <ArrowRight aria-hidden />
      </button>
    </div>
  )

  const held =
    deal && count && !order ? <HeldFor label={deal.label} until={deal.expiresAt} /> : null
  const free: FreeNote | null =
    cart?.free !== undefined ? cart.free : freeFrom ? { kind: "from", fromCents: freeFrom } : null
  const asks = productAsks(page)
  const warranty = product.customerWarranty

  return (
    <ShopFrame
      store={store}
      mode={mode}
      turn={turn}
      turnAside={
        homeHref || props.onGoHome ? (
          <BackLink href={props.backHref ?? homeHref} onBack={props.onGoHome} />
        ) : null
      }
      homeHref={homeHref}
      onGoHome={props.onGoHome}
      onWhatsApp={props.onWhatsApp}
      orderCount={order ? 0 : count}
      onOpenOrder={props.onOpenCart}
      bar={buy}
      dock={
        mode === "flow" ? undefined : (
          <PreviewDock onChat={onChat && (() => onChat())} asks={asks} />
        )
      }
      sheets={
        <>
          {zones ? (
            <ZonesSheet delivery={zones} currency={store.currency} onClose={() => setZones(null)} />
          ) : null}
          {large ? (
            <VpSheet title={product.name} onClose={() => setLarge(null)}>
              <img className="sh-large" src={large.src} alt={large.alt} />
            </VpSheet>
          ) : null}
          {props.sheets}
        </>
      }
      pick={
        <div className="sh-config">
          {held}
          <ShopOptions
            page={page}
            choice={choice}
            quantity={quantity}
            onChoose={onChoose}
            onQuantity={setQuantity}
            onEdit={props.onEdit}
            limit={props.limit}
            onChat={onChat && (() => onChat("No sé qué talla elegir."))}
            sizesRef={sizes}
          />
          {tier ? (
            <p className="sh-note">
              {tier.minQuantity} o más: {m(tier.unitCents)} cada uno
            </p>
          ) : null}
          <div className="sh-buy">{buy}</div>
          {count > 0 && free ? <VpFreeBar currency={store.currency} note={free} /> : null}
        </div>
      }
      lead={
        <>
          {/* Al cambiar de color o de producto vuelve a la primera foto. */}
          <Gallery
            key={`${product.id}:${choice.color}`}
            page={page}
            choice={choice}
            onZoom={setLarge}
          />
          <div className="sh-what">
            <h1>{product.name || "Producto sin nombre"}</h1>
            {shown ? (
              <p className="sh-price">
                {off ? <span className="off">{off}</span> : null}
                {m(shown.priceCents)}
                {quantity > 1 ? " c/u" : ""}
                {off ? <s>{m(shown.listCents)}</s> : null}
              </p>
            ) : null}
          </div>
          {shown?.promotion?.flash ? <FlashNote flash={shown.promotion.flash} /> : null}
          {product.stateText ? <p className="sh-hint">{product.stateText}</p> : null}
          {/* Si la tienda escribió cuánto demora, manda eso; si no, el primer día que se elige al pedir. */}
          {store.deliveries[0]?.eta ? (
            <p className="sh-arrive">
              <Truck aria-hidden />
              {primaryDeliveryTitle(store.deliveries[0])}
            </p>
          ) : store.soonest ? (
            <p className="sh-arrive">
              <Truck aria-hidden />
              <span>
                <b>Recíbelo desde {store.soonest.day}</b>
                {store.soonest.place ? ` ${store.soonest.place}` : ""}
              </span>
            </p>
          ) : null}
        </>
      }
      more={
        <>
          <div className="sh-specs">
            {product.tagline ? <p>{product.tagline}</p> : null}
            {rest.length ? <VpDescription blocks={rest} /> : null}
            {benefits.length ? (
              <ul>
                {benefits.map((item, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
                  <li key={i}>{spansOf(item)}</li>
                ))}
              </ul>
            ) : null}
          </div>
          <div className="sh-extra">
            {product.sections.details.map((d) => (
              <span key={d.label}>
                {d.label} · {d.value}
              </span>
            ))}
            {occasions.length ? <span>Ideal para · {occasions.join(", ")}</span> : null}
            {promo && !promo.promotion.flash ? (
              <span className="promo">
                {promo.promotion.name}
                {promo.sizes?.length ? ` en ${label} ${promo.sizes.join(", ")}` : ""} · Hasta el{" "}
                {promo.promotion.until}
              </span>
            ) : null}
          </div>
          <div className="sh-facts">
            {store.deliveries.length ? (
              <Fact icon={<Truck aria-hidden />} title="Entrega">
                {store.deliveries.map((d) => (
                  <span key={d.id} className="block">
                    {d.name}:{" "}
                    {deliveryPrice(d, store.currency).toLocaleLowerCase("es").replace("s/", "S/")}
                    {d.eta ? `, ${d.eta.toLocaleLowerCase("es")}` : ""}
                    {d.freeFromCents ? `; gratis desde ${m(d.freeFromCents)}` : ""}.
                  </span>
                ))}
                {store.deliveries
                  .filter((d) => d.cost === "by_zone" && d.zones.length > 1)
                  .map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      className="sh-link under"
                      onClick={() => setZones(d)}
                    >
                      Ver el precio de mi distrito
                    </button>
                  ))}
              </Fact>
            ) : null}
            {store.payments.length ? (
              <Fact icon={<CreditCard aria-hidden />} title="Formas de pago">
                {store.payments.join(", ")}.
              </Fact>
            ) : null}
            {store.returnHeadline ? (
              <Fact icon={<RotateCcw aria-hidden />} title={store.returnHeadline}>
                {product.returnRule ?? store.returnLine}
              </Fact>
            ) : null}
            {warranty ? (
              <Fact
                icon={<ShieldCheck aria-hidden />}
                title={
                  warranty.on
                    ? `Garantía${warranty.until ? ` de ${warranty.until}` : ""}`
                    : "Se vende sin garantía"
                }
              >
                <PolicyText text={warranty.text} />
              </Fact>
            ) : product.warranty ? (
              <Fact icon={<ShieldCheck aria-hidden />} title={product.warranty} />
            ) : null}
            {product.sections.care.length ? (
              <Fact icon={<Sparkles aria-hidden />} title="Cuidados">
                {product.sections.care.join(". ")}.
              </Fact>
            ) : null}
          </div>
          {product.combina.length ? (
            <section className="sh-also">
              <h2>Combina con</h2>
              <VpSlide label="Combina con" kind="models">
                {product.combina.slice(0, 6).map((other) => {
                  const inner = (
                    <>
                      <span className="sh-photo">
                        {other.photo ? (
                          <img src={other.photo} alt="" loading="lazy" />
                        ) : (
                          <ShoppingBag className="size-10 opacity-30" aria-hidden />
                        )}
                      </span>
                      <b className="sh-name">{other.name}</b>
                      <span className="sh-price">{m(other.priceCents)}</span>
                    </>
                  )
                  return productHref ? (
                    <a key={other.id} href={productHref(other.slug ?? other.id)}>
                      {inner}
                    </a>
                  ) : (
                    <div key={other.id}>{inner}</div>
                  )
                })}
              </VpSlide>
            </section>
          ) : null}
          <ShopAsks asks={asks} onAsk={onChat} className="narrow" />
        </>
      }
    />
  )
}

/** La ficha en la web pública: a toda la ventana, de una o dos columnas según el ancho. */
export function ProductShop(props: ProductPageProps) {
  return <ProductSurface {...props} mode="flow" />
}

export function ProductPhone(props: ProductPageProps) {
  return <ProductSurface {...props} mode="phone" />
}

export function ProductWeb(props: ProductPageProps) {
  return <ProductSurface {...props} mode="web" />
}
