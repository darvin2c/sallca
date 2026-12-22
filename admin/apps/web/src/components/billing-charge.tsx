/** Crear un cargo: el plan y su período. El precio queda como está hoy en el plan. */
import { DatePickerButton, FormDrawer, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import { z } from "zod"
import { api } from "../lib/api"
import { money } from "./billing-payments"
import type { AdminPlan } from "./plan-drawer"

const chargeSchema = z
  .object({
    planCode: z.string().min(1, "Elige el plan"),
    periodStart: z.string().min(1, "Elige el inicio del período"),
    periodEnd: z.string().min(1, "Elige el fin del período"),
  })
  .refine((value) => !value.periodStart || !value.periodEnd || value.periodEnd > value.periodStart, {
    path: ["periodEnd"],
    message: "El período debe terminar después de empezar",
  })

export function ChargeDrawer({
  orgId,
  plans,
  onClose,
  onSaved,
}: {
  orgId: string
  plans: AdminPlan[]
  onClose: () => void
  onSaved: () => void
}) {
  // Solo los planes activos: un cargo no se crea con un plan archivado.
  const activePlans = plans.filter((plan) => plan.isActive)
  const save = useMutation({
    mutationFn: (body: { organizationId: string; planCode: string; periodStart: string; periodEnd: string }) =>
      api("/api/admin/billing/charges", { method: "POST", body: JSON.stringify(body) }),
  })
  const form = useAppForm({
    defaultValues: { planCode: activePlans[0]?.code ?? "", periodStart: "", periodEnd: "" },
    validators: { onSubmit: chargeSchema },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        organizationId: orgId,
        planCode: value.planCode,
        periodStart: new Date(`${value.periodStart}T00:00:00Z`).toISOString(),
        periodEnd: new Date(`${value.periodEnd}T00:00:00Z`).toISOString(),
      })
      onSaved()
      onClose()
    },
  })
  const periodStart = useStore(form.store, (state) => state.values.periodStart)

  return (
    <FormDrawer {...useFormSurface(form)} open title="Crear cargo" submitLabel="Crear" onClose={onClose}>
      <p className="text-sm text-muted-foreground">
        El cargo congela el precio del plan; cambiar el plan después no lo modifica.
      </p>
      <form.AppField name="planCode">
        {(field) => (
          <field.SelectField
            id="charge-plan"
            label="Plan"
            placeholder="Elige el plan"
            options={activePlans.map((plan) => ({
              value: plan.code,
              label: `${plan.name} · ${money(plan.priceCents, plan.currency)}`,
            }))}
          />
        )}
      </form.AppField>
      <div className="grid grid-cols-2 gap-3">
        <form.AppField name="periodStart">
          {(field) => (
            <field.Control id="charge-start" label="Inicio del período">
              {(control) => (
                <DatePickerButton
                  {...control.props}
                  value={field.state.value}
                  onChange={(next) => {
                    field.handleChange(next)
                    field.handleBlur()
                  }}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="periodEnd">
          {(field) => (
            <field.Control id="charge-end" label="Fin del período">
              {(control) => (
                <DatePickerButton
                  {...control.props}
                  value={field.state.value}
                  onChange={(next) => {
                    field.handleChange(next)
                    field.handleBlur()
                  }}
                  min={periodStart || undefined}
                />
              )}
            </field.Control>
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}
