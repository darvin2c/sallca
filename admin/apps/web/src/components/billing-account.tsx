/**
 * Una cuenta de Cobros, al lado de la lista (ADR 0263): lo que debe, su plan, sus pagos y lo que se
 * hace con ella. Vale igual para una clínica y para la cuenta de una app que es otro sistema; lo
 * que es solo de cada una sigue en su ficha.
 */
import { Button, buttonVariants, cn, toast } from "@shared/ui"
import {
  Detail,
  DetailField,
  DetailList,
  submitErrorMessage,
  submitForm,
  useAppForm,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useMutation } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useState } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { ACCOUNT_STATUS } from "./app-accounts"
import { ChargeDrawer } from "./billing-charge"
import {
  ManualPaymentDrawer,
  money,
  type PaymentActions,
  PaymentHistoryList,
  type PaymentMethod,
} from "./billing-payments"
import type { AdminPlan } from "./plan-drawer"
import { ProductMark } from "./product"
import { ReasonDialog } from "./reason-dialog"

export interface BillingAccount {
  id: string
  name: string
  /** La app de la cuenta; nula mientras no se sabe. */
  app: string | null
  /** Clínica de este sistema, o cuenta de una app que es otro. */
  clinic: boolean
  status: string
  planName: string | null
  owes: Array<{ currency: string; cents: number }>
}

export const owesWords = (account: BillingAccount) =>
  account.owes.map((one) => money(one.cents, one.currency)).join(" · ")

