/** Agenda (`routes/_app/agenda.tsx`): la semana por llegar. */
import { Plus } from "lucide-react"
import { WeekSkeleton } from "../agenda/week"
import { PageLoading } from "./page-loading"

export function AgendaPageSkeleton() {
  return (
    <PageLoading
      title="Agenda"
      primary={{ label: "Agendar presentación", icon: <Plus aria-hidden />, disabled: true }}
    >
      <WeekSkeleton />
    </PageLoading>
  )
}
