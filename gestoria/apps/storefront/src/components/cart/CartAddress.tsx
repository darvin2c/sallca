import { AddressCombo, useAddress, useCanMap } from "@gestoria/app/address/field"
import { PinMap } from "@gestoria/app/address/map"
import { type Pin, type PlaceOption, tellsPlace } from "@gestoria/app/address/pin"
import { useState } from "react"
import { type Cart, type CartDelivery, choiceAt, type DeliveryOption } from "../../lib/cart"
import { cartPlaces } from "./useCart"

/**
 * La dirección de su casa (ADR 0266): se escribe y sale la lista, con lo que cuesta llegar; «Usar mi
 * ubicación» llena el distrito, el precio y la calle, y ella pone su número. El pin ayuda y nunca es
 * obligatorio. Si mandó su ubicación por WhatsApp, vale esa: solo escribe su calle y número.
 */
export function CartAddress({
  method,
  address,
  pin,
  district,
  sent,
  error,
  priceOf,
  onChange,
  onOther,
}: {
  method: DeliveryOption
  address: string
  pin: Pin | null
  district: string | null
  /** La ubicación de WhatsApp a la que va; null si no mandó o eligió otra dirección. */
  sent: NonNullable<Cart["chatPlace"]> | null
  error?: string
  priceOf: (place: PlaceOption) => string | null
  onChange: (
    patch: Pick<CartDelivery, "address"> & Partial<CartDelivery> & { pin: Pin | null },
  ) => void
  onOther: () => void
}) {
  const [broken, setBroken] = useState(false)
  const canMap = useCanMap() && !broken
  const field = useAddress({
    api: cartPlaces,
    written: { text: address, pin },
    onChange: ({ text, pin: next }) =>
      onChange({
        address: text,
        pin: next,
        // Al escribir no se vuelve a decir el lugar: solo cuando el pin cambia.
        ...(next !== pin && tellsPlace(next) ? choiceAt(next, method) : {}),
      }),
    where: "web",
    canMap,
    searches: !sent,
    start: district,
  })
  const place = sent ?? (tellsPlace(pin) ? pin : null)
  const away = place?.zones[method.id] === null
  const awayText = `No entregamos en ${place?.district?.name ?? "ese lugar"} con «${method.name}».`
  return (
    <>
      <div className="vp-field place">
        <span className="place-top">
          <label htmlFor="d-calle">Dirección</label>
          {sent ? null : (
            <button
              type="button"
              className="sh-link place-here"
              disabled={field.busy}
              onClick={() => void field.fromHere()}
            >
              Usar mi ubicación
            </button>
          )}
        </span>
        <div className="place-box">
          <AddressCombo
            address={field}
            value={address}
            price={priceOf}
            look={{
              list: "place-list streets",
              option: "",
              on: "on",
              words: "words",
              detail: "",
              free: "gratis-t",
              foot: "foot",
            }}
            field={(props) => (
              <input
                {...props}
                id="d-calle"
                type="text"
                maxLength={240}
                placeholder="Calle y número"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? "d-error" : undefined}
              />
            )}
          />
        </div>
        {error || field.problem ? (
          <span className="mal" id={error ? "d-error" : undefined} role="alert">
            {error ?? field.problem}
          </span>
        ) : null}
      </div>
      {sent ? (
        <p className="sh-pin" aria-live="polite">
          {away ? (
            <strong className="warn">{awayText}</strong>
          ) : (
            `✓ El repartidor irá a la ${sent.another ? "última " : ""}ubicación que mandaste por WhatsApp.`
          )}{" "}
          <button type="button" className="sh-link" onClick={onOther}>
            Cambiar
          </button>
        </p>
      ) : pin ? (
        <div className="sh-place">
          {canMap ? (
            <PinMap
              pin={pin}
              onMove={field.move}
              onUnavailable={() => setBroken(true)}
              className="sh-map"
            />
          ) : null}
          <p className="sh-pin" aria-live="polite">
            {away ? (
              <strong className="warn">{awayText}</strong>
            ) : (
              field.words(Boolean(error)).map((word) => (
                <span key={word.text} className={word.warn ? "warn" : undefined}>
                  {word.strong ? <strong>{word.text}</strong> : word.text}{" "}
                </span>
              ))
            )}
          </p>
        </div>
      ) : null}
    </>
  )
}
