import { ViewTabs } from "@shared/ui-patterns"
import { useNavigate } from "@tanstack/react-router"
import { useStoreContext } from "./stores"

/**
 * Dinero (lienzo de la Bandeja: cinco entradas en el menú): Caja y Reportes, como las pestañas de
 * Catálogo. Cada una es su página de siempre; se ofrece solo la que quien está puede abrir.
 */
export function MoneyTabs({ value }: { value: "cash" | "reports" }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const options = [
    ...(store.permissions.includes("cash") ? [{ value: "cash" as const, label: "Caja" }] : []),
    ...(store.permissions.includes("reports.view")
      ? [{ value: "reports" as const, label: "Reportes" }]
      : []),
  ]
  if (options.length < 2) return null
  return (
    <ViewTabs
      label="Qué ver de Dinero"
      value={value}
      onValueChange={(next) =>
        void navigate({
          to: next === "reports" ? "/s/$id/reports" : "/s/$id/cash",
          params: { id: store.id },
        })
      }
      options={options}
    />
  )
}
