import { cn, toast, useSidebar } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import { Link, useLocation } from "@tanstack/react-router"
import { Check, ChevronRight } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { api, type MyStore } from "./lib/api"
import { HOME_KEY, type StoreHome, SUMMARY_KEY } from "./lib/home"
import { type ConfigOverview, type ToDoItem, toDoItems } from "./lib/settings"
import {
  isSetupItemActive,
  markReadyToastShown,
  readChecklistCollapsed,
  type SetupItem,
  saveChecklistCollapsed,
  setupItems,
  setupProgress,
  wasReadyToastShown,
} from "./lib/setup-checklist"

/**
 * «Lo que falta» en el espacio libre del menú lateral de la tienda (tablero 09 del lienzo
 * «gestorIA · Crear tu tienda», decisiones A, B y C):
 * - Lo ve solo quien puede completarlo (`settings`: Dueño y Administrador).
 * - Nace en una línea, para que el menú se vea entero; se abre con `▸` y se comprime con `▾`,
 *   recordando cómo lo dejó cada persona.
 * - Abierta, la lista se desplaza dentro de su caja y las entradas del menú se juntan: siguen todas a
 *   la vista. En una ventana baja no va en el menú.
 * - Cuando ya puede vender, avisa una sola vez «Tu tienda está lista para vender» y la lista pasa a
 *   «Para vender más», la de Ajustes, hasta que no quede nada. Si algo deja de funcionar, vuelve lo
 *   que falta: es la misma lista de Ajustes (`setupItems`).
 * - En el celular (< md), vive arriba en Inicio (`MobileSetupChecklist`), sin repetirse en
 *   computadora (decisión B).
 */

export function useStoreChecklist(store: MyStore, userId: string) {
  const canConfigure = store.permissions.includes("settings")
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    enabled: canConfigure,
    staleTime: 30_000,
  })
  const setup = home.data?.setup
  const items = setup ? setupItems(setup.steps, setup.facts) : []
  const complete = setup === null
  // La tienda que se vio con pendientes: al cambiar de tienda no se avisa por la anterior.
  const hadPending = useRef<string | null>(null)

  useEffect(() => {
    if (!canConfigure) return
    if (!complete) {
      if (setup) hadPending.current = store.id
      return
    }
    if (hadPending.current === store.id && !wasReadyToastShown(userId, store.id)) {
      markReadyToastShown(userId, store.id)
      toast.success("Tu tienda está lista para vender")
    }
  }, [canConfigure, setup, complete, userId, store.id])

  if (!canConfigure || items.length === 0) return null
  return { items, progress: setupProgress(items) }
}

/** «Para vender más», con lo mismo que Ajustes: solo si ya puede vender y todavía queda algo. */
function useSellMore(store: MyStore) {
  const home = useQuery({
    queryKey: HOME_KEY(store.id),
    queryFn: () => api<StoreHome>(`/api/stores/${store.id}/home`),
    enabled: store.permissions.includes("settings"),
    staleTime: 30_000,
  })
  const overview = useQuery({
    queryKey: SUMMARY_KEY(store.id),
    queryFn: () => api<ConfigOverview>(`/api/stores/${store.id}/settings/summary`),
    enabled: store.permissions.includes("settings") && home.data?.setup === null,
  })
  if (home.data?.setup !== null || !overview.data) return null
  const { more } = toDoItems(overview.data, store)
  const left = more.filter((item) => item.state === "opcional").length
  return left > 0
    ? { items: more, progress: { done: more.length - left, total: more.length } }
    : null
}

/**
 * En una ventana baja la lista no va en el menú, ni angosto ni abierto: taparía entradas suyas. Sigue
 * en Ajustes y, lo que falta para vender, en la Bandeja.
 */
const LOW_WINDOW = "[@media(max-height:767px)]:hidden!"

