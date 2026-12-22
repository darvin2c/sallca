import { Badge, Button, FieldGroup, toast } from "@shared/ui"
import {
  ErrorState,
  FormDrawer,
  KpiCard,
  LoadingState,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CircleCheck } from "lucide-react"
import { type ReactNode, useId, useState } from "react"
import { z } from "zod"
import { SimilarQueue } from "./customer-sections"
import { namesOf } from "./inbox-questions"
import { countToday, TodaySection, useTodayAppointments } from "./inbox-today"
import { ANSWER, COMPARE } from "./lib/action-words"
import { api } from "./lib/api"
import { isServices } from "./lib/appointments"
import { LINK_DOMAIN } from "./lib/brand"
import { fromWhom } from "./lib/cash"
import {
  ARGOS_PLAN_SEARCH,
  type ArgosLine,
  argosLines,
  argosWaitingText,
  byWhen,
  type CardToDo,
  HOME_KEY,
  isCard,
  type StoreHome,
  sameText,
  type ToDoItem,
  WHEN_TITLES,
} from "./lib/home"
import { money } from "./lib/store"
import { InstallCard } from "./notices"
import { useOrderDrawer } from "./order/drawer"
import { ToDoCards } from "./orders"
import { PRODUCT_KEY } from "./product/details"
import { MobileSetupChecklist } from "./setup-menu"
import { useStoreContext } from "./stores"
import { TaxOwnerNotice } from "./tax-settings"

/**
 * Inicio (lienzo «gestorIA como odentIA», tableros 5 y 16): abro y sé qué me toca. Lo ve todo el
 * equipo que atiende, cada rol con lo suyo; las cifras y las líneas las arma el servidor con la
 * hora de la tienda y la misma cuenta de Reportes (`apps/api/src/home.ts`).
 *
 * - Arriba, los primeros pasos de una tienda nueva, para quien la configura: cada paso abre su
 *   apartado y vuelve («Volver a Inicio»). Nada obliga.
 * - Las cuatro cifras del día; Ventas ve las suyas, sin los totales de dinero.
 * - «Te toca», primero: lo de cada pedido en tarjetas de dos filas que abren su cajón (donde se
 *   confirma); lo demás (Caja, una clienta repetida, reponer), en su línea.
 * - La tarjeta para instalar gestorIA y activar los avisos en este celular (`InstallCard`), que va
 *   en la entrada de la tienda (lienzo «gestorIA · Ajustes, de nuevo», tablero 11).
 *
 * «Sale hoy» abre Despachos, que cuenta lo mismo. El efectivo por recibir es una línea de «Te toca»
 * que lleva a Caja. Lo de la Bandeja (los chats que esperan) se suma cuando llegue su pantalla: hoy
 * no se dibuja.
 */
/* ------------------------------------------------------------------------- las cifras */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** La cifra de hoy de una tienda de servicios: las citas, en lugar de lo que sale (reparto). */
function AppointmentsFigure() {
  const { store } = useStoreContext()
  const today = useTodayAppointments()
  const rows = today.data?.appointments ?? []
  const open = rows.filter((a) => a.state === "scheduled").length
  return (
    <Link
      to="/s/$id/agenda"
      params={{ id: store.id }}
      className="rounded-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 [&>div]:transition-colors [&>div]:hover:bg-surface-muted"
    >
      <KpiCard
        title="Citas hoy"
        value={countToday(rows)}
        description={
          open ? `${open} por atender` : rows.length ? "Todas atendidas" : "Nada agendado hoy"
        }
      />
    </Link>
  )
}

