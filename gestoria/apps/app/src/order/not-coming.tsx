import { Button, Checkbox, toast } from "@shared/ui"
import {
  ErrorState,
  FormDrawer,
  formatDayShort,
  LoadingState,
  useAppForm,
  useFormSurface,
  useListSearch,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { refreshOrderViews } from "../deliveries"
import { api } from "../lib/api"
import { dayName, storeToday } from "../lib/orders"
import { Photo } from "../parts"
import { useStoreContext } from "../stores"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText } from "./notice"

/**
 * «Kevin no viene hoy» (lienzo de Despachos, decisión 20; tablero 09): gestorIA reparte sus
 * entregas de hoy (a otro que tiene lugar lo que cabe, lo demás al día siguiente que reparte, en
 * la misma franja) y lo muestra; nada se mueve hasta que una persona confirma «Mover las entregas así». Lo
 * abren el ⋯ de «Por repartidor» y el ⋯ del cajón de una de sus entregas, con `?not_coming=<id>`.
 * Cada entrega se mueve con «Cambiar el día», la misma operación del pedido, y «Que Sofi le avise» viene
 * marcada para las que cambian de día, con su texto a la vista.
 */

interface Plan {
  courier: { id: string; name: string }
  absent: boolean
  day: string
  nextDay: string
  notice: string | null
  moves: {
    orderId: string
    number: string
    customerName: string
    zone: string | null
    slot: { start: number; end: number; label: string } | null
    photoId: string | null
    to: { day: string; courierId: string | null; courierName: string | null }
  }[]
}

/** Lo monta la tienda una vez: se abre con la dirección, desde Despachos o desde el cajón. */
export function NoShowHost() {
  const list = useListSearch()
  const courierId = list.get("not_coming")
  if (!courierId) return null
  return (
    <NoShowDrawer
      key={courierId}
      courierId={courierId}
      onClose={() => list.setParam("not_coming", undefined, { replace: true })}
    />
  )
}

function useRefresh() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  return () => refreshOrderViews(queryClient, store.id)
}

/**
 * Lo que propone gestorIA y «Mover las entregas así», para el cajón y para la propuesta en la columna de
 * «Repartidores»: la misma consulta, el mismo aviso y el mismo mensaje al terminar.
 */
function useNoShow(courierId: string, onDone: () => void) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const refresh = useRefresh()
  const plan = useQuery({
    queryKey: ["no-viene", store.id, courierId],
    queryFn: () => api<Plan>(`/api/stores/${store.id}/dispatch/absence/${courierId}`),
    // Lo que se ve es lo que se confirma: no cambia solo mientras se mira.
    refetchOnWindowFocus: false,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
  })
  const data = plan.data
  const name = data?.courier.name ?? "El repartidor"
  // «pasan a mañana», «pasan al lun. 1 dic.».
  const toDay = (day: string) => {
    const said = dayName(day, today)
    return said === "mañana" ? "a mañana" : `al ${said}`
  }
  const apply = useMutation({
    mutationFn: (body: unknown) =>
      api<{ moved: number; otherDay: number }>(`/api/stores/${store.id}/dispatch/absence`, {
        method: "POST",
        body,
      }),
  })
  const confirm = async (notify: boolean) => {
    if (!data) return
    const done = await apply.mutateAsync({
      courierId,
      notify,
      moves: data.moves.map((m) => ({
        orderId: m.orderId,
        deliverOn: m.to.day,
        courierId: m.to.courierId,
      })),
    })
    await refresh()
    toast.success(
      done.moved
        ? `Listo: ${done.moved === 1 ? "la entrega" : `las ${done.moved} entregas`} de ${name} ${done.moved === 1 ? "quedó repartida" : "quedaron repartidas"}.`
        : `Listo: ${name} no viene hoy.`,
      {
        description: done.otherDay
          ? `${done.otherDay} ${done.otherDay === 1 ? "pasa" : "pasan"} ${toDay(data.nextDay)}${notify ? ", con el aviso de Sofi" : ""}.`
          : undefined,
      },
    )
    onDone()
  }
  const otherDay = (data?.moves ?? []).filter((m) => m.to.day !== data?.day)
  return { plan, data, name, today, toDay, apply, confirm, otherDay, refresh }
}

