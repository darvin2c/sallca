import { Button, Checkbox, cn, toast } from "@shared/ui"
import { RadioChips } from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { CircleAlert } from "lucide-react"
import { useId, useState } from "react"
import type { OrderChat } from "./customer-sections"
import {
  courierChipOf,
  courierChipOptions,
  courierPickOfChip,
  OTHER_COURIER,
  useCourierPlaces,
  useDeliveryAction,
  useDeliveryOptions,
} from "./deliveries"
import { ApiError, api } from "./lib/api"
import { dayName, type OrderDetail, storeToday } from "./lib/orders"
import { money } from "./lib/store"
import { correctionsOf, useOrder, useOrderDrawer } from "./order/drawer"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText, useNoticePreview } from "./order/notice"
import { ReceiptCheckNote, ReceiptImage } from "./parts"
import { useStoreContext } from "./stores"

/**
 * Lo que se le puede hacer a un pedido desde el panel de la Bandeja, a la vista, según cómo va:
 * con una captura por confirmar, el bloque «Pago por confirmar» (se confirma ahí mismo); por pagar
 * y sin captura, «Pedirle el pago» y «Anotar un pago»; por salir con reparto propio, el repartidor;
 * entregado, un cambio o una devolución. Las reglas son las del cajón del pedido (`correctionsOf`)
 * y cada botón abre su acción en el cajón o llama a la misma operación: aquí no se decide nada nuevo.
 */
export function OrderQuickActions({ orderId, chat }: { orderId: string; chat: OrderChat }) {
  const order = useOrder(orderId).data
  if (!order || order.test) return null
  return <QuickActions order={order} chat={chat} />
}

/** Los canales donde el equipo le escribe a la clienta desde la Bandeja. */
const WRITES = new Set<OrderChat["channel"]>(["whatsapp", "instagram", "messenger"])

/** Qué botones tiene el pedido, con lo que puede quien mira. Lo mismo que dice el cajón. */
export function quickActionsOf(
  order: OrderDetail,
  can: (permission: string) => boolean,
  chat: OrderChat,
) {
  const corrections = correctionsOf(order, can)
  const has = (action: string) => corrections.find((c) => c.action === action)
  // La captura que espera, la más vieja primero (como «Te toca»); al confirmarla sigue la otra.
  const pending = order.payments
    .filter((p) => p.status === "to_confirm")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const unpaid = order.state === "to_pay" || order.state === "to_confirm"
  return {
    /**
     * «Confirmar pago»: la captura que espera, en cualquier paso (el resto que pagó por adelantado
     * con el pedido ya por salir); sin captura y por pagar, anotarla y confirmarla (`proof` sigue a
     * `confirm`).
     */
    confirm: !can("payments.confirm")
      ? null
      : pending
        ? { paymentId: pending.id }
        : unpaid && has("proof")
          ? { paymentId: null }
          : null,
    /** «Pedirle el pago»: el monto y cómo pagar, por este chat. */
    askPayment:
      order.state === "to_pay" &&
      order.balance.dueCents > 0 &&
      WRITES.has(chat.channel) &&
      can("sales.handle"),
    /** «Elegir repartidor» o «Cambiar repartidor», con su reparto propio. */
    courier: has("courier")?.label ?? null,
    /** «Cambio o devolución»: lo entregado que se puede cambiar o devolver. */
    returns: Boolean(has("request_return")),
  }
}

/**
 * «Pedirle el pago»: una respuesta del equipo por el mismo camino que los atajos del chat (el
 * servidor arma el texto con el monto y las formas de cobro de la tienda).
 */
export function useAskPayment(orderId: string, chatId: string) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () =>
      api(`/api/stores/${store.id}/inbox/${chatId}/shortcut`, {
        method: "POST",
        body: { id: crypto.randomUUID(), kind: "payment", orderId },
      }),
    onSuccess: async () => {
      toast.success("Listo: le escribiste el monto y cómo pagar")
      await queryClient.invalidateQueries({ queryKey: ["inbox-thread", store.id] })
    },
  })
}