/** Asignar o cambiar el plan: `path` es la operación de una clínica sin plan o la de otra app. */
export function PlanAssign({
  path,
  plans,
  label,
  onAssigned,
}: {
  path: string
  plans: AdminPlan[]
  label: string
  onAssigned: () => void
}) {
  const assign = useMutation({
    mutationFn: (code: string) =>
      api(path, { method: "POST", body: JSON.stringify({ planCode: code }) }),
    onSuccess: () => {
      toast.success("Plan asignado.")
      onAssigned()
    },
  })
  const form = useAppForm({
    defaultValues: { planCode: "" },
    validators: { onSubmit: z.object({ planCode: z.string().min(1, "Elige un plan") }) },
    onSubmit: async ({ value, formApi }) => {
      await assign.mutateAsync(value.planCode)
      formApi.reset()
    },
  })
  const error = useFormSubmitError(form)
  return (
    <div className="flex flex-wrap items-start gap-2">
      <form.AppField name="planCode">
        {(field) => (
          <field.SelectField
            label="Plan de la cuenta"
            hideLabel
            placeholder={plans.length ? "Elige un plan de su app" : "Su app no tiene planes"}
            triggerClassName="sm:w-64"
            className="w-auto"
            options={plans.map((plan) => ({
              value: plan.code,
              label: `${plan.name} · ${money(plan.priceCents, plan.currency)}`,
            }))}
          />
        )}
      </form.AppField>
      <Button
        size="sm"
        variant="outline"
        disabled={assign.isPending}
        onClick={() => void submitForm(form)}
      >
        {label}
      </Button>
      {error ? (
        <p role="alert" className="basis-full text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  )
}

export function BillingAccountDetail({
  account,
  plans,
  methods,
  methodName,
  actions,
  onChanged,
  onClose,
}: {
  account: BillingAccount
  /** Los planes de su app. */
  plans: AdminPlan[]
  methods: PaymentMethod[]
  methodName: (code: string) => string
  actions: PaymentActions
  onChanged: () => void
  onClose: () => void
}) {
  const [step, setStep] = useState<"ver" | "cargo" | "pago" | "pausar">("ver")
  const noun = account.clinic ? "clínica" : "cuenta"
  const resume = useMutation({
    mutationFn: () =>
      api(`/api/admin/billing/subscriptions/${account.id}/resume`, { method: "POST" }),
    onSuccess: () => {
      toast.success("Reanudada.")
      onChanged()
    },
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  const back = () => setStep("ver")
  if (step === "cargo")
    return <ChargeDrawer orgId={account.id} plans={plans} onClose={back} onSaved={onChanged} />
  if (step === "pago")
    return (
      <ManualPaymentDrawer
        orgs={[{ organizationId: account.id, organizationName: account.name }]}
        methods={methods}
        noun={noun}
        onClose={back}
        onSaved={onChanged}
      />
    )

  const active = plans.filter((plan) => plan.isActive)
  const noPlan = account.status === "sin_suscripcion"
  const fullLink = cn(buttonVariants({ variant: "outline", size: "sm" }), "max-md:h-11")
  return (
    <Detail
      open
      onClose={onClose}
      title={account.name}
      actions={
        noPlan ? undefined : (
          <>
            <Button variant="outline" onClick={() => setStep("cargo")}>
              Crear cargo
            </Button>
            <Button onClick={() => setStep("pago")}>Registrar pago</Button>
          </>
        )
      }
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-col gap-1">
          {account.app ? <ProductMark product={account.app} /> : null}
          <p className={cn("text-lg font-semibold", account.owes.length && "text-destructive")}>
            {account.owes.length ? `Debe ${owesWords(account)}` : "Al día"}
          </p>
        </div>
        <DetailList>
          <DetailField label="Estado">{ACCOUNT_STATUS[account.status] ?? account.status}</DetailField>
          <DetailField label="Plan">{account.planName ?? "Sin plan"}</DetailField>
        </DetailList>
        {!account.clinic || noPlan ? (
          <PlanAssign
            path={
              account.clinic
                ? `/api/admin/billing/subscriptions/${account.id}/activate`
                : `/api/admin/billing/accounts/${account.id}/plan`
            }
            plans={active}
            label={
              account.status === "cancelada"
                ? "Volver con este plan"
                : account.planName
                  ? "Cambiar el plan"
                  : "Asignar el plan"
            }
            onAssigned={onChanged}
          />
        ) : null}
        {noPlan && account.clinic ? (
          <p className="text-sm text-muted-foreground">
            Al asignarle un plan queda activa 30 días, sin deuda de antes.
          </p>
        ) : null}
        <section aria-labelledby="cuenta-pagos" className="flex flex-col gap-2">
          <h3 id="cuenta-pagos" className="text-sm font-semibold">
            Pagos
          </h3>
          <PaymentHistoryList
            organizationId={account.id}
            organizationName={account.name}
            methodName={methodName}
            actions={actions}
            confirmPending
            noun={noun}
          />
        </section>
        <div className="flex flex-wrap gap-2">
          {account.clinic ? (
            <Link
              to="/organizations/$organizationId"
              params={{ organizationId: account.id }}
              search={{ tab: "precio" }}
              className={fullLink}
            >
              Precio y prueba
            </Link>
          ) : (
            <Link to="/accounts/$accountId" params={{ accountId: account.id }} className={fullLink}>
              Ver todo de esta cuenta
            </Link>
          )}
          {account.status === "pausada" ? (
            <Button
              size="sm"
              variant="outline"
              className="max-md:h-11"
              disabled={resume.isPending}
              onClick={() => resume.mutate()}
            >
              Reanudar
            </Button>
          ) : noPlan || account.status === "cancelada" ? null : (
            <Button
              size="sm"
              variant="ghost"
              className="max-md:h-11"
              onClick={() => setStep("pausar")}
            >
              Pausar la cuenta
            </Button>
          )}
        </div>
      </div>
      <PauseDialog
        account={account}
        open={step === "pausar"}
        onDone={onChanged}
        onClose={back}
      />
    </Detail>
  )
}

export function PauseDialog({
  account,
  open,
  onDone,
  onClose,
}: {
  account: { id: string; name: string }
  open: boolean
  onDone: () => void
  onClose: () => void
}) {
  return (
    <ReasonDialog
      open={open}
      id="account-pause-reason"
      title={`Pausar ${account.name}`}
      description="Deja de operar hasta reanudarla: puede leer, pagar y pedir ayuda."
      confirmLabel="Pausar"
      placeholder="Por qué se pausa"
      onConfirm={async (reason) => {
        await api(`/api/admin/billing/subscriptions/${account.id}/pause`, {
          method: "POST",
          body: JSON.stringify({ pauseReason: reason }),
        })
        toast.success("Pausada.")
        onDone()
      }}
      onClose={onClose}
    />
  )
}
