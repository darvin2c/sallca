import { Button } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import { CalendarDays, Eye } from "lucide-react"
import { useState } from "react"
import { useFreeWeek } from "../agenda-slots"
import { API_URL, api } from "../lib/api"
import {
  type Booking,
  type BookingService,
  bookingAsks,
  dayWords,
  type FreeDay,
  firstFreeDay,
  nextFreeDay,
  shiftWeek,
  termsOf,
  todayIn,
  WORDS,
  weekdayOf,
  weekOf,
  whenWords,
} from "../lib/booking"
import {
  hhmmOf,
  instantIn,
  minutesOf,
  SCHEDULE_KEY,
  type ScheduleSettings,
  weekOfLocal,
} from "../lib/schedule"
import type { ServicePlace } from "../lib/services"
import { money } from "../lib/store"
import type { Showcase } from "../lib/storefront"
import {
  BookingBar,
  BookingChips,
  BookingServiceRow,
  BookingShifts,
  BookingWeek,
} from "../storefront/booking"
import { BrowserFrame, PhoneFrame } from "../storefront/frames"
import { PreviewDock, ShopAsks, ShopFrame, type ShopMode } from "../storefront/shop"
import { useStoreContext } from "../stores"
import { PreviewShell } from "./preview"

/**
 * «Así lo ve tu clienta»: «Reserva tu cita» de la vitrina, dibujada con sus mismas piezas
 * (`storefront/booking.tsx`), con el logo, el color y los otros servicios de la tienda. Se usa en
 * «Nuevo servicio» (con el borrador) y en la ficha del servicio (con lo guardado).
 */

export interface ServiceLook {
  /** El servicio guardado; sin él es un borrador, que saldría primero en la vitrina. */
  id?: string
  name: string
  priceCents: number | null
  durationMinutes: number | null
  description: string
  /** La primera foto (una copia local o la guardada); sin foto salen sus iniciales, como allá. */
  photo: string | null
  /** Quiénes atienden (ids del equipo); vacío: todo el que atiende. */
  staff: readonly string[]
  places: ServicePlace[]
}

/** El margen de media hora de la clienta, como en `apps/api/src/appointments.ts`. */
const CLIENT_MARGIN_MS = 30 * 60_000

/** Las horas de una semana según el horario del local, sin mirar las citas ya tomadas. */
export function openSlots(
  schedule: Pick<ScheduleSettings, "openingHours" | "holidays" | "timeZone">,
  days: string[],
  minutes: number,
  now = new Date(),
): FreeDay[] {
  const week = schedule.openingHours ? weekOfLocal(schedule.openingHours) : []
  // El mismo paso que usa la vitrina (`apps/api/src/appointments.ts`).
  const step = Math.min(60, Math.max(15, Math.ceil(minutes / 5) * 5))
  const from = new Date(now.getTime() + CLIENT_MARGIN_MS).toISOString()
  return days.map((day) => {
    const holiday = schedule.holidays.find((h) => h.day === day)
    const row = week.find((r) => r.day === weekdayOf(day))
    if (holiday) return { day, closed: `Feriado: ${holiday.name}`, slots: [] }
    if (!row?.open) return { day, closed: "Cerrado", slots: [] }
    const slots: FreeDay["slots"] = []
    for (let at = minutesOf(row.from); at + minutes <= minutesOf(row.to); at += step) {
      const startsAt = instantIn(day, hhmmOf(at), schedule.timeZone)
      if (startsAt >= from) slots.push({ startsAt, endsAt: startsAt, staff: [] })
    }
    return { day, closed: null, slots }
  })
}

