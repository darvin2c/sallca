/**
 * Lo que se escribe en un caso de Soporte, cada cosa su propio `useAppForm`: la respuesta al cliente
 * o la nota interna, y el pedido de acceso para mirar.
 */
import { Button } from "@shared/ui"
import {
  ConfirmDialog,
  clearSubmitErrors,
  SubmitButton,
  submitForm,
  useAppForm,
  useDraftSaved,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { Paperclip } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { z } from "zod"
import { keepReply, keptReply } from "./arm/conversation-drafts"

/** Lo que acepta el servidor en un mensaje de soporte. */
export const MESSAGE_MAX = 4000

export const bodySchema = (empty: string) =>
  z.object({
    body: z
      .string()
      .trim()
      .min(1, empty)
      .max(MESSAGE_MAX, `Escribe como mucho ${MESSAGE_MAX} caracteres`),
  })

/**
 * Responder o anotar en un caso. Lo escrito vive en la pestaña con la clave del caso: pasar a otro no
 * lo pierde ni lo manda donde no es, y solo se limpia al enviarse. Lo que dejó Ariadna entra si no
 * se escribió nada.
 */
export function CaseComposer({
  draftKey,
  note,
  suggestion,
  onAttach,
  attaching,
  send,
}: {
  draftKey: string
  /** Nota interna: el cliente no la ve. */
  note: boolean
  suggestion: string | null
  onAttach: (file: File) => void
  attaching: boolean
  /** Envía el texto ya recortado; si lanza, el rechazo se dice en el formulario. */
  send: (body: string) => Promise<unknown>
}) {
  const [start] = useState(() => keptReply(draftKey)?.body ?? "")
  const [suggested, setSuggested] = useState<string | null>(null)
  const file = useRef<HTMLInputElement>(null)
  // Queda guardado en la pestaña: pasar a otro caso no pregunta «¿Salir sin guardar?».
  const saved = useDraftSaved()
  const form = useAppForm({
    defaultValues: { body: start },
    validators: { onSubmit: bodySchema(note ? "Escribe la nota" : "Escribe la respuesta") },
    onSubmit: async ({ value, formApi }) => {
      await send(value.body.trim())
      setSuggested(null)
      keepReply(draftKey, { body: "", fileIds: [] })
      formApi.reset({ body: "" })
    },
  })
  const onSubmit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const pending = useStore(form.store, (state) => state.isSubmitting)
  useEffect(() => {
    if (!suggestion || form.getFieldValue("body").trim()) return
    form.setFieldValue("body", suggestion)
    setSuggested(suggestion)
  }, [suggestion, form])
  return (
    <form noValidate onSubmit={onSubmit} className="flex w-full flex-col gap-2">
      {suggested ? (
        <p className="text-sm text-muted-foreground">
          Ariadna dejó esta respuesta, de la guía. Cámbiala si quieres.
        </p>
      ) : null}
      <form.AppField
        name="body"
        listeners={{
          onChange: ({ value }) => {
            keepReply(draftKey, { body: value, fileIds: [] }, suggestion ?? "")
            saved(true)
          },
        }}
      >
        {(field) => (
          <field.TextareaField
            label={note ? "Nota interna" : "Respuesta"}
            hideLabel
            placeholder={note ? "Solo la ve el equipo" : "Escribe la respuesta"}
            rows={suggested ? 6 : 3}
            maxLength={MESSAGE_MAX}
          />
        )}
      </form.AppField>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <input
          ref={file}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="hidden"
          aria-label="Adjuntar un archivo al caso"
          onChange={(event) => {
            const chosen = event.target.files?.[0]
            if (chosen) onAttach(chosen)
            event.target.value = ""
          }}
        />
        <Button
          type="button"
          variant="ghost"
          className="max-md:h-11"
          title="JPG, PNG, WebP o PDF, hasta 10 MB"
          disabled={attaching}
          onClick={() => file.current?.click()}
        >
          <Paperclip aria-hidden />
          {attaching ? "Subiendo…" : "Adjuntar"}
        </Button>
        <SubmitButton type="submit" className="max-md:h-11" pending={pending}>
          {note ? "Guardar nota" : "Enviar"}
        </SubmitButton>
      </div>
    </form>
  )
}

const ACCESS_MINUTES = [
  { value: "15", label: "15 minutos" },
  { value: "30", label: "30 minutos" },
  { value: "60", label: "1 hora" },
] as const

const CONFIG_ONLY = "configuracion"

/**
 * «¿Pedir acceso para mirar?»: con qué rol y por cuánto tiempo. El formulario es
 * del caso (la página lo monta con `key` del caso): lo elegido en uno no se manda
 * en otro. La vista previa dice el mensaje que queda en el caso con lo elegido.
 */
export function AccessRequestDialog({
  open,
  description,
  requestText,
  roles,
  onClose,
  request,
}: {
  open: boolean
  /** A quién le llega y quién lo autoriza. */
  description: string
  /** El mensaje que arma el servidor con lo de siempre (la configuración, 30 minutos). */
  requestText: string
  /** Los roles de la clínica con que se puede pedir mirar. */
  roles: { value: string; label: string }[]
  onClose: () => void
  request: (input: { viewRole: string | null; minutes: number }) => Promise<unknown>
}) {
  // Lo elegido aquí es de la pregunta, no un borrador del caso: al cerrarla no queda nada por guardar.
  const saved = useDraftSaved()
  useEffect(() => {
    if (!open) saved(true)
  }, [open, saved])
  // Un segundo clic antes de que se pinte «Pidiendo…» no manda otro pedido.
  const sending = useRef(false)
  const form = useAppForm({
    defaultValues: { viewRole: CONFIG_ONLY, minutes: "30" },
    onSubmit: async ({ value }) => {
      if (sending.current) return
      sending.current = true
      try {
        await request({
          viewRole: value.viewRole === CONFIG_ONLY ? null : value.viewRole,
          minutes: Number.parseInt(value.minutes, 10),
        })
      } finally {
        sending.current = false
      }
    },
  })
  const error = useFormSubmitError(form)
  const pending = useStore(form.store, (state) => state.isSubmitting)
  const asked = useStore(form.store, (state) => state.values)
  const roleLabel = roles.find((role) => role.value === asked.viewRole)?.label ?? asked.viewRole
  return (
    <ConfirmDialog
      open={open}
      title="¿Pedir acceso para mirar?"
      description={description}
      confirmLabel="Pedir acceso"
      cancelLabel="Volver"
      variant="default"
      pending={pending}
      error={error}
      onConfirm={() => void submitForm(form)}
      onClose={() => {
        clearSubmitErrors(form)
        onClose()
      }}
    >
      <div className="flex flex-col gap-1.5 text-sm">
        <form.AppField name="viewRole">
          {(field) => (
            <field.SelectField
              label="¿Con qué rol necesitas mirar?"
              options={[
                { value: CONFIG_ONLY, label: "Solo la configuración (ningún paciente)" },
                ...roles,
              ]}
            />
          )}
        </form.AppField>
        <form.AppField name="minutes">
          {(field) => (
            <field.SelectField label="¿Por cuánto tiempo?" options={[...ACCESS_MINUTES]} />
          )}
        </form.AppField>
        <p className="font-semibold">Este mensaje queda en el caso (con lo que elijas):</p>
        <blockquote className="rounded-xl bg-primary-soft px-3 py-2 whitespace-pre-wrap">
          {/* El servidor arma el texto con lo de siempre; aquí se ve con lo elegido. */}
          {requestText
            .replace(
              "la configuración de tu clínica",
              asked.viewRole === CONFIG_ONLY
                ? "la configuración de tu clínica"
                : `tu clínica como ${roleLabel}`,
            )
            .replace("30 minutos", `${asked.minutes} minutos`)}
        </blockquote>
        <p className="text-muted-foreground">
          El caso pasa a «Espera al cliente». Si no lo ven en 15 minutos, les llega un correo.
        </p>
      </div>
    </ConfirmDialog>
  )
}
