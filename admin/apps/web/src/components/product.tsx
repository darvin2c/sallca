/**
 * La app de cada cliente en la administración (ADR 0263): cualquiera de las de Sallca, esté o no en
 * este repositorio. La administración es neutra y el color solo dice de qué app se habla: odentIA en
 * celeste, latidIA en lila y vistIA en verde; las demás, con un aro negro. Va como un punto con su
 * nombre, nunca como pastilla, para no confundirse con los estados.
 */
import { type ClinicalProduct, isClinicalProduct, productWords } from "@clinics/clinical"
import { cn, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shared/ui"
import { useQuery } from "@tanstack/react-query"
import type { ReactNode } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { useRole } from "../lib/session"

const DOT: Record<ClinicalProduct, string> = {
  dental: "bg-[var(--product-dental)]",
  medical: "bg-[var(--product-medical)]",
  optical: "bg-[var(--product-optical)]",
}
const INK: Record<ClinicalProduct, string> = {
  dental: "text-[var(--product-dental-foreground)]",
  medical: "text-[var(--product-medical-foreground)]",
  optical: "text-[var(--product-optical-foreground)]",
}
/** Lo que es la clínica, para la ficha: «latidIA · consultorio médico». */
const KIND: Record<ClinicalProduct, string> = {
  dental: "clínica dental",
  medical: "consultorio médico",
  optical: "óptica",
}

export const appsSchema = z.array(z.object({ key: z.string(), name: z.string() }))
export const appsKey = ["admin", "apps"] as const

/** Las apps de Sallca, de la base: agregar una no toca el código. */
export function useApps() {
  const partner = useRole() === "partner"
  return useQuery({
    queryKey: appsKey,
    queryFn: async () =>
      appsSchema.parse(await api<unknown>(partner ? "/api/admin/partner/apps" : "/api/admin/apps")),
    staleTime: 5 * 60_000,
  })
}

/** El punto de color de una app. */
export function ProductDot({ product, className }: { product: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-block size-2 shrink-0 rounded-full",
        isClinicalProduct(product) ? DOT[product] : "border border-foreground",
        className,
      )}
    />
  )
}

/** El nombre de una app por su clave; mientras llega la lista, el de las que conocemos. */
export function useAppName(): (key: string) => string {
  const apps = useApps().data
  return (key) =>
    isClinicalProduct(key)
      ? productWords(key).name
      : (apps?.find((app) => app.key === key)?.name ?? (key === "gestoria" ? "gestorIA" : key))
}

/** «● odentIA», o con `kind` «● latidIA · consultorio médico». */
export function ProductMark({
  product,
  kind = false,
  className,
}: {
  product: string
  kind?: boolean
  className?: string
}) {
  const nameOf = useAppName()
  const clinical = isClinicalProduct(product) ? product : null
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap",
        clinical ? INK[clinical] : "text-foreground",
        className,
      )}
    >
      <ProductDot product={product} />
      {nameOf(product)}
      {kind && clinical ? ` · ${KIND[clinical]}` : null}
    </span>
  )
}

/** «● gestorIA»: la app de una cuenta, con el mismo trazo que las demás. */
export function AppMark({ app, className }: { app: string; className?: string }) {
  return <ProductMark product={app} {...(className ? { className } : {})} />
}

/** La app a la que escribieron un correo; si no se sabe, no se dice. */
export function MailAppMark({ app, className }: { app: string | null; className?: string }) {
  return app ? <ProductMark product={app} {...(className ? { className } : {})} /> : null
}

/** El producto de cada clínica, para marcar y filtrar las filas que solo traen su id. */
export function useOrgProducts({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["admin-organization-products"],
    queryFn: () => api<Record<string, ClinicalProduct>>("/api/admin/organizations/products"),
    staleTime: 60_000,
    enabled,
  })
}

/** Una opción de una lista, como pastilla: lo que está elegido se lee en el mismo botón. */
export function PickFilter({
  label,
  value,
  onChange,
  options,
  all,
  className,
}: {
  /** Nombre accesible. */
  label: string
  value: string | undefined
  onChange: (value: string | undefined) => void
  options: ReadonlyArray<{ value: string; label: string }>
  /** Lo que dice sin filtrar: «Todas las apps». */
  all: string
  className?: string
}) {
  const items = { "": all, ...Object.fromEntries(options.map((one) => [one.value, one.label])) }
  return (
    <Select
      items={items}
      value={value ?? ""}
      onValueChange={(next) => onChange((next as string) || undefined)}
    >
      <SelectTrigger aria-label={label} className={cn("bg-background max-md:h-11!", className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(items).map(([key, text]) => (
          <SelectItem key={key} value={key}>
            {text}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** Los filtros de una lista, en una fila; en el celular se corre con el dedo. */
export function FilterRow({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 max-md:-mx-4 max-md:basis-[calc(100%+2rem)] max-md:overflow-x-auto max-md:px-4 max-md:py-0.5 max-md:[scrollbar-width:none] md:flex-1 md:flex-wrap [&>*]:shrink-0">
      {children}
    </div>
  )
}

/** «Todas las apps» o una: el mismo filtro en todas las pantallas. */
export function AppFilter({
  value,
  onChange,
  only,
}: {
  value: string | undefined
  onChange: (value: string | undefined) => void
  /** Las que tienen sentido en esa pantalla (Demos). Sin decirlo, todas. */
  only?: readonly string[]
}) {
  const apps = useApps().data ?? []
  return (
    <PickFilter
      label="App"
      all="Todas las apps"
      value={value}
      onChange={onChange}
      options={apps
        .filter((app) => !only || only.includes(app.key))
        .map((app) => ({ value: app.key, label: app.name }))}
    />
  )
}
/** Cómo se supo de qué app es una conversación (lo dice el servidor, `saas_chat.product_source`). */
export const CHAT_APP_SOURCES = ["anuncio", "enlace", "lo_dijo", "persona", "cliente"] as const
export type ChatAppSource = (typeof CHAT_APP_SOURCES)[number]

const CHAT_APP_SOURCE_WORDS: Record<ChatAppSource, string> = {
  anuncio: "por el anuncio",
  enlace: "por el enlace",
  lo_dijo: "lo dijo",
  persona: "la eligió el equipo",
  cliente: "de su ficha",
}

/** La app de una conversación como la manda la API: nula si todavía no se sabe. */
export const chatAppSchema = z
  .object({
    product: z.string(),
    // Un origen que esta pantalla no conoce no se dice: mejor nada que algo falso.
    source: z
      .string()
      .transform((value): ChatAppSource | null =>
        (CHAT_APP_SOURCES as readonly string[]).includes(value) ? (value as ChatAppSource) : null,
      ),
  })
  .nullable()
  .default(null)
export type ChatApp = z.infer<typeof chatAppSchema>

/**
 * «● latidIA · por el anuncio», o «App por saber» mientras no se sepa: el Grupo Sallca vende todas
 * sus apps por el mismo número y la conversación dice de cuál le hablan. Con cliente no repite
 * «de su ficha».
 */
export function ChatAppMark({ app, className }: { app: ChatApp; className?: string }) {
  if (!app)
    return <span className={cn("text-xs font-semibold text-muted-foreground", className)}>App por saber</span>
  return (
    <span className={cn("inline-flex items-center gap-1 text-xs", className)}>
      <ProductMark product={app.product} />
      {app.source === null || app.source === "cliente" ? null : <span className="text-muted-foreground">· {CHAT_APP_SOURCE_WORDS[app.source]}</span>}
    </span>
  )
}