/** Con el menú angosto la lista no cabe: queda cuánto falta, y tocarlo abre el menú con ella. */
function RailSetup({
  title,
  done,
  total,
  onOpen,
}: {
  title: string
  done: number
  total: number
  onOpen: () => void
}) {
  const { setOpen } = useSidebar()
  return (
    <button
      type="button"
      onClick={() => {
        onOpen()
        setOpen(true)
      }}
      aria-label={`${title}: ${done} de ${total}. Abrir la lista`}
      className={cn(
        "mx-auto hidden w-[72px] flex-col items-center gap-1 rounded-xl border border-primary/25 bg-primary-soft/60 px-1 py-1.5 text-center text-[11px] leading-[14px] transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:group-data-[collapsible=icon]:flex",
        LOW_WINDOW,
      )}
    >
      <span className="font-medium">{title}</span>
      <span className="font-semibold text-primary tabular-nums">
        {done} de {total}
      </span>
    </button>
  )
}

/** Si la lista no cabe entera en su caja, se abre en lo primero que falta y no en lo ya hecho. */
function showFirstPending(list: HTMLUListElement | null) {
  const pending = list?.querySelector("a")
  if (list && pending) list.scrollTop = pending.offsetTop - list.offsetTop
}

/** Bloque del menú lateral en computadora (en el riel angosto, `RailSetup`; en celular, no va). */
export function SidebarSetupChecklist({ store, userId }: { store: MyStore; userId: string }) {
  const missing = useStoreChecklist(store, userId)
  const more = useSellMore(store)
  const data = missing ?? more
  const title = missing ? "Lo que falta" : "Para vender más"
  const { pathname } = useLocation()
  const { open } = useSidebar()
  const [collapsed, setCollapsed] = useState(() => readChecklistCollapsed(userId))

  useEffect(() => {
    setCollapsed(readChecklistCollapsed(userId))
  }, [userId])

  if (!data) return null
  const { items, progress } = data
  const percent = Math.round((progress.done / progress.total) * 100)
  const base = `/s/${store.id}`
  const inside = pathname.startsWith(base) ? pathname.slice(base.length).replace(/\/$/, "") : ""

  const toggle = () => {
    setCollapsed((prev) => {
      const next = !prev
      saveChecklistCollapsed(userId, next)
      return next
    })
  }

  const rail = (
    <RailSetup
      title={title}
      done={progress.done}
      total={progress.total}
      onOpen={() => {
        if (collapsed) toggle()
      }}
    />
  )

  if (collapsed) {
    return (
      <>
        {rail}
        <div className={cn("hidden group-data-[collapsible=icon]:hidden md:block", LOW_WINDOW)}>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={false}
            aria-label={`Abrir: ${title}`}
            className="flex w-full flex-col gap-1.5 rounded-xl border border-primary/25 bg-primary-soft/60 px-2.5 py-2 text-left transition-colors hover:bg-primary-soft focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex items-center justify-between gap-2 text-xs font-semibold text-foreground">
              <span className="truncate">
                {title}{" "}
                <span className="ml-1 font-semibold text-primary">
                  {progress.done} de {progress.total}
                </span>
              </span>
              <span aria-hidden className="text-primary">
                ▸
              </span>
            </span>
            <span className="h-1.5 w-full overflow-hidden rounded-full bg-primary/15">
              <span
                className="block h-full rounded-full bg-primary transition-[width]"
                style={{ width: `${percent}%` }}
              />
            </span>
          </button>
        </div>
      </>
    )
  }

  return (
    <>
      {rail}
      <section
        aria-label={title}
        data-nav-tight
        className={cn(
          "hidden flex-col gap-1.5 rounded-xl border border-primary/25 bg-primary-soft/60 px-2.5 pt-2.5 pb-2 group-data-[collapsible=icon]:hidden md:flex",
          LOW_WINDOW,
        )}
      >
        <div className="flex items-center justify-between gap-1 px-0.5">
          <span className="text-xs font-semibold text-foreground">
            {title}{" "}
            <span className="ml-1 font-semibold text-primary">
              {progress.done} de {progress.total}
            </span>
          </span>
          <button
            type="button"
            onClick={toggle}
            aria-expanded={true}
            aria-label={`Comprimir: ${title}`}
            className="flex size-7 items-center justify-center rounded-md text-sm text-primary transition-colors hover:bg-primary/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span aria-hidden>▾</span>
          </button>
        </div>
        <div className="mx-0.5 h-1.5 overflow-hidden rounded-full bg-primary/15">
          <div
            className="h-full rounded-full bg-primary transition-[width]"
            style={{ width: `${percent}%` }}
          />
        </div>
        {/* Su alto es el que deja el menú entero: lo demás se desliza aquí dentro. */}
        <ul
          // Con el menú angosto la lista no se ve ni se puede deslizar: se coloca al abrirlo.
          key={open ? "abierto" : "angosto"}
          ref={showFirstPending}
          className="flex max-h-[min(13rem,calc(100svh-var(--notice-strip-h,0px)-43rem))] flex-col gap-0.5 overflow-y-auto pt-0.5 [scrollbar-color:color-mix(in_oklab,var(--primary)_45%,transparent)_transparent] [scrollbar-width:thin]"
        >
          {items.map((item) => (
            <ChecklistRow
              key={item.id}
              item={item}
              storeId={store.id}
              active={item.state === "falta" && isSetupItemActive(item, inside)}
            />
          ))}
        </ul>
      </section>
    </>
  )
}

