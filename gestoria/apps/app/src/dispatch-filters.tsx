import { Button, cn, Popover, PopoverContent, PopoverTrigger, ScrollArea } from "@shared/ui"
import { FILTER_TONE_COLORS } from "@shared/ui-patterns"
import { Check, ListFilter } from "lucide-react"
import { useState } from "react"
import { type DispatchBoard, FILTER_KEYS, HOW_LABELS } from "./lib/dispatch"
import { type OrderStep, PATH, STEP } from "./lib/order-steps"
import { facetOptions, REP_LABELS } from "./lib/orders"

/**
 * «Filtros» de Despachos (prototipo r5): un solo botón con cuántos hay puestos, que abre una capa
 * debajo de él, en tres columnas como el prototipo: Etapa | Repartidor y Cobro | Zona y Cómo sale.
 * Cada opción dice cuántas verías al elegirla, contadas en el servidor con lo demás puesto
 * (`dispatchBoard`); la pantalla no cuenta nada. Elegir se ve al momento y queda en la dirección;
 * cada filtro es de una opción (como en Pedidos): tocar la elegida la quita. Lo que no cabe baja
 * dentro de la capa (`ScrollArea`), sin tapar el pie.
 */

/**
 * Los nombres del cobro en Despachos, los del prototipo: lo que hace el repartidor en la puerta. Los
 * valores son los de siempre (`charge` del servidor y de Pedidos); solo cambia cómo se dicen aquí.
 */
const CHARGE_WORDS: Record<string, string> = {
  on_delivery: "Cobra en la puerta",
  paid: "Pagado",
  due: "Falta pagar",
}

/** «Por agencia» es cómo sale, no un repartidor: va en «Cómo sale» (`how=agency`). */
const NOT_A_COURIER = "agency"

/** Las etapas en el orden del camino y después las salidas; solo las que tienen algo. */
const STEPS: OrderStep[] = [
  ...PATH,
  "not_delivered",
  "to_pick_up",
  "picked_up",
  "returning",
  "at_store",
]

interface Option {
  value: string
  label: string
  count?: number
  dot?: string
}

interface Group {
  key: string
  title: string
  options: Option[]
}

export function DispatchFilters({
  data,
  values,
  shown,
  onChange,
}: {
  data: DispatchBoard | undefined
  /** Lo puesto, de la dirección. */
  values: Record<string, string>
  /** Cuántas se ven con lo puesto. */
  shown: number | undefined
  onChange: (patch: Record<string, string | undefined>) => void
}) {
  const [open, setOpen] = useState(false)
  const keys = FILTER_KEYS.filter((key) => key !== "q")
  const set = keys.filter((key) => values[key]).length
  const step: Group = {
    key: "step",
    title: "Etapa",
    options: STEPS.filter((step) => (data?.steps[step] ?? 0) > 0 || values.step === step).map(
      (step) => ({
        value: step,
        label: STEP[step].label,
        count: data?.steps[step] ?? 0,
        dot: FILTER_TONE_COLORS[STEP[step].tone].dot,
      }),
    ),
  }
  // Todos los repartidores de la tienda, aunque hoy no lleven nada (con 0); el número es del
  // servidor.
  const counted = facetOptions(data?.facets.courier, REP_LABELS)
  const couriers: Option[] = [
    ...counted.filter((o) => o.value !== "none" && o.value !== NOT_A_COURIER),
    ...(data?.couriers ?? [])
      .filter((c) => !counted.some((o) => o.value === c.id))
      .map((c) => ({ value: c.id, label: c.name, count: 0 })),
  ].sort((a, b) => a.label.localeCompare(b.label, "es"))
  const courier: Group = {
    key: "courier",
    title: "Repartidor",
    options: [
      ...couriers,
      ...counted.filter(
        (o) => o.value === "none" || (o.value === NOT_A_COURIER && values.courier === o.value),
      ),
    ],
  }
  const charge: Group = {
    key: "charge",
    title: "Cobro",
    options: facetOptions(data?.facets.charge, CHARGE_WORDS),
  }
  const zone: Group = {
    key: "zone",
    title: "Zona",
    options: facetOptions(data?.facets.zone ?? [], {}),
  }
  const how: Group = {
    key: "how",
    title: "Cómo sale",
    options: facetOptions(data?.facets.how, HOW_LABELS),
  }
  const columns: Group[][] = [[step], [courier, charge], [zone, how]]
  const choose = (key: string, value: string, on: boolean) =>
    onChange({ [key]: on ? undefined : value })
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            className={cn("h-9 shrink-0 touch:h-11", set > 0 && "border-primary text-primary")}
            aria-label={set ? `Filtros: ${set} puestos` : "Filtros"}
          />
        }
      >
        <ListFilter aria-hidden />
        Filtros
        {set ? (
          <span className="flex size-5 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground tabular-nums">
            {set}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        align="start"
        sideOffset={8}
        className="max-h-(--available-height) w-[min(40rem,calc(100vw-1rem))] gap-0 overflow-hidden rounded-2xl p-0"
      >
        <ScrollArea className="max-h-[min(30rem,calc(var(--available-height)-4.5rem))] min-h-0 [&_[data-slot=scroll-area-viewport]]:max-h-[min(30rem,calc(var(--available-height)-4.5rem))]">
          <div className="grid gap-x-5 gap-y-4 p-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
            {columns.map((groups) => (
              <div key={groups[0]?.key} className="flex min-w-0 flex-col gap-3.5">
                {groups.map((group) =>
                  group.options.length ? (
                    <FilterGroup
                      key={group.key}
                      group={group}
                      value={values[group.key]}
                      onChoose={choose}
                    />
                  ) : null,
                )}
              </div>
            ))}
          </div>
        </ScrollArea>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          <span className="flex-1 text-xs text-muted-foreground">
            {set === 0 ? "Sin filtros" : set === 1 ? "1 filtro puesto" : `${set} filtros puestos`}
          </span>
          <Button
            variant="secondary"
            className="touch:h-11"
            disabled={!set}
            onClick={() => onChange(Object.fromEntries(keys.map((key) => [key, undefined])))}
          >
            Limpiar
          </Button>
          <Button className="touch:h-11" onClick={() => setOpen(false)}>
            {shown === undefined ? "Listo" : `Ver ${shown} ${shown === 1 ? "entrega" : "entregas"}`}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Un filtro: su título y sus opciones, cada una con su casilla y cuántas verías. */
function FilterGroup({
  group,
  value,
  onChoose,
}: {
  group: Group
  value: string | undefined
  onChoose: (key: string, value: string, on: boolean) => void
}) {
  return (
    <fieldset className="flex min-w-0 flex-col gap-0.5">
      <legend className="mb-1.5 text-[12.5px] font-bold text-muted-foreground">
        {group.title}
      </legend>
      {group.options.map((option) => {
        const on = value === option.value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChoose(group.key, option.value, on)}
            className="flex min-h-8 items-center gap-2.5 rounded-lg px-1 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11"
          >
            <span
              aria-hidden
              className={cn(
                "flex size-4 shrink-0 items-center justify-center rounded border",
                on && "border-primary bg-primary text-primary-foreground",
              )}
            >
              {on ? <Check className="size-3" /> : null}
            </span>
            {option.dot ? (
              <span aria-hidden className={cn("size-2 shrink-0 rounded-sm", option.dot)} />
            ) : null}
            <span className="min-w-0 flex-1 truncate" title={option.label}>
              {option.label}
            </span>
            {option.count !== undefined ? (
              <span className="text-muted-foreground tabular-nums">{option.count}</span>
            ) : null}
          </button>
        )
      })}
    </fieldset>
  )
}
