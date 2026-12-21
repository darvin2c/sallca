import { Check, ChevronLeft, ChevronRight, Clock } from "lucide-react"
import type { ReactNode } from "react"
import {
  type BookingService,
  dayParts,
  dayWords,
  durationText,
  type FreeDay,
  type FreeSlot,
  hourText,
  monthYear,
  placeText,
  shiftsOf,
  weekOf,
} from "../lib/booking"
import { money } from "../lib/store"
import { initials } from "../lib/storefront"
import "./shop.css"
import "./booking.css"

/**
 * Las piezas de «Reserva tu cita»: las mismas en la vitrina (`apps/storefront`) y en «Así lo ve tu
 * clienta» del panel, para que la vista previa nunca se vea distinta de la vitrina.
 */

export function BookingServiceRow({
  service,
  currency,
  price = money(service.priceCents, currency),
  selected,
  onPick,
}: {
  service: BookingService
  currency: string
  /** Un borrador sin precio dice «Sin precio». */
  price?: string
  selected: boolean
  onPick?: () => void
}) {
  const place = placeText(service.places)
  const inside = (
    <>
      <span className="bk-pic" aria-hidden>
        {service.photo ? <img src={service.photo.thumbnail} alt="" /> : initials(service.name)}
      </span>
      <span className="bk-name">
        <b>{service.name}</b>
        <small>
          {durationText(service.durationMinutes)}
          {place ? ` · ${place}` : ""}
        </small>
      </span>
      <strong>{price}</strong>
      {onPick ? (
        <span className="bk-radio" aria-hidden>
          {selected ? <Check size={15} /> : null}
        </span>
      ) : null}
    </>
  )
  return onPick ? (
    <button type="button" className="bk-service" aria-pressed={selected} onClick={onPick}>
      {inside}
    </button>
  ) : (
    <div className="bk-service">{inside}</div>
  )
}

/** «¿Con quién?» y «¿Dónde?»: su título y sus opciones. */
export function BookingChips<T extends string>({
  title,
  options,
  value,
  onPick,
}: {
  title: string
  options: { id: T; name: string }[]
  value: T
  onPick: (id: T) => void
}) {
  return (
    <section className="bk-block" aria-label={title}>
      <b>{title}</b>
      <div className="bk-staff">
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            className="sh-chip"
            data-on={value === o.id || undefined}
            aria-pressed={value === o.id}
            onClick={() => onPick(o.id)}
          >
            {o.name}
          </button>
        ))}
      </div>
    </section>
  )
}

/** «Elige una hora» con la tarjeta de los siete días. */
export function BookingWeek({
  zone,
  today,
  weekStart,
  day,
  days,
  onBack,
  onNext,
  onDay,
}: {
  zone: string
  today: string
  weekStart: string
  day: string | null
  days: FreeDay[]
  /** Sin ella, la flecha queda apagada. */
  onBack?: () => void
  onNext?: () => void
  onDay: (day: string) => void
}) {
  return (
    <>
      <div className="bk-title">
        <h2>Elige una hora</h2>
        <small>
          <Clock size={15} aria-hidden /> {zone.split("/").pop()?.replace(/_/g, " ")}
        </small>
      </div>
      <div className="bk-band">
        <div className="bk-month">
          <b>{monthYear(day ?? weekStart)}</b>
          <div className="bk-arrows">
            <button
              type="button"
              className="bk-arrow"
              aria-label="Semana anterior"
              disabled={!onBack}
              onClick={onBack}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <button
              type="button"
              className="bk-arrow"
              aria-label="Semana siguiente"
              disabled={!onNext}
              onClick={onNext}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: una fila de días no es un formulario */}
        <div className="bk-days" role="group" aria-label="Día">
          {weekOf(weekStart).map((d) => {
            const closed = days.find((x) => x.day === d)?.closed
            const parts = dayParts(d)
            return (
              <button
                key={d}
                type="button"
                className="bk-day"
                data-closed={closed ? true : undefined}
                data-past={d < today || undefined}
                disabled={d < today}
                aria-pressed={d === day}
                aria-label={`${dayWords(d, today)} ${parts.number} de ${parts.month}${closed ? `, ${closed}` : ""}`}
                onClick={() => onDay(d)}
              >
                <span>{parts.weekday}</span>
                <b>{parts.number}</b>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

/** Las horas libres de un día, en Mañana, Tarde y Noche. */
export function BookingShifts({
  day,
  zone,
  slot,
  titleOf,
  onPick,
}: {
  day: FreeDay
  zone: string
  slot: string | null
  titleOf?: (slot: FreeSlot) => string | undefined
  onPick: (startsAt: string) => void
}) {
  return shiftsOf(day, zone).map((shift) => (
    <section key={shift.key} className="bk-shift">
      <h3>{shift.label}</h3>
      <div className="bk-slots">
        {shift.slots.map((s) => (
          <button
            key={s.startsAt}
            type="button"
            className="sh-chip"
            data-on={s.startsAt === slot || undefined}
            aria-pressed={s.startsAt === slot}
            title={titleOf?.(s)}
            onClick={() => onPick(s.startsAt)}
          >
            {hourText(s.startsAt, zone)}
          </button>
        ))}
      </div>
    </section>
  ))
}

/** Lo elegido junto al botón: la hora con el precio, y cómo se cobra. */
export function BookingBar({
  where,
  chosen,
  terms,
  children,
}: {
  where: "phone" | "wide"
  chosen: string | null
  terms: string
  children: ReactNode
}) {
  return (
    <div className="bk-bar" data-where={where}>
      <div className="bk-sum">
        {chosen ? <b>{chosen}</b> : null}
        <small>{terms}</small>
      </div>
      {children}
    </div>
  )
}
