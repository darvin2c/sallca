/**
 * Las cuentas y los planes de las apps que son otro sistema (gestorIA, ADR 0211): las abre la app
 * por el acuerdo y aquí se administran con las mismas tablas que una clínica. Sus planes son de su
 * app: una clínica nunca los ve, ni una cuenta de gestorIA los de una clínica. Solo la
 * administración (ADR 0094).
 */
import { FieldGroup } from "@shared/ui"
import { FormDrawer, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation } from "@tanstack/react-query"
import { useState } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { CurrencySelect, centsToMajor, majorToCents } from "./billing-fields"
import type { AdminPlan } from "./plan-drawer"
import { useAppName } from "./product"

/** Las apps que son otro sistema y cobran por aquí (`SAAS_ACCOUNT_EXTERNAL_APPS`, en la base). */
export const EXTERNAL_APPS = ["gestoria"] as const

/** El estado de la suscripción en palabras; sin suscripción, no se le cobra. */
export const ACCOUNT_STATUS: Record<string, string> = {
  prueba: "En prueba",
  activa: "Activa",
  gracia: "En gracia",
  restringida: "Restringida: solo lee",
  pausada: "En pausa",
  cancelada: "Cancelada",
  sin_suscripcion: "Sin plan: no se le cobra",
}

export const accountRowSchema = z.object({
  id: z.string(),
  app: z.string(),
  externalRef: z.string(),
  name: z.string().nullable(),
  country: z.string().nullable(),
  status: z.string(),
  planName: z.string().nullable(),
  ownerEmail: z.string().nullable(),
  createdAt: z.string(),
})

/** Un plan de una app: su cuota y crédito, lo de cada conversación y su prueba, nada más. */
const appPlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, "Escribe el código del plan")
      .max(80, "Escribe como mucho 80 caracteres"),
    name: z
      .string()
      .trim()
      .min(1, "Escribe el nombre del plan")
      .max(120, "Escribe como mucho 120 caracteres"),
    currency: z.string().regex(/^[A-Z]{3}$/, "Elige la moneda"),
    price: z.string(),
    credit: z.string(),
    attended: z.string(),
    order: z.string(),
    trialCredit: z.string(),
    trialDays: z.string(),
    isDefault: z.boolean(),
  })
  .superRefine((value, ctx) => {
    const say = (path: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [path], message })
    const cents = (text: string) =>
      /^\d+(?:[.,]\d+)?$/.test(text.trim()) ? majorToCents(text, value.currency) : null
    if (cents(value.price) === null)
      say("price", "Escribe la cuota en números, por ejemplo 15 o 15.90")
    if (cents(value.credit) === null) say("credit", "Escribe un importe en números (0 si no tiene)")
    if (cents(value.trialCredit) === null)
      say("trialCredit", "Escribe un importe en números (0 si no tiene)")
    for (const key of ["attended", "order"] as const)
      if (value[key].trim() && micros(value[key]) === null)
        say(key, "Escribe un importe, o déjalo vacío si el plan no lo cobra")
    // Sin precio de la que tomó un pedido, la atendida que sube quedaría sin cobrar.
    if (value.attended.trim() && !value.order.trim())
      say("order", "Escribe también el precio de la que tomó un pedido")
    const days = Number(value.trialDays.trim())
    if (!/^\d+$/.test(value.trialDays.trim()) || days < 1 || days > 365)
      say("trialDays", "Escribe de 1 a 365 días")
  })
type AppPlanValues = z.input<typeof appPlanSchema>

/** «0.30» → 300000 millonésimas; null si está vacío o no es un importe. */
function micros(text: string): number | null {
  if (!/^\d+(?:[.,]\d+)?$/.test(text.trim())) return null
  const value = Math.round(Number(text.trim().replace(",", ".")) * 1_000_000)
  return value <= 1_000_000_000 ? value : null
}
const fromMicros = (value: number | null) => (value === null ? "" : String(value / 1_000_000))

/**
 * Crear o editar un plan de gestorIA. La conversación «atendida» y la que «tomó un pedido» son
 * las dos que cuenta la app (lo que una clínica llama Informa y Gestiona); sin negociación ni
 * meses garantizados: lo que no tiene motivo en una tienda no se pide.
 */
