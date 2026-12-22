/** «Responder a varios»: el mismo texto, un mensaje privado en cada caso. Solo Administración. */
import { toast } from "@shared/ui"
import { FormDrawer, useAppForm, useFormSurface } from "@shared/ui-patterns"
import { api } from "../../lib/api"
import { ProductMark } from "../product"
import { bodySchema, MESSAGE_MAX } from "../support-forms"
import { type CaseItem, clientOf, useRefreshCases } from "./support-api"

export function ManyReplyDrawer({
  cases,
  onSent,
  onClose,
}: {
  cases: CaseItem[]
  onSent: () => void
  onClose: () => void
}) {
  const refresh = useRefreshCases()
  const form = useAppForm({
    defaultValues: { body: "" },
    validators: { onSubmit: bodySchema("Escribe la respuesta") },
    onSubmit: async ({ value }) => {
      await api("/api/admin/support/messages/many", {
        method: "POST",
        body: JSON.stringify({
          caseIds: cases.map((item) => item.id),
          body: value.body.trim(),
          // El servidor compara: si un caso cambió de cuenta, no se envía a nadie.
          confirmOrganizationIds: cases.map((item) => item.organizationId),
        }),
      })
      toast.success(`Respuesta enviada a ${cases.length} casos`)
      refresh()
      onSent()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      onClose={onClose}
      title="Responder a varios"
      submitLabel={`Enviar a ${cases.length}`}
    >
      <div className="flex flex-col gap-5">
        <section className="flex flex-col gap-2 text-sm">
          <h3 className="font-semibold">Les llega a</h3>
          <ul className="flex flex-col gap-1.5">
            {cases.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3">
                <span className="min-w-0 [overflow-wrap:anywhere]">{clientOf(item)}</span>
                {item.product ? <ProductMark product={item.product} /> : null}
              </li>
            ))}
          </ul>
        </section>
        <form.AppField name="body">
          {(field) => (
            <field.TextareaField
              label="Respuesta"
              placeholder="La misma para todos"
              rows={6}
              maxLength={MESSAGE_MAX}
            />
          )}
        </form.AppField>
      </div>
    </FormDrawer>
  )
}