function ServiceStorefront({ look, mode }: { look: ServiceLook; mode: ShopMode }) {
  const { store } = useStoreContext()
  const link = store.link
  const home = useQuery({
    queryKey: ["tienda-en-linea", link],
    // La ruta pública, sin la sesión: es lo mismo que pide la tienda en línea.
    queryFn: async () => {
      const response = await fetch(`${API_URL}/storefront/${link}`)
      if (!response.ok) throw new Error("No se pudo cargar la tienda")
      return (await response.json()) as { store: Showcase["store"]; booking?: Booking }
    },
    enabled: Boolean(link),
  })
  const schedule = useQuery({
    queryKey: SCHEDULE_KEY(store.id),
    queryFn: () => api<ScheduleSettings>(`/api/stores/${store.id}/schedule`),
    enabled: store.permissions.includes("team.view"),
  })
  const zone = store.timeZone
  const today = todayIn(zone)
  const [weekStart, setWeekStart] = useState(today)
  const [pickedDay, setDay] = useState<string | null>(null)
  const [slot, setSlot] = useState<string | null>(null)
  const [pickedPlace, setPlace] = useState<ServicePlace | null>(null)
  const [staff, setStaff] = useState("any")

  const settings = schedule.data
  const minutes = look.durationMinutes ?? 60
  // Guardado: sus horas libres de verdad. Un borrador no tiene agenda: las del horario del local.
  const week = weekOf(weekStart)
  const free = useFreeWeek(look.id ?? null, weekStart, week[6]!)
  const byHours = settings ? openSlots(settings, week, minutes) : []
  const soonest = new Date(Date.now() + CLIENT_MARGIN_MS).toISOString()
  const days = look.id
    ? (free.data?.days ?? []).map((d) => ({
        ...d,
        closed: d.closed ?? byHours.find((h) => h.day === d.day)?.closed ?? null,
        slots: d.slots
          .filter(
            (s) =>
              s.startsAt >= soonest && (staff === "any" || s.staff.some((m) => m.userId === staff)),
          )
          .map((s) => ({ ...s, staff: [] })),
      }))
    : byHours
  const loading = look.id ? free.isPending : schedule.isFetching
  const day = pickedDay ?? firstFreeDay(days) ?? weekStart
  const current = days.find((d) => d.day === day)
  const next = nextFreeDay(days, day)
  const chosen = current?.slots.find((s) => s.startsAt === slot)
  const places = look.places.length ? look.places : (["local"] as const).slice()
  const place =
    pickedPlace && places.includes(pickedPlace)
      ? pickedPlace
      : places.includes("local")
        ? "local"
        : places[0]!
  const people =
    settings?.staffChoice === "client"
      ? settings.members.filter(
          (m) => m.attends && (look.staff.length === 0 || look.staff.includes(m.userId)),
        )
      : []
  const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? ""

  const listed = home.data?.booking?.services ?? []
  const published = listed.find((s) => s.id === look.id)
  const price = look.priceCents ?? 0
  const mine: BookingService = {
    id: look.id ?? "borrador",
    slug: "",
    name: look.name.trim() || "Tu servicio",
    description: look.description.trim(),
    durationMinutes: minutes,
    places,
    // Con una promoción, el precio de la vitrina es el rebajado.
    priceCents: published?.listCents === price ? published.priceCents : price,
    listCents: price,
    advanceCents: Math.round((price * (settings?.advancePercent ?? 0)) / 100),
    photo: look.photo ? { thumbnail: look.photo, storefront: look.photo } : null,
    staff: [],
  }
  const services = published ? listed.map((s) => (s.id === mine.id ? mine : s)) : [mine, ...listed]
  const fmt = (cents: number) => money(cents, store.currency)
  const terms = settings ? termsOf(settings, mine, fmt, place) : ""
  const bar = (where: "phone" | "wide") => (
    <BookingBar
      where={where}
      chosen={
        chosen ? `${whenWords(chosen.startsAt, zone, today)} · ${fmt(mine.priceCents)}` : null
      }
      terms={terms}
    >
      <button type="button" className="sh-main" disabled={!chosen}>
        Continuar
      </button>
    </BookingBar>
  )
  const goWeek = (direction: -1 | 1) => () => {
    setWeekStart(shiftWeek(weekStart, today, direction))
    setDay(null)
    setSlot(null)
  }
  return (
    <ShopFrame
      store={
        home.data?.store ?? {
          name: store.name,
          color: store.brandColor,
          currency: store.currency,
          link,
          contact: [],
          deliveries: [],
          payments: [],
          payNow: [],
        }
      }
      mode={mode}
      className="bk-preview"
      first="pick"
      turn="Reserva tu cita"
      dock={<PreviewDock />}
      bar={bar("phone")}
      pick={
        <div className="sh-form bk-pick">
          <section className="bk-block" aria-label="Servicio">
            {services.length > 1 ? (
              <div className="bk-head">
                <b>Servicio</b>
              </div>
            ) : null}
            {services.map((s) => (
              <BookingServiceRow
                key={s.id}
                service={s}
                currency={store.currency}
                price={s === mine && !price ? "Sin precio" : undefined}
                selected={s === mine}
                // Aquí se mira este servicio: los demás se ven, pero no se eligen.
                onPick={services.length > 1 ? () => {} : undefined}
              />
            ))}
          </section>
          {people.length > 1 ? (
            <BookingChips
              title="¿Con quién?"
              options={[
                { id: "any", name: "Cualquiera" },
                ...people.map((m) => ({ id: m.userId, name: firstName(m.name) })),
              ]}
              value={staff}
              onPick={setStaff}
            />
          ) : people[0] ? (
            <p className="sh-plain">Te atiende {firstName(people[0].name)}</p>
          ) : null}
          {places.length > 1 ? (
            <BookingChips
              title="¿Dónde?"
              options={places.map((p) => ({ id: p, name: WORDS[p] }))}
              value={place}
              onPick={setPlace}
            />
          ) : null}
          {mine.description ? <p className="sh-plain bk-about">{mine.description}</p> : null}
        </div>
      }
      lead={
        <section className="bk-when" aria-label="Elige una hora">
          <BookingWeek
            zone={zone}
            today={today}
            weekStart={weekStart}
            day={day}
            days={days}
            onBack={weekStart > today ? goWeek(-1) : undefined}
            onNext={weekStart < shiftWeek(weekStart, today, 1) ? goWeek(1) : undefined}
            onDay={(d) => {
              setDay(d)
              setSlot(null)
            }}
          />
          <div className="bk-hours">
            {!settings || (look.id && !free.data) ? (
              <p className="sh-plain">
                {loading ? "Buscando horas libres…" : "Aquí salen tus horas libres."}
              </p>
            ) : !settings.openingHours ? (
              <div className="bk-none">
                <CalendarDays size={24} aria-hidden />
                <b>La tienda todavía no abrió su agenda.</b>
                <span>Pregúntale a Sofi o escríbele a {store.name}.</span>
              </div>
            ) : current?.slots.length ? (
              <BookingShifts day={current} zone={zone} slot={slot} onPick={setSlot} />
            ) : (
              <div className="bk-none">
                <CalendarDays size={24} aria-hidden />
                <b>{current?.closed ?? "Sin horas libres este día."}</b>
                {next ? (
                  <button type="button" className="sh-link" onClick={() => setDay(next)}>
                    Ver {dayWords(next, today).toLowerCase()}
                  </button>
                ) : null}
              </div>
            )}
          </div>
          {bar("wide")}
        </section>
      }
      more={
        settings ? (
          <ShopAsks
            asks={bookingAsks({ ...settings, openWeekdays: [], services })}
            className="narrow"
          />
        ) : null
      }
    />
  )
}

