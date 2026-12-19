import { money } from "@gestoria/app/money"
import {
  type Choice,
  coverPhoto,
  type Showcase,
  shownPrice,
  variantOf,
} from "@gestoria/app/storefront/lib"
import { focusSizes, VpProductOptions, VpQuantity, VpSheet } from "@gestoria/app/storefront/product"
import { ShoppingBag } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import {
  type CartLineView,
  centsOf,
  type limitFor,
  MAX_QUANTITY,
  type PaymentOption,
} from "../../lib/cart"
import { cleanRuc, type InvoiceDraft, isValidRuc, validateInvoiceForm } from "../../lib/invoice"

function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ")
}

/** Hoja «Cambiar» al tocar «Cambiar» en una línea del carrito (`vitrina.src.html` líneas 605-609). */
export function ChangeItemSheet({
  line,
  otherUnits,
  limit,
  page,
  currency,
  busy,
  onClose,
  onSave,
  onEdit,
  onRemove,
  error,
  onChat,
}: {
  line: CartLineView
  otherUnits: number
  limit: ReturnType<typeof limitFor>
  page: Showcase | undefined
  currency: string
  busy: boolean
  onClose: () => void
  onSave: (toVariantId: string, quantity: number) => void
  onEdit: () => void
  onRemove: () => void
  error?: string
  onChat: () => void
}) {
  const currentVariant = page?.product.variants.find((v) => v.id === line.variantId)
  const [choice, setChoice] = useState<Choice>({
    color: currentVariant?.color ?? page?.product.colors[0]?.value ?? null,
    size: currentVariant?.size ?? null,
  })
  const [quantity, setQuantity] = useState(line.quantity)
  const sizesRef = useRef<HTMLFieldSetElement>(null)

  useEffect(() => {
    if (!page) return
    const v = page.product.variants.find((item) => item.id === line.variantId)
    setChoice({
      color: v?.color ?? page.product.colors[0]?.value ?? null,
      size: v?.size ?? null,
    })
    setQuantity(line.quantity)
  }, [page, line.variantId, line.quantity])

  const picked = page ? variantOf(page, choice) : undefined
  const shown = page ? shownPrice(page, choice, quantity + otherUnits) : null
  const photo = page ? coverPhoto(page.media, choice.color)?.thumbnail : null
  const unitCents = shown?.priceCents ?? line.unitCents ?? 0
  // La misma variante se puede dejar como está, salvo que se haya agotado estando en el carrito.
  const keeps = (id: string) => id === line.variantId && line.problem?.code !== "sold_out"
  const full = picked?.available && limit(picked) === 0
  const ready = page ? Boolean(picked && (picked.available || keeps(picked.id))) : true

  return (
    <VpSheet title="Cambiar" busy={busy} onClose={onClose}>
      <div className="mini">
        {photo ? (
          <img src={photo} alt="" />
        ) : (
          <span className="mini-ph">
            <ShoppingBag className="size-8 opacity-30" aria-hidden="true" />
          </span>
        )}
        <div>
          <h1>{line.productName ?? "Producto"}</h1>
          {unitCents > 0 ? (
            <span className="vp-price">
              {money(unitCents, currency)}
              {quantity > 1 ? " c/u" : ""}
            </span>
          ) : null}
        </div>
      </div>

      {page ? (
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
            onChat()
          }}
          sizesRef={sizesRef}
        />
      ) : (
        <VpQuantity
          quantity={quantity}
          onQuantity={(next) => {
            onEdit()
            setQuantity(next)
          }}
          max={MAX_QUANTITY}
        />
      )}

      {error ? (
        <p role="alert" className="mal">
          {error}
        </p>
      ) : null}
      <div className="pie">
        <button
          type="button"
          className={cn("vp-btn", !ready && "floja")}
          disabled={busy || full}
          onClick={() => {
            if (page) {
              if (!picked || (!picked.available && !keeps(picked.id))) {
                const box = sizesRef.current
                if (box) focusSizes(box)
                return
              }
              onSave(picked.id, quantity)
            } else {
              onSave(line.variantId, quantity)
            }
          }}
        >
          Guardar cambio
        </button>
        <button type="button" className="quitar" disabled={busy} onClick={onRemove}>
          Quitar del carrito
        </button>
      </div>
    </VpSheet>
  )
}

