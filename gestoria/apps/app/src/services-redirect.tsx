import { Navigate } from "@tanstack/react-router"
import type { ReactNode } from "react"
import { isServices } from "./lib/appointments"
import { useStoreContext } from "./stores"

/**
 * Las pantallas de lo que se entrega (Vender, Entregas e Inventario) no existen en una tienda de servicios: quien
 * llegó con un enlace de antes va a la Bandeja, a la Agenda o al Catálogo. Una tienda de productos no cambia.
 */
export function ProductsOnly({ to, children }: { to: "inbox" | "agenda" | "catalog"; children: ReactNode }) {
  const { store } = useStoreContext()
  if (isServices(store)) return <Navigate to={`/s/$id/${to}`} params={{ id: store.id }} replace />
  return children
}