function QuickActions({ order, chat }: { order: OrderDetail; chat: OrderChat }) {
  const { store } = useStoreContext()
  const can = (permission: string) => store.permissions.includes(permission)
  const drawer = useOrderDrawer()
  const [picking, setPicking] = useState(false)
  const listId = useId()
  const actions = quickActionsOf(order, can, chat)
  const ask = useAskPayment(order.id, chat.id)
  // Con una captura por confirmar, el bloque lo dice todo: no se le vuelve a pedir el pago.
  const pending = actions.confirm?.paymentId
    ? order.payments.find((p) => p.id === actions.confirm?.paymentId)
    : undefined
  const note = actions.confirm && !actions.confirm.paymentId
  if (!pending && !note && !actions.askPayment && !actions.courier && !actions.returns) return null
  return (
    <div className="flex flex-col gap-2">
      {pending ? <PaymentToConfirm order={order} payment={pending} /> : null}
      <div className="flex flex-wrap gap-2">
        {actions.askPayment ? (
          <Button
            size="sm"
            className="min-h-11 sm:min-h-8"
            disabled={ask.isPending}
            onClick={() => ask.mutate()}
          >
            {ask.isPending ? "Enviando…" : "Pedirle el pago"}
          </Button>
        ) : null}
        {note ? (
          <Button
            size="sm"
            variant={actions.askPayment ? "outline" : "default"}
            className="min-h-11 sm:min-h-8"
            onClick={() => drawer.open(order.id, "proof")}
          >
            Anotar un pago
          </Button>
        ) : null}
        {actions.courier ? (
          <Button
            size="sm"
            variant={order.courierName ? "outline" : "default"}
            className="min-h-11 sm:min-h-8"
            aria-expanded={picking}
            aria-controls={listId}
            onClick={() => setPicking((open) => !open)}
          >
            {actions.courier}
          </Button>
        ) : null}
        {actions.returns ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-8"
            onClick={() => drawer.open(order.id, "request_return")}
          >
            Cambio o devolución
          </Button>
        ) : null}
      </div>
      {ask.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {ask.error.message}
        </p>
      ) : null}
      {actions.courier && picking ? (
        <CourierPicker id={listId} order={order} onDone={() => setPicking(false)} />
      ) : null}
    </div>
  )
}

/** Lo que dice el monto de la captura frente a lo que el pedido espera (el saldo del servidor). */
export function matchOf(order: OrderDetail, payment: OrderDetail["payments"][number]) {
  const m = (cents: number) => money(cents, order.currency)
  // Lo que espera el pedido: lo que falta cobrar más lo que está por confirmar (todas las capturas).
  const owed = order.balance.dueCents + order.balance.pendingCents
  if (payment.amountCents === owed)
    return { ok: true, text: `Coincide con lo que debe (${m(owed)})` }
  if (payment.amountCents < owed)
    return {
      ok: false,
      text: `Es una parte: el pedido espera ${m(owed)} y esta captura dice ${m(payment.amountCents)}`,
    }
  return {
    ok: false,
    text: `Es más de lo que debe: el pedido espera ${m(owed)} y esta captura dice ${m(payment.amountCents)}`,
  }
}

/**
 * «Pago por confirmar», con todo lo que hay que ver para decidir: la captura (se abre grande con un
 * toque), el medio, el monto, la operación, cuándo llegó y si coincide con lo que debe. «Sí, llegó»
 * es la misma revisión del cajón (`payments/:id/review`); «No coincide» pide su motivo escrito en el
 * cajón, igual que allí. Un pedido vencido de relámpago se decide en el cajón.
 */