/** Hoja «Datos para tu factura» (`vitrina.src.html` líneas 626-628). */
export function InvoiceSheet({
  initial,
  maskedHint,
  saving,
  serverError,
  lookupUrl,
  onSave,
  onClose,
}: {
  initial: InvoiceDraft | null
  maskedHint?: { taxId: string; legalName: string; taxAddress: string; email: string } | null
  saving?: boolean
  serverError?: string | null
  lookupUrl?: string
  onSave: (draft: InvoiceDraft) => void
  onClose: () => void
}) {
  const [form, setForm] = useState<InvoiceDraft>({
    taxId: initial?.taxId ?? "",
    legalName: initial?.legalName ?? "",
    taxAddress: initial?.taxAddress ?? "",
    email: initial?.email ?? "",
  })
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [rucNotice, setRucNotice] = useState("")

  const set = (key: keyof InvoiceDraft, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }))
    setErrors((prev) => {
      if (!prev[key]) return prev
      const copy = { ...prev }
      delete copy[key]
      return copy
    })
  }
  async function lookup() {
    const taxId = form.taxId
    if (!lookupUrl || !isValidRuc(taxId)) return
    try {
      const response = await fetch(lookupUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ taxId }),
      })
      if (!response.ok) return
      const { taxpayer } = (await response.json()) as {
        taxpayer: { legalName: string; taxAddress: string | null; active: boolean } | null
      }
      if (!taxpayer) return
      setForm((previous) =>
        previous.taxId === taxId
          ? {
              ...previous,
              legalName: previous.legalName || taxpayer.legalName,
              taxAddress: previous.taxAddress || taxpayer.taxAddress || "",
            }
          : previous,
      )
      if (!taxpayer.active) setRucNotice("Este RUC no figura como activo en el padrón.")
    } catch {
      // La consulta es una ayuda. Los campos manuales siguen disponibles.
    }
  }

  return (
    <VpSheet title="Datos para tu factura" onClose={onClose} busy={saving}>
      {maskedHint && !initial ? (
        <p className="vp-muted">
          Tienes guardados los datos del RUC {maskedHint.taxId}. Escribe solo lo que quieras cambiar
          o deja vacío para usar esos mismos.
        </p>
      ) : null}
      <label className="vp-field" htmlFor="f-ruc">
        RUC
        <input
          id="f-ruc"
          inputMode="numeric"
          maxLength={11}
          placeholder={maskedHint?.taxId ?? "11 números"}
          value={form.taxId}
          onChange={(e) => {
            setRucNotice("")
            set("taxId", cleanRuc(e.target.value))
          }}
          onBlur={() => void lookup()}
        />
        {errors.taxId ? (
          <span className="mal" role="alert">
            {errors.taxId}
          </span>
        ) : null}
        {rucNotice ? (
          <span className="vp-muted" role="status">
            {rucNotice}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-razon">
        Razón social
        <input
          id="f-razon"
          maxLength={160}
          placeholder={maskedHint?.legalName ?? "Como figura en SUNAT"}
          value={form.legalName}
          onChange={(e) => set("legalName", e.target.value)}
        />
        {errors.legalName ? (
          <span className="mal" role="alert">
            {errors.legalName}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-dir">
        Dirección fiscal
        <input
          id="f-dir"
          maxLength={250}
          placeholder={maskedHint?.taxAddress ?? "Av., número, distrito"}
          value={form.taxAddress}
          onChange={(e) => set("taxAddress", e.target.value)}
        />
        {errors.taxAddress ? (
          <span className="mal" role="alert">
            {errors.taxAddress}
          </span>
        ) : null}
      </label>

      <label className="vp-field" htmlFor="f-correo">
        Correo
        <input
          id="f-correo"
          type="email"
          autoComplete="email"
          maxLength={254}
          placeholder={maskedHint?.email ?? "correo@empresa.com"}
          value={form.email}
          onChange={(e) => set("email", e.target.value)}
        />
        {errors.email ? (
          <span className="mal" role="alert">
            {errors.email}
          </span>
        ) : null}
      </label>

      {serverError ? (
        <p className="mal" role="alert">
          {serverError}
        </p>
      ) : null}

      <button
        type="button"
        className="vp-btn"
        disabled={saving}
        onClick={() => {
          const found = validateInvoiceForm(form, Boolean(maskedHint))
          if (Object.keys(found).length > 0) {
            setErrors(found)
            return
          }
          onSave({
            taxId: cleanRuc(form.taxId),
            legalName: form.legalName.trim(),
            taxAddress: form.taxAddress.trim(),
            email: form.email.trim(),
          })
        }}
      >
        {saving ? "Guardando…" : "Guardar datos"}
      </button>
    </VpSheet>
  )
}

/** Elegir no crea el pedido. El último botón confirma el total que acaba de cotizar la tienda. */
export function PaymentSheet({
  methods,
  totalCents,
  advanceCents,
  pickup,
  currency,
  busy,
  error,
  onConfirm,
  onEdit,
  onClose,
}: {
  methods: PaymentOption[]
  totalCents: number
  advanceCents: number | null
  pickup: boolean
  currency: string
  busy: boolean
  error?: string | null
  onEdit: () => void
  onConfirm: (method: PaymentOption, paysWithCents: number | null) => void
  onClose: () => void
}) {
  const [selectedId, setSelectedId] = useState(methods[0]?.id)
  const [paysWith, setPaysWith] = useState("")
  const [paysError, setPaysError] = useState<string | null>(null)
  const chosen = methods.find((m) => m.id === selectedId)
  const isCash = chosen?.kind === "cash" && chosen.collection === "on_delivery"
  const later = pickup ? "al recoger" : "al recibir"
  const subtitleOf = (m: PaymentOption) => {
    if (m.collection === "link") return "Continúas al pago al confirmar"
    if (m.collection === "proof") return "Subes el comprobante"
    if (advanceCents) return `Adelantas ${money(advanceCents, currency)}`
    return m.name.toLowerCase().includes(later) ? null : `Pagas ${later}`
  }

  return (
    <VpSheet
      title={methods.length > 1 ? "¿Cómo quieres pagar?" : "Confirma tu pedido"}
      onClose={onClose}
      busy={busy}
    >
      <div className="sf-payments">
        {methods.map((m) => {
          const hint = subtitleOf(m)
          const Option = methods.length === 1 ? "div" : "label"
          return (
            <Option
              key={m.id}
              className={cn("vp-op", methods.length > 1 && m.id === selectedId && "on")}
            >
              {methods.length > 1 ? (
                <input
                  type="radio"
                  name="payment"
                  disabled={busy}
                  value={m.id}
                  checked={m.id === selectedId}
                  onChange={() => {
                    onEdit()
                    setSelectedId(m.id)
                    setPaysError(null)
                  }}
                />
              ) : null}
              <span>
                <b>{m.kind === "pos" ? "Tarjeta con POS" : m.name}</b>
                {hint ? <span className="vp-muted">{hint}</span> : null}
              </span>
            </Option>
          )
        })}
      </div>

      {isCash ? (
        <label className="vp-field" htmlFor="f-cambio">
          ¿Con cuánto vas a pagar? (opcional)
          <input
            id="f-cambio"
            disabled={busy}
            aria-invalid={Boolean(paysError) || undefined}
            inputMode="decimal"
            maxLength={10}
            placeholder="Ej. 200"
            value={paysWith}
            onChange={(e) => {
              onEdit()
              setPaysWith(e.target.value)
              setPaysError(null)
            }}
          />
          {paysError ? (
            <span className="mal" role="alert">
              {paysError}
            </span>
          ) : null}
        </label>
      ) : null}

      {chosen?.collection === "on_delivery" && advanceCents ? (
        <p className="vp-muted">
          Pagas {money(advanceCents, currency)} ahora y {money(totalCents - advanceCents, currency)}{" "}
          {later}.
        </p>
      ) : null}

      {error ? (
        <p className="mal" role="alert">
          {error}
        </p>
      ) : null}

      <div className="pie">
        <button
          type="button"
          className="vp-btn"
          disabled={busy || !chosen}
          onClick={() => {
            if (!chosen) return
            const cents = isCash && paysWith.trim() ? centsOf(paysWith, currency) : null
            if (isCash && paysWith.trim() && cents === null) {
              setPaysError("Escribe el monto con el que vas a pagar.")
              document.getElementById("f-cambio")?.focus()
              return
            }
            onConfirm(chosen, cents)
          }}
        >
          {busy
            ? "Confirmando tu pedido…"
            : `${chosen?.collection === "link" ? "Pedir y pagar" : "Confirmar pedido"} · ${money(totalCents, currency)}`}
        </button>
      </div>
    </VpSheet>
  )
}