/**
 * Tarjeta de «Lo que falta para vender» en «Tu tienda» de la Bandeja. Va a todo ancho: en la
 * Bandeja el menú está plegado, así que la de su menú no se ve.
 */
export function MobileSetupChecklist({ store, userId }: { store: MyStore; userId: string }) {
  const data = useStoreChecklist(store, userId)
  if (!data) return null
  const { items, progress } = data
  const percent = Math.round((progress.done / progress.total) * 100)
  return (
    <section
      aria-label="Lo que falta para vender"
      className="elevated flex flex-col gap-2 rounded-xl border border-primary/25 bg-card p-4"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h2 className="text-sm font-bold text-foreground">Lo que falta para vender</h2>
        <span className="text-xs font-semibold text-primary">
          {progress.done} de {progress.total}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-primary/15">
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
      <ul className="flex flex-col gap-0.5 pt-1">
        {items.map((item) => (
          <ChecklistRow key={item.id} item={item} storeId={store.id} active={false} />
        ))}
      </ul>
    </section>
  )
}

function ChecklistRow({
  item,
  storeId,
  active,
}: {
  item: SetupItem | ToDoItem
  storeId: string
  active: boolean
}) {
  const done = item.state !== "falta" && item.state !== "opcional"
  const check = (
    <span
      aria-hidden
      className={cn(
        "flex size-4.5 shrink-0 items-center justify-center rounded-full border transition-colors",
        done ? "border-success bg-success text-white" : "border-border bg-card",
      )}
    >
      {done ? <Check className="size-3" strokeWidth={3} /> : null}
    </span>
  )
  if (done) {
    return (
      <li className="flex min-h-9 items-center gap-2 rounded-lg px-1.5 py-1 text-xs text-muted-foreground line-through">
        {check}
        <span className="min-w-0 flex-1 truncate">{item.title}</span>
      </li>
    )
  }
  return (
    <li>
      <Link
        to={`/s/${storeId}${item.action.path}`}
        search={item.state === "falta" ? { setup: item.id } : {}}
        className={cn(
          "flex min-h-10 items-center gap-2 rounded-lg px-1.5 py-1 text-xs leading-snug transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          active
            ? "bg-primary-soft font-semibold text-primary-soft-foreground"
            : "text-foreground hover:bg-primary/10",
        )}
      >
        {check}
        <span className="min-w-0 flex-1">{item.title}</span>
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
    </li>
  )
}

/** Línea de ayuda arriba de la pantalla cuando se llegó desde un pendiente de «Lo que falta». */
export function SetupStepHint({
  store,
  userId,
  stepId,
}: {
  store: MyStore
  userId: string
  stepId: string | null
}) {
  const data = useStoreChecklist(store, userId)
  if (!data || !stepId) return null
  const index = data.items.findIndex((item) => item.id === stepId)
  const item = index >= 0 ? data.items[index] : undefined
  if (!item || item.state !== "falta") return null
  return (
    <div
      role="status"
      className="rounded-xl border border-primary/25 bg-primary-soft/60 px-4 py-2.5 text-sm text-foreground"
    >
      <strong className="font-semibold">
        Paso {index + 1} de {data.items.length}:
      </strong>{" "}
      {item.hint}
    </div>
  )
}