function Figures({ figures }: { figures: StoreHome["figures"] }) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  const { collected, toConfirm, due, leaves } = figures
  const waiting = toConfirm.payments
  return (
    <section aria-label="Las cifras de hoy" className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {collected ? (
        <KpiCard
          title="Cobrado hoy"
          value={m(collected.cents)}
          description={
            collected.payments
              ? plural(collected.payments, "pago confirmado", "pagos confirmados")
              : "Todavía sin pagos confirmados"
          }
        />
      ) : null}
      <KpiCard
        title="Por confirmar"
        value={toConfirm.cents !== null ? m(toConfirm.cents) : plural(waiting, "pago", "pagos")}
        description={
          waiting
            ? toConfirm.cents !== null
              ? `${plural(waiting, "pago", "pagos")}: revisa la captura`
              : "Revisa la captura"
            : "Nada por revisar"
        }
      />
      {due ? (
        <KpiCard
          title="Falta cobrar"
          value={m(due.cents)}
          description={
            due.orders
              ? isServices(store)
                ? plural(due.orders, "venta", "ventas")
                : plural(due.orders, "pedido", "pedidos")
              : "Nada por cobrar"
          }
        />
      ) : null}
      {isServices(store) ? (
        <AppointmentsFigure />
      ) : (
        <Link
          to="/s/$id/dispatch"
          params={{ id: store.id }}
          className="rounded-xl focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 [&>div]:transition-colors [&>div]:hover:bg-surface-muted"
        >
          <KpiCard
            title="Sale hoy"
            value={leaves.orders}
            description={
              leaves.missed
                ? `y ${leaves.missed} que no se ${leaves.missed === 1 ? "entregó" : "entregaron"}`
                : leaves.orders
                  ? "Ver los de hoy"
                  : "Nada para entregar hoy"
            }
          />
        </Link>
      )}
    </section>
  )
}

/* --------------------------------------------------------------------------- Te toca */

const TAGS: Record<ToDoItem["kind"], string> = {
  payment: "Pago",
  refund_due: "Devolver",
  invoice: "Factura",
  not_delivered: "No se entregó",
  pack: "Empacar",
  shipping: "Agencia",
  courier: "Repartidor",
  holiday: "Feriado",
  cash: "Efectivo",
  same: "Clienta",
  stock: "Stock",
  question: "Sofi no supo",
  restock: "Reponer",
  return_case: "Cambio",
  topic: "Para ti",
}

function ToDo({
  items,
  argos,
  today,
  cards = true,
  title = "Te toca",
}: {
  items: ToDoItem[]
  /** Lo de Argos, solo para quien decide: va primero en «Hoy». */
  argos: ArgosLine[]
  today: string
  /** «Tu tienda» de la Bandeja no repite lo de un pedido: eso va en la fila de cada clienta. */
  cards?: boolean
  title?: string
}) {
  const id = useId()
  const drawer = useOrderDrawer()
  const { store } = useStoreContext()
  const taxAttention = useQuery({
    queryKey: ["tax-attention", store.id],
    enabled: store.country === "PE" && store.permissions.includes("sales.handle"),
    queryFn: () =>
      api<{
        items: Array<{ order_id: string; code: string; state: string; problem: string | null }>
      }>(`/api/stores/${store.id}/home/tax-attention`),
    refetchInterval: 30_000,
  })
  // Lo de un pedido y los reclamos van en tarjetas de dos filas que abren su cajón; lo demás, en su
  // línea.
  // En «Tu tienda» (`cards` falso) lo de un pedido va en la fila de su clienta; los reclamos se
  // quedan aquí.
  const orders = items.filter(isCard).filter((item) => cards || storeLevel(item))
  const groups = byWhen(items.filter((item) => !isCard(item)))
  if (argos.length > 0 && !groups.some((group) => group.when === "today")) {
    const at = groups.findIndex((group) => group.when === "no_rush")
    groups.splice(at === -1 ? groups.length : at, 0, { when: "today", items: [] })
  }
  const [comparing, setComparing] = useState<string | null>(null)
  const [answering, setAnswering] = useState<Extract<ToDoItem, { kind: "question" }> | null>(null)
  const taxItems = taxAttention.data?.items ?? []
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3">
      <h2 id={id} className="text-lg font-bold">
        {title}
      </h2>
      {orders.length === 0 && groups.length === 0 && taxItems.length === 0 ? (
        <p className="rounded-xl bg-muted px-4 py-5 text-sm text-muted-foreground">
          {cards
            ? "Nada por ahora. Cuando lleguen pedidos, aquí verás lo que te toca, con su botón."
            : "Nada por atender en la tienda. Lo de cada clienta está en su fila de la Bandeja."}
        </p>
      ) : null}
      {taxItems.map((item) => (
        <div
          key={item.order_id}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
        >
          <div>
            <p className="font-semibold">
              {item.state === "rejected"
                ? "SUNAT rechazó el comprobante"
                : "Comprobante por revisar"}{" "}
              · {item.code}
            </p>
            <p className="text-sm text-muted-foreground">
              {item.problem ?? "Revisa la baja o la nota de crédito del pedido."}
            </p>
          </div>
          <Button variant="outline" onClick={() => drawer.open(item.order_id)}>
            Ver el comprobante
          </Button>
        </div>
      ))}
      {orders.length ? (
        <ToDoCards
          items={orders}
          today={today}
          className="md:grid-cols-2 xl:grid-cols-3"
          onOpen={(item, action) => drawer.openItem(item, action)}
        />
      ) : null}
      {groups.map((group) => (
        <div key={group.when} className="flex flex-col gap-2">
          <h3 className="text-sm font-semibold text-muted-foreground">{WHEN_TITLES[group.when]}</h3>
          <ul className="elevated flex flex-col divide-y overflow-hidden rounded-xl border bg-card">
            {group.when === "today"
              ? argos.map((line) => <ArgosToDoLine key={line.kind} line={line} />)
              : null}
            {group.items.map((item) => (
              <ToDoLine
                key={lineKey(item)}
                item={item}
                onCompare={setComparing}
                onAnswer={setAnswering}
              />
            ))}
          </ul>
        </div>
      ))}
      {comparing ? <SimilarQueue first={comparing} onClose={() => setComparing(null)} /> : null}
      {answering ? (
        <AnswerQuestion
          key={answering.ids.join()}
          item={answering}
          onClose={() => setAnswering(null)}
        />
      ) : null}
    </section>
  )
}

