import { appointmentWords, type PublicAppointment } from "@gestoria/app/booking"
import { money } from "@gestoria/app/money"
import type { CustomerPolicy, Showcase } from "@gestoria/app/storefront/lib"
import { CustomerReturns } from "@gestoria/app/storefront/returns"
import { ShopFrame, unitsText } from "@gestoria/app/storefront/shop"
import { CalendarDays, Check, House, Package, ReceiptText, Store } from "lucide-react"
import { type ChangeEvent, type ReactNode, useEffect, useRef, useState } from "react"
import { publicZone, together, UNPAID_WORDS } from "../lib/cart"
import { InvoiceSheet } from "./cart/CartSheets"
import { ItemRow } from "./cart/OrderSteps"
import { openWhatsApp } from "./useStorefront"

export interface PublicOrderInvoice {
  offered: boolean
  receiptPdf?: boolean
  creditNotePdf?: boolean
  voided?: boolean
  processing?: "invoice" | "receipt" | null
  number?: string | null
  requested?: {
    taxId: string
    legalName: string
    taxAddress: string
    email: string
    issued: boolean
    hasPdf?: boolean
  } | null
  saved?: {
    taxId: string
    legalName: string
    taxAddress: string
    email: string
  } | null
}

export interface PublicOrderProof {
  id: string
  status: "confirmed" | "not_arrived" | "in_review"
  amountCents: number
  at: string
  looksLess: boolean
}

export interface ManualMethodInfo {
  id: string
  name: string
  kind: string
  phone: string | null
  /** El alias de la billetera, si cobra con uno (puede no traerlo una API de antes). */
  alias?: string | null
  holder: string | null
  cci: string | null
  accountNumber: string | null
  details: string
}

export interface PublicOrderSummary {
  shop: {
    name: string
    currency: string
    color: string | null
    issuesInvoices?: boolean
    link: string
    hasLogo?: boolean
    categories?: string[]
    contact: { id: string; label: string; href: string }[]
    deliveries?: Showcase["store"]["deliveries"]
    payments: string[]
    hasOnDelivery?: boolean
  }
  code: string
  state: string
  /** «service»: la venta de una cita, sin entrega; si no, un pedido. */
  kind?: string
  appointment?: PublicAppointment | null
  name: string
  lines: {
    name: string
    variant: string
    quantity: number
    unitCents: number
    slug?: string | null
    color?: string | null
  }[]
  subtotalCents?: number
  discountCents?: number
  totalCents: number
  deliveryCents: number
  /** En el pedido de un cambio: el monto fijo por cambio de la tienda. */
  exchangeFeeCents?: number
  /** En el pedido de un cambio: lo que ella devuelve, que se descuenta del total. */
  returnCreditCents?: number
  /** El saldo a favor que usó. */
  creditCents?: number
  /** Cambios y devoluciones, completa y con su envío; nulo si la tienda todavía no eligió. */
  returns?: CustomerPolicy | null
  delivery: {
    name: string
    type?: string
    zone: string | null
    /** Por agencia: cuál y a qué ciudad. */
    place?: string | null
    on: string | null
    slot?: string | null
  }
  paymentName?: string | null
  paymentCollection?: string
  heldUntil: string | null
  /** Lo que lleva y ya no alcanza: no se puede pagar o, si ya se pagó, falta cambiarlo o devolverlo. */
  soldOut?: string[]
  heldUntilText: string | null
  paid: boolean
  confirmedCents?: number
  pendingCents?: number
  dueCents: number
  payNowCents: number
  canPayOnline: boolean
  invoice?: PublicOrderInvoice
  proofs?: PublicOrderProof[]
  manualMethods?: ManualMethodInfo[]
}

