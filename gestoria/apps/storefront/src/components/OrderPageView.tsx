import { money } from "@gestoria/app/money"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import type { CustomerPolicy, Showcase } from "@gestoria/app/storefront/lib"
import { VpFooter, VpHeader, VpSheet, VpSofiBubble } from "@gestoria/app/storefront/product"
import { CustomerReturns } from "@gestoria/app/storefront/returns"
import { ShoppingBag } from "lucide-react"
import { type ChangeEvent, useEffect, useRef, useState } from "react"
import { request } from "../lib/events"
import { InvoiceSheet } from "./cart/CartSheets"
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
    on: string | null
    slot?: string | null
  }
  paymentName?: string | null
  paymentCollection?: string
  heldUntil: string | null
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

function OrderPhoto({ line }: { line: PublicOrderSummary["lines"][number] }) {
  const [failed, setFailed] = useState(false)
  if (!line.slug || failed) {
    return (
      <span className="vp-it-ph">
        <ShoppingBag className="size-6 opacity-30" aria-hidden="true" />
      </span>
    )
  }
  const query = line.color ? `?color=${encodeURIComponent(line.color)}` : ""
  return <img src={`/photo/${line.slug}${query}`} alt="" onError={() => setFailed(true)} />
}

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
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

/** Hoja para subir captura o constancia (`Yape o Plin` / `Transferencia`, `vitrina.src.html` líneas 624-625). */
function ManualProofSheet({
  token,
  methods,
  initialMethodId,
  amountCents,
  isAdvance,
  currency,
  onUploaded,
  onClose,
}: {
  token: string
  methods: ManualMethodInfo[]
  initialMethodId: string | null
  amountCents: number
  isAdvance: boolean
  currency: string
  onUploaded: (proofs: PublicOrderProof[], looksLess: boolean) => void
  onClose: () => void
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
    <VpSheet
      title={methods.length > 1 ? "Pagar y subir comprobante" : chosen.name}
      onClose={onClose}
      busy={uploading}
    >
      {methods.length > 1 ? (
        <fieldset className="chips2" aria-label="Forma de pago">
          {methods.map((item) => {
            const on = item.id === chosen.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={on}
                disabled={uploading}
                className={cn(on && "on")}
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

      <div className="nuevo">
        <span className="vp-muted">{isAdvance ? "Adelanto" : "Monto exacto"}</span>
        <br />
        <b className="disp">{money(amountCents, currency)}</b>
      </div>

      {chosen.accountNumber || chosen.cci || chosen.phone || chosen.alias ? (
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
              <span className="vp-muted">A nombre de {chosen.holder}</span>
            </>
          ) : null}
        </p>
      ) : chosen.details ? (
        <p className="vp-muted">{chosen.details}</p>
      ) : null}

      {copyTarget ? (
        <button
          type="button"
          className="vp-btn line"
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
        className="vp-btn"
        disabled={uploading}
        onClick={() => fileInput.current?.click()}
      >
        {uploading ? "Subiendo comprobante…" : "Subir comprobante"}
      </button>
    </VpSheet>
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
  const [lessWarning, setLessWarning] = useState(false)
  const [startingPay, setStartingPay] = useState(false)
  // Desde el pedido, WhatsApp abre con su número de pedido ya escrito (sin el carrito).
  const orderWhatsApp = () =>
    void openWhatsApp(storeObj, `Hola, es sobre mi pedido ${summary.code}.`, { withCart: false })

  // Desde la confirmación, se abre una vez el medio elegido si sigue activo.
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
  const subtotal =
    summary.subtotalCents ?? summary.lines.reduce((s, l) => s + l.unitCents * l.quantity, 0)
  const discount = summary.discountCents ?? 0
  const confirmedCents = summary.confirmedCents ?? (summary.paid ? summary.totalCents : 0)
  const pendingCents = summary.pendingCents ?? 0
  const expired = Boolean(
    summary.heldUntil && summary.state === "to_pay" && Date.parse(summary.heldUntil) <= Date.now(),
  )
  const dayText = formatDay(summary.delivery.on)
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

  const openSofi = () => {
    request("chat", {
      store: summary.shop.link,
      productId: null,
      variantId: null,
      color: null,
      size: null,
    })
  }

  // Diferir un tick para que el `<form method="post">` siga conectado al despachar el envío nativo.
  const handlePaySubmit = () => {
    setTimeout(() => setStartingPay(true), 0)
  }

  const headerSubtitle = isConfirmingGateway
    ? "Confirmando tu pago"
    : summary.state === "cancelled"
      ? `Pedido ${summary.code} · anulado`
      : inReview
        ? `Pedido ${summary.code} · en revisión`
        : isConfirmedOrder
          ? confirmedCents > 0 && summary.dueCents > 0
            ? `Pedido ${summary.code} · adelanto pagado`
            : summary.paid
              ? `Pedido ${summary.code} · pagado`
              : `Pedido ${summary.code} · confirmado`
          : `Pedido ${summary.code} · por pagar`

  const RING_TIERS = new Set(["cerca", "media", "lejos", "muy lejos"])
  const publicZone =
    summary.delivery.zone && !RING_TIERS.has(summary.delivery.zone.trim().toLowerCase())
      ? summary.delivery.zone
      : null
  const shippingLabel = publicZone ? `Envío a ${publicZone}` : summary.delivery.name || "Envío"

  const summaryRows = (
    <>
      <div className="vp-row">
        <span>Productos</span>
        <span>{m(subtotal)}</span>
      </div>
      {discount > 0 ? (
        <div className="vp-row oferta">
          <span>Oferta de Sofi</span>
          <span>−{m(discount)}</span>
        </div>
      ) : null}
      <div className="vp-row">
        <span>{shippingLabel}</span>
        <span>{summary.deliveryCents ? m(summary.deliveryCents) : "Gratis"}</span>
      </div>
      {summary.exchangeFeeCents ? (
        <div className="vp-row">
          <span>Cargo por cambio</span>
          <span>{m(summary.exchangeFeeCents)}</span>
        </div>
      ) : null}
      {summary.returnCreditCents ? (
        <div className="vp-row">
          <span>Lo que devuelves</span>
          <span>−{m(summary.returnCreditCents)}</span>
        </div>
      ) : null}
      {summary.creditCents ? (
        <div className="vp-row">
          <span>Tu saldo a favor</span>
          <span>−{m(summary.creditCents)}</span>
        </div>
      ) : null}
    </>
  )

  // Cambios y devoluciones va con lo que pidió, completa (tablero 06, 3).
  const returnsBox = summary.returns ? (
    <details className="vp-box sf-returns">
      <summary>Cambios, devoluciones y garantía</summary>
      <CustomerReturns
        policy={summary.returns}
        open
        returnsHref="/returns"
        warrantyHref="/warranty"
      />
    </details>
  ) : null

  const itemsBox = (
    <section className="vp-box" aria-label="Productos">
      <div className="cab">
        <h2>
          {summary.lines.length === 1 ? "Tu pedido" : `Tus ${summary.lines.length} productos`}
        </h2>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        {summary.lines.map((line, i) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: líneas fijas del pedido
          <div key={i} className="vp-it">
            <OrderPhoto line={line} />
            <div>
              <b>{line.name}</b>
              <p className="vp-muted">
                {[line.variant, line.quantity === 1 ? "1 unidad" : `${line.quantity} unidades`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <span className="der">
              <b>{m(line.unitCents * line.quantity)}</b>
            </span>
          </div>
        ))}
      </div>
      <div className="vp-sum">
        {summaryRows}
        <div className="vp-row t">
          <span>Total</span>
          <b className="disp">{m(summary.totalCents)}</b>
        </div>
      </div>
    </section>
  )

  const orderItemsBox = (
    <>
      {itemsBox}
      {returnsBox}
    </>
  )

  const deliveryBox = (
    <section className="vp-box" aria-label="Entrega">
      <h2>Entrega</h2>
      <p>
        <b>
          {[dayText, summary.delivery.slot ? `de ${summary.delivery.slot}` : null]
            .filter(Boolean)
            .join(", ") || summary.delivery.name}
        </b>
        <br />
        <span className="vp-muted">
          {[summary.name, publicZone ?? summary.delivery.name].filter(Boolean).join(" · ")}
        </span>
      </p>
    </section>
  )

  const canEditInvoice =
    invoiceState.offered &&
    summary.state !== "cancelled" &&
    !invoiceState.requested?.issued &&
    !invoiceState.receiptPdf &&
    !invoiceState.processing

  const creditNoteLink = invoiceState.creditNotePdf ? (
    <a className="vp-link" href={`/api/order/${token}/invoice/pdf?kind=credit-note`}>
      Ver mi nota de crédito (PDF)
    </a>
  ) : null

  const invoiceBox = invoiceState.processing ? (
    <section className="vp-box" role="status">
      <div className="cab">
        <h2>{invoiceState.processing === "invoice" ? "Factura" : "Boleta"}</h2>
      </div>
      <p>Estamos emitiendo tu comprobante. Podrás descargarlo aquí.</p>
    </section>
  ) : invoiceState.receiptPdf ? (
    <section className="vp-box">
      <div className="cab">
        <h2>{invoiceState.voided ? "Boleta sin efecto" : "Tu boleta"}</h2>
      </div>
      <p className="flex justify-between gap-2 vp-muted">
        <span>{invoiceState.number}</span>
        <span>{m(summary.totalCents)}</span>
      </p>
      <a className="vp-btn line" href={`/api/order/${token}/invoice/pdf`}>
        Ver mi boleta (PDF)
      </a>
      {creditNoteLink}
    </section>
  ) : invoiceState.offered ? (
    invoiceState.requested ? (
      <section className="vp-box">
        <div className="cab">
          <h2>{invoiceState.voided ? "Factura sin efecto" : "Tu factura"}</h2>
          {canEditInvoice ? (
            <button
              type="button"
              className="edit"
              onClick={() => {
                setInvoiceError(null)
                setInvoiceSheetOpen(true)
              }}
            >
              Cambiar
            </button>
          ) : null}
        </div>
        <p>
          <b>{invoiceState.requested.legalName}</b>
          <br />
          <span className="vp-muted">
            RUC {invoiceState.requested.taxId}
            {isConfirmedOrder
              ? invoiceState.requested.issued
                ? " · emitida"
                : " · te la envían por WhatsApp o correo"
              : ""}
          </span>
        </p>
        {invoiceState.requested.hasPdf ? (
          <a className="vp-btn line" href={`/api/order/${token}/invoice/pdf`}>
            Ver mi factura (PDF)
          </a>
        ) : null}
        {creditNoteLink}
        {canEditInvoice && !isConfirmedOrder ? (
          <button
            type="button"
            className="vp-link"
            style={{ justifyContent: "flex-start" }}
            disabled={invoiceSaving}
            onClick={async () => {
              setInvoiceSaving(true)
              const res = await fetch(`/api/order/${token}/invoice`, { method: "DELETE" })
              const body = (await res.json().catch(() => null)) as {
                invoice?: PublicOrderInvoice
              } | null
              if (res.ok && body?.invoice) setInvoiceState(body.invoice)
              setInvoiceSaving(false)
            }}
          >
            Prefiero boleta
          </button>
        ) : null}
      </section>
    ) : !isConfirmedOrder && summary.state !== "cancelled" ? (
      <section className="vp-box">
        <div className="cab">
          <div>
            <h2>¿Necesitas factura?</h2>
            <p className="vp-muted">Si no, recibes boleta.</p>
          </div>
          {invoiceState.saved ? (
            <div style={{ display: "flex", gap: 8 }}>
              <button
                type="button"
                className="edit"
                disabled={invoiceSaving}
                onClick={async () => {
                  setInvoiceSaving(true)
                  const res = await fetch(`/api/order/${token}/invoice`, {
                    method: "PUT",
                    headers: { "content-type": "application/json" },
                    body: "{}",
                  })
                  const body = (await res.json().catch(() => null)) as {
                    invoice?: PublicOrderInvoice
                  } | null
                  if (res.ok && body?.invoice) setInvoiceState(body.invoice)
                  setInvoiceSaving(false)
                }}
              >
                Usar RUC {invoiceState.saved.taxId}
              </button>
              <button
                type="button"
                className="edit"
                onClick={() => {
                  setInvoiceError(null)
                  setInvoiceSheetOpen(true)
                }}
              >
                Otro RUC
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="edit"
              onClick={() => {
                setInvoiceError(null)
                setInvoiceSheetOpen(true)
              }}
            >
              Pedir factura
            </button>
          )}
        </div>
      </section>
    ) : null
  ) : null

  // El estado del pago se muestra con el importe. La entrega avanza por separado.
  const transitStepLabel =
    summary.delivery.type === "OnSitePickup"
      ? "Listo para recoger"
      : summary.delivery.type === "ParcelService"
        ? "En la agencia"
        : "En camino"

  const trackingSteps = ["Confirmado", "Preparando", transitStepLabel, "Entregado"]
  const currentStepIndex =
    summary.state === "delivered" ? 3 : summary.state === "on_the_way" ? 2 : 1

  const awaitingPayment =
    !isConfirmingGateway &&
    !inReview &&
    !proofRejected &&
    !isConfirmedOrder &&
    summary.state === "to_pay"

  const payable = !expired && (awaitingPayment || proofRejected)
  const manual = payable ? manualMethods[0] : null
  const online = payable && summary.canPayOnline
  const showPayBar = awaitingPayment && (expired || Boolean(manual) || online)
  const preferProof = manual && (proofRejected || !online || summary.paymentCollection === "proof")
  const actions = (bar: boolean) => {
    const onlineButton = online ? (
      <form method="post" className="sf-online" onSubmit={handlePaySubmit}>
        <button type="submit" className={cn("vp-btn", Boolean(preferProof) && "line")}>
          Pagar en línea{!bar && !preferProof ? ` · ${m(summary.payNowCents)}` : ""}
        </button>
      </form>
    ) : null
    const proofButton = manual ? (
      <button
        type="button"
        className={cn("vp-btn", !preferProof && "line")}
        onClick={() => setManualOpenId(manual.id)}
      >
        {proofRejected
          ? "Subir otro comprobante"
          : manualMethods.length === 1 || summary.paymentCollection === "proof"
            ? `Pagar con ${manual.name}`
            : "Subir comprobante"}
      </button>
    ) : null
    if (!manual && !online)
      return expired ? (
        <a className="vp-btn line" href="/">
          Volver a la tienda
        </a>
      ) : (
        <p className="vp-muted">
          El pago por esta página no está disponible. Consulta con la tienda.
        </p>
      )
    return preferProof ? (
      <>
        {proofButton}
        {onlineButton}
      </>
    ) : (
      <>
        {onlineButton}
        {proofButton}
      </>
    )
  }

  return (
    <div
      className={cn("vv vp flow", showPayBar && "con-barra")}
      style={brandStyle(summary.shop.color)}
    >
      <div className="tienda">
        <VpHeader
          store={storeObj}
          subtitle={headerSubtitle}
          homeHref="/"
          checkout
          sofiContext={showPayBar ? "¿Dudas antes de pagar?" : "Pregúntame"}
          sofiMood={isConfirmedOrder ? "happy" : "attentive"}
          onChat={openSofi}
        />

        <main className={cn("vp-main co", showPayBar && "pagando")}>
          {isConfirmingGateway ? (
            <>
              <div className="vp-col">
                <div className="estado wait">
                  <div className="spin" />
                  <h1>Confirmando tu pago</h1>
                  <p>Unos segundos. No pagues otra vez.</p>
                </div>
                {message ? (
                  <p className="aviso warn" role="alert">
                    {message}
                  </p>
                ) : null}
              </div>
              <div className="vp-col">{orderItemsBox}</div>
            </>
          ) : summary.state === "cancelled" ? (
            <>
              <div className="vp-col">
                <div className="estado wait">
                  <h1>Pedido anulado</h1>
                  <p>Este pedido ya no está activo. Puedes armar uno nuevo en la tienda.</p>
                </div>
                <VpSofiBubble>Si quieres volver a pedir, te ayudo a elegir.</VpSofiBubble>
              </div>
              <div className="vp-col">
                <section className="vp-box">
                  <a className="vp-btn" href="/">
                    Ver productos
                  </a>
                  <button type="button" className="vp-btn line" onClick={openSofi}>
                    Pregúntale a Sofi
                  </button>
                </section>
                {orderItemsBox}
              </div>
            </>
          ) : inReview ? (
            <>
              <div className="vp-col">
                <div className="estado wait">
                  <h1>Recibimos tu comprobante</h1>
                  <p>
                    {isAdvance ? `Adelanto de ${m(pendingCents || summary.payNowCents)}. ` : ""}
                    El pago está pendiente de confirmación.
                  </p>
                </div>
                {showLessWarning ? (
                  <div className="cambio" role="status">
                    El monto del comprobante parece menor a{" "}
                    {m(lastProof?.amountCents ?? summary.payNowCents)}. Puede que hayamos leído mal:
                    una persona de la tienda la revisa igual, o puedes escribirle a Sofi.
                  </div>
                ) : null}
                <VpSofiBubble>
                  Tu pedido sigue separado. Aquí verás la respuesta de {summary.shop.name}.
                </VpSofiBubble>
              </div>
              <div className="vp-col">
                {invoiceBox}
                {orderItemsBox}
                {deliveryBox}
                <button type="button" className="vp-btn line" onClick={openSofi}>
                  Pregúntale a Sofi
                </button>
              </div>
            </>
          ) : proofRejected ? (
            <>
              <div className="vp-col">
                <div className="estado wait">
                  <h1>No pudimos confirmar tu pago</h1>
                  <p>La tienda indicó que el pago no llegó a su cuenta.</p>
                </div>
                {message ? (
                  <p className="aviso warn" role="alert">
                    {message}
                  </p>
                ) : null}
              </div>
              <div className="vp-col">
                <section className="vp-box">
                  {actions(false)}
                  <button type="button" className="vp-link" onClick={openSofi}>
                    Pregúntale a Sofi
                  </button>
                </section>
                {orderItemsBox}
              </div>
            </>
          ) : isConfirmedOrder ? (
            <>
              <div className="vp-col">
                <div className="estado">
                  <h1>¡Gracias{summary.name ? `, ${summary.name}` : ""}!</h1>
                  <p>
                    {summary.paid
                      ? `Pagaste ${m(summary.totalCents)}${summary.paymentName ? ` con ${summary.paymentName}` : ""}.`
                      : confirmedCents > 0
                        ? `Adelanto de ${m(confirmedCents)} confirmado. ${summary.delivery.type === "OnSitePickup" ? "Al recoger" : "Al recibir"} pagas ${m(summary.dueCents)}.`
                        : `${summary.delivery.type === "OnSitePickup" ? "Al recoger" : "Al recibir"} pagas ${m(summary.dueCents)}.`}
                  </p>
                </div>

                <VpSofiBubble mood="happy">Guarda esta página para seguir tu pedido.</VpSofiBubble>

                <section className="vp-box" aria-label="Cómo va tu pedido">
                  <h2>Sigue tu pedido</h2>
                  <ol className="m-0 list-none p-0">
                    {trackingSteps.map((step, idx) => (
                      <li
                        key={step}
                        aria-current={idx === currentStepIndex ? "step" : undefined}
                        className={cn(
                          "paso",
                          (idx < currentStepIndex || summary.state === "delivered") && "done",
                          idx === currentStepIndex && summary.state !== "delivered" && "now",
                        )}
                      >
                        <i aria-hidden="true" />
                        {step}
                      </li>
                    ))}
                  </ol>
                </section>
              </div>

              <div className="vp-col">
                {invoiceBox}
                {deliveryBox}
                {orderItemsBox}
                <button type="button" className="vp-btn line" onClick={openSofi}>
                  Pregúntale a Sofi
                </button>
              </div>
            </>
          ) : (
            /* Estado `to_pay`: pedido por pagar (llegó por el enlace de Sofi o desde el carrito) */
            <>
              <div className="vp-col">
                <a className="volver" href="/">
                  ‹ Seguir comprando
                </a>
                <div className="pad saludo">
                  <h1>{summary.name ? `${summary.name}, revisa y paga` : "Revisa y paga"}</h1>
                </div>
                {summary.heldUntilText ? (
                  <p className="reloj">
                    ⏱{" "}
                    {expired
                      ? "El separado venció"
                      : `Te lo separamos hasta ${summary.heldUntilText}`}
                  </p>
                ) : null}
                {message ? (
                  <p className="aviso warn" role="alert">
                    {message}
                  </p>
                ) : null}
                {orderItemsBox}
                {deliveryBox}
                {invoiceBox}
              </div>

              <div className="vp-col">
                <section className={cn("vp-box", showPayBar && "solo")}>
                  <div className="solo resumen-pago">
                    <h2>Total a pagar</h2>
                    {summaryRows}
                    <div className="vp-row grande">
                      <span>Total</span>
                      <b className="disp">{m(summary.totalCents)}</b>
                    </div>
                    {isAdvance ? (
                      <>
                        <div className="vp-row">
                          <span>Adelanto ahora</span>
                          <b>{m(summary.payNowCents)}</b>
                        </div>
                        <div className="vp-row vp-muted">
                          <span>
                            {summary.delivery.type === "OnSitePickup" ? "Al recoger" : "Al recibir"}
                          </span>
                          <span>{m(summary.totalCents - summary.payNowCents)}</span>
                        </div>
                      </>
                    ) : null}
                  </div>

                  <div className={cn("vp-col", showPayBar && "solo")}>
                    {actions(false)}
                    <button type="button" className="vp-link" onClick={openSofi}>
                      Pregúntale a Sofi
                    </button>
                  </div>
                </section>
              </div>
            </>
          )}
        </main>

        <VpFooter
          store={storeObj}
          policyLinks
          onWhatsApp={storeObj.contact.some((c) => c.id === "whatsapp") ? orderWhatsApp : undefined}
        />
      </div>

      {showPayBar ? (
        <section className="vp-bar sf-pay-bar" aria-label="Total y pago">
          <button
            type="button"
            className="sofi-tap salta"
            aria-label="Pregúntale a Sofi"
            onClick={openSofi}
          >
            <SofiOrb size={46} />
          </button>
          <span className="tot">
            <small>{isAdvance ? "Adelanto" : "Total"}</small>
            <b className="disp">{m(summary.payNowCents)}</b>
          </span>
          {actions(true)}
        </section>
      ) : null}

      {/* Formulario oculto de respaldo para que Culqi/Izipay puedan reenviar «Pagar ahora» si hace falta */}
      <form method="post" hidden />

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

      {manualOpenId && manual ? (
        <ManualProofSheet
          token={token}
          methods={manualMethods}
          initialMethodId={manualOpenId}
          amountCents={summary.payNowCents}
          isAdvance={isAdvance}
          currency={summary.shop.currency}
          onClose={() => setManualOpenId(null)}
          onUploaded={(nextProofs, looksLess) => {
            setProofs(nextProofs)
            setLessWarning(looksLess)
            setManualOpenId(null)
            window.scrollTo(0, 0)
          }}
        />
      ) : null}
    </div>
  )
}