function lineKey(item: ToDoItem): string {
  switch (item.kind) {
    case "cash":
      return `efectivo-${item.courierId ?? "tienda"}`
    case "same":
      return `misma-${item.a.id}-${item.b.id}`
    case "restock":
      return `reponer-${item.productId}-${item.variant}`
    case "topic":
      return `tema-${item.topicId}`
    case "question":
      return `pregunta-${item.ids[0]}`
    default:
      return `${item.kind}-${item.orderId}`
  }
}

/** Lo de «Te toca» que no es de un pedido: el efectivo por recibir, una clienta repetida, reponer. */
function ToDoLine({
  item,
  onCompare,
  onAnswer,
}: {
  item: ToDoItem
  onCompare: (customerId: string) => void
  onAnswer: (item: Extract<ToDoItem, { kind: "question" }>) => void
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  let text: ReactNode
  let action: ReactNode
  switch (item.kind) {
    case "cash":
      text = (
        <>
          <strong className="font-semibold">{fromWhom(item.courier)}</strong>:{" "}
          {item.payments > 0
            ? `${m(item.cents)} en efectivo por recibir · ${isServices(store) ? plural(item.payments, "cobro", "cobros") : plural(item.payments, "cobro en la puerta", "cobros en la puerta")}`
            : ""}
          {item.returns > 0
            ? `${item.payments > 0 ? " · " : ""}trae de vuelta ${plural(item.returns, "pedido", "pedidos")}`
            : ""}
        </>
      )
      action = (
        <Button
          size="sm"
          variant="outline"
          render={<Link to="/s/$id/cash" params={{ id: store.id }} />}
        >
          Ir a Caja
        </Button>
      )
      break
    case "same":
      text = sameText(item)
      action = (
        <Button size="sm" variant="outline" onClick={() => onCompare(item.b.id)}>
          {COMPARE}
        </Button>
      )
      break
    case "question":
      text = item.proposed ? (
        <>
          <strong className="font-semibold">«{item.question}»</strong> · {item.product}. Ventas
          propuso: «{item.proposed.answer}»
        </>
      ) : (
        <>
          <strong className="font-semibold">«{item.question}»</strong> · {item.product}.{" "}
          {namesOf(item.askers)} {item.askers.length > 1 ? "esperan" : "espera"} ·{" "}
          {sinceText(item.askedAt)}
        </>
      )
      action = (
        <Button size="sm" variant="outline" onClick={() => onAnswer(item)}>
          {ANSWER}
        </Button>
      )
      break
    case "restock":
      text = (
        <>
          <strong className="font-semibold">
            {item.product}
            {item.variant ? ` ${item.variant}` : ""}
          </strong>
          : se acabó y{" "}
          {item.people === 1 ? "1 persona la pidió" : `${item.people} personas la pidieron`}. Cuando
          entre, Sofi les avisa sola.
        </>
      )
      action = (
        <Button
          size="sm"
          variant="outline"
          render={
            <Link
              to="/s/$id/catalog/$productId"
              params={{ id: store.id, productId: item.productId }}
            />
          }
        >
          Reponer
        </Button>
      )
      break
    default:
      return null
  }
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Badge variant="outline">{TAGS[item.kind]}</Badge>
        <p className="text-sm">{text}</p>
      </div>
      <div className="shrink-0 self-start sm:self-center">{action}</div>
    </li>
  )
}

