import { Button, cn, Popover, PopoverContent, PopoverTrigger, ScrollArea } from "@shared/ui"
import { FILTER_TONE_COLORS } from "@shared/ui-patterns"
import { Check, ListFilter } from "lucide-react"
import { useState } from "react"
import { type DispatchBoard, FILTER_KEYS, HOW_LABELS } from "./lib/dispatch"
import { type OrderStep, PATH, STEP } from "./lib/order-steps"
import { CHARGE_LABELS, facetOptions, REP_LABELS } from "./lib/orders"

/**
 * «Filtros» de Despachos (prototipo r5): un solo botón con cuántos hay puestos, que abre una capa con
 * Etapa, Repartidor, Cobro, Zona y Cómo sale. Cada opción dice cuántas verías al elegirla, contadas
 * en el servidor con lo demás puesto (`dispatchBoard`); la pantalla no cuenta nada. Elegir se ve al
 * momento y queda en la dirección; cada filtro es de una opción (como en Pedidos): tocar la elegida
 * la quita.
 */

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
  const groups: { key: string; title: string; options: Option[] }[] = [
    {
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
    },
    {
      key: "courier",
      title: "Repartidor",
      options: facetOptions(data?.facets.courier, REP_LABELS),
    },
    { key: "charge", title: "Cobro", options: facetOptions(data?.facets.charge, CHARGE_LABELS) },
    { key: "zone", title: "Zona", options: facetOptions(data?.facets.zone ?? [], {}) },
    { key: "how", title: "Cómo sale", options: facetOptions(data?.facets.how, HOW_LABELS) },
  ]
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
        align="start"
        className="w-[min(46rem,calc(100vw-2rem))] gap-0 rounded-2xl p-0"
      >
        <ScrollArea className="max-h-[min(32rem,70svh)]">
          <div className="grid gap-x-6 gap-y-4 p-4 sm:grid-cols-3">
            {groups.map((group) =>
              group.options.length ? (
                <fieldset key={group.key} className="flex min-w-0 flex-col gap-0.5">
                  <legend className="mb-1 text-xs font-semibold text-muted-foreground">
                    {group.title}
                  </legend>
                  {group.options.map((option) => {
                    const on = values[group.key] === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={on}
                        onClick={() => onChange({ [group.key]: on ? undefined : option.value })}
                        className="flex min-h-9 items-center gap-2 rounded-md px-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring touch:min-h-11"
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
                          <span
                            aria-hidden
                            className={cn("size-2 shrink-0 rounded-full", option.dot)}
                          />
                        ) : null}
                        <span className="min-w-0 flex-1 truncate">{option.label}</span>
                        {option.count !== undefined ? (
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {option.count}
                          </span>
                        ) : null}
                      </button>
                    )
                  })}
                </fieldset>
              ) : null,
            )}
          </div>
        </ScrollArea>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          <span className="flex-1 text-xs text-muted-foreground">
            {set === 0 ? "Sin filtros" : set === 1 ? "1 filtro puesto" : `${set} filtros puestos`}
          </span>
          {set ? (
            <Button
              variant="ghost"
              className="touch:h-11"
              onClick={() => onChange(Object.fromEntries(keys.map((key) => [key, undefined])))}
            >
              Limpiar
            </Button>
          ) : null}
          <Button className="touch:h-11" onClick={() => setOpen(false)}>
            {shown === undefined ? "Listo" : `Ver ${shown} ${shown === 1 ? "entrega" : "entregas"}`}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}