export function AppPlanDrawer({
  app,
  plan,
  onClose,
  onSaved,
}: {
  app: string
  plan?: AdminPlan
  onClose: () => void
  onSaved: () => void
}) {
  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      plan
        ? api(`/api/admin/billing/plans/${plan.id}`, {
            method: "PATCH",
            body: JSON.stringify(body),
          })
        : api("/api/admin/billing/plans", {
            method: "POST",
            body: JSON.stringify({ ...body, app }),
          }),
  })
  const [initial] = useState(
    (): AppPlanValues => ({
      code: plan?.code ?? "",
      name: plan?.name ?? "",
      currency: plan?.currency ?? "USD",
      price: plan ? centsToMajor(plan.priceCents, plan.currency) : "",
      credit: plan ? centsToMajor(plan.creditCents, plan.currency) : "0",
      attended: fromMicros(plan?.conversationInformMicros ?? null),
      order: fromMicros(plan?.conversationMicros ?? null),
      trialCredit: plan ? centsToMajor(plan.trialCreditCents, plan.currency) : "0",
      trialDays: String(plan?.trialDays ?? 30),
      isDefault: plan?.isDefault ?? false,
    }),
  )
  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: appPlanSchema },
    onSubmit: async ({ value }) => {
      const cents = (text: string) => majorToCents(text, value.currency) ?? 0
      await save.mutateAsync({
        code: value.code.trim(),
        name: value.name.trim(),
        currency: value.currency,
        priceCents: cents(value.price),
        creditCents: cents(value.credit),
        conversationInformMicros: micros(value.attended),
        conversationMicros: micros(value.order),
        fixedPriceTiers: [],
        maxDiscountBps: 0,
        sellerDiscountBps: 0,
        trialCreditCents: cents(value.trialCredit),
        trialMaxCreditCents: cents(value.trialCredit),
        trialDays: Number(value.trialDays.trim()),
        trialMaxDays: Number(value.trialDays.trim()),
        isDefault: value.isDefault,
      })
      onSaved()
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: {
      priceCents: "price",
      creditCents: "credit",
      conversationInformMicros: "attended",
      conversationMicros: "order",
      trialCreditCents: "trialCredit",
    },
  })
  const currency = useStore(form.store, (state) => state.values.currency)
  const name = useAppName()(app)
  return (
    <FormDrawer
      {...surface}
      open
      title={plan ? `Editar plan de ${name}` : `Nuevo plan de ${name}`}
      description={
        plan
          ? "Cambiar un precio rige desde ahora: lo ya contado y los cargos emitidos no cambian."
          : `Lo usan solo las cuentas de ${name}.`
      }
      submitLabel={plan ? "Guardar" : "Crear plan"}
      onClose={onClose}
    >
      <FieldGroup>
        <div className="grid gap-x-4 gap-y-6 sm:grid-cols-2">
          <form.AppField name="code">
            {(field) => (
              <field.TextField id="app-plan-code" label="Código" placeholder="gestoria" />
            )}
          </form.AppField>
          <form.AppField name="name">
            {(field) => <field.TextField id="app-plan-name" label="Nombre" />}
          </form.AppField>
          <form.AppField name="currency">
            {(field) => (
              <field.Control id="app-plan-currency" label="Moneda">
                {(control) => (
                  <CurrencySelect
                    id={control.id}
                    invalid={control.invalid}
                    aria-describedby={control.describedBy}
                    onBlur={control.onBlur}
                    value={field.state.value}
                    onChange={(code) => field.handleChange(code)}
                  />
                )}
              </field.Control>
            )}
          </form.AppField>
          <form.AppField name="price">
            {(field) => (
              <field.TextField id="app-plan-price" label="Cuota al mes" inputMode="decimal" />
            )}
          </form.AppField>
          <form.AppField name="credit">
            {(field) => (
              <field.TextField
                id="app-plan-credit"
                label="Crédito para Sofi"
                description="Lo que vuelve de la cuota cada mes."
                inputMode="decimal"
              />
            )}
          </form.AppField>
          <span aria-hidden />
          <form.AppField name="attended">
            {(field) => (
              <field.TextField
                id="app-plan-attended"
                label={`Conversación atendida (${currency})`}
                description="Vacío: se cobra como la que tomó un pedido."
                inputMode="decimal"
              />
            )}
          </form.AppField>
          <form.AppField name="order">
            {(field) => (
              <field.TextField
                id="app-plan-order"
                label={`Conversación que tomó un pedido (${currency})`}
                description="Reemplaza a la atendida: no se suman. Vacío: no se cobra ninguna."
                inputMode="decimal"
              />
            )}
          </form.AppField>
          <form.AppField name="trialCredit">
            {(field) => (
              <field.TextField
                id="app-plan-trial-credit"
                label="Saldo de prueba"
                inputMode="decimal"
              />
            )}
          </form.AppField>
          <form.AppField name="trialDays">
            {(field) => (
              <field.TextField
                id="app-plan-trial-days"
                label="Días de prueba"
                inputMode="numeric"
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="isDefault">
          {(field) => (
            <field.CheckboxField
              id="app-plan-default"
              label={`Plan por defecto de ${name}`}
              description={`Con él abre y prueba cada cuenta nueva de ${name}. Sin plan por defecto, la cuenta abre sin plan y no se le cobra hasta asignarle uno.`}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}