/** Hace cuánto preguntó: «hace 5 min», «hace 2 h», «ayer». */
function sinceText(iso: string): string {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  return hours < 48 ? "ayer" : `hace ${Math.round(hours / 24)} días`
}

/**
 * Responder lo que Sofi no supo, una vez (lienzo «La ficha del producto», tablero 12): «Que Sofi
 * se lo diga» le escribe a cada clienta que preguntó; «Guardarlo en la ficha» lo deja en el
 * producto para la próxima. Ventas lo propone y lo guarda quien cambia la ficha.
 */
function AnswerQuestion({
  item,
  onClose,
}: {
  item: Extract<ToDoItem, { kind: "question" }>
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const editor = store.permissions.includes("settings")
  const proposal = item.proposed
  const answer = useMutation({
    mutationFn: (body: { answer: string; save: boolean; tell: boolean }) =>
      proposal
        ? api(`/api/stores/${store.id}/questions/${proposal.id}/save`, {
            method: "POST",
            body: { answer: body.answer },
          })
        : api<{ told: number }>(`/api/stores/${store.id}/questions/answer`, {
            method: "POST",
            body: { ...body, ids: item.ids },
          }),
  })
  const who = namesOf(item.askers)
  const form = useAppForm({
    defaultValues: { answer: proposal?.answer ?? "", tell: true, save: true },
    validators: {
      onSubmit: z.object({
        answer: z
          .string()
          .trim()
          .min(1, "Escribe la respuesta")
          .max(1000, "Máximo 1000 caracteres"),
        tell: z.boolean(),
        save: z.boolean(),
      }),
    },
    onSubmit: async ({ value }) => {
      await answer.mutateAsync({ answer: value.answer.trim(), save: value.save, tell: value.tell })
      await queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) })
      void queryClient.invalidateQueries({ queryKey: PRODUCT_KEY(store.id, item.productId) })
      toast.success(
        proposal
          ? "Guardado en la ficha: Sofi ya lo sabe"
          : value.tell
            ? `Respondido. Sofi se lo escribe a ${who}, si atiende su chat.`
            : "Respondido",
      )
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title={proposal ? "Guardar en la ficha" : "Responder lo que Sofi no supo"}
      description={`«${item.question}» · ${item.product}`}
      onClose={onClose}
      submitLabel={proposal ? "Guardar en la ficha" : ANSWER}
    >
      <FieldGroup className="gap-5">
        <form.AppField name="answer">
          {(field) => (
            <field.FormattedTextField
              label="Tu respuesta"
              profile="whatsapp"
              maxLength={1000}
              description="Escríbela una vez. Sofi se lo dice con sus palabras, sin agregar datos."
            />
          )}
        </form.AppField>
        {proposal ? null : (
          <>
            <form.AppField name="tell">
              {(field) => (
                <field.CheckboxField
                  label="Que Sofi se lo diga"
                  description={`Sofi le escribe la respuesta a ${who} por el mismo chat, si ella lo atiende. Si lo atiende una persona, díselo tú.`}
                />
              )}
            </form.AppField>
            <form.AppField name="save">
              {(field) => (
                <field.CheckboxField
                  label="Guardarlo en la ficha"
                  description={
                    editor
                      ? `Queda en ${item.product} y en su página de la vitrina, en «Lo que más preguntan»: la próxima vez Sofi responde sin esperar.`
                      : "Lo propones: lo guarda el Dueño o un Administrador."
                  }
                />
              )}
            </form.AppField>
          </>
        )}
      </FieldGroup>
    </FormDrawer>
  )
}