/** El cajón «Vista previa» del servicio, con el mismo cascarón que el del producto. */
export function ServicePreviewDrawer({
  look,
  note,
  onClose,
}: {
  look: ServiceLook
  note: string
  onClose: () => void
}) {
  const { store } = useStoreContext()
  return (
    <PreviewShell description={note} onClose={onClose}>
      {(mode) =>
        mode === "celular" ? (
          <div className="theme-light flex h-[min(720px,calc(100dvh-14rem))] py-2">
            <PhoneFrame height={800} className="overflow-visible">
              <ServiceStorefront look={look} mode="phone" />
            </PhoneFrame>
          </div>
        ) : (
          <div className="theme-light py-2">
            <BrowserFrame url={store.link ? `${store.link}.gestoria24.com` : store.name}>
              <ServiceStorefront look={look} mode="web" />
            </BrowserFrame>
          </div>
        )
      }
    </PreviewShell>
  )
}

/** «Así lo ve tu clienta»: el servicio en un celular, y «Vista previa» para verlo más grande. */
export function ServicePreviewCard({ look, note }: { look: ServiceLook; note: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <div className="flex flex-col gap-3">
        {/* Se desplaza y se toca como un celular de verdad: nada de aquí agenda. */}
        <div className="theme-light flex h-[41rem] sm:h-[44rem]">
          <PhoneFrame height={800} className="overflow-visible">
            <ServiceStorefront look={look} mode="phone" />
          </PhoneFrame>
        </div>
        <Button
          type="button"
          variant="outline"
          className="self-start max-sm:min-h-11"
          onClick={() => setOpen(true)}
        >
          <Eye aria-hidden />
          Vista previa
        </Button>
      </div>
      {open ? (
        <ServicePreviewDrawer look={look} note={note} onClose={() => setOpen(false)} />
      ) : null}
    </>
  )
}
