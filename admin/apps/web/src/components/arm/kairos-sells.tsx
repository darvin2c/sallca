/**
 * «Kairós responde solo en los chats» (`GET/PUT /api/admin/kairos/sells`): el
 * interruptor general de Kairós cuando vende por WhatsApp, Instagram y
 * Messenger a quien todavía no tiene su app. Solo Administración lo ve y lo
 * cambia (el servidor también lo exige); guarda al momento. Apagado, Kairós
 * vuelve a solo preparar y esas conversaciones esperan a una persona en la Bandeja.
 */
import { toast } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import { submitErrorMessage } from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { api } from "../../lib/api"
import { useIsAdmin } from "../../lib/session"
import { supportDayTime } from "../../lib/support-words"

export const kairosSellsSchema = z.object({
  enabled: z.boolean(),
  updatedAt: z.string().nullable(),
  updatedBy: z.object({ userId: z.string(), name: z.string() }).nullable(),
})
export type KairosSells = z.infer<typeof kairosSellsSchema>
export const kairosSellsKey = ["admin", "kairos", "sells"] as const

/** «Prendido por Ada el jue 12 nov, 10:05» / «Apagado»: quién lo dejó así y cuándo. */
export function kairosSellsStateWords(sells: KairosSells): string {
  const state = sells.enabled ? "Prendido" : "Apagado"
  if (!sells.updatedAt || !sells.updatedBy) return state
  const first = sells.updatedBy.name.trim().split(/\s+/)[0] || sells.updatedBy.name
  return `${state} por ${first} el ${supportDayTime(sells.updatedAt)}`
}

export function KairosSellsSwitch() {
  const queryClient = useQueryClient()
  const isAdmin = useIsAdmin()
  const sells = useQuery({
    queryKey: kairosSellsKey,
    queryFn: async () => kairosSellsSchema.parse(await api<unknown>("/api/admin/kairos/sells")),
  })
  const change = useMutation({
    mutationFn: async (enabled: boolean) =>
      kairosSellsSchema.parse(
        await api<unknown>("/api/admin/kairos/sells", {
          method: "PUT",
          body: JSON.stringify({ enabled }),
        }),
      ),
    onSuccess: (next) => {
      queryClient.setQueryData(kairosSellsKey, next)
      void queryClient.invalidateQueries({ queryKey: ["admin", "kairos"] })
      void queryClient.invalidateQueries({ queryKey: ["admin", "chat"] })
      toast.success(
        next.enabled
          ? "Kairós responde solo en los chats de quien todavía no tiene su app"
          : "Kairós ya no responde solo: esas conversaciones esperan a una persona en la Bandeja",
      )
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const enabled = change.isPending ? (change.variables ?? false) : (sells.data?.enabled ?? false)
  return (
    <div className="flex items-center gap-4">
      <div className="min-w-0 flex-1 text-sm">
        <p id="kairos-vende" className="font-semibold">
          Nuestro vendedor: responde solo en los chats y agenda presentaciones
        </p>
        <p id="kairos-vende-explica" className="text-muted-foreground">
          {enabled || !sells.data
            ? "Atiende por WhatsApp, Instagram y Messenger a quien todavía no tiene su app. Nunca ofrece descuentos: eso te lo pasa."
            : "Quien escribe por WhatsApp, Instagram o Messenger espera a una persona. Se prende después de medirlo."}
        </p>
        <p className="text-xs text-muted-foreground">
          {sells.isError
            ? `No pude leer cómo está: ${submitErrorMessage(sells.error)}`
            : sells.data
              ? kairosSellsStateWords(sells.data)
              : "Leyendo cómo está…"}
        </p>
      </div>
      {isAdmin ? (
        <Switch
          checked={enabled}
          disabled={!sells.data || change.isPending}
          aria-labelledby="kairos-vende"
          aria-describedby="kairos-vende-explica"
          onCheckedChange={(on) => change.mutate(on)}
        />
      ) : null}
    </div>
  )
}
