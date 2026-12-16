import {
  Button,
  Checkbox,
  cn,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@shared/ui"
import {
  DatePickerButton,
  FormFieldGroup,
  formatDayShort,
  LoadingState,
  PersonAvatar,
  RadioChips,
  useAppForm,
  useFieldContext,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import {
  keepPreviousData,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query"
import { CalendarClock, CircleAlert, Plus, Trash2 } from "lucide-react"
import { type ReactNode, useEffect, useId, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import { CASH_KEY } from "./lib/cash"
import { plural } from "./lib/customers"
import {
  bySlotStart,
  type Courier,
  DISPATCH_KEY,
  noticeLink,
  noticeText,
  type Slot,
} from "./lib/dispatch"
import { firstName, HOME_KEY, longDay } from "./lib/home"
import {
  type Balance,
  dayName,
  MISSED_MOTIVES,
  MISSED_REASONS,
  type MissedMotive,
  nextDay,
  type OrderDetail,
  type OrderState,
  type PayChange,
  storeToday,
  tripText,
} from "./lib/orders"
import {
  cashOnDoor,
  type DeliveryMethod,
  type DeliveryType,
  money,
  moneyInput,
  type PaymentMethod,
  readMoney,
} from "./lib/store"
import { ActionForm, type Destination, useInDrawer } from "./order/drawer"
import {
  NOTICE_HELP,
  NOTICE_LABEL,
  NoticeField,
  NoticeText,
  useNoticePreview,
} from "./order/notice"
import { FactList, FactRow, ReceiptCheckNote, ReceiptImage, shrinkPhoto } from "./parts"
import { useStoreContext } from "./stores"

/**
 * Lo que se hace con una entrega (entrega 3 del lienzo «gestorIA como odentIA», tableros 6, 17 y
 * 24), igual desde Despachos y desde el pedido: «Salió», «Entregado», «No se entregó», «Pasar a…»,
 * «Cambiar repartidor», el envío por agencia y «Avisar». Cada uno es la operación del pedido en el
 * servidor; aquí solo se elige y se dice lo que pasa.
 *
 * Cada paso es un formulario común (`useAppForm`) que se muestra en el cajón «pedido + lo que
 * toca» (`order/drawer.tsx`, decisión 13 del lienzo de Pedidos), con el pedido a la vista: Pedidos,
 * su página, Inicio y Despachos abren ese cajón. Lo que el servidor rechaza se dice en su campo.
 *
 * «Pasar a…» es la única forma de mover una entrega: sin arrastrar, con teclado y en el celular.
 */

/** Lo que estas acciones necesitan de una entrega: lo tienen la fila de Despachos y el pedido. */
export interface DeliveryTarget {
  id: string
  number: string
  state: OrderState
  customerName: string
  customerPhone: string | null
  deliveryType: DeliveryType
  deliverOn: string | null
  slot: Slot | null
  courierId: string | null
  courierName: string | null
  agency: string | null
  tracking: string | null
  totalCents: number
  paymentName: string
  balance: Balance
  /** Con cuánto dijo que paga en efectivo y el vuelto: «Recibí S/» viene lleno con eso. */
  change?: PayChange | null
}

/** La entrega de un pedido abierto, para estas acciones. */
export function targetOf(order: OrderDetail): DeliveryTarget {
  return order
}

/** Las agencias de siempre (tablero 17); otra se escribe. */
export const AGENCIES = ["Shalom", "Olva Courier", "Marvisur"] as const

/** Los medios de pago, las franjas y los repartidores de la tienda. */
export function useDeliveryOptions() {
  const { store } = useStoreContext()
  const query = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{
        payments: PaymentMethod[]
        deliveries: DeliveryMethod[]
        slots?: Slot[]
        couriers?: Courier[]
      }>(`/api/stores/${store.id}/payments-and-delivery`),
  })
  return {
    payments: query.data?.payments ?? [],
    slots: query.data?.slots ?? [],
    couriers: query.data?.couriers ?? [],
    /** Todavía no llegan: el formulario espera para empezar con lo que ya tiene la entrega. */
    isPending: query.isPending,
  }
}

/**
 * Los medios de la tienda para un pago o para devolver dinero, con el del pedido primero (por su id,
 * como el servidor): `proof`, `on_delivery`… los de esa forma (el del pedido aunque se haya
 * apagado); `refund`, los encendidos con que se devuelve a mano (no el link). El servidor los
 * vuelve a comprobar.
 */
export function usePaymentMethodsFor(
  own: { paymentMethodId: string | null; paymentName: string },
  use: PaymentMethod["collection"] | "refund",
) {
  const { payments, isPending } = useDeliveryOptions()
  // El del pedido, por su id; uno de antes, sin id, por su nombre.
  const isOwn = (m: PaymentMethod) =>
    own.paymentMethodId ? m.id === own.paymentMethodId : m.name === own.paymentName
  // Para devolver vale también la pasarela (se devuelve en su panel y aquí se anota), al final: lo
  // que se propone es Yape, Plin o la transferencia, como en el servidor (`refundMethodIn`).
  const usable = payments
    .filter((m) =>
      use === "refund" ? m.isActive : m.collection === use && (m.isActive || isOwn(m)),
    )
    .sort((a, b) =>
      use === "refund" ? Number(a.collection === "link") - Number(b.collection === "link") : 0,
    )
  const mine = usable.find((m) => isOwn(m) && !(use === "refund" && m.collection === "link"))
  const methods = mine ? [mine, ...usable.filter((m) => m !== mine)] : usable
  return { methods, proposed: methods[0], isPending }
}

/**
 * Lo que cambia una operación de un pedido, de su cambio o de un reclamo: esos pedidos (sin
 * `orderIds`, todos los que estén en pantalla), Pedidos, Despachos y su número en el menú, Inicio y
 * Caja. Todos dicen lo mismo.
 */
export function refreshOrderViews(
  queryClient: QueryClient,
  storeId: string,
  orderIds?: (string | null | undefined)[],
) {
  const orders = orderIds
    ? orderIds.filter((id): id is string => Boolean(id)).map((id) => ["pedido", storeId, id])
    : [["pedido", storeId]]
  return Promise.all(
    [
      ...orders,
      ["pedidos", storeId],
      DISPATCH_KEY(storeId),
      ["despachos-resumen", storeId],
      HOME_KEY(storeId),
      CASH_KEY(storeId),
    ].map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  )
}

/**
 * Una operación de la entrega. Al terminar se ponen al día el pedido, Pedidos, Despachos, su número
 * en el menú y Caja: todos dicen lo mismo.
 */
export function useDeliveryAction(orderId: string, onDone?: () => void) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({
      path,
      body,
      form,
    }: {
      path: string
      body?: unknown
      form?: FormData
      done?: string
    }) =>
      api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${orderId}/${path}`, {
        method: "POST",
        ...(form ? { form } : { body: body ?? {} }),
      }),
    onSuccess: async (data, vars) => {
      queryClient.setQueryData(["pedido", store.id, orderId], data.order)
      await Promise.all([
        // Lo que devuelve una operación no trae lo que le toca a quien mira: se vuelve a pedir.
        refreshOrderViews(queryClient, store.id, [orderId]),
        queryClient.invalidateQueries({ queryKey: ["pagos-y-entregas", store.id] }),
      ])
      if (vars.done) toast.success(vars.done)
      onDone?.()
    },
  })
}

export type DeliveryStep =
  | "shipped"
  | "delivered"
  | "not_delivered"
  | "reschedule"
  | "courier"
  | "elegir"
  | "shipping"
  | "notify"

/** El paso de una entrega, en el cajón del pedido. */
export function DeliveryStepForm({
  target,
  step,
  onClose,
  destination,
  proposedDay,
}: {
  target: DeliveryTarget
  step: DeliveryStep | null
  onClose: () => void
  /** «Pasar a…» ya lleno: adónde se soltó la entrega en Despachos. */
  destination?: Destination
  /** «Pasar a…» con el día ya propuesto (lo que quedó en un feriado). */
  proposedDay?: string
}) {
  switch (step) {
    case "shipped":
      return <ShipDialog target={target} onClose={onClose} />
    case "shipping":
      return <ShipDialog target={target} onClose={onClose} later />
    case "delivered":
      return <DeliverDialog target={target} onClose={onClose} />
    case "not_delivered":
      return <MissedDialog target={target} onClose={onClose} />
    case "reschedule":
      return (
        <MoveDialog
          target={target}
          onClose={onClose}
          destination={destination}
          proposedDay={proposedDay}
        />
      )
    case "elegir":
      return <MoveDialog target={target} onClose={onClose} choose />
    case "courier":
      return <CourierDialog target={target} onClose={onClose} />
    case "notify":
      return <NoticeDialog target={target} onClose={onClose} />
    default:
      return null
  }
}

/* ------------------------------------------------------------------------------- piezas */

/** «Hoy», «Mañana» y el calendario para otro día (desde hoy, el de la tienda). */
function DayButtons({
  today,
  value,
  onChange,
  invalid,
  describedBy,
}: {
  today: string
  value: string
  onChange: (day: string) => void
  invalid?: boolean
  describedBy?: string
}) {
  const tomorrow = nextDay(today)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        className="touch:min-h-11"
        variant={value === today ? "default" : "outline"}
        aria-pressed={value === today}
        onClick={() => onChange(today)}
      >
        Hoy
      </Button>
      <Button
        type="button"
        size="sm"
        className="touch:min-h-11"
        variant={value === tomorrow ? "default" : "outline"}
        aria-pressed={value === tomorrow}
        onClick={() => onChange(tomorrow)}
      >
        Mañana
      </Button>
      {/* Con «Hoy» o «Mañana» marcado, el calendario no repite ese día: dice «Otro día». */}
      <DatePickerButton
        value={value === today || value === tomorrow ? "" : value}
        onChange={onChange}
        min={today}
        placeholder="Otro día"
        aria-label="Otro día"
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className="min-w-44 touch:min-h-11"
      />
    </div>
  )
}

/**
 * Hoy, mañana u otro día dentro de un formulario: va dentro de `form.AppField`, que le da el dato,
 * y dice su error debajo del grupo.
 */
export function DayField({ today, legend = "Día de entrega" }: { today: string; legend?: string }) {
  const field = useFieldContext<string>()
  return (
    <FormFieldGroup legend={legend}>
      {(control) => (
        <DayButtons
          today={today}
          value={field.state.value}
          onChange={(day) => field.handleChange(day)}
          invalid={control.invalid}
          describedBy={control.describedBy}
        />
      )}
    </FormFieldGroup>
  )
}

const slotKey = (slot: Pick<Slot, "start" | "end"> | null) =>
  slot ? `${slot.start}-${slot.end}` : ""

/** «Sin franja» en el formulario. */
const NO_SLOT = "sin"

/**
 * Las franjas para elegir: las de la tienda y la que ya tiene, aunque la tienda la haya quitado,
 * por hora de inicio.
 */
function slotOptions(slots: Slot[], current: Slot | null): Slot[] {
  return bySlotStart(
    current && !slots.some((s) => slotKey(s) === slotKey(current)) ? [...slots, current] : slots,
  )
}

function slotOf(key: string, options: Slot[]): Slot | null {
  return key === NO_SLOT ? null : (options.find((s) => slotKey(s) === key) ?? null)
}

/**
 * La franja: una de las de la tienda o «Sin franja», en pastillas. Sin franjas configuradas, no se
 * muestra. Va dentro de `form.AppField`.
 */
function SlotField({ options }: { options: Slot[] }) {
  const field = useFieldContext<string>()
  if (options.length === 0) return null
  return (
    <FormFieldGroup legend="Franja">
      {(control) => (
        <RadioChips
          aria-label="Franja"
          aria-describedby={control.describedBy}
          invalid={control.invalid}
          onBlur={control.onBlur}
          value={field.state.value}
          onChange={(key) => field.handleChange(key)}
          options={[
            ...options.map((slot) => ({ value: slotKey(slot), label: slot.label })),
            { value: NO_SLOT, label: "Sin franja" },
          ]}
        />
      )}
    </FormFieldGroup>
  )
}

/** Lo que se elige como repartidor, como lo pide el servidor. */
type CourierPick = { courierId: string } | { userId: string } | { name: string } | null

const NEW = "nuevo"

function pickOf(value: string, name: string): CourierPick {
  if (value === "") return null
  if (value === NEW) return { name: name.trim() }
  if (value.startsWith("c:")) return { courierId: value.slice(2) }
  return { userId: value.slice(2) }
}

/**
 * Lo que se le manda al servidor para darle la entrega a un repartidor de la lista (el del equipo,
 * por su cuenta): lo que elige «Elegir repartidor» en el pedido del chat.
 */
export function courierPickOf(courier: Courier): CourierPick {
  return pickOf(courier.team ? `u:${courier.userId}` : `c:${courier.id}`, "")
}

/** Lo que se manda al servidor por una pastilla elegida (`courierChipOptions`). */
export const courierPickOfChip = (value: string): CourierPick => pickOf(value, "")

/** La pastilla de quien lo lleva ahora. */
export const courierChipOf = (
  target: Pick<DeliveryTarget, "courierId">,
  couriers: Courier[],
): string => courierInitial(target, couriers)

/** «Otro: escribe el nombre». */
export const OTHER_COURIER = NEW

/** Quién lo lleva ahora, como opción de la lista. */
function courierInitial(target: Pick<DeliveryTarget, "courierId">, couriers: Courier[]): string {
  const own = couriers.find((c) => c.id !== null && c.id === target.courierId)
  return target.courierId
    ? own
      ? own.team
        ? `u:${own.userId}`
        : `c:${own.id}`
      : `c:${target.courierId}`
    : ""
}

/**
 * Las pastillas: los repartidores (los que reparten y tienen su cupo), quien lo lleva ahora y
 * «Otro…». El resto del equipo y alguien de fuera se eligen dentro de «Otro…» (`teamOptions`): así
 * la lista no crece con cada persona de la tienda.
 */
function courierOptions(
  couriers: Courier[],
  current: Pick<DeliveryTarget, "courierId" | "courierName">,
) {
  const listed = couriers.some((c) => c.id !== null && c.id === current.courierId)
  return [
    { value: "", label: "Sin repartidor" },
    ...couriers
      .filter((c) => c.id !== null)
      .map((c) => ({ value: c.team ? `u:${c.userId}` : `c:${c.id}`, label: c.name })),
    ...(current.courierId && !listed
      ? [{ value: `c:${current.courierId}`, label: current.courierName ?? "Quien lo lleva" }]
      : []),
    { value: NEW, label: "Otro…" },
  ]
}

/** Dentro de «Otro…»: alguien del equipo que todavía no reparte, o un nombre escrito. */
function teamOptions(couriers: Courier[]) {
  return [
    ...couriers
      .filter((c) => c.id === null && c.userId)
      .map((c) => ({ value: `u:${c.userId}`, label: `${c.name} (del equipo)` })),
    { value: NEW, label: "Otra persona: escribe el nombre" },
  ]
}

const COURIER_NAME_HELP =
  "Queda para la próxima vez. Cuando entre con su propia app, sus entregas siguen con su nombre."

/** El repartidor en el formulario: lo elegido en la lista y, con «Otro», el nombre escrito. */
interface CourierValue {
  choice: string
  name: string
}

/** «Otro: escribe el nombre» sin nombre. */
function checkCourier(courier: CourierValue, ctx: z.RefinementCtx) {
  if (courier.choice === NEW && courier.name.trim() === "")
    ctx.addIssue({
      code: "custom",
      path: ["courier"],
      message: "Escribe el nombre de quien lo lleva",
    })
}

const courierShape = z.object({ choice: z.string(), name: z.string() })

/** Lo que se le manda al servidor, solo si cambió quién lo lleva. */
function courierBody(courier: CourierValue, initial: string) {
  const changed = courier.choice !== initial || courier.choice === NEW
  return changed ? { courier: pickOf(courier.choice, courier.name) } : {}
}

/** Lo que dice el servidor de cada repartidor ese día (y en esa franja): su cupo o que no viene. */
export interface CourierPlace {
  id: string
  name: string
  load: number
  perSlot: number | null
  full: boolean
  absent: boolean
  /** Cuántas lleva en todo el día (sin franja elegida). */
  dayLoad?: number
}

/**
 * Lo que se dice junto al nombre, igual en «Pasar a…», «Cambiar repartidor», «No se entregó» y la
 * Bandeja: «no viene», el cupo de la franja («3 de 3») o cuántas lleva ese día; «Libre» sin nada.
 */
export function courierPlaceWord(place: CourierPlace | undefined, slotted: boolean): string | null {
  if (!place) return null
  if (place.absent) return "no viene"
  if (slotted && place.perSlot !== null) return `${place.load} de ${place.perSlot}`
  const load = slotted ? place.load : (place.dayLoad ?? place.load)
  return load ? plural(load, "entrega", "entregas") : "Libre"
}

/** Las pastillas del repartidor: la etiqueta de cada uno con lo que dice el servidor de ese día. */
export function courierChipOptions(
  couriers: Courier[],
  current: Pick<DeliveryTarget, "courierId" | "courierName">,
  places: CourierPlace[] | undefined,
  slotted: boolean,
) {
  return courierOptions(couriers, current).map((option) => {
    const id = option.value.startsWith("c:")
      ? option.value.slice(2)
      : option.value.startsWith("u:")
        ? (couriers.find((c) => c.userId === option.value.slice(2))?.id ?? null)
        : null
    const word = courierPlaceWord(
      places?.find((p) => p.id === id),
      slotted,
    )
    return { value: option.value, label: word ? `${option.label} · ${word}` : option.label }
  })
}

/** Lo que dice el servidor de cada repartidor ese día y en esa franja (para sus pastillas). */
export function useCourierPlaces(orderId: string, day: string | null, slot: Slot | null) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ["lugar", store.id, orderId, day, slotKey(slot)],
    queryFn: () =>
      api<{ holiday: string | null; couriers: CourierPlace[] }>(
        `/api/stores/${store.id}/dispatch/availability?${new URLSearchParams({
          day: day ?? "",
          order: orderId,
          ...(slot ? { slot: `${slot.start}-${slot.end}` } : {}),
        })}`,
      ),
    placeholderData: keepPreviousData,
    enabled: Boolean(day) && store.permissions.includes("deliveries"),
  })
}

/**
 * El repartidor y, con «Otro», su nombre: un solo dato del formulario (va dentro de
 * `form.AppField`), con su error debajo de los dos. Son pastillas, como la franja y la forma de
 * entrega en Vender; con `places`, cada una dice su cupo o que no viene ese día.
 */
function CourierField({
  couriers,
  target,
  places,
  slotted = false,
}: {
  couriers: Courier[]
  target: Pick<DeliveryTarget, "courierId" | "courierName">
  places?: CourierPlace[]
  slotted?: boolean
}) {
  const field = useFieldContext<CourierValue>()
  const value = field.state.value
  const options = courierChipOptions(couriers, target, places, slotted)
  const team = teamOptions(couriers)
  // Alguien del equipo sin cupo, elegido dentro de «Otro…»: la pastilla marcada es «Otro…».
  const inOther =
    value.choice === NEW || team.some((t) => t.value === value.choice && t.value !== NEW)
  const chip = inOther && !options.some((o) => o.value === value.choice) ? NEW : value.choice
  const nameId = useId()
  const whoId = useId()
  return (
    <FormFieldGroup legend="Repartidor">
      {(control) => (
        <div className="flex flex-col gap-3">
          <RadioChips
            aria-label="Repartidor"
            aria-describedby={control.describedBy}
            invalid={control.invalid && value.choice !== NEW}
            onBlur={control.onBlur}
            value={chip}
            onChange={(next) => field.handleChange({ ...value, choice: next })}
            options={options}
          />
          {chip === NEW && team.length > 1 ? (
            <Field>
              <FieldLabel htmlFor={whoId}>Quién lo lleva</FieldLabel>
              <Select
                items={Object.fromEntries(team.map((t) => [t.value, t.label]))}
                value={value.choice}
                onValueChange={(next) =>
                  field.handleChange({ ...value, choice: next == null ? NEW : String(next) })
                }
              >
                <SelectTrigger id={whoId} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {team.map((t) => (
                    <SelectItem key={t.value} value={t.value}>
                      {t.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </Field>
          ) : null}
          {value.choice === NEW ? (
            <Field data-invalid={control.invalid || undefined}>
              <FieldLabel htmlFor={nameId}>Nombre de quien lo lleva</FieldLabel>
              <Input
                id={nameId}
                value={value.name}
                maxLength={80}
                autoFocus
                aria-invalid={control.invalid || undefined}
                aria-describedby={[`${nameId}-ayuda`, control.describedBy]
                  .filter(Boolean)
                  .join(" ")}
                onChange={(event) => field.handleChange({ ...value, name: event.target.value })}
              />
              <FieldDescription id={`${nameId}-ayuda`}>{COURIER_NAME_HELP}</FieldDescription>
            </Field>
          ) : null}
        </div>
      )}
    </FormFieldGroup>
  )
}

/* ----------------------------------------------------------------------------- los pasos */

/** «Salió» (o, después, la agencia y su número): por agencia, con cuál va y su número de envío. */
function ShipDialog({
  target,
  onClose,
  later = false,
}: {
  target: DeliveryTarget
  onClose: () => void
  later?: boolean
}) {
  const { store } = useStoreContext()
  const parcel = target.deliveryType === "ParcelService"
  const known = target.agency && AGENCIES.includes(target.agency as (typeof AGENCIES)[number])
  const action = useDeliveryAction(target.id, onClose)
  const chosenAgency = (value: { agency: string; otherAgency: string }) =>
    value.agency === NEW ? value.otherAgency.trim() : value.agency
  const form = useAppForm({
    defaultValues: {
      agency: target.agency ? (known ? target.agency : NEW) : "",
      otherAgency: known ? "" : (target.agency ?? ""),
      tracking: target.tracking ?? "",
      notify: true,
    },
    validators: {
      onSubmit: z
        .object({
          agency: z.string(),
          otherAgency: z.string(),
          tracking: z.string(),
          notify: z.boolean(),
        })
        .superRefine((value, ctx) => {
          // Después, se anota al menos una de las dos cosas.
          if (later && !chosenAgency(value) && !value.tracking.trim())
            ctx.addIssue({
              code: "custom",
              path: ["tracking"],
              message: "Anota la agencia o el número de envío",
            })
        }),
    },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({
        path: later ? "shipping" : "shipped",
        body: {
          agency: parcel ? chosenAgency(value) : "",
          tracking: value.tracking,
          ...(later ? {} : { notify: value.notify }),
        },
        done: later ? "Envío anotado" : "En camino",
      })
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) =>
      key === "agency" && form.state.values.agency === NEW ? "otherAgency" : undefined,
  })
  const otherAgency = useStore(form.store, (s) => s.values.agency) === NEW
  const shipValues = useStore(form.store, (s) => s.values)
  // «Va en camino»: lo que le llega, con la agencia y el número que se anotan (no al corregirlos).
  const shipPreview = useNoticePreview(
    { order: target.id },
    later
      ? null
      : {
          type: "shipped",
          agency: parcel ? chosenAgency(shipValues) || null : null,
          tracking: shipValues.tracking.trim() || null,
        },
  )
  // Por agencia no se envía sin el total pagado (el servidor también lo rechaza: `NOT_PAID`).
  const unpaid = parcel && !later && !target.balance.paid
  const missing =
    target.balance.dueCents > 0 ? target.balance.dueCents : target.balance.pendingCents
  return (
    <ActionForm
      {...surface}
      submitDisabled={unpaid}
      title={later ? `Envío por agencia · ${target.number}` : `El pedido ${target.number} salió`}
      description={
        later
          ? "La agencia y el número de envío que te dio. Con el número, cualquiera lo sigue en la página de la agencia."
          : parcel
            ? "Pasa a «En camino». Anota con qué agencia va; el número de envío lo puedes anotar después."
            : "Pasa a «En camino». Si tiene número de envío, anótalo."
      }
      submitLabel={later ? "Guardar" : "Salió"}
    >
      <FieldGroup className="gap-3">
        {unpaid ? (
          <p role="status" className="rounded-lg bg-warning-soft px-3 py-2 text-sm">
            Por agencia no se envía sin el total pagado.
            {missing > 0 ? <b className="ml-1">Falta {money(missing, store.currency)}.</b> : null}
          </p>
        ) : null}
        {parcel ? (
          <>
            <form.AppField name="agency">
              {(field) => (
                <field.SelectField
                  label="Agencia"
                  options={[
                    { value: "", label: "Elige la agencia" },
                    ...AGENCIES.map((a) => ({ value: a, label: a })),
                    { value: NEW, label: "Otra: escribe cuál" },
                  ]}
                />
              )}
            </form.AppField>
            {otherAgency ? (
              <form.AppField name="otherAgency">
                {(field) => <field.TextField label="¿Cuál agencia?" maxLength={60} autoFocus />}
              </form.AppField>
            ) : null}
          </>
        ) : null}
        <form.AppField name="tracking">
          {(field) => (
            <field.TextField
              label={later ? "Número de envío" : "Número de envío (opcional)"}
              maxLength={80}
              description={parcel ? "El código de seguimiento que te da la agencia." : undefined}
            />
          )}
        </form.AppField>
        {later ? null : (
          <form.AppField name="notify">
            {(field) => <NoticeField field={field} preview={shipPreview} />}
          </form.AppField>
        )}
      </FieldGroup>
    </ActionForm>
  )
}

interface DoorLine {
  key: number
  methodId: string
  amount: string
}

/**
 * «Entregado». Sin pago confirmado no se entrega (tablero 24): si falta cobrar, se anota aquí lo
 * cobrado, con cada medio, y tiene que ser todo lo que falta; un pago por confirmar se confirma
 * antes, en este mismo paso.
 */
function DeliverDialog({ target, onClose }: { target: DeliveryTarget; onClose: () => void }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const due = target.balance.dueCents
  const pending = target.balance.pendingCents
  const options = useDeliveryOptions()
  const methods = options.payments.filter(
    (m) => m.collection === "on_delivery" && (m.isActive || m.name === target.paymentName),
  )
  const first = (methods.find((m) => m.name === target.paymentName) ?? methods[0])?.id ?? ""
  const action = useDeliveryAction(target.id, onClose)
  const charge = due > 0
  const filledOf = (lines: DoorLine[]) =>
    lines.map((line) => ({
      methodId: line.methodId || first,
      amountCents: readMoney(line.amount, cur) ?? 0,
    }))
  const sumOf = (lines: DoorLine[]) =>
    filledOf(lines).reduce((total, line) => total + line.amountCents, 0)
  // «Recibí S/» es del efectivo: con un solo medio, y que sea efectivo.
  const cashOnly = (lines: DoorLine[]) =>
    lines.length === 1 && cashOnDoor(methods.find((m) => m.id === (lines[0]?.methodId || first)))
  const form = useAppForm({
    // El medio de siempre llega con los medios de la tienda: sin tocar nada, el formulario lo toma.
    defaultValues: {
      lines: [{ key: 0, methodId: first, amount: moneyInput(due, cur) }] as DoorLine[],
      voucher: null as File | null,
      // Con cuánto dijo que paga (decisión 5): «Recibí S/» viene lleno con eso.
      tendered:
        target.change?.paysWithCents && target.change.paysWithCents >= due
          ? moneyInput(target.change.paysWithCents, cur)
          : "",
      notify: true,
    },
    validators: {
      onSubmit: z
        .object({
          lines: z.array(z.object({ key: z.number(), methodId: z.string(), amount: z.string() })),
          voucher: z.custom<File | null>(),
          tendered: z.string(),
          notify: z.boolean(),
        })
        .superRefine((value, ctx) => {
          // Sin todo el pago no se entrega: lo anotado es justo lo que falta, sin el vuelto.
          if (charge && sumOf(value.lines) !== due)
            ctx.addIssue({
              code: "custom",
              path: ["lines", value.lines.length - 1, "amount"],
              message: `Lo cobrado tiene que sumar ${money(due, cur)}.`,
            })
          const tendered = readMoney(value.tendered, cur)
          if (cashOnly(value.lines) && value.tendered.trim() && (!tendered || tendered < due))
            ctx.addIssue({
              code: "custom",
              path: ["tendered"],
              message: `Escribe cuánto te dio: al menos ${money(due, cur)}`,
            })
        }),
    },
    onSubmit: async ({ value }) => {
      const tendered = cashOnly(value.lines) ? readMoney(value.tendered, cur) : null
      const body = {
        notify: value.notify,
        ...(charge
          ? { payments: filledOf(value.lines), ...(tendered ? { tenderedCents: tendered } : {}) }
          : {}),
      }
      if (charge && value.voucher) {
        const data = new FormData()
        data.set("datos", JSON.stringify(body))
        data.set("voucher", await shrinkPhoto(value.voucher))
        await action.mutateAsync({ path: "delivered", form: data, done: "Entregado" })
      } else await action.mutateAsync({ path: "delivered", body, done: "Entregado" })
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) =>
      key === "collectedCents"
        ? `lines[${form.state.values.lines.length - 1}].amount`
        : key === "tenderedCents"
          ? "tendered"
          : undefined,
  })
  const lines = useStore(form.store, (s) => s.values.lines)
  const tenderedText = useStore(form.store, (s) => s.values.tendered)
  const sum = sumOf(lines)
  const cash = cashOnly(lines)
  const tendered = readMoney(tenderedText, cur)
  const card = filledOf(lines).some(
    (line) => methods.find((m) => m.id === line.methodId)?.typeCode === "48",
  )
  const deliverPreview = useNoticePreview({ order: target.id }, { type: "delivered" })

  return (
    <ActionForm
      {...surface}
      isLoading={charge && options.isPending}
      title={
        pending > 0
          ? `Antes de entregar · ${target.number}`
          : charge
            ? `Cobrar ${money(due, cur)} y entregar`
            : `El pedido ${target.number} llegó`
      }
      description={
        pending > 0
          ? `Hay un pago de ${money(pending, cur)} por confirmar. Sin pago confirmado no se entrega: mira la captura y confírmalo aquí mismo; si no coincide, dilo en el pedido.`
          : charge
            ? due < target.totalCents
              ? `Falta cobrar ${money(due, cur)} de ${money(target.totalCents, cur)}. Anota lo que cobraste y con qué: queda a nombre de quien lo llevó.`
              : `Anota lo que cobraste y con qué: queda a nombre de quien lo llevó.`
            : "Pasa a «Entregado»."
      }
      submitLabel={charge ? `Cobré ${money(sum, cur)} y entregué` : "Entregado"}
      // Con un pago por confirmar, o sin un medio para cobrar en la puerta, todavía no se entrega.
      submitDisabled={pending > 0 || (charge && methods.length === 0)}
    >
      {pending > 0 ? (
        <PendingPayments target={target} />
      ) : charge ? (
        <FieldGroup className="gap-3">
          {methods.length === 0 && !options.isPending ? (
            <p className="text-sm text-warning">
              La tienda no tiene un medio para cobrar al recibir. Agrégalo en Ajustes, en Cobros.
            </p>
          ) : null}
          <form.AppField name="lines" mode="array">
            {(linesField) => (
              <>
                {linesField.state.value.map((line, i) => (
                  <div key={line.key} className="flex items-start gap-2">
                    <form.AppField name={`lines[${i}].methodId`}>
                      {(field) => (
                        <field.SelectField
                          className="min-w-0 flex-1"
                          label={linesField.state.value.length > 1 ? `Medio ${i + 1}` : "Medio"}
                          options={methods.map((m) => ({ value: m.id, label: m.name }))}
                        />
                      )}
                    </form.AppField>
                    <form.AppField name={`lines[${i}].amount`}>
                      {(field) => (
                        <field.Control label="Cobraste" className="w-32">
                          {(control) => (
                            <MoneyInput
                              control={control}
                              currency={cur}
                              value={field.state.value}
                              onChange={field.handleChange}
                            />
                          )}
                        </field.Control>
                      )}
                    </form.AppField>
                    {linesField.state.value.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="mt-6"
                        aria-label={`Quitar el medio ${i + 1}`}
                        onClick={() => linesField.removeValue(i)}
                      >
                        <Trash2 aria-hidden />
                      </Button>
                    ) : null}
                  </div>
                ))}
                {linesField.state.value.length < 3 && methods.length > 1 ? (
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-fit"
                    onClick={() => {
                      const all = linesField.state.value
                      linesField.pushValue({
                        key: Math.max(...all.map((one) => one.key)) + 1,
                        methodId:
                          methods.find((m) => !all.some((one) => (one.methodId || first) === m.id))
                            ?.id ?? first,
                        amount: moneyInput(Math.max(0, due - sumOf(all)), cur),
                      })
                    }}
                  >
                    <Plus aria-hidden />
                    Agregar otro medio
                  </Button>
                ) : null}
              </>
            )}
          </form.AppField>
          <p
            className={`text-sm ${sum === due ? "text-muted-foreground" : "text-warning"}`}
            role={sum === due ? undefined : "status"}
          >
            {sum === due
              ? `Suma ${money(sum, cur)}: es lo que falta.`
              : sum < due
                ? `Faltan ${money(due - sum, cur)}: sin todo el pago no se entrega.`
                : `Es ${money(sum - due, cur)} más de lo que falta: anota solo lo que debía, sin el vuelto.`}
          </p>
          {cash ? (
            <div className="flex flex-col gap-1.5">
              <form.AppField name="tendered">
                {(field) => (
                  <field.Control
                    label="Recibí (opcional)"
                    description="Con cuánto te pagó en efectivo: lo que sobra es su vuelto."
                    className="max-w-52"
                  >
                    {(control) => (
                      <MoneyInput
                        control={control}
                        currency={cur}
                        value={field.state.value}
                        onChange={field.handleChange}
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
              {tendered && tendered > due ? (
                <p className="text-sm" role="status">
                  Su vuelto: <b className="tabular-nums">{money(tendered - due, cur)}</b>
                </p>
              ) : null}
            </div>
          ) : null}
          {card ? (
            <form.AppField name="voucher">
              {(field) => (
                <div className="flex flex-col gap-1.5">
                  <field.Control
                    label="Foto del voucher del POS"
                    description="Toma o sube la foto del voucher aprobado. Queda en el pedido; la clienta no la ve."
                  >
                    {(control) => (
                      <input
                        {...control.props}
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        className="text-sm"
                        onChange={(e) => field.handleChange(e.target.files?.[0] ?? null)}
                      />
                    )}
                  </field.Control>
                  {!field.state.value ? (
                    <p
                      role="status"
                      className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs text-warning-soft-foreground"
                    >
                      Si no puedes tomarla, puedes entregar igual: el pago quedará marcado «Sin foto
                      del voucher» para revisarlo en Caja con tu POS.
                    </p>
                  ) : null}
                </div>
              )}
            </form.AppField>
          ) : null}
          <p className="text-xs text-muted-foreground">
            ¿Pagó con una billetera al número de la tienda? Anota su captura en el pedido y
            confírmala: así queda el pago confirmado antes de entregar.
          </p>
        </FieldGroup>
      ) : null}
      {/* «Fue entregado»: se ve antes y se puede no enviar (con lo que falta pagar, no se entrega). */}
      {pending > 0 ? null : (
        <form.AppField name="notify">
          {(field) => <NoticeField field={field} preview={deliverPreview} />}
        </form.AppField>
      )}
    </ActionForm>
  )
}

/**
 * El pago que espera a una persona, en el mismo paso de entregar (tableros 6 y 24: «¿ya te
 * pagó?»): sin pago confirmado no se entrega. Su captura se ve aquí y se confirma en «Ver y
 * confirmar», en este mismo cajón, con lo que llegó: nada se confirma en un toque.
 */
function PendingPayments({ target }: { target: DeliveryTarget }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const drawer = useInDrawer()
  const canConfirm = store.permissions.includes("payments.confirm")
  const checkId = useId()
  const detail = useQuery({
    queryKey: ["pedido", store.id, target.id],
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${target.id}`)).order,
  })
  const waiting = (detail.data?.payments ?? []).filter((p) => p.status === "to_confirm")
  return (
    <div className="flex flex-col gap-3">
      {detail.isPending ? <p className="text-sm text-muted-foreground">Cargando el pago…</p> : null}
      {waiting.map((payment) => (
        <div key={payment.id} className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
          <span className="text-sm font-medium">
            {payment.methodName} · {money(payment.amountCents, cur)}
            {payment.operation ? (
              <span className="font-normal text-muted-foreground"> · op. {payment.operation}</span>
            ) : null}
          </span>
          {payment.hasPhoto ? (
            <ReceiptImage storeId={store.id} orderId={target.id} paymentId={payment.id} />
          ) : null}
          <ReceiptCheckNote id={`${checkId}-${payment.id}`} payment={payment} currency={cur} />
          {payment.overIfConfirmedCents > 0 ? (
            <p className="text-sm text-warning">
              Con este pago se cobra {money(payment.overIfConfirmedCents, cur)} más que el total: si
              lo confirmas, queda como pago doble para revisar.
            </p>
          ) : null}
          {canConfirm ? (
            <Button
              type="button"
              variant="outline"
              className="self-start"
              onClick={() => drawer.go("confirm", { payment: payment.id, next: "delivered" })}
              aria-describedby={
                payment.check || payment.repeated.length ? `${checkId}-${payment.id}` : undefined
              }
            >
              Ver y confirmar
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              Lo confirma quien revisa los pagos de la tienda.
            </p>
          )}
        </div>
      ))}
    </div>
  )
}