function PaymentToConfirm({
  order,
  payment,
}: {
  order: OrderDetail
  payment: OrderDetail["payments"][number]
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const checkId = useId()
  const noticeId = useId()
  const queryClient = useQueryClient()
  const action = useDeliveryAction(order.id)
  // «Que Sofi le avise», como en el cajón: marcada, con el texto a la vista antes de confirmar.
  const [notify, setNotify] = useState(true)
  const preview = useNoticePreview({ order: order.id }, { type: "confirm", paymentId: payment.id })
  const ready = preview.data && !preview.isPlaceholderData ? preview.data : undefined
  // La captura ya se usó en otro pedido: el servidor lo dice y pide un segundo sí (`confirmRepeated`).
  const [repeated, setRepeated] = useState<string | null>(null)
  const m = (cents: number) => money(cents, order.currency)
  const match = matchOf(order, payment)
  const when = new Intl.DateTimeFormat("es", {
    timeZone: store.timeZone,
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(payment.createdAt))
  const toDrawer = () => drawer.open(order.id, "confirm", { payment: payment.id })
  const confirm = () =>
    action.mutate(
      {
        path: `payments/${payment.id}/review`,
        body: { decision: "confirm", notify, ...(repeated ? { confirmRepeated: true } : {}) },
        done: notify ? "Pago confirmado, con el aviso de Sofi." : "Pago confirmado.",
      },
      {
        // El chat y su fila cambian enseguida (la franja bajo la captura, «Pago por confirmar»),
        // sin esperar a que la Bandeja vuelva a preguntar.
        onSuccess: () =>
          void queryClient.invalidateQueries({
            predicate: (query) => String(query.queryKey[0]).startsWith("inbox"),
          }),
        onError: (error) => {
          if (error instanceof ApiError && error.code === "REPEATED_RECEIPT")
            setRepeated(error.message)
        },
      },
    )
  return (
    <section
      aria-label="Pago por confirmar"
      className="flex flex-col gap-2.5 rounded-lg border border-warning/40 bg-warning-soft p-3"
    >
      <h4 className="text-xs font-semibold tracking-wide text-warning uppercase">
        Pago por confirmar
      </h4>
      <div className="flex gap-3">
        {payment.hasPhoto ? (
          <div className="shrink-0">
            <ReceiptImage
              storeId={store.id}
              orderId={order.id}
              paymentId={payment.id}
              size="thumb"
            />
          </div>
        ) : null}
        <dl className="flex min-w-0 flex-1 flex-col gap-1 text-sm">
          <div className="flex flex-col">
            <dt className="sr-only">Medio y monto</dt>
            <dd className="font-semibold">
              {payment.methodName} · <span className="tabular-nums">{m(payment.amountCents)}</span>
            </dd>
          </div>
          {payment.operation ? (
            <div className="flex flex-col">
              <dt className="text-xs text-muted-foreground">Operación</dt>
              <dd className="break-words tabular-nums">{payment.operation}</dd>
            </div>
          ) : null}
          {payment.holder ? (
            <div className="flex flex-col">
              <dt className="text-xs text-muted-foreground">A nombre de</dt>
              <dd className="break-words">{payment.holder}</dd>
            </div>
          ) : null}
          <div className="flex flex-col">
            <dt className="text-xs text-muted-foreground">Llegó</dt>
            <dd>{when}</dd>
          </div>
          <div className={cn("text-xs", match.ok ? "text-success" : "text-warning")}>
            {match.text}
          </div>
        </dl>
      </div>
      <ReceiptCheckNote id={checkId} payment={payment} currency={order.currency} />
      {payment.overIfConfirmedCents > 0 ? (
        <p className="flex items-start gap-1.5 text-sm text-warning">
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          Con este pago se cobra {m(payment.overIfConfirmedCents)} más que el total: si lo
          confirmas, queda como pago doble para revisar.
        </p>
      ) : null}
      <p className="text-sm">Mira tu {payment.methodName} y confirma solo si llegó.</p>
      {order.flashExpired ? null : (
        <div className="flex flex-col gap-2">
          <label htmlFor={noticeId} className="flex cursor-pointer items-start gap-2">
            <Checkbox
              id={noticeId}
              checked={notify}
              onCheckedChange={(next) => setNotify(next === true)}
              className="mt-0.5"
            />
            <span className="min-w-0">
              <span className="block text-sm font-medium">{NOTICE_LABEL}</span>
              <span className="block text-xs text-muted-foreground">{NOTICE_HELP}</span>
            </span>
          </label>
          <NoticeText
            on={notify}
            text={ready?.text}
            loading={!ready && !preview.isError}
            failed={preview.isError}
          />
        </div>
      )}
      {repeated ? (
        <p role="alert" className="text-sm text-warning">
          {repeated}
        </p>
      ) : null}
      {action.isError && !repeated ? (
        <p role="alert" className="text-sm text-destructive">
          {action.error.message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {order.flashExpired ? (
          <Button size="sm" className="min-h-11 sm:min-h-8" onClick={toDrawer}>
            Revisar el pago
          </Button>
        ) : (
          <Button
            size="sm"
            className="min-h-11 sm:min-h-8"
            disabled={action.isPending}
            onClick={confirm}
          >
            {repeated ? "Sí llegó, confirmar de nuevo" : `Sí, llegó ${m(payment.amountCents)}`}
          </Button>
        )}
        <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" onClick={toDrawer}>
          No coincide
        </Button>
      </div>
    </section>
  )
}

/**
 * «Elegir repartidor» en el chat: las mismas pastillas de «Pasar a…» y «Cambiar repartidor», con
 * cuántas lleva cada uno ese día (hoy, si ya debía salir). Tocar una lo guarda con la misma
 * operación del cajón (`courier`); «Otro: escribe el nombre» abre el cajón para escribirlo.
 */
function CourierPicker({
  id,
  order,
  onDone,
}: {
  id: string
  order: OrderDetail
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const today = storeToday(store.timeZone)
  const day = order.deliverOn && order.deliverOn > today ? order.deliverOn : today
  const { couriers, isPending } = useDeliveryOptions()
  const places = useCourierPlaces(order.id, day, null)
  const action = useDeliveryAction(order.id, onDone)
  if (isPending) return <p className="text-xs text-muted-foreground">Trayendo repartidores…</p>
  const current = courierChipOf(order, couriers)
  return (
    <div id={id} className="flex flex-col gap-2 rounded-xl border p-2.5 text-sm">
      <p id={`${id}-t`} className="text-xs font-medium text-muted-foreground">
        Repartidor · {dayName(day, today)}
      </p>
      <RadioChips
        aria-labelledby={`${id}-t`}
        value={current}
        disabled={action.isPending}
        onChange={(next) => {
          if (next === OTHER_COURIER) return drawer.open(order.id, "courier")
          if (next === current) return
          const pick = courierPickOfChip(next)
          const name = couriers.find((c) =>
            next.startsWith("u:") ? c.userId === next.slice(2) : c.id === next.slice(2),
          )?.name
          action.mutate({
            path: "courier",
            body: { courier: pick },
            done: pick ? `Listo: lo lleva ${name ?? "el repartidor"}` : "Listo: sin repartidor",
          })
        }}
        options={courierChipOptions(couriers, order, places.data?.couriers, false)}
      />
      {action.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {action.error.message}
        </p>
      ) : null}
    </div>
  )
}
