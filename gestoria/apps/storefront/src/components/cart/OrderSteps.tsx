import { money } from "@gestoria/app/money"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { upper } from "@gestoria/app/storefront/shop"
import {
  ArrowRight,
  Banknote,
  ChevronRight,
  CreditCard,
  House,
  type LucideIcon,
  Package,
  ReceiptText,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  Truck,
  UserRound,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import {
  type CartDelivery,
  type CartOptions,
  type DeliveryOption,
  daysOf,
  type PaymentOption,
  together,
} from "../../lib/cart"

/**
 * Los pasos de la compra (lienzo V18): qué se ve en cada uno. Aquí no hay reglas de dinero: los
 * precios llegan del servidor y quien guarda la entrega o crea el pedido es `CartCheckout`.
 */
export type Step = "shipping" | "address" | "contact" | "pay"

/** «Yape, Plin o Transferencia BCP». */
export const orWords = (names: string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} o ${names.at(-1)}`

const isPickup = (m: DeliveryOption) => m.type === "OnSitePickup"
const isParcel = (m: DeliveryOption) => m.type === "ParcelService"

/** Lo que cuesta cada forma de recibirlo con este pedido, sin saber todavía a dónde va. */
export function methodPrice(m: DeliveryOption, subtotal: number | null, currency: string): string {
  if (m.cost === "by_zone") {
    const prices = m.zones.map((z) => z.cents ?? z.priceCents)
    if (!prices.length) return ""
    const from = Math.min(...prices)
    if (from === Math.max(...prices)) return from ? money(from, currency) : "Gratis"
    return from ? `Desde ${money(from, currency)}` : "Según tu distrito"
  }
  if (m.priceCents === null) return ""
  const free = m.freeFromCents !== null && subtotal !== null && subtotal >= m.freeFromCents
  return m.priceCents === 0 || free ? "Gratis" : money(m.priceCents, currency)
}

/** «Mañana, domingo 20» o «Lunes 21»; en una lista angosta, «Mañana, dom 20». */
export function dayOption(day: { date: string; label: string }, short = false): string {
  const at = new Date(`${day.date}T12:00:00Z`)
  if (Number.isNaN(at.getTime())) return day.label
  const tomorrow = day.label === "Mañana"
  const word = new Intl.DateTimeFormat("es-PE", {
    weekday: tomorrow && short ? "short" : "long",
    timeZone: "UTC",
  })
    .format(at)
    .replace(".", "")
  return tomorrow
    ? `Mañana, ${word} ${at.getUTCDate()}`
    : `${upper(word)} ${at.getUTCDate()}`
}

/** Cuándo llega, solo con lo que se eligió o lo que escribió la tienda. */
export function arrivalWords(
  method: DeliveryOption,
  form: Pick<CartDelivery, "deliverOn" | "slot">,
  options: Pick<CartOptions, "days" | "slots"> | null,
): string | null {
  if (isParcel(method)) return method.eta ? upper(method.eta) : null
  const day = daysOf(method, options).find((d) => d.date === form.deliverOn)
  if (!day) return method.eta ? upper(method.eta) : null
  const slot = options?.slots?.find((s) => s.start === form.slot?.start && s.end === form.slot?.end)
  const when = dayOption(day).replace(/^./, (c) => c.toLocaleLowerCase("es"))
  return `${isPickup(method) ? "Recógelo" : "Llega"} ${day.label === "Mañana" ? when : `el ${when}`}${
    slot ? `, de ${together(slot.label)}` : ""
  }`
}

export function MethodIcon({ method, choice }: { method?: DeliveryOption; choice?: boolean }) {
  const Icon =
    method && isPickup(method)
      ? Store
      : method && isParcel(method)
        ? Package
        : choice
          ? Truck
          : House
  return (
    <span className="sh-ico">
      <Icon aria-hidden />
    </span>
  )
}

/** Una opción que al tocarla sigue al paso que viene. */
export function Choice({
  icon,
  title,
  detail,
  price,
  on,
  disabled,
  onClick,
}: {
  icon: ReactNode
  title: string
  detail?: string | null
  price?: string
  on?: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      className="sh-choice"
      data-on={on || undefined}
      aria-current={on || undefined}
      disabled={disabled}
      onClick={onClick}
    >
      {icon}
      <span>
        <b>{title}</b>
        {detail ? <small>{detail}</small> : null}
      </span>
      {price ? <b>{price}</b> : null}
      <ChevronRight aria-hidden />
    </button>
  )
}

export const ContactIcon = () => (
  <span className="sh-ico">
    <UserRound aria-hidden />
  </span>
)

/** El botón que sigue, con su flecha. */
export function Next({
  disabled,
  form,
  children,
}: {
  disabled?: boolean
  /** El formulario que envía, si el botón está fuera de él. */
  form?: string
  children: ReactNode
}) {
  return (
    <button type="submit" form={form} className="sh-main" disabled={disabled}>
      {children}
      <ArrowRight aria-hidden />
    </button>
  )
}

/** Una línea del pedido: lo que se compra, con su foto. */
export function ItemRow({
  photo,
  name,
  detail,
  children,
  label,
  price,
  big,
  action,
}: {
  photo: string | null | undefined
  name: string
  detail: string
  children?: ReactNode
  /** «Subtotal» o «Total», cuando esta línea ya es toda la cuenta. */
  label?: string | null
  price: string | null
  big?: boolean
  action?: ReactNode
}) {
  const [failed, setFailed] = useState<string | null>(null)
  return (
    <div className={big ? "sh-item one" : "sh-item"}>
      {photo && photo !== failed ? (
        <img src={photo} alt="" onError={() => setFailed(photo)} />
      ) : (
        <span className="sh-ico">
          <ShoppingBag aria-hidden />
        </span>
      )}
      <div>
        <b>{name}</b>
        {detail ? <small>{upper(detail)}</small> : null}
        {children}
      </div>
      <div className="sh-end">
        {label ? <small>{label}</small> : null}
        {price ? <b>{price}</b> : null}
        {action}
      </div>
    </div>
  )
}

/** Los cambios y la garantía de la tienda, a la vista antes de pagar. */
export function Sure({ store }: { store: Showcase["store"] }) {
  const fault = store.returns?.lines.find((l) => l.key === "fault" && l.on)
  if (!store.returnHeadline && !fault) return null
  return (
    <div className="sh-sure">
      {store.returnHeadline ? (
        <span>
          <RotateCcw aria-hidden />
          {store.returns ? (
            <a href="/returns">{store.returnHeadline}</a>
          ) : (
            <span>{store.returnHeadline}</span>
          )}
        </span>
      ) : null}
      {fault ? (
        <span>
          <ShieldCheck aria-hidden />
          <a href="/warranty">Garantía{fault.until ? ` de ${fault.until}` : ""}</a>
        </span>
      ) : null}
    </div>
  )
}

interface PayGroup {
  key: PaymentOption["collection"]
  icon: LucideIcon
  title: string
  hint: string | null
  methods: PaymentOption[]
}

const payName = (m: PaymentOption) => (m.kind === "pos" ? "Tarjeta con POS" : m.name)

/** Las formas de pago de la tienda, juntas por cómo se pagan. */
function payGroups(
  methods: PaymentOption[],
  { pickup, advance }: { pickup: boolean; advance: string | null },
): PayGroup[] {
  const later = pickup ? "al recoger" : "al recibir"
  const all: PayGroup[] = []
  for (const key of ["link", "proof", "on_delivery"] as const) {
    const own = methods.filter((m) => m.collection === key)
    if (!own.length) continue
    const names = orWords(own.map(payName))
    const one = own.length === 1
    if (key === "link")
      all.push({
        key,
        icon: CreditCard,
        title: one ? names : "Pagar en línea",
        hint: one ? "Continúas al pago al confirmar" : names,
        methods: own,
      })
    else if (key === "proof")
      all.push({ key, icon: ReceiptText, title: names, hint: "Subes el comprobante", methods: own })
    else
      all.push({
        key,
        icon: Banknote,
        title: one ? names : `Pagar ${later}`,
        hint: advance
          ? `Adelantas ${advance}`
          : one
            ? names.toLowerCase().includes(later)
              ? null
              : `Pagas ${later}`
            : names,
        methods: own,
      })
  }
  return all
}

/**
 * «¿Cómo quieres pagar?». Elegir no crea el pedido: el último botón confirma el total que acaba de
 * cotizar la tienda.
 */
export function PayChoices({
  methods,
  chosen,
  pickup,
  totalCents,
  advanceCents,
  currency,
  busy,
  children,
  onChoose,
}: {
  methods: PaymentOption[]
  chosen: PaymentOption | null
  pickup: boolean
  totalCents: number
  advanceCents: number | null
  currency: string
  busy: boolean
  /** Lo que pide el medio elegido, dentro de su opción. */
  children?: ReactNode
  onChoose: (method: PaymentOption) => void
}) {
  const m = (cents: number) => money(cents, currency)
  const groups = payGroups(methods, { pickup, advance: advanceCents ? m(advanceCents) : null })
  // Mientras confirma no se cambia, pero nada se deshabilita: se perdería dónde está el teclado.
  const choose = (method: PaymentOption) => {
    if (!busy) onChoose(method)
  }
  return (
    <fieldset className="sh-form" aria-busy={busy || undefined}>
      <legend className="sr-only">Forma de pago</legend>
      {groups.map(({ key, icon: Icon, title, hint, methods: own }) => {
        const on = own.some((p) => p.id === chosen?.id)
        return (
          <div key={key} className="sh-pay" data-on={on || undefined}>
            <label>
              <Icon aria-hidden />
              <span>
                {title}
                {hint ? <small>{hint}</small> : null}
              </span>
              <input
                type="radio"
                name="payment"
                value={key}
                checked={on}
                onChange={() => choose(own[0]!)}
              />
            </label>
            {on ? (
              <div className="sh-pay-in empty:hidden">
                {own.length > 1 ? (
                  <div className="sh-pay-ways">
                    {own.map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="sh-chip"
                        data-on={p.id === chosen?.id || undefined}
                        aria-pressed={p.id === chosen?.id}
                        onClick={() => choose(p)}
                      >
                        {payName(p)}
                      </button>
                    ))}
                  </div>
                ) : null}
                {key === "on_delivery" && advanceCents ? (
                  <p className="sh-plain">
                    Pagas {m(advanceCents)} ahora y {m(totalCents - advanceCents)}{" "}
                    {pickup ? "al recoger" : "al recibir"}.
                  </p>
                ) : null}
                {children}
              </div>
            ) : null}
          </div>
        )
      })}
    </fieldset>
  )
}
