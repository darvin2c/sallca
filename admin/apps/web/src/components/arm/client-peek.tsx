/**
 * Un cliente al lado de la lista o del tablero (ADR 0263): lo que sigue, con quién se habla y lo que
 * marca Kairós. Lo demás está en su ficha.
 */
import { Button, buttonVariants, toast } from "@shared/ui"
import {
  DetailDrawer,
  DetailField,
  DetailList,
  ErrorState,
  LoadingState,
  submitErrorMessage,
} from "@shared/ui-patterns"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { CalendarPlus } from "lucide-react"
import * as React from "react"
import { type Booking, bookingClientOf } from "../agenda/booking-drawer"
import { PresentationDetail } from "../agenda/event-detail"
import { ProductMark } from "../product"
import { type AltaCard, altaWhoWords, KairosSays } from "./client-board"
import {
  dayWords,
  invalidateClient,
  type NextStep,
  nextStepWords,
  ORIGIN_WORDS,
  stageWords,
  whenWords,
  wordOf,
} from "./client-model"
import { useClientDetail } from "./client-queries"
import { postJson } from "./sale-api"
import { limaDay } from "./sale-words"
import { TaskDrawer } from "./task-drawer"

export function ClientPeek({
  clientId,
  alta,
  onClose,
  onBook,
}: {
  clientId: string
  /** Lo que le falta en el alta, si está en ella. */
  alta: AltaCard | undefined
  onClose: () => void
  onBook: (booking: Booking) => void
}) {
  const queryClient = useQueryClient()
  const detail = useClientDetail(clientId)
  const [open, setOpen] = React.useState<NextStep | null>(null)
  const done = useMutation({
    mutationFn: (step: NextStep) =>
      postJson(`/api/admin/clients/tasks/${encodeURIComponent(step.taskId)}/done`),
    onSuccess: (_, step) => {
      invalidateClient(queryClient, clientId)
      toast.success(`Hecho: ${step.title}`)
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const client = detail.data
  if (!client)
    return (
      <DetailDrawer open onClose={onClose} title="Cliente" isLoading={detail.isPending}>
        {detail.isPending ? (
          <LoadingState message="Cargando el cliente…" />
        ) : (
          <ErrorState
            title="No pude cargar el cliente"
            error={detail.error}
            onRetry={() => void detail.refetch()}
          />
        )}
      </DetailDrawer>
    )

  const step = client.nextStep
  const presentation = step?.kind === "presentacion"
  if (open && presentation && step)
    return (
      <PresentationDetail taskId={step.taskId} dueOn={step.dueOn} onClose={() => setOpen(null)} />
    )

  const contact = client.contacts.find((row) => row.isPrimary) ?? client.contacts[0]
  const selling = client.phase === "por_vender"
  const words = step ? nextStepWords(step) : null
  return (
    <>
      <DetailDrawer
        open
        onClose={onClose}
        title={client.name}
        headerContent={
          <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <ProductMark product={client.product} />
            {stageWords(client)}
          </span>
        }
        actions={
          <>
            <Link
              to="/clients/$clientId"
              params={{ clientId }}
              search={selling || !alta ? {} : { tab: "alta" }}
              className={buttonVariants({ variant: selling && !presentation ? "outline" : "default" })}
            >
              Abrir ficha
            </Link>
            {selling && !presentation ? (
              <Button
                onClick={() =>
                  onBook({
                    client: bookingClientOf(client),
                    lockClient: true,
                  })
                }
              >
                <CalendarPlus aria-hidden />
                Agendar presentación
              </Button>
            ) : null}
          </>
        }
      >
        <div className="flex flex-col gap-5 text-sm">
          {alta ? (
            <section aria-label="Lo que falta" className="flex flex-col gap-0.5">
              <h3 className="font-semibold">Lo que falta</h3>
              <p>{alta.missing ? `${alta.missing.words.charAt(0).toUpperCase()}${alta.missing.words.slice(1)}` : "Nada: solo queda su primer pago"}</p>
              <p className="text-muted-foreground">{altaWhoWords(alta)}</p>
            </section>
          ) : null}
          {selling || step ? (
            <section aria-label="Próximo paso" className="flex flex-col gap-2">
              <div>
                <h3 className="font-semibold">Próximo paso</h3>
                {words ? (
                  <>
                    <p className={step?.overdue ? "text-destructive" : ""}>{words.when}</p>
                    <p className="text-muted-foreground">{words.what}</p>
                  </>
                ) : (
                  <p className="text-warning">Sin próximo paso</p>
                )}
              </div>
              {step ? (
                <div className="flex flex-wrap gap-2">
                  {presentation ? (
                    <Button size="sm" variant="secondary" onClick={() => setOpen(step)}>
                      Ver presentación
                    </Button>
                  ) : (
                    <>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={done.isPending}
                        onClick={() => done.mutate(step)}
                      >
                        Hecho
                      </Button>
                      <Button size="sm" variant="secondary" onClick={() => setOpen(step)}>
                        Mover
                      </Button>
                    </>
                  )}
                </div>
              ) : null}
            </section>
          ) : null}
          {[...client.signals, ...client.riskSignals].map((signal) => (
            <KairosSays key={signal.code} words={signal.words} />
          ))}
          <DetailList columns={1}>
            <DetailField label="Contacto">
              {contact ? (
                <>
                  {contact.name}
                  <span className="block text-muted-foreground">
                    {contact.phone ?? contact.email ?? ""}
                  </span>
                </>
              ) : (
                "Todavía no se sabe"
              )}
            </DetailField>
            <DetailField label="Responsable">{client.owner?.name ?? "Sin responsable"}</DetailField>
            {client.activeSince ? (
              <DetailField label="Cliente desde">
                {dayWords(limaDay(new Date(client.activeSince)))}
              </DetailField>
            ) : (
              <DetailField label="Origen">{wordOf(ORIGIN_WORDS, client.origin, "Otro")}</DetailField>
            )}
            <DetailField label="Último contacto">
              {client.lastContactAt ? whenWords(client.lastContactAt) : "Sin contacto"}
            </DetailField>
          </DetailList>
          {client.openSupportCases && client.organization ? (
            <Link
              to="/support"
              search={{ clinica: client.organization.id }}
              className="font-medium underline underline-offset-4"
            >
              {client.openSupportCases === 1
                ? "1 caso abierto en Soporte"
                : `${client.openSupportCases} casos abiertos en Soporte`}
            </Link>
          ) : null}
        </div>
      </DetailDrawer>
      <TaskDrawer
        clientId={clientId}
        open={open !== null}
        taskId={open?.taskId ?? null}
        onClose={() => setOpen(null)}
      />
    </>
  )
}
