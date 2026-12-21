import { money } from "@gestoria/app/money"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { VpSheet } from "@gestoria/app/storefront/product"
import { ShopAsks, ShopFrame } from "@gestoria/app/storefront/shop"
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { localPhone } from "../../lib/arrival"
import {
  type Availability,
  type Booking,
  type BookingService,
  bookingAsks,
  dayParts,
  dayWords,
  durationText,
  type FreeDay,
  firstFreeDay,
  hourText,
  monthYear,
  nextFreeDay,
  placeText,
  shiftsOf,
  shiftWeek,
  staffOfSlot,
  termsOf,
  todayIn,
  WORDS,
  weekOf,
  whenWords,
} from "../../lib/booking"
import { request } from "../../lib/events"
import { newId } from "../../lib/new-id"
import { whatsapp } from "../useStorefront"
import "./booking.css"
import { ask, isProblem, loadAvailability, type Problem, usePerson } from "./useBooking"

type Store = Showcase["store"]

/** «Cualquiera»: la tienda elige quién atiende de los que pueden a esa hora. */
const ANY = "any"

const initials = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase()

function ServiceRow({
  service,
  currency,
  selected,
  onPick,
}: {
  service: BookingService
  currency: string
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
      <strong>{money(service.priceCents, currency)}</strong>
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

export function BookingView({
  store,
  booking,
  initialService = null,
}: {
  store: Store
  booking: Booking
  /** El servicio con el que se abre (la dirección «?servicio=» de un enlace a uno solo). */
  initialService?: string | null
}) {
  const link = store.link ?? ""
  const { person, leave } = usePerson(link)
  const first =
    booking.services.find((s) => s.slug === initialService || s.id === initialService) ??
    booking.services[0] ??
    null
  const [serviceId, setServiceId] = useState(first?.id ?? "")
  const [staffId, setStaffId] = useState(ANY)
  // El día de la tienda se sabe en el navegador: la página se guarda un minuto y no lo trae.
  const [today, setToday] = useState<string | null>(null)
  const [weekStart, setWeekStart] = useState<string | null>(null)
  const [day, setDay] = useState<string | null>(null)
  const [slot, setSlot] = useState<string | null>(null)
  const [week, setWeek] = useState<{ key: string; data: Availability } | null>(null)
  const [loadProblem, setLoadProblem] = useState<Problem | null>(null)
  const [contact, setContact] = useState(false)
  const [name, setName] = useState("")
  const [phone, setPhone] = useState("")
  const [placeId, setPlaceId] = useState<BookingService["places"][number] | null>(null)
  const [address, setAddress] = useState("")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const [notice, setNotice] = useState("")
  const clientKey = useRef(newId())
  const hours = useRef<HTMLDivElement>(null)

  const service = booking.services.find((s) => s.id === serviceId) ?? first
  const zone = booking.timeZone

  useEffect(() => {
    const now = todayIn(zone)
    setToday(now)
    setWeekStart(now)
    try {
      const saved = JSON.parse(sessionStorage.getItem(`gestoria:booking:${link}`) ?? "null")
      if (saved && typeof saved === "object") {
        setName(String(saved.name ?? "").slice(0, 120))
        setPhone(String(saved.phone ?? "").slice(0, 30))
        setAddress(String(saved.address ?? "").slice(0, 300))
      }
    } catch {
      // sin borrador
    }
  }, [zone, link])

  // Lo escrito se conserva en esta pestaña hasta que se agenda.
  useEffect(() => {
    try {
      if (name || phone || address)
        sessionStorage.setItem(`gestoria:booking:${link}`, JSON.stringify({ name, phone, address }))
    } catch {
      // sin borrador
    }
  }, [name, phone, address, link])

  const staffKey = staffId === ANY ? null : staffId
  const key = `${service?.id}|${staffKey}|${weekStart}`
  const [reload, setReload] = useState(0)
  useEffect(() => {
    if (!service || !weekStart) return
    const controller = new AbortController()
    setLoadProblem(null)
    loadAvailability(
      { productId: service.id, from: weekStart, to: weekOf(weekStart)[6]!, staff: staffKey },
      controller.signal,
    )
      .then((data) => setWeek({ key, data }))
      .catch((error: unknown) => {
        if ((error as { name?: string }).name === "AbortError") return
        setLoadProblem(isProblem(error) ? error : null)
      })
    return () => controller.abort()
    // `reload` vuelve a leer las horas (una hora que otra persona tomó).
    // biome-ignore lint/correctness/useExhaustiveDependencies: `key` ya resume lo que se pide
  }, [key, reload])

  const data = week?.key === key ? week.data : null
  const days: FreeDay[] = data?.days ?? []

  // Con las horas leídas, se abre el primer día que tiene; la clienta puede ir a otro.
  useEffect(() => {
    if (!data || !weekStart) return
    setDay((current) =>
      current && weekOf(weekStart).includes(current)
        ? current
        : (firstFreeDay(data.days) ?? weekStart),
    )
  }, [data, weekStart])

  const current = days.find((d) => d.day === day) ?? null
  const chosen = useMemo(
    () => current?.slots.find((s) => s.startsAt === slot) ?? null,
    [current, slot],
  )
  // Si la hora elegida ya no está (otra persona la tomó), se quita.
  useEffect(() => {
    if (slot && data && current && !chosen) setSlot(null)
  }, [slot, data, current, chosen])

  const choose = (change: () => void) => {
    change()
    setSlot(null)
    setProblem(null)
    clientKey.current = newId()
  }

  if (!service || !today || !weekStart) {
    return (
      <ShopFrame
        store={store}
        first="pick"
        turnLevel="h1"
        turn="Reserva tu cita"
        homeHref="/"
        onWhatsApp={() => whatsapp(store, link)}
        pick={
          booking.services.length ? (
            <p className="sh-plain" role="status">
              Un momento…
            </p>
          ) : (
            <p className="sh-plain">
              Pronto habrá servicios para agendar aquí. Pregúntale a Sofi o escríbele a {store.name}
              .
            </p>
          )
        }
      />
    )
  }

  const staffChoices = service.staff
  const showStaff = booking.staffChoice === "client" && staffChoices.length > 1
  const single =
    booking.staffChoice === "client" && staffChoices.length === 1 ? staffChoices[0]! : null
  const fmt = (cents: number) => money(cents, store.currency)
  const needsName = !person?.name
  const needsPhone = !person
  // Con varios lugares, de entrada el local (o el primero), a la vista; ella puede cambiarlo.
  const place =
    placeId && service.places.includes(placeId)
      ? placeId
      : service.places.includes("local")
        ? "local"
        : service.places[0]!
  const needsAddress = place === "home"
  const weekDays = weekOf(weekStart)
  const canBack = weekStart > today
  const canNext = weekStart < shiftWeek(weekStart, today, 1)

  const goDay = (next: string) => {
    setDay(next)
    setSlot(null)
    setProblem(null)
    clientKey.current = newId()
  }

  const submit = async () => {
    if (!chosen || busy) return
    setBusy(true)
    setProblem(null)
    try {
      const done = await ask<{ order: { url: string | null; code: string } }>("/api/booking/book", {
        productId: service.id,
        startsAt: chosen.startsAt,
        staffUserId: staffKey,
        place,
        ...(needsAddress ? { address: address.trim() } : {}),
        ...(needsName ? { customerName: name.trim() } : {}),
        ...(needsPhone ? { customerPhone: phone.trim() } : {}),
        clientKey: clientKey.current,
      })
      try {
        sessionStorage.removeItem(`gestoria:booking:${link}`)
      } catch {
        // sin borrador
      }
      if (done.order.url) {
        window.location.assign(done.order.url)
        return
      }
      setContact(false)
      setNotice(`Listo: tu cita ${done.order.code} quedó agendada.`)
    } catch (error) {
      const found = isProblem(error)
        ? error
        : ({
            code: "UNAVAILABLE",
            message: "No pudimos agendar. Vuelve a intentarlo.",
            fields: {},
          } as const)
      setProblem(found)
      // Una hora que se ocupó mientras elegía: se vuelve a leer lo libre.
      if (
        found.code === "NOT_FREE" ||
        found.code === "APPOINTMENT_OVERLAP" ||
        found.code === "STAFF"
      ) {
        setContact(false)
        setSlot(null)
        setReload((n) => n + 1)
      }
    } finally {
      setBusy(false)
    }
  }

  const proceed = () => {
    if (needsName || needsPhone || needsAddress) setContact(true)
    else void submit()
  }

  const notMe = async () => {
    setNotice("")
    if (!(await leave()))
      setNotice("No pudimos cerrar esta reserva. Revisa tu conexión y vuelve a tocar «No soy yo».")
  }

  const ready = chosen !== null
  const barOf = (where: "phone" | "wide") => (
    <div className="bk-bar" data-where={where}>
      <div className="bk-sum">
        {chosen ? (
          <b>
            {whenWords(chosen.startsAt, zone, today)} · {fmt(service.priceCents)}
          </b>
        ) : null}
        <small>{termsOf(booking, service, fmt, place)}</small>
      </div>
      <button type="button" className="sh-main" disabled={!ready || busy} onClick={proceed}>
        {needsName || needsPhone || needsAddress ? "Continuar" : "Agendar cita"}
      </button>
    </div>
  )

  const pick: ReactNode = (
    <div className="sh-form bk-pick">
      {person ? (
        <p className="sh-person">
          <span>
            Compras como <b>{person.name ?? "tu WhatsApp"}</b>
          </span>
          <button type="button" className="sh-link" onClick={() => void notMe()}>
            No soy yo
          </button>
        </p>
      ) : null}
      <section className="bk-block" aria-label="Servicio">
        {booking.services.length > 1 ? (
          <div className="bk-head">
            <b>Servicio</b>
          </div>
        ) : null}
        {booking.services.map((s) => (
          <ServiceRow
            key={s.id}
            service={s}
            currency={store.currency}
            selected={s.id === service.id}
            onPick={
              booking.services.length > 1
                ? () =>
                    choose(() => {
                      setServiceId(s.id)
                      setStaffId(ANY)
                    })
                : undefined
            }
          />
        ))}
      </section>
      {showStaff ? (
        <section className="bk-block" aria-label="¿Con quién?">
          <b>¿Con quién?</b>
          <div className="bk-staff">
            {[{ id: ANY, name: "Cualquiera" }, ...staffChoices].map((s) => (
              <button
                key={s.id}
                type="button"
                className="sh-chip"
                data-on={staffId === s.id || undefined}
                aria-pressed={staffId === s.id}
                onClick={() => choose(() => setStaffId(s.id))}
              >
                {s.name}
              </button>
            ))}
          </div>
        </section>
      ) : single ? (
        <p className="sh-plain">Te atiende {single.name}</p>
      ) : null}
      {service.places.length > 1 ? (
        <section className="bk-block" aria-label="¿Dónde?">
          <b>¿Dónde?</b>
          <div className="bk-staff">
            {service.places.map((p) => (
              <button
                key={p}
                type="button"
                className="sh-chip"
                data-on={place === p || undefined}
                aria-pressed={place === p}
                onClick={() => {
                  setPlaceId(p)
                  setProblem(null)
                  clientKey.current = newId()
                }}
              >
                {WORDS[p]}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {service.description ? <p className="sh-plain bk-about">{service.description}</p> : null}
    </div>
  )

  const shifts = current ? shiftsOf(current, zone) : []
  const next = current && data ? nextFreeDay(days, current.day) : null
  const lead = (
    <section className="bk-when" aria-label="Elige una hora">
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
              disabled={!canBack}
              onClick={() => {
                setWeekStart(shiftWeek(weekStart, today, -1))
                setDay(null)
                setSlot(null)
              }}
            >
              <ChevronLeft size={18} aria-hidden />
            </button>
            <button
              type="button"
              className="bk-arrow"
              aria-label="Semana siguiente"
              disabled={!canNext}
              onClick={() => {
                setWeekStart(shiftWeek(weekStart, today, 1))
                setDay(null)
                setSlot(null)
              }}
            >
              <ChevronRight size={18} aria-hidden />
            </button>
          </div>
        </div>
        <div className="bk-days" role="group" aria-label="Día">
          {weekDays.map((d) => {
            const info = days.find((x) => x.day === d)
            const parts = dayParts(d)
            const closed = Boolean(info?.closed)
            return (
              <button
                key={d}
                type="button"
                className="bk-day"
                data-closed={closed || undefined}
                data-past={d < today || undefined}
                disabled={d < today}
                aria-pressed={d === day}
                aria-label={`${dayWords(d, today)} ${parts.number} de ${parts.month}${info?.closed ? `, ${info.closed}` : ""}`}
                onClick={() => goDay(d)}
              >
                <span>{parts.weekday}</span>
                <b>{parts.number}</b>
              </button>
            )
          })}
        </div>
      </div>
      <div className="bk-hours" ref={hours} aria-live="polite" aria-busy={!data && !loadProblem}>
        {loadProblem ? (
          <div className="bk-none" role="alert">
            <b>{loadProblem.message}</b>
            <button type="button" className="sh-link" onClick={() => setReload((n) => n + 1)}>
              Volver a intentar
            </button>
          </div>
        ) : !data ? (
          <p className="sh-plain" role="status">
            Buscando horas libres…
          </p>
        ) : data.missing ? (
          <div className="bk-none">
            <CalendarDays size={24} aria-hidden />
            <b>La tienda todavía no abrió su agenda.</b>
            <span>Pregúntale a Sofi o escríbele a {store.name}.</span>
          </div>
        ) : shifts.length ? (
          shifts.map((shift) => (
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
                    title={
                      booking.staffChoice === "client" && staffId === ANY
                        ? staffOfSlot(s)
                        : undefined
                    }
                    onClick={() => {
                      setSlot(s.startsAt)
                      setProblem(null)
                      clientKey.current = newId()
                    }}
                  >
                    {hourText(s.startsAt, zone)}
                  </button>
                ))}
              </div>
            </section>
          ))
        ) : (
          <div className="bk-none">
            <CalendarDays size={24} aria-hidden />
            <b>{current?.closed ?? "Sin horas libres este día."}</b>
            {next ? (
              <button type="button" className="sh-link" onClick={() => goDay(next)}>
                Ver {dayWords(next, today).toLowerCase()}
              </button>
            ) : (
              <span>Prueba con otro día o pregúntale a Sofi.</span>
            )}
          </div>
        )}
      </div>
      {barOf("wide")}
      {problem && !contact ? (
        <p className="sh-told warn" role="alert">
          {problem.message}
        </p>
      ) : null}
      {notice ? (
        <p className="sh-told" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  )

  const sheet = contact ? (
    <VpSheet title="Tus datos" busy={busy} onClose={() => setContact(false)}>
      <form
        className="sh-form"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        {needsName ? (
          <label className="vp-field" htmlFor="bk-name">
            Tu nombre
            <input
              id="bk-name"
              autoComplete="name"
              maxLength={120}
              value={name}
              aria-invalid={problem?.fields.customerName ? true : undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {problem?.fields.customerName ? (
              <span className="mal" role="alert">
                {problem.fields.customerName}
              </span>
            ) : null}
          </label>
        ) : null}
        {needsPhone ? (
          <label className="vp-field" htmlFor="bk-phone">
            Tu celular
            <input
              id="bk-phone"
              type="tel"
              autoComplete="tel"
              inputMode="tel"
              maxLength={30}
              placeholder="Tu número con WhatsApp"
              value={localPhone(phone)}
              aria-invalid={problem?.fields.customerPhone ? true : undefined}
              onChange={(e) => setPhone(e.target.value)}
            />
            {problem?.fields.customerPhone ? (
              <span className="mal" role="alert">
                {problem.fields.customerPhone}
              </span>
            ) : null}
          </label>
        ) : null}
        {needsAddress ? (
          <label className="vp-field" htmlFor="bk-address">
            Tu dirección
            <input
              id="bk-address"
              autoComplete="street-address"
              maxLength={300}
              placeholder="Calle, número, distrito y referencia"
              value={address}
              aria-invalid={problem?.fields.address ? true : undefined}
              onChange={(e) => setAddress(e.target.value)}
            />
            {problem?.fields.address ? (
              <span className="mal" role="alert">
                {problem.fields.address}
              </span>
            ) : null}
          </label>
        ) : null}
        {problem &&
        !problem.fields.customerName &&
        !problem.fields.customerPhone &&
        !problem.fields.address ? (
          <p className="sh-told warn" role="alert">
            {problem.message}
          </p>
        ) : null}
        <button type="submit" className="sh-main" disabled={busy}>
          {busy ? "Agendando…" : "Agendar cita"}
        </button>
      </form>
    </VpSheet>
  ) : null

  return (
    <div className="sf-page">
      <ShopFrame
        store={store}
        first="pick"
        turnLevel="h1"
        turn="Reserva tu cita"
        homeHref="/"
        onWhatsApp={() => whatsapp(store, link)}
        pick={pick}
        lead={lead}
        bar={barOf("phone")}
        more={
          <ShopAsks
            asks={bookingAsks(booking)}
            onAsk={(text) =>
              request("chat", {
                store: link,
                productId: service.id,
                variantId: null,
                color: null,
                size: null,
                prompt: text,
                send: true,
              })
            }
            className="narrow"
          />
        }
        sheets={sheet}
      />
    </div>
  )
}