/**
 * «No se entregó» (decisión 7 del lienzo de Pedidos): qué pasó en la puerta, y lo que pasa con cada
 * motivo antes de confirmar. «No estaba»: vuelve a salir el día que se elija, con su franja y quién
 * lo lleva. «No quiso recibirlo» o «No pagó en la puerta»: vuelve a la tienda sin día, con lo que dijo
 * la clienta, y «Que Sofi le avise» deja su pregunta de si lo quiere otro día. El cargo del viaje (si la regla de la tienda
 * dice que lo paga la clienta) y el texto del aviso los dice el servidor antes de guardar.
 */
function MissedDialog({ target, onClose }: { target: DeliveryTarget; onClose: () => void }) {
  const { store } = useStoreContext()
  const cur = store.currency
  const today = storeToday(store.timeZone)
  const { slots, couriers, isPending } = useDeliveryOptions()
  const options = slotOptions(slots, target.slot)
  const action = useDeliveryAction(target.id, onClose)
  const n = firstName(target.customerName)
  // Por agencia, lo que no se recoge vuelve con la agencia: solo «No estaba».
  const parcel = target.deliveryType === "ParcelService"
  // «No pagó en la puerta» solo si había algo que cobrar ahí.
  const motives = MISSED_MOTIVES.filter(
    (m) =>
      (!parcel || m.value === "no_estaba") &&
      (m.value !== "no_pago" || target.balance.dueCents > 0),
  )
  const reasonOf = (value: { choice: string; other: string }) =>
    value.choice === "otro" ? value.other.trim() : value.choice
  const form = useAppForm({
    // Quien lo lleva llega con los repartidores de la tienda: sin tocar nada, el formulario lo toma.
    defaultValues: {
      motive: "no_estaba" as MissedMotive,
      choice: MISSED_REASONS[0] as string,
      other: "",
      said: "",
      day: nextDay(today),
      slot: slotKey(target.slot) || NO_SLOT,
      courier: { choice: courierInitial(target, couriers), name: "" },
      notify: true,
    },
    validators: {
      onSubmit: z
        .object({
          motive: z.custom<MissedMotive>(),
          choice: z.string(),
          other: z.string(),
          said: z.string(),
          day: z.string(),
          slot: z.string(),
          courier: courierShape,
          notify: z.boolean(),
        })
        .superRefine((value, ctx) => {
          if (value.motive !== "no_estaba") return
          if (reasonOf(value).length < 3)
            ctx.addIssue({
              code: "custom",
              path: ["other"],
              message: "Escribe el motivo, con al menos 3 letras",
            })
          checkCourier(value.courier, ctx)
        }),
    },
    onSubmit: async ({ value }) => {
      const away = value.motive === "no_estaba"
      const slot = slotOf(value.slot, options)
      await action.mutateAsync({
        path: "not-delivered",
        body: {
          motive: value.motive,
          notify: value.notify,
          ...(away
            ? {
                reason: reasonOf(value),
                deliverOn: value.day,
                slot: slot ? { start: slot.start, end: slot.end } : null,
                ...courierBody(value.courier, courierInitial(target, couriers)),
              }
            : value.said.trim()
              ? { said: value.said.trim() }
              : {}),
        },
        done: away
          ? `Vuelve a salir ${dayName(value.day, today)}`
          : "No se entregó: vuelve a la tienda",
      })
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) => ({ reason: "other", deliverOn: "day" })[key],
  })
  const values = useStore(form.store, (s) => s.values)
  const places = useCourierPlaces(target.id, values.day, slotOf(values.slot, options))
  const back = values.motive !== "no_estaba"
  const preview = useNoticePreview(
    { order: target.id },
    {
      type: "not_delivered",
      motive: values.motive,
      ...(back ? {} : { deliverOn: values.day }),
    },
  )
  const trip = preview.data?.tripCents
  return (
    <ActionForm
      {...surface}
      isLoading={isPending}
      title={`No se entregó · ${target.number} ${target.customerName}`}
      description="Nada se anula y lo pagado sigue pagado."
      submitLabel={back ? "Vuelve a la tienda" : `Sale ${dayName(values.day, today)}`}
    >
      <FieldGroup>
        <form.AppField name="motive">
          {(field) => (
            <field.Group legend="¿Qué pasó?">
              {(control) => (
                <RadioChips
                  aria-label="¿Qué pasó?"
                  aria-describedby={control.describedBy}
                  invalid={control.invalid}
                  onBlur={control.onBlur}
                  value={field.state.value}
                  onChange={(motive) => field.handleChange(motive as MissedMotive)}
                  options={motives}
                />
              )}
            </field.Group>
          )}
        </form.AppField>
        <div className="flex flex-col gap-2 text-sm" aria-live="polite">
          <FactList>
            {back ? (
              <FactRow label="El producto">
                {target.courierName
                  ? `Vuelve a la tienda con ${target.courierName}`
                  : "Ya está en la tienda"}
              </FactRow>
            ) : (
              <FactRow label="El pedido">Vuelve a «Por salir» el día que elijas</FactRow>
            )}
            <FactRow label="El viaje">
              {trip !== undefined
                ? tripText(trip, cur)
                : preview.isError
                  ? "Lo dice la tienda al guardar"
                  : "Calculando…"}
            </FactRow>
            {back ? (
              <FactRow label="Después">Si lo quiere otro día, «Pasar a…»; si no, se anula</FactRow>
            ) : null}
          </FactList>
          {preview.data?.tripNote ? (
            <span className="text-xs text-muted-foreground">{preview.data.tripNote}</span>
          ) : null}
        </div>
        {back ? (
          <form.AppField name="said">
            {(field) => (
              <field.TextField
                label={`Lo que dijo ${n} (opcional)`}
                description="Queda en su historia."
                maxLength={300}
              />
            )}
          </form.AppField>
        ) : (
          <>
            <form.AppField name="choice">
              {(field) => (
                <field.Group legend="¿Por qué no estaba?">
                  {(control) => (
                    <RadioChips
                      aria-label="¿Por qué no estaba?"
                      aria-describedby={control.describedBy}
                      invalid={control.invalid}
                      onBlur={control.onBlur}
                      value={field.state.value}
                      onChange={(choice) => field.handleChange(choice)}
                      options={[
                        ...MISSED_REASONS.map((reason) => ({ value: reason, label: reason })),
                        { value: "otro", label: "Otro motivo" },
                      ]}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
            {values.choice === "otro" ? (
              <form.AppField name="other">
                {(field) => <field.TextField label="Escribe el motivo" maxLength={300} autoFocus />}
              </form.AppField>
            ) : null}
            <form.AppField name="day">
              {() => <DayField today={today} legend="¿Cuándo va?" />}
            </form.AppField>
            <form.AppField name="slot">{() => <SlotField options={options} />}</form.AppField>
            <form.AppField name="courier">
              {() => (
                <CourierField
                  couriers={couriers}
                  target={target}
                  places={places.data?.couriers}
                  slotted={values.slot !== NO_SLOT}
                />
              )}
            </form.AppField>
          </>
        )}
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <form.AppField name="notify">
            {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
          </form.AppField>
          <NoticeText
            on={values.notify}
            text={preview.data?.text}
            loading={preview.isFetching}
            failed={preview.isError}
          />
        </div>
      </FieldGroup>
    </ActionForm>
  )
}

/** «Pasar a hoy», «Pasar a mañana», «Pasar al jue 27»: corto, que entre en el botón del celular. */
function moveLabel(day: string, today: string): string {
  const name = dayName(day, today)
  return ["hoy", "mañana"].includes(name) ? `Pasar a ${name}` : `Pasar al ${formatDayShort(day)}`
}

/**
 * «Pasar a…»: otro día, otra franja u otro repartidor, sin anular nada. Con «Que Sofi le avise»
 * marcada (viene así, decisión 31), queda el aviso con el día nuevo, con su texto a la vista.
 * `choose`: «Elegir cómo sale», cuando gestorIA no encontró un repartidor libre. Soltada en
 * Despachos (`destination`) viene ya llena con adónde se soltó; lo que quedó en un feriado trae
 * el primer día que reparte (`proposedDay`). Antes de confirmar dice, del servidor, si ese día es
 * feriado, si quien lo lleva no viene y cuánto lleva cada uno en esa franja: avisa, no prohíbe.
 */
function MoveDialog({
  target,
  onClose,
  choose = false,
  destination,
  proposedDay,
}: {
  target: DeliveryTarget
  onClose: () => void
  choose?: boolean
  destination?: Destination
  proposedDay?: string
}) {
  const { slots, couriers, isPending } = useDeliveryOptions()
  // El formulario empieza con lo que ya tiene la entrega: espera a las franjas y los repartidores.
  if (isPending) return <LoadingState message="Cargando…" />
  return (
    <MoveForm
      target={target}
      onClose={onClose}
      choose={choose}
      destination={destination}
      proposedDay={proposedDay}
      slots={slots}
      couriers={couriers}
    />
  )
}

function MoveForm({
  target,
  onClose,
  choose,
  destination,
  proposedDay,
  slots,
  couriers,
}: {
  target: DeliveryTarget
  onClose: () => void
  choose: boolean
  destination?: Destination
  proposedDay?: string
  slots: Slot[]
  couriers: Courier[]
}) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const slotChoices = slotOptions(slots, target.slot)
  const action = useDeliveryAction(target.id, onClose)
  // Lo de adónde se soltó (o el día propuesto) gana sobre lo que ya tiene; nunca un día que pasó.
  const initialDay = destination?.day ?? proposedDay ?? target.deliverOn ?? today
  const form = useAppForm({
    defaultValues: {
      day: initialDay < today ? today : initialDay,
      slot: slotKey(destination?.slot !== undefined ? destination.slot : target.slot) || NO_SLOT,
      courier: {
        choice: courierInitial(
          {
            courierId:
              destination?.courierId !== undefined ? destination.courierId : target.courierId,
          },
          couriers,
        ),
        name: "",
      },
      notify: true,
    },
    validators: {
      onSubmit: z
        .object({ day: z.string(), slot: z.string(), courier: courierShape, notify: z.boolean() })
        .superRefine((value, ctx) => checkCourier(value.courier, ctx)),
    },
    onSubmit: async ({ value }) => {
      const slot = slotOf(value.slot, slotChoices)
      const moved = value.day !== target.deliverOn || slotKey(slot) !== slotKey(target.slot)
      await action.mutateAsync({
        path: "reschedule",
        body: {
          deliverOn: value.day,
          slot: slot ? { start: slot.start, end: slot.end } : null,
          ...courierBody(value.courier, courierInitial(target, couriers)),
          // El aviso es del día o la franja nuevos: a quién lo lleva no se le avisa.
          notify: value.notify && moved,
        },
        done: choose ? "Listo: ya tiene cómo sale" : `Sale ${dayName(value.day, today)}`,
      })
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) => (key === "deliverOn" ? "day" : undefined),
  })
  const values = useStore(form.store, (s) => s.values)
  const slot = slotOf(values.slot, slotChoices)
  const moved = values.day !== target.deliverOn || slotKey(slot) !== slotKey(target.slot)
  const preview = useNoticePreview(
    { order: target.id },
    moved
      ? {
          type: "reschedule",
          deliverOn: values.day,
          slot: slot ? { start: slot.start, end: slot.end } : null,
        }
      : null,
  )
  const place = useCourierPlaces(target.id, values.day, slot)
  // Quién lo llevaría: el elegido, por su repartidor de la tienda (el del equipo, por su cuenta).
  const chosen = values.courier.choice
  const chosenCourier = couriers.find((c) =>
    chosen.startsWith("u:") ? c.userId === chosen.slice(2) : c.id === chosen.slice(2),
  )
  const chosenId = chosen.startsWith("c:") ? chosen.slice(2) : (chosenCourier?.id ?? null)
  const who = place.data?.couriers.find((c) => c.id === chosenId)
  // Ya lleno (soltada en Despachos, el día que propone un feriado o una opción elegida): se ve en
  // la caja de «Te toca», con Confirmar, «Elegir otro» y «Dejarlo como estaba».
  const [editing, setEditing] = useState(!destination && !proposedDay)
  const confirming = !editing && !choose
  // Si el servidor rechaza lo propuesto (un repartidor que ese día no viene, por ejemplo), el error
  // es de un campo que en la caja no se ve: se vuelve a los campos para que se lea y se elija otro.
  const fieldFailed = useStore(form.store, (s) =>
    Object.values(s.fieldMeta).some((meta) => (meta?.errors?.length ?? 0) > 0),
  )
  useEffect(() => {
    if (confirming && fieldFailed) setEditing(true)
  }, [confirming, fieldFailed])
  const courierName =
    chosen === "" || chosen === NEW
      ? null
      : (chosenCourier?.name ??
        (chosen === courierInitial(target, couriers) ? target.courierName : null))
  const courierField = (
    <form.AppField name="courier">
      {() => (
        <CourierField
          couriers={couriers}
          target={target}
          places={place.data?.couriers}
          slotted={slot !== null}
        />
      )}
    </form.AppField>
  )
  // «Hoy 14–18 h», para decir adónde pasa.
  const when = `${dayName(values.day, today)}${slot ? ` ${slot.label}` : ""}`
  const toWhom =
    courierName && chosen !== courierInitial(target, couriers) ? `${courierName}, ${when}` : when
  return (
    <ActionForm
      {...surface}
      inlineButtons={confirming}
      title={
        choose
          ? "Elegir cómo sale"
          : confirming
            ? `Pasar a ${toWhom}`
            : // El pedido está a la vista (al lado, o en la cabecera): no se repite aquí.
              "Otro día u horario"
      }
      description={
        choose
          ? "Elige quién lo lleva, otra franja u otro día."
          : confirming
            ? destination
              ? "Lo soltaste ahí, pero todavía no se movió."
              : "Todavía no se movió. Confírmalo o elige otro."
            : target.deliverOn
              ? `Ahora sale ${dayName(target.deliverOn, today)}${target.slot ? `, ${target.slot.label}` : ""}. Elige cuándo va: nada se anula.`
              : "Elige cuándo sale: nada se anula."
      }
      // El botón dice qué hace y con quién: «Pasar a Lucía Torres, hoy 9–13 h».
      submitLabel={
        choose && !moved
          ? courierName
            ? `Sale con ${courierName}`
            : "Guardar cómo sale"
          : courierName
            ? `Pasar a ${courierName}, ${when}`
            : `${moveLabel(values.day, today)}${slot ? `, ${slot.label}` : ""}`
      }
    >
      <FieldGroup>
        {confirming ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" className="min-h-11 flex-1 basis-32" disabled={action.isPending}>
              {action.isPending ? "Guardando…" : "Confirmar"}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="min-h-11"
              onClick={() => setEditing(true)}
            >
              Elegir otro
            </Button>
          </div>
        ) : (
          <>
            {choose ? courierField : null}
            <form.AppField name="day">{() => <DayField today={today} />}</form.AppField>
            <form.AppField name="slot">{() => <SlotField options={slotChoices} />}</form.AppField>
            {choose ? null : courierField}
          </>
        )}
        {place.data?.holiday ? (
          <MoveWarning>
            {longDay(values.day)} es feriado ({place.data.holiday}): la tienda marcó que no reparte.
            Si lo pasas igual, sale ese día.
          </MoveWarning>
        ) : null}
        {who?.absent ? (
          <MoveWarning>{who.name} no viene ese día: elige a otro.</MoveWarning>
        ) : who?.full && who.perSlot !== null ? (
          <MoveWarning>
            {who.name} ya lleva {who.load} en esa franja, su máximo. Si lo pasas igual, lleva{" "}
            {who.load + 1}.
          </MoveWarning>
        ) : null}
        {moved ? (
          <div className="flex flex-col gap-2 rounded-xl border p-3">
            <form.AppField name="notify">
              {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
            </form.AppField>
            <NoticeText on={values.notify} text={preview.data?.text} loading={preview.isFetching} />
          </div>
        ) : null}
      </FieldGroup>
    </ActionForm>
  )
}

/** Un aviso de «Pasar a…»: dice lo que pasa; no frena. */
function MoveWarning({ children }: { children: ReactNode }) {
  return (
    <p className="flex gap-2 rounded-xl bg-warning-soft px-3 py-2.5 text-sm">
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
      <span>{children}</span>
    </p>
  )
}

/** «Cambiar repartidor»: reasigna la entrega, así que va en cajón aunque haya columna lateral. */
function CourierDialog({ target, onClose }: { target: DeliveryTarget; onClose: () => void }) {
  const { couriers, isPending } = useDeliveryOptions()
  const action = useDeliveryAction(target.id, onClose)
  const form = useAppForm({
    defaultValues: { courier: { choice: courierInitial(target, couriers), name: "" } },
    validators: {
      onSubmit: z
        .object({ courier: courierShape })
        .superRefine((value, ctx) => checkCourier(value.courier, ctx)),
    },
    onSubmit: async ({ value }) => {
      // Sin cambiar a nadie no hay nada que guardar: se cierra sin llamar al servidor.
      const changed = courierBody(value.courier, courierInitial(target, couriers))
      if (!("courier" in changed)) return onClose()
      const pick = changed.courier
      await action.mutateAsync({
        path: "courier",
        body: { courier: pick },
        done: pick ? "Repartidor cambiado" : "Sin repartidor",
      })
    },
  })
  const surface = useFormSurface(form)
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const places = useCourierPlaces(
    target.id,
    target.deliverOn && target.deliverOn > today ? target.deliverOn : today,
    target.slot,
  )
  return (
    <ActionForm
      {...surface}
      isLoading={isPending}
      title="Cambiar repartidor"
      description={
        target.courierName
          ? `Ahora lo lleva ${target.courierName}. Lo que cobre en la puerta queda a nombre de quien lo lleve.`
          : "Todavía no lo lleva nadie. Lo que cobre en la puerta queda a nombre de quien lo lleve."
      }
      submitLabel="Guardar"
    >
      <form.AppField name="courier">
        {() => (
          <CourierField
            couriers={couriers}
            target={target}
            places={places.data?.couriers}
            slotted={target.slot !== null}
          />
        )}
      </form.AppField>
    </ActionForm>
  )
}

/**
 * «Avisar» (decisión 4): el texto se ve y se cambia antes; se abre el WhatsApp de este celular con
 * él y lo envía la persona. En la historia queda «enviado por usted», no «entregado».
 */
function NoticeDialog({ target, onClose }: { target: DeliveryTarget; onClose: () => void }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const action = useDeliveryAction(target.id, onClose)
  const form = useAppForm({
    defaultValues: { text: noticeText(target, today, (cents) => money(cents, store.currency)) },
    validators: {
      onSubmit: z.object({
        text: z.string().trim().min(3, "Escribe el mensaje que le vas a enviar"),
      }),
    },
    onSubmit: async ({ value }) => {
      await action.mutateAsync({
        path: "notified",
        body: { text: value.text.trim() },
        done: "Queda como enviado por usted",
      })
    },
  })
  const surface = useFormSurface(form)
  const text = useStore(form.store, (s) => s.values.text)
  const link = noticeLink(target.customerPhone, text.trim(), store.country)
  return (
    <ActionForm
      {...surface}
      // Se abre antes de anotarlo: el navegador solo deja abrir otra ventana con el toque.
      onSubmit={(event) => {
        if (link && text.trim().length >= 3) window.open(link, "_blank", "noopener")
        surface.onSubmit(event)
      }}
      title={`Avisar a ${target.customerName}`}
      description="Se abre el WhatsApp de este celular con el mensaje escrito; lo envías tú. En la historia del pedido queda «enviado por usted», no «entregado»."
      submitLabel="Abrir WhatsApp con el aviso"
      // Sin un número que se pueda leer no hay a quién abrirle el WhatsApp.
      submitDisabled={!link}
    >
      <form.AppField name="text">
        {(field) => (
          <field.TextareaField
            label="El mensaje"
            maxLength={1000}
            rows={4}
            description={
              link
                ? "Puedes cambiarlo antes de abrir el WhatsApp."
                : target.customerPhone
                  ? "No se pudo leer su número con el país de la tienda: escríbelo con su código (+51…) en el pedido."
                  : "El pedido no tiene teléfono: escríbele desde su chat."
            }
          />
        )}
      </form.AppField>
    </ActionForm>
  )
}

/* ------------------------------------------------------------------ «Pasar a…» en la caja */

/** Una opción de «Pasar a…»: quién, qué día y qué franja. */
interface MoveOption {
  courierId: string | null
  day: string
  slot: Slot | null
}

/**
 * «Pasar a…» dentro de la caja «Te toca», como en el lienzo de Despachos: unas pocas opciones ya
 * armadas (otro repartidor el mismo día, en su franja, con su cupo; o mañana con el mismo), y al
 * elegir una, «Pasar a Lucía Torres, hoy 14–18 h» con Confirmar, «Elegir otro» y «Dejarlo como
 * estaba». Nada se mueve antes de confirmar. Soltada en Despachos (`destination`) llega ya elegida.
 * Otro día u otra franja: «Otro día u horario…» abre el formulario entero en su cajón.
 */
export function QuickMove({
  order,
  destination,
  onMore,
}: {
  order: DeliveryTarget
  destination?: Destination
  onMore: () => void
}) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  const today = storeToday(store.timeZone)
  const { slots, couriers } = useDeliveryOptions()
  const action = useDeliveryAction(order.id, drawer.done)
  const baseDay = order.deliverOn && order.deliverOn > today ? order.deliverOn : today
  const slotFrom = (s: { start: number; end: number } | null | undefined) =>
    s ? (slots.find((x) => x.start === s.start && x.end === s.end) ?? null) : null
  const [picked, setPicked] = useState<MoveOption | null>(
    destination
      ? {
          day: destination.day ?? baseDay,
          slot: destination.slot !== undefined ? slotFrom(destination.slot) : order.slot,
          courierId: destination.courierId !== undefined ? destination.courierId : order.courierId,
        }
      : null,
  )
  const [notify, setNotify] = useState(true)
  const notifyId = useId()
  const same = useCourierPlaces(order.id, baseDay, order.slot)
  const chosen = useCourierPlaces(order.id, picked?.day ?? null, picked?.slot ?? null)
  const nameOf = (id: string | null) =>
    id
      ? (couriers.find((c) => c.id === id)?.name ??
        (id === order.courierId ? order.courierName : null))
      : null
  const when = (o: MoveOption) => `${dayName(o.day, today)}${o.slot ? ` ${o.slot.label}` : ""}`
  const label = (o: MoveOption) => {
    const who = nameOf(o.courierId)
    return who ? `Pasar a ${who}, ${when(o)}` : `Pasar a ${when(o)}, sin repartidor`
  }
  const moved = picked
    ? picked.day !== order.deliverOn || slotKey(picked.slot) !== slotKey(order.slot)
    : false
  const preview = useNoticePreview(
    { order: order.id },
    picked && moved
      ? {
          type: "reschedule",
          deliverOn: picked.day,
          slot: picked.slot ? { start: picked.slot.start, end: picked.slot.end } : null,
        }
      : null,
  )
  // Las opciones del lienzo: los demás repartidores ese día, en la franja de la entrega, y mañana.
  const options: MoveOption[] = [
    ...couriers
      .filter((c) => c.id !== null && c.id !== order.courierId)
      .map((c) => ({ courierId: c.id, day: baseDay, slot: order.slot })),
    { courierId: order.courierId, day: nextDay(baseDay), slot: order.slot },
  ]
  // Lo que dice cada opción, como en el lienzo: «Tiene 2 de 3 en esa franja», o el aviso.
  const sub = (o: MoveOption) => {
    const place =
      o.day === baseDay ? same.data?.couriers.find((c) => c.id === o.courierId) : undefined
    if (!place) return { text: o.day === baseDay ? "" : "El mismo repartidor", warn: false }
    if (place.absent) return { text: `No viene ${dayName(o.day, today)}`, warn: true }
    const load = o.slot ? place.load : (place.dayLoad ?? place.load)
    if (o.slot && place.perSlot !== null)
      return {
        text: place.full
          ? `Lleno: ${place.load} de ${place.perSlot} en esa franja`
          : `Tiene ${place.load} de ${place.perSlot} en esa franja`,
        warn: place.full,
      }
    if (!load) return { text: o.slot ? "Libre en esa franja" : "Libre ese día", warn: false }
    return {
      text: `Tiene ${plural(load, "entrega", "entregas")}${o.slot ? " en esa franja" : " ese día"}`,
      warn: false,
    }
  }
  const who = picked ? chosen.data?.couriers.find((c) => c.id === picked.courierId) : undefined
  const warnings = [
    chosen.data?.holiday && picked
      ? `${longDay(picked.day)} es feriado (${chosen.data.holiday}). Si lo pasas igual, sale ese día.`
      : null,
    who?.absent ? `${who.name} no viene ${dayName(picked?.day ?? today, today)}.` : null,
    who && !who.absent && who.full && who.perSlot !== null
      ? `${who.name} ya tiene ${who.load} de ${who.perSlot} en esa franja. Puedes pasarlo igual.`
      : null,
  ].filter(Boolean) as string[]
  const confirm = () => {
    if (!picked) return
    action.mutate({
      path: "reschedule",
      body: {
        deliverOn: picked.day,
        slot: picked.slot ? { start: picked.slot.start, end: picked.slot.end } : null,
        ...(picked.courierId !== order.courierId
          ? { courier: picked.courierId ? { courierId: picked.courierId } : null }
          : {}),
        notify: notify && moved,
      },
      done: `Listo: ${label(picked).replace("Pasar a", "pasó a")}`,
    })
  }
  // El título y la explicación van en la cabecera de su caja (una sola vez); la × la cierra sin mover
  // nada, así que no hay otro «Cancelar».
  const head = picked ? label(picked) : "Pasar a…"
  const explain = picked
    ? destination
      ? "Lo soltaste ahí, pero todavía no se movió. Confírmalo o elige otro."
      : "Todavía no se movió. Confírmalo o elige otro."
    : "Elige a quién o qué día. Nada se mueve hasta que confirmes."
  const setHead = drawer.setHead
  useEffect(() => {
    setHead?.({ title: head, description: explain })
  }, [setHead, head, explain])

  if (picked)
    return (
      <div className="flex flex-col gap-3">
        {warnings.map((w) => (
          <MoveWarning key={w}>{w}</MoveWarning>
        ))}
        {moved ? (
          // Una línea, debajo de lo que se decide: el texto del aviso se ve al abrirlo.
          <label htmlFor={notifyId} className="flex min-h-11 items-center gap-2 text-sm">
            <Checkbox
              id={notifyId}
              checked={notify}
              onCheckedChange={(next) => setNotify(next === true)}
            />
            <span className="min-w-0 flex-1">{NOTICE_LABEL}</span>
          </label>
        ) : null}
        {moved && notify ? (
          <details className="-mt-2 text-sm">
            <summary className="min-h-11 cursor-pointer content-center text-muted-foreground">
              Ver el aviso
            </summary>
            <NoticeText on={notify} text={preview.data?.text} loading={preview.isFetching} />
          </details>
        ) : null}
        {action.isError ? (
          <p role="alert" className="text-sm text-danger">
            {action.error.message}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            className="min-h-11 flex-1 basis-32"
            disabled={action.isPending}
            onClick={confirm}
          >
            {action.isPending ? "Guardando…" : "Confirmar"}
          </Button>
          <Button variant="outline" className="min-h-11" onClick={() => setPicked(null)}>
            Elegir otro
          </Button>
        </div>
      </div>
    )

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-2">
        {options.map((o) => {
          const who = nameOf(o.courierId)
          const s = sub(o)
          return (
            <li key={`${o.courierId}/${o.day}`}>
              <button
                type="button"
                onClick={() => setPicked(o)}
                className="flex min-h-14 w-full items-center gap-3 rounded-xl border bg-background px-3 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40"
              >
                <PersonAvatar name={who ?? "Sin repartidor"} className="size-8" decorative />
                {/* El nombre entero y, debajo, cuándo y su cupo: en una columna angosta no se corta. */}
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">{who ?? "Sin repartidor"}</span>
                  <span className="text-xs text-muted-foreground first-letter:uppercase">
                    {when(o)}
                  </span>
                  {s.text ? (
                    <span
                      className={cn(
                        "text-xs",
                        s.warn ? "font-medium text-warning" : "text-muted-foreground",
                      )}
                    >
                      {s.text}
                    </span>
                  ) : null}
                </span>
              </button>
            </li>
          )
        })}
        {/* Lo que no está en la lista: una opción más, igual que las otras. */}
        <li>
          <button
            type="button"
            onClick={onMore}
            className="flex min-h-14 w-full items-center gap-3 rounded-xl border border-dashed bg-background px-3 py-2 text-left text-sm outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40"
          >
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
              <CalendarClock aria-hidden className="size-4" />
            </span>
            <span className="flex min-w-0 flex-1 flex-col">
              <span className="font-medium">Otro día u horario</span>
              <span className="text-xs text-muted-foreground">Elige el día, la franja y quién</span>
            </span>
          </button>
        </li>
      </ul>
    </div>
  )
}
