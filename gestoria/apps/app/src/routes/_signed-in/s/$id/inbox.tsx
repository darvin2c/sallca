import { createFileRoute } from "@tanstack/react-router"
import { InboxPage } from "../../../../inbox"

/**
 * La Bandeja. «Abrir el chat» desde un pedido llega con su chat (`?chat=`) y la pantalla de donde
 * sale (`?from=dispatch`), para que «Volver a Entregas» la deje como estaba.
 */
export const Route = createFileRoute("/_signed-in/s/$id/inbox")({
  validateSearch: (
    search: Record<string, unknown>,
  ): {
    chat?: string
    from?: string
    back?: string
    view?: "store"
    created?: number
  } => ({
    ...(typeof search.chat === "string" && search.chat ? { chat: search.chat } : {}),
    ...(typeof search.from === "string" && search.from ? { from: search.from } : {}),
    // La dirección de donde se salió, para volver a la misma vista, día, filtros y pedido.
    ...(typeof search.back === "string" && search.back ? { back: search.back } : {}),
    // «Tu tienda» abierta (desde Ajustes, Reportes o una tienda recién creada, con su aviso).
    ...(search.view === "store" ? { view: "store" as const } : {}),
    ...(search.created === 1 || search.created === "1" ? { created: 1 } : {}),
  }),
  component: InboxPage,
})
