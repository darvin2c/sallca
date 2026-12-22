import { cn } from "@shared/ui"
import type { ScheduleLane } from "@shared/ui-patterns"
import { Plus } from "lucide-react"
import { useLayoutEffect, useState } from "react"
import { createPortal } from "react-dom"
import type { FreeSlot } from "./agenda-slots"
import { minuteOf } from "./lib/agenda"
import { clockOf } from "./lib/appointments"

/**
 * Cada hora libre, a la vista como «+ 15:00» dentro de su columna: tocarla abre «Agendar cita» con esa
 * hora ya puesta. Las horas son las libres de verdad (`GET availability`), a su paso; no cada 15
 * minutos. La rejilla común no las dibuja, así que se ponen dentro de cada carril ya pintado (sin
 * tocar `@shared`); un toque en ellas no llega a la rejilla, que sigue atendiendo el resto del carril.
 */
export function FreeMarks({
  root,
  lanes,
  slots,
  timeZone,
  windowStart,
  hourHeight,
  stepMinutes,
  onPick,
}: {
  root: HTMLElement | null
  lanes: ScheduleLane[]
  slots: FreeSlot[]
  timeZone: string
  windowStart: number
  hourHeight: number
  stepMinutes: number
  onPick: (target: { startsAt: string; staffUserId: string }) => void
}) {
  // Los carriles existen tras pintar la rejilla: se vuelve a mirar cuando cambian.
  const [, setTick] = useState(0)
  const signature = lanes.map((lane) => `${lane.id}:${lane.date}`).join("|")
  // biome-ignore lint/correctness/useExhaustiveDependencies: la firma de los carriles es lo que dispara
  useLayoutEffect(() => setTick((n) => n + 1), [signature, root])
  if (!root) return null
  const px = hourHeight / 60
  return (
    <>
      {lanes.map((lane) => {
        const node = root.querySelector<HTMLElement>(`[data-lane="${CSS.escape(lane.id)}"]`)
        if (!node) return null
        const mine = slots.filter(
          (slot) =>
            slot.staff.some((p) => p.userId === lane.columnId) &&
            new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date(slot.startsAt)) ===
              lane.date,
        )
        return createPortal(
          mine.map((slot) => {
            const at = minuteOf(slot.startsAt, timeZone)
            const time = clockOf(slot.startsAt, timeZone)
            return (
              <button
                key={slot.startsAt}
                type="button"
                data-free-mark
                aria-label={`Agendar a las ${time}, ${lane.label}`}
                onClick={() => onPick({ startsAt: slot.startsAt, staffUserId: lane.columnId })}
                className={cn(
                  "absolute inset-x-1.5 z-[2] flex items-center justify-center gap-1 overflow-hidden rounded-[10px] border border-dashed border-transparent text-xs font-semibold tabular-nums text-muted-foreground",
                  "hover:border-primary hover:bg-agent-soft hover:text-primary-soft-foreground",
                  "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
                )}
                style={{
                  top: (at - windowStart) * px + 2,
                  height: Math.max(stepMinutes * px - 4, 18),
                }}
              >
                <Plus aria-hidden className="size-3.5 shrink-0" />
                {time}
              </button>
            )
          }),
          node,
          lane.id,
        )
      })}
    </>
  )
}