/**
 * Lo de Argos que espera a quien decide: cuántas campañas esperan el sí. Su botón abre «Lo que hará», donde se decide.
 */
function ArgosToDoLine({ line }: { line: ArgosLine }) {
  const { store } = useStoreContext()
  return (
    <li className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <Badge variant="outline">Argos</Badge>
        <p className="text-sm">{argosWaitingText(line)}</p>
      </div>
      <div className="shrink-0 self-start sm:self-center">
        <Button size="sm" render={<Link to={`/s/${store.id}/argos`} search={ARGOS_PLAN_SEARCH} />}>
          Ver lo que hará
        </Button>
      </div>
    </li>
  )
}

/* ------------------------------------------------------------- «Tu tienda» de la Bandeja */

/**
 * Lo de la tienda que no es de una sola clienta (lienzo de la Bandeja: «Tu tienda»): el efectivo
 * por recibir, reponer, lo que Sofi no supo, una clienta repetida, lo que Argos espera y los
 * comprobantes por revisar. Es lo mismo que mostraba Inicio, del mismo servidor (`/home`); lo de un
 * pedido no se repite: va en la fila de su clienta.
 */
export function useStorePending() {
  const { store } = useStoreContext()
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    enabled: store.permissions.includes("sales.handle"),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    refetchInterval: 60_000,
  })
  // Los comprobantes por revisar, con la misma consulta de «Te toca en la tienda».
  const tax = useQuery({
    queryKey: ["tax-attention", store.id],
    enabled: store.country === "PE" && store.permissions.includes("sales.handle"),
    queryFn: () => api<{ items: unknown[] }>(`/api/stores/${store.id}/home/tax-attention`),
    refetchInterval: 30_000,
  })
  const argos = argosLines(home.data?.waiting.argos)
  const count =
    (home.data?.toDo.filter((item) => !isCard(item) || storeLevel(item)).length ?? 0) +
    argos.length +
    (tax.data?.items.length ?? 0)
  return { home, argos, count }
}

/** Un reclamo que no es de un pedido: no tiene fila de clienta en la Bandeja. */
// Un reclamo se queda en «Tu tienda» aunque tenga pedido: su chat puede no estar en la lista (lo
// lleva Sofi o ya se cerró) y no debe perderse.
// Lo que Sofi no supo, no: se responde en su chat, que ya está en la lista.
const storeLevel = (item: CardToDo) => item.kind === "topic" && !item.question

/** Un día sin nada que contar: sin pendientes, sin cobros ni salidas. */
function quietDay(data: StoreHome, argos: unknown[]) {
  return (
    data.setup !== null &&
    data.toDo.length === 0 &&
    argos.length === 0 &&
    !data.figures.collected?.cents &&
    !data.figures.toConfirm.payments &&
    !data.figures.due?.cents &&
    !data.figures.leaves.orders &&
    !data.figures.leaves.missed
  )
}

export function StorePending({ created = false }: { created?: boolean }) {
  const { store, meId } = useStoreContext()
  const { home, argos } = useStorePending()
  const data = home.data
  return (
    <div className="flex flex-col gap-4">
      {created && store.link ? (
        <div
          role="status"
          className="flex items-center gap-2 self-start rounded-xl bg-success-soft px-3.5 py-2 text-sm font-medium text-success"
        >
          <CircleCheck className="size-4 shrink-0" aria-hidden />
          <span>
            Tu tienda ya está creada. Tu vitrina tiene dirección: {store.link}
            {LINK_DOMAIN}
          </span>
        </div>
      ) : null}
      <InstallCard />
      <MobileSetupChecklist store={store} userId={meId} />
      <TaxOwnerNotice />
      {home.isPending ? <LoadingState message="Cargando lo de la tienda…" /> : null}
      {home.isError ? <ErrorState error={home.error} onRetry={() => void home.refetch()} /> : null}
      {isServices(store) ? <TodaySection /> : null}
      {data ? (
        <ToDo
          items={data.toDo}
          argos={argos}
          today={data.today}
          cards={false}
          title="Te toca en la tienda"
        />
      ) : null}
      {/* Las cifras de hoy, debajo de lo que toca; una tienda que recién empieza no las ve en cero. */}
      {data && !quietDay(data, argos) ? <Figures figures={data.figures} /> : null}
    </div>
  )
}