function formatDay(on: string | null): string | null {
  if (!on) return null
  const parsed = new Date(`${on}T12:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return on
  const word = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(parsed)
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** El CCI del Perú son 20 números; otro código interbancario se nombra así, sin país. */
function codeLabel(code: string): string {
  return /^\d{20}$/.test(code) ? "CCI" : "Código interbancario"
}

function phoneDisplay(phone: string | null): string | null {
  if (!phone) return null
  const m = /^\+51(9\d{2})(\d{3})(\d{3})$/.exec(phone)
  return m ? `${m[1]} ${m[2]} ${m[3]}` : phone
}

/** A dónde pagar y el botón para subir el comprobante, en la misma página del pedido. */
function ManualPay({
  token,
  methods,
  initialMethodId,
  amountCents,
  isAdvance,
  currency,
  again,
  paidAlready = false,
  onUploaded,
}: {
  token: string
  methods: ManualMethodInfo[]
  initialMethodId: string | null
  amountCents: number
  isAdvance: boolean
  currency: string
  /** El anterior no llegó: se sube otro. */
  again: boolean
  /** Ya pagó y lo suyo se vendió: solo sube su comprobante, sin decirle a dónde pagar. */
  paidAlready?: boolean
  onUploaded: (proofs: PublicOrderProof[], looksLess: boolean) => void
}) {
  const [selectedId, setSelectedId] = useState(
    () => methods.find((m) => m.id === initialMethodId)?.id ?? methods[0]?.id ?? "",
  )
  const [copied, setCopied] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const chosen = methods.find((m) => m.id === selectedId) ?? methods[0]

  if (!chosen) return null
  const isBank = chosen.kind === "transfer"
  const copyTarget = isBank
    ? chosen.cci || chosen.accountNumber || ""
    : (chosen.phone?.replace(/^\+51/, "") ?? chosen.alias ?? "")

  const handleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ""
    if (!file) return
    setUploading(true)
    setError(null)
    try {
      const formData = new FormData()
      formData.set("proof", file)
      formData.set("methodId", chosen.id)
      const res = await fetch(`/api/order/${token}/proofs`, {
        method: "POST",
        body: formData,
      })
      const data = (await res.json().catch(() => null)) as {
        proofs?: PublicOrderProof[]
        error?: { message?: string }
      } | null
      if (!res.ok) {
        setError(data?.error?.message ?? "No pudimos subir tu captura. Inténtalo de nuevo.")
        setUploading(false)
        return
      }
      const nextProofs = data?.proofs ?? []
      const last = nextProofs.at(-1)
      onUploaded(nextProofs, Boolean(last?.looksLess))
    } catch {
      setError("No pudimos subir tu captura. Revisa tu conexión e inténtalo de nuevo.")
    }
    setUploading(false)
  }

  return (
    <div className="sh-form" aria-busy={uploading || undefined}>
      {paidAlready && methods.length > 1 ? <p>¿Por dónde pagaste?</p> : null}
      {methods.length > 1 ? (
        <fieldset
          className="sh-pay-ways"
          aria-label={paidAlready ? "Por dónde pagaste" : "Forma de pago"}
        >
          {methods.map((item) => {
            const on = item.id === chosen.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                disabled={uploading}
                className="sh-chip"
                data-on={on || undefined}
                onClick={() => {
                  setSelectedId(item.id)
                  setCopied(false)
                  setError(null)
                }}
              >
                {item.name}
              </button>
            )
          })}
        </fieldset>
      ) : null}

      {paidAlready ? null : (
        <div className="sh-total">
          <span>
            {isAdvance ? "Adelanto" : "Monto exacto"}
            {methods.length > 1 ? "" : ` por ${chosen.name}`}
          </span>
          <b>{money(amountCents, currency)}</b>
        </div>
      )}

      {paidAlready ? null : chosen.accountNumber || chosen.cci || chosen.phone || chosen.alias ? (
        <p>
          <b>
            {isBank
              ? [
                  chosen.accountNumber ? `Cuenta ${chosen.accountNumber}` : null,
                  chosen.cci ? `${codeLabel(chosen.cci)} ${chosen.cci}` : null,
                ]
                  .filter(Boolean)
                  .join(" · ")
              : [phoneDisplay(chosen.phone), chosen.alias ? `Alias ${chosen.alias}` : null]
                  .filter(Boolean)
                  .join(" · ")}
          </b>
          {chosen.holder ? (
            <>
              <br />
              <span className="sh-plain">A nombre de {chosen.holder}</span>
            </>
          ) : null}
        </p>
      ) : chosen.details ? (
        <p className="sh-plain">{chosen.details}</p>
      ) : null}

      {copyTarget && !paidAlready ? (
        <button
          type="button"
          className="sh-alt"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(copyTarget)
              setCopied(true)
              setError(null)
            } catch {
              setCopied(false)
              setError("No pudimos copiar. Selecciona el número de arriba para copiarlo.")
            }
          }}
        >
          {copied
            ? "Copiado ✓"
            : isBank
              ? chosen.cci
                ? `Copiar ${codeLabel(chosen.cci)}`
                : "Copiar la cuenta"
              : chosen.phone
                ? "Copiar el número"
                : "Copiar el alias"}
        </button>
      ) : null}

      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp,application/pdf"
        hidden
        onChange={handleFile}
      />

      {error ? (
        <p className="mal" role="alert">
          {error}
        </p>
      ) : null}

      <button
        type="button"
        className="sh-main"
        disabled={uploading}
        onClick={() => fileInput.current?.click()}
      >
        {uploading
          ? "Subiendo comprobante…"
          : again
            ? "Subir otro comprobante"
            : "Subir comprobante"}
      </button>
    </div>
  )
}

export function OrderPageView({
  token,
  summary,
  message,
  gatewayActive,
}: {
  token: string
  summary: PublicOrderSummary
  message: string
  /** Si Culqi o Izipay están abiertos confirmando el pago en esta misma página. */
  gatewayActive: boolean
}) {
  const storeObj: Showcase["store"] = {
    name: summary.shop.name,
    color: summary.shop.color,
    currency: summary.shop.currency,
    issuesInvoices: summary.shop.issuesInvoices,
    categories: summary.shop.categories ?? [],
    link: summary.shop.link,
    logo: summary.shop.hasLogo ? "/brand/logo" : null,
    cover: null,
    contact: summary.shop.contact,
    deliveries: summary.shop.deliveries ?? [],
    payments: summary.shop.payments,
    hasOnDelivery: summary.shop.hasOnDelivery,
    payNow: [],
  }

  const [invoiceState, setInvoiceState] = useState<PublicOrderInvoice>(
    summary.invoice ?? { offered: Boolean(summary.shop.issuesInvoices) },
  )
  const [proofs, setProofs] = useState<PublicOrderProof[]>(summary.proofs ?? [])
  const [invoiceSheetOpen, setInvoiceSheetOpen] = useState(false)
  const [invoiceSaving, setInvoiceSaving] = useState(false)
  const [invoiceError, setInvoiceError] = useState<string | null>(null)
  const [manualOpenId, setManualOpenId] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [lessWarning, setLessWarning] = useState(false)
  const [startingPay, setStartingPay] = useState(false)
  // Desde el pedido, WhatsApp abre con su número de pedido ya escrito (sin el carrito).
  const orderWhatsApp = () =>
    void openWhatsApp(storeObj, `Hola, es sobre mi pedido ${summary.code}.`, { withCart: false })

  // Desde la confirmación llega el medio elegido: se muestra si sigue activo.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const manual = params.get("manual")
    if (manual) {
      if (summary.manualMethods?.some((m) => m.id === manual)) setManualOpenId(manual)
      params.delete("manual")
      const q = params.toString()
      window.history.replaceState(
        null,
        "",
        q ? `${window.location.pathname}?${q}` : window.location.pathname,
      )
    }
  }, [summary.manualMethods])

  const m = (cents: number) => money(cents, summary.shop.currency)
  const discount = summary.discountCents ?? 0
  const confirmedCents = summary.confirmedCents ?? (summary.paid ? summary.totalCents : 0)
  const pendingCents = summary.pendingCents ?? 0
  const expired = Boolean(
    summary.heldUntil && summary.state === "to_pay" && Date.parse(summary.heldUntil) <= Date.now(),
  )
  const soldOut = summary.soldOut?.length ? summary.soldOut.join(" y ") : null
  const dayText = formatDay(summary.delivery.on)
  const appointment = summary.kind === "service" ? (summary.appointment ?? null) : null
  const isAdvance = summary.payNowCents < summary.totalCents
  const manualMethods = summary.manualMethods ?? []
  const lastProof = proofs.at(-1)
  const showLessWarning = lessWarning || Boolean(lastProof?.looksLess)
  const inReview =
    summary.state === "to_confirm" || pendingCents > 0 || lastProof?.status === "in_review"
  const proofRejected =
    !summary.paid && !inReview && summary.state === "to_pay" && lastProof?.status === "not_arrived"
  const isConfirmedOrder =
    summary.paid ||
    (summary.state !== "to_pay" && summary.state !== "to_confirm" && summary.state !== "cancelled")
  const isConfirmingGateway = gatewayActive || startingPay
  /** Ya no se puede pagar: lo pagó otra persona o venció el plazo. */
  const payEnded =
    summary.state === "to_pay" && !inReview && !isConfirmingGateway && Boolean(soldOut || expired)

  // Diferir un tick para que el `<form method="post">` siga conectado al despachar el envío nativo.
  const handlePaySubmit = () => {
    setTimeout(() => setStartingPay(true), 0)
  }

  const status = isConfirmingGateway
    ? "Confirmando tu pago"
    : summary.state === "cancelled"
      ? "Anulado"
      : inReview
        ? "En revisión"
        : isConfirmedOrder
          ? confirmedCents > 0 && summary.dueCents > 0
            ? "Adelanto pagado"
            : summary.paid
              ? "Pagado"
              : "Confirmado"
          : soldOut
            ? "Ya se vendió"
            : expired
              ? appointment
                ? "La reserva venció"
                : "Plazo vencido"
              : "Por pagar"

  const pickup = summary.delivery.type === "OnSitePickup"
  const later = appointment
    ? appointment.place === "local"
      ? "En el local"
      : "Al atenderte"
    : pickup
      ? "Al recoger"
      : "Al recibir"
  const place = summary.delivery.place ?? publicZone(summary.delivery.zone)
  // A dónde ir a recogerlo, como lo escribió la tienda.
  const spot = pickup
    ? summary.shop.deliveries?.find(
        (d) => d.type === summary.delivery.type && d.name === summary.delivery.name,
      )?.details
    : null

  // ---- La factura o la boleta, como una línea más de su pedido -----------------------------
  const canEditInvoice =
    invoiceState.offered &&
    !payEnded &&
    summary.state !== "cancelled" &&
    !invoiceState.requested?.issued &&
    !invoiceState.receiptPdf &&
    !invoiceState.processing
  const openInvoice = () => {
    setInvoiceError(null)
    setInvoiceSheetOpen(true)
  }
  const sendInvoice = async (init: RequestInit) => {
    setInvoiceSaving(true)
    const res = await fetch(`/api/order/${token}/invoice`, init)
    const body = (await res.json().catch(() => null)) as { invoice?: PublicOrderInvoice } | null
    if (res.ok && body?.invoice) setInvoiceState(body.invoice)
    setInvoiceSaving(false)
  }
  const creditNoteLink = invoiceState.creditNotePdf ? (
    <a className="sh-link" href={`/api/order/${token}/invoice/pdf?kind=credit-note`}>
      Ver mi nota de crédito
    </a>
  ) : null
  const paper = (title: string, detail: string | null, actions: ReactNode) => (
    <div className="sh-item sh-rule">
      <span className="sh-ico">
        <ReceiptText aria-hidden />
      </span>
      <div>
        <b>{title}</b>
        {detail ? <small>{detail}</small> : null}
      </div>
      <div className="sh-end">{actions}</div>
    </div>
  )
  const requested = invoiceState.requested
  const invoiceRow =
    summary.state === "cancelled" || isConfirmingGateway
      ? null
      : invoiceState.processing
        ? paper(
            invoiceState.processing === "invoice" ? "Factura" : "Boleta",
            "Estamos emitiéndola. Podrás descargarla aquí.",
            null,
          )
        : invoiceState.receiptPdf
          ? paper(
              invoiceState.voided ? "Boleta sin efecto" : "Tu boleta",
              invoiceState.number ?? null,
              <>
                <a className="sh-link" href={`/api/order/${token}/invoice/pdf`}>
                  Ver mi boleta
                </a>
                {creditNoteLink}
              </>,
            )
          : invoiceState.offered && requested
            ? paper(
                invoiceState.voided ? "Factura sin efecto" : "Tu factura",
                `${requested.legalName} · RUC ${requested.taxId}${
                  isConfirmedOrder
                    ? requested.issued
                      ? " · emitida"
                      : " · te la envían por WhatsApp o correo"
                    : ""
                }`,
                <>
                  {requested.hasPdf ? (
                    <a className="sh-link" href={`/api/order/${token}/invoice/pdf`}>
                      Ver mi factura
                    </a>
                  ) : null}
                  {creditNoteLink}
                  {canEditInvoice ? (
                    <button type="button" className="sh-link" onClick={openInvoice}>
                      Cambiar
                    </button>
                  ) : null}
                  {canEditInvoice && !isConfirmedOrder ? (
                    <button
                      type="button"
                      className="sh-link"
                      disabled={invoiceSaving}
                      onClick={() => void sendInvoice({ method: "DELETE" })}
                    >
                      Prefiero boleta
                    </button>
                  ) : null}
                </>,
              )
            : canEditInvoice && !isConfirmedOrder
              ? paper(
                  "Boleta",
                  "¿Necesitas factura?",
                  invoiceState.saved ? (
                    <>
                      <button
                        type="button"
                        className="sh-link"
                        disabled={invoiceSaving}
                        onClick={() =>
                          void sendInvoice({
                            method: "PUT",
                            headers: { "content-type": "application/json" },
                            body: "{}",
                          })
                        }
                      >
                        Usar RUC {invoiceState.saved.taxId}
                      </button>
                      <button type="button" className="sh-link" onClick={openInvoice}>
                        Otro RUC
                      </button>
                    </>
                  ) : (
                    <button type="button" className="sh-link" onClick={openInvoice}>
                      Pedir factura
                    </button>
                  ),
                )
              : null

  // ---- Su pedido ---------------------------------------------------------------------------
  const transitStep = pickup
    ? "Listo para recoger"
    : summary.delivery.type === "ParcelService"
      ? "En la agencia"
      : "En camino"
  const steps = ["Confirmado", "Preparando", transitStep, "Entregado"]
  const stepNow = summary.state === "delivered" ? 3 : summary.state === "on_the_way" ? 2 : 1
  const sum = (label: string, cents: number, less = false) => (
    <div className={less ? "sh-sum sh-rule ok" : "sh-sum sh-rule"}>
      <span>{label}</span>
      <b>
        {less ? "−" : ""}
        {m(cents)}
      </b>
    </div>
  )
  const when = [dayText, summary.delivery.slot ? `de ${together(summary.delivery.slot)}` : null]
    .filter(Boolean)
    .join(", ")
  const appointmentRow = appointment ? (
    <div className="sh-item sh-rule">
      <span className="sh-ico">
        <CalendarDays aria-hidden />
      </span>
      <div>
        {(() => {
          const words = appointmentWords(appointment)
          return (
            <>
              <b>{appointment.cancelled ? "Cita anulada" : words.when}</b>
              {appointment.cancelled ? <small>{words.when}</small> : null}
              {words.who ? <small>{words.who}</small> : null}
              {words.where ? <small>{words.where}</small> : null}
              {!appointment.cancelled ? <small>{words.terms}</small> : null}
            </>
          )
        })()}
      </div>
    </div>
  ) : null
  const receipt = (
    <section
      className="sh-order named"
      aria-label={`${appointment ? "Cita" : "Pedido"} ${summary.code}`}
    >
      <div className="sh-receipt">
        <div className="sh-order-top">
          <h2>
            {appointment ? "Cita" : "Pedido"} {summary.code}
          </h2>
          <b className={payEnded ? "warn" : undefined}>{status}</b>
        </div>
        {isConfirmedOrder && !soldOut && !isConfirmingGateway && !appointment ? (
          <ol className="sh-steps" aria-label="Cómo va tu pedido">
            {steps.map((name, index) => {
              const done = index <= stepNow
              return (
                <li
                  key={name}
                  className={done ? "done" : undefined}
                  aria-current={index === stepNow ? "step" : undefined}
                >
                  <span>{done ? <Check aria-hidden /> : null}</span>
                  {name}
                </li>
              )
            })}
          </ol>
        ) : null}
        {summary.lines.map((line, i) => (
          <ItemRow
            // biome-ignore lint/suspicious/noArrayIndexKey: líneas fijas del pedido
            key={i}
            big={i === 0}
            photo={
              line.slug
                ? `/photo/${line.slug}${line.color ? `?color=${encodeURIComponent(line.color)}` : ""}`
                : null
            }
            name={line.name}
            detail={
              appointment
                ? ""
                : [line.variant, line.quantity > 1 ? unitsText(line.quantity) : null]
                    .filter(Boolean)
                    .join(" · ")
            }
            price={m(line.unitCents * line.quantity)}
          />
        ))}
        {appointmentRow}
        {appointment ? null : (
          <div className="sh-item sh-rule">
            <span className="sh-ico">
              {pickup ? (
                <Store aria-hidden />
              ) : summary.delivery.type === "ParcelService" ? (
                <Package aria-hidden />
              ) : (
                <House aria-hidden />
              )}
            </span>
            <div>
              <b>{summary.delivery.name || "Entrega"}</b>
              {summary.name || place ? (
                <small>{[summary.name, place].filter(Boolean).join(" · ")}</small>
              ) : null}
              {spot ? <small>{spot}</small> : null}
              {when && !soldOut && summary.state !== "cancelled" ? (
                <small className="ok">{when}</small>
              ) : null}
            </div>
            <div className="sh-end">
              <b>{summary.deliveryCents ? m(summary.deliveryCents) : "Gratis"}</b>
            </div>
          </div>
        )}
        {invoiceRow}
        {discount > 0 ? sum("Oferta de Sofi", discount, true) : null}
        {summary.exchangeFeeCents ? sum("Cargo por cambio", summary.exchangeFeeCents) : null}
        {summary.returnCreditCents
          ? sum("Lo que devuelves", summary.returnCreditCents, true)
          : null}
        {summary.creditCents ? sum("Tu saldo a favor", summary.creditCents, true) : null}
        <div className="sh-total">
          <span>Total</span>
          <b>{m(summary.totalCents)}</b>
        </div>
        {isAdvance && summary.state === "to_pay" && !inReview ? (
          <>
            {sum("Adelanto ahora", summary.payNowCents)}
            {sum(later, summary.totalCents - summary.payNowCents)}
          </>
        ) : null}
      </div>
      {/* Cambios y devoluciones va con lo que pidió, completa y a la vista; una cita no se devuelve. */}
      {summary.returns && !appointment ? (
        <div className="sh-policy">
          <CustomerReturns
            policy={summary.returns}
            open
            returnsHref="/returns"
            warrantyHref="/warranty"
          />
        </div>
      ) : null}
    </section>
  )

  // ---- Lo que toca hacer -------------------------------------------------------------------
  const awaitingPayment =
    !isConfirmingGateway &&
    !inReview &&
    !proofRejected &&
    !isConfirmedOrder &&
    summary.state === "to_pay"
  const payable = !expired && !soldOut && (awaitingPayment || proofRejected)
  const manual = payable ? manualMethods[0] : null
  const online = payable && summary.canPayOnline
  const preferProof = manual && (proofRejected || !online || summary.paymentCollection === "proof")
  const showManual = manual && (preferProof || manualOpenId !== null)
  const uploaded = (nextProofs: PublicOrderProof[], looksLess: boolean) => {
    setProofs(nextProofs)
    setLessWarning(looksLess)
    setManualOpenId(null)
    window.scrollTo(0, 0)
    heading.current?.focus({ preventScroll: true })
  }
  const actions = () => {
    const onlineButton = online ? (
      <form method="post" className="sf-online" onSubmit={handlePaySubmit}>
        <button type="submit" className={showManual ? "sh-alt" : "sh-main"}>
          Pagar en línea{showManual ? "" : ` · ${m(summary.payNowCents)}`}
        </button>
      </form>
    ) : null
    const proof = !manual ? null : showManual ? (
      <ManualPay
        key={manualOpenId ?? ""}
        token={token}
        methods={manualMethods}
        initialMethodId={manualOpenId}
        amountCents={summary.payNowCents}
        isAdvance={isAdvance}
        currency={summary.shop.currency}
        again={proofRejected}
        onUploaded={uploaded}
      />
    ) : (
      <button type="button" className="sh-alt" onClick={() => setManualOpenId(manual.id)}>
        {manualMethods.length === 1 ? `Pagar con ${manual.name}` : "Subir comprobante"}
      </button>
    )
    if (!manual && !online)
      return expired ? (
        <a className="sh-alt" href="/">
          Ver productos
        </a>
      ) : (
        <p className="sh-plain">
          El pago por esta página no está disponible. Consulta con la tienda.
        </p>
      )
    return showManual ? (
      <>
        {proof}
        {onlineButton}
      </>
    ) : (
      <>
        {onlineButton}
        {proof}
      </>
    )
  }
  const told = message ? (
    <p className="sh-told warn" role="alert">
      {message}
    </p>
  ) : null

  const now: { turn: string; pick: ReactNode } = isConfirmingGateway
    ? {
        turn: "Confirmando tu pago",
        pick: (
          <>
            <p role="status">Unos segundos. No pagues otra vez.</p>
            {told}
          </>
        ),
      }
    : summary.state === "cancelled"
      ? {
          turn: appointment ? "Cita anulada" : "Pedido anulado",
          pick: (
            <>
              <p>
                {appointment
                  ? "Esta cita ya no está activa. Puedes agendar otra."
                  : "Este pedido ya no está activo. Puedes armar uno nuevo."}
              </p>
              <a className="sh-main" href="/">
                {appointment ? "Agendar otra cita" : "Ver productos"}
              </a>
            </>
          ),
        }
      : inReview
        ? {
            turn: "Recibimos tu comprobante",
            pick: (
              <>
                <p>
                  {isAdvance ? `Adelanto de ${m(pendingCents || summary.payNowCents)}. ` : ""}
                  {summary.shop.name} lo está revisando.{" "}
                  {appointment ? "Tu hora sigue reservada y aquí" : "Aquí"} verás la respuesta.
                </p>
                {showLessWarning ? (
                  <p className="sh-told warn" role="status">
                    El monto del comprobante parece menor a{" "}
                    {m(lastProof?.amountCents ?? summary.payNowCents)}. Puede que lo hayamos leído
                    mal: una persona de la tienda lo revisa igual.
                  </p>
                ) : null}
              </>
            ),
          }
        : soldOut && !isConfirmedOrder
          ? {
              turn: "Ya se vendió",
              pick: (
                <>
                  <p>Ya no alcanza el stock: {soldOut}. No pagues este pedido.</p>
                  {manualOpenId === null ? (
                    <a className="sh-main" href="/">
                      Ver otras opciones
                    </a>
                  ) : null}
                  {!manualMethods[0] ? null : manualOpenId === null ? (
                    <button
                      type="button"
                      className="sh-alt"
                      onClick={() => setManualOpenId(manualMethods[0]?.id ?? null)}
                    >
                      Ya pagué, subir comprobante
                    </button>
                  ) : (
                    <>
                      <p className="sh-plain">
                        Sube tu comprobante: la tienda lo cambia por otra opción o te devuelve tu
                        dinero.
                      </p>
                      <ManualPay
                        token={token}
                        methods={manualMethods}
                        initialMethodId={manualOpenId}
                        amountCents={summary.payNowCents}
                        isAdvance={isAdvance}
                        currency={summary.shop.currency}
                        again={proofRejected}
                        paidAlready
                        onUploaded={uploaded}
                      />
                      <a className="sh-alt" href="/">
                        Ver otras opciones
                      </a>
                    </>
                  )}
                </>
              ),
            }
          : proofRejected
            ? {
                turn: "No pudimos confirmar tu pago",
                pick: (
                  <>
                    <p>La tienda indicó que el pago no llegó a su cuenta.</p>
                    {told}
                    {actions()}
                  </>
                ),
              }
            : isConfirmedOrder
              ? {
                  turn: soldOut
                    ? "Recibimos tu pago"
                    : `¡Gracias${summary.name ? `, ${summary.name}` : ""}!`,
                  pick: (
                    <>
                      <p>
                        {summary.paid
                          ? `Pagaste ${m(summary.totalCents)}${summary.paymentName ? ` con ${summary.paymentName}` : ""}.`
                          : confirmedCents > 0
                            ? `Adelanto de ${m(confirmedCents)} confirmado. ${later} pagas ${m(summary.dueCents)}.`
                            : `${later} pagas ${m(summary.dueCents)}.`}
                      </p>
                      {soldOut ? (
                        <p>
                          Ya no alcanza el stock: {soldOut}. {summary.shop.name} lo cambia por otra
                          opción o te devuelve tu dinero.
                        </p>
                      ) : null}
                      <p className="sh-plain">
                        {appointment
                          ? "Guarda esta página para ver tu cita."
                          : "Guarda esta página para seguir tu pedido."}
                      </p>
                    </>
                  ),
                }
              : {
                  turn: expired
                    ? appointment
                      ? "La reserva venció"
                      : "Venció el plazo para pagar"
                    : summary.name
                      ? `${summary.name}, revisa y paga`
                      : "Revisa y paga",
                  pick: (
                    <>
                      {summary.heldUntilText && !expired ? (
                        <p>
                          {appointment ? "Te reservamos la hora hasta" : "Puedes pagarlo hasta"}{" "}
                          {summary.heldUntilText}
                        </p>
                      ) : null}
                      {appointment || expired ? null : <p className="sh-plain">{UNPAID_WORDS}</p>}
                      {told}
                      {actions()}
                    </>
                  ),
                }

  return (
    <>
      <ShopFrame
        store={storeObj}
        first="pick"
        turn={now.turn}
        turnLevel="h1"
        turnRef={heading}
        homeHref="/"
        onWhatsApp={orderWhatsApp}
        pick={<div className="sh-form">{now.pick}</div>}
        lead={receipt}
        sheets={
          <>
            {invoiceSheetOpen ? (
              <InvoiceSheet
                lookupUrl={`/api/order/${token}/invoice`}
                initial={null}
                maskedHint={invoiceState.requested ?? invoiceState.saved ?? null}
                saving={invoiceSaving}
                serverError={invoiceError}
                onClose={() => setInvoiceSheetOpen(false)}
                onSave={async (draft) => {
                  setInvoiceSaving(true)
                  setInvoiceError(null)
                  try {
                    const res = await fetch(`/api/order/${token}/invoice`, {
                      method: "PUT",
                      headers: { "content-type": "application/json" },
                      body: JSON.stringify({
                        taxId: draft.taxId || undefined,
                        legalName: draft.legalName || undefined,
                        taxAddress: draft.taxAddress || undefined,
                        email: draft.email || undefined,
                      }),
                    })
                    const body = (await res.json().catch(() => null)) as {
                      invoice?: PublicOrderInvoice
                      error?: { message?: string }
                    } | null
                    if (!res.ok || !body?.invoice) {
                      setInvoiceError(body?.error?.message ?? "Revisa los datos de tu factura.")
                    } else {
                      setInvoiceState(body.invoice)
                      setInvoiceSheetOpen(false)
                    }
                  } catch {
                    setInvoiceError("No pudimos guardar tu factura. Inténtalo en un momento.")
                  }
                  setInvoiceSaving(false)
                }}
              />
            ) : null}
          </>
        }
      />
      {/* Formulario oculto de respaldo para que Culqi/Izipay puedan reenviar «Pagar ahora» si hace falta */}
      <form method="post" hidden />
    </>
  )
}