function NoShowDrawer({ courierId, onClose }: { courierId: string; onClose: () => void }) {
  const { store } = useStoreContext()
  const { plan, data, name, today, toDay, apply, confirm, otherDay, refresh } = useNoShow(
    courierId,
    onClose,
  )
  const undo = useMutation({
    mutationFn: () =>
      api(`/api/stores/${store.id}/dispatch/absence/${courierId}`, { method: "DELETE" }),
    onSuccess: async () => {
      await refresh()
      toast.success(`Listo: ${name} reparte hoy otra vez`, {
        description: "Lo que ya se repartió sigue donde está; se cambia con «Cambiar el día».",
      })
      onClose()
    },
  })
  const form = useAppForm({
    defaultValues: { notify: true },
    validators: { onSubmit: z.object({ notify: z.boolean() }) },
    onSubmit: ({ value }) => confirm(value.notify),
  })
  const surface = useFormSurface(form)
  const notify = useStore(form.store, (s) => s.values.notify)
  const when = (day: string) => {
    const said = dayName(day, today)
    return said === "hoy"
      ? "Hoy"
      : said === "mañana"
        ? `Mañana, ${formatDayShort(day)}`
        : formatDayShort(day)
  }
  return (
    <FormDrawer
      {...surface}
      open
      // Reasigna entregas: se decide antes de seguir, encima de la pantalla.
      dock={false}
      onClose={onClose}
      title={`${name} no viene hoy`}
      description={
        data?.absent
          ? `Ya está anotado que ${name} no viene hoy.`
          : data
            ? data.moves.length
              ? `gestorIA repartió sus ${data.moves.length === 1 ? "entrega" : `${data.moves.length} entregas`} de hoy. Revísalo y confírmalo: nada se mueve antes.`
              : "Hoy ya no le queda nada por llevar. Si no viene, gestorIA no le da nada más hoy."
            : undefined
      }
      isLoading={plan.isPending}
      submitLabel="Mover las entregas así"
      hideSubmit={!data || data.absent}
      secondaryAction={
        data?.absent
          ? { label: "Sí vino", onClick: () => undo.mutate(), disabled: undo.isPending }
          : undefined
      }
    >
      {plan.isError ? <ErrorState error={plan.error} onRetry={() => void plan.refetch()} /> : null}
      {plan.isPending ? <LoadingState message="gestorIA está repartiendo…" /> : null}
      {data && !data.absent && data.moves.length ? (
        <ul className="flex flex-col divide-y rounded-xl border">
          {data.moves.map((m) => {
            const later = m.to.day !== data.day
            return (
              <li key={m.orderId} className="flex items-center gap-3 p-3">
                <Photo storeId={store.id} photoId={m.photoId} alt="" className="size-10" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{m.customerName}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {[m.number, m.zone, m.slot?.label].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <span className="shrink-0 text-right text-sm">
                  <span className={later ? "font-medium text-warning" : undefined}>
                    {when(m.to.day)}
                  </span>
                  <br />
                  <span className="text-xs text-muted-foreground">
                    {m.to.courierName ?? "sin repartidor"}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      ) : null}
      {data && !data.absent && otherDay.length ? (
        <p className="text-sm text-muted-foreground">
          Las que no caben hoy pasan {toDay(data.nextDay)}, en la misma franja. Puedes cambiar
          cualquiera después con «Cambiar el día».
        </p>
      ) : null}
      {data && !data.absent && otherDay.length ? (
        <div className="flex flex-col gap-2 rounded-xl border p-3">
          <form.AppField name="notify">
            {(field) => <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />}
          </form.AppField>
          <NoticeText on={notify} text={data.notice} />
        </div>
      ) : null}
      {data?.absent ? (
        <p className="text-sm text-muted-foreground">
          Sus entregas de hoy ya se repartieron. Si al final vino, «Sí vino» deja que gestorIA le
          vuelva a dar entregas hoy; lo que ya se movió se cambia con «Cambiar el día».
        </p>
      ) : null}
      {undo.isError ? (
        <p role="alert" className="text-sm text-danger">
          {undo.error.message}
        </p>
      ) : null}
      {apply.isError ? (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => void plan.refetch()}
        >
          Ver cómo queda ahora
        </Button>
      ) : null}
    </FormDrawer>
  )
}

/**
 * «Kevin no viene hoy» sobre su columna de «Repartidores» (prototipo r5 de Despachos): lo que
 * propone gestorIA se lee donde están sus entregas, sin tapar el tablero, y nada se mueve hasta
 * «Mover las entregas así». Es la misma propuesta y la misma operación del cajón.
 */
export function NoShowInline({ courierId, onClose }: { courierId: string; onClose: () => void }) {
  const { plan, data, name, today, apply, confirm, otherDay } = useNoShow(courierId, onClose)
  const [notify, setNotify] = useState(true)
  const notifyId = useId()
  const headRef = useRef<HTMLHeadingElement>(null)
  // Al abrirse, el foco va a la propuesta: se lee lo que pasa antes de decidir.
  useEffect(() => headRef.current?.focus({ preventScroll: false }), [])
  const say = (day: string) => {
    const said = dayName(day, today)
    return said === "hoy" || said === "mañana" ? said : `el ${said}`
  }
  // «2 a Lucía Torres, hoy», «1 a Jhon Pérez, mañana», «1 sin repartidor, mañana».
  const groups = [
    ...Map.groupBy(data?.moves ?? [], (m) => `${m.to.day}/${m.to.courierName ?? ""}`).values(),
  ].map((list) => {
    const to = list[0].to
    return `${list.length} ${to.courierName ? `a ${to.courierName}` : "sin repartidor"}, ${say(to.day)}`
  })
  const busy = apply.isPending
  return (
    <section
      aria-labelledby={`${notifyId}-h`}
      className="flex flex-col gap-2 rounded-xl border border-warning/50 bg-warning/5 p-3 text-sm"
    >
      <h3 id={`${notifyId}-h`} ref={headRef} tabIndex={-1} className="font-semibold outline-none">
        {name} no viene hoy
      </h3>
      {plan.isPending ? <p className="text-muted-foreground">gestorIA está repartiendo…</p> : null}
      {plan.isError ? <ErrorState error={plan.error} onRetry={() => void plan.refetch()} /> : null}
      {data?.absent ? (
        <p className="text-muted-foreground">Ya está anotado que {name} no viene hoy.</p>
      ) : null}
      {data && !data.absent ? (
        data.moves.length ? (
          <>
            <p>
              <span className="font-medium">gestorIA propone repartir </span>
              {data.moves.length === 1 ? "su entrega" : `sus ${data.moves.length} entregas`}:
            </p>
            <ul className="flex flex-col gap-0.5">
              {groups.map((g) => (
                <li key={g}>· {g}</li>
              ))}
            </ul>
            <details className="text-xs text-muted-foreground">
              <summary className="min-h-9 cursor-pointer content-center touch:min-h-11">
                Ver cada entrega
              </summary>
              <ul className="flex flex-col gap-1 pt-1">
                {data.moves.map((m) => (
                  <li key={m.orderId}>
                    {m.number} · {m.customerName} → {m.to.courierName ?? "sin repartidor"},{" "}
                    {say(m.to.day)}
                  </li>
                ))}
              </ul>
            </details>
            <p className="text-xs text-muted-foreground">
              Nada se mueve hasta que lo confirmes. Después, cualquiera se cambia con «Cambiar el
              día».
            </p>
            {otherDay.length ? (
              <div className="flex flex-col gap-2 rounded-lg border bg-background p-2.5">
                <label htmlFor={notifyId} className="flex items-start gap-2">
                  <Checkbox
                    id={notifyId}
                    checked={notify}
                    onCheckedChange={(next) => setNotify(next === true)}
                    className="mt-0.5"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium">{NOTICE_LABEL}</span>
                    <span className="block text-xs text-muted-foreground">{NOTICE_HELP}</span>
                  </span>
                </label>
                <NoticeText on={notify} text={data.notice} />
              </div>
            ) : null}
          </>
        ) : (
          <p className="text-muted-foreground">
            Hoy ya no le queda nada por llevar. Si no viene, gestorIA no le da nada más hoy.
          </p>
        )
      ) : null}
      {apply.isError ? (
        <p role="alert" className="text-danger">
          {apply.error.message}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2 pt-1">
        {data && !data.absent ? (
          apply.isError ? (
            <Button
              type="button"
              variant="outline"
              className="touch:h-11"
              onClick={() => {
                apply.reset()
                void plan.refetch()
              }}
            >
              Ver cómo queda ahora
            </Button>
          ) : (
            <Button
              type="button"
              className="touch:h-11"
              disabled={busy}
              onClick={() => void confirm(otherDay.length ? notify : false).catch(() => {})}
            >
              {busy ? "Guardando…" : "Mover las entregas así"}
            </Button>
          )
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="touch:h-11"
          disabled={busy}
          onClick={onClose}
        >
          {data?.absent ? "Cerrar" : "Cancelar"}
        </Button>
      </div>
    </section>
  )
}
