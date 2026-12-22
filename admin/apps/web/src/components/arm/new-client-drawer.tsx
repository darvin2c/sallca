/**
 * «Nuevo cliente» (ADR 0185 y 0264): el que llegó sin llenar la web. Cuatro datos, los mismos que al
 * agendar con alguien nuevo; lo demás se completa en su ficha. Si el servidor encuentra uno que
 * puede ser el mismo, pregunta y la persona decide: nada se une solo.
 *
 * Desde un correo o una conversación sin cliente llega con lo que ya se sabe (`initial`) y, al
 * guardarlo, lo liga (`onCreated`); si ya existía, «Es ese» usa el que está.
 */
import { toast } from "@shared/ui"
import {
  common,
  FormDrawer,
  submitErrorMessage,
  submitForm,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import * as React from "react"
import { z } from "zod"
import { api } from "../../lib/api"
import type { ClientOriginName } from "../../lib/list-search"
import { useIsAdmin } from "../../lib/session"
import {
  checkNewClient,
  EMPTY_CLIENT,
  NEW_CLIENT_FIELDS,
  type NewClient,
  NewClientFields,
  newClientShape,
  reachOf,
  type SameClient,
  SameClientQuestion,
  sameClientsOf,
} from "../agenda/booking-drawer"
import { clientCreatedSchema, staffSchema } from "./client-model"

const formSchema = z.object(newClientShape).superRefine(checkNewClient)

export interface NewClientValues extends NewClient {
  /** De dónde salió, si se sabe: queda en su ficha. */
  origin?: ClientOriginName
  originDetail?: string
}

/**
 * El equipo, para elegir responsable. Solo Administración lo lee (y solo ella
 * elige otro responsable): Soporte no lo pide, que la API le responde 403.
 */
export function useStaff() {
  const isAdmin = useIsAdmin()
  return useQuery({
    enabled: isAdmin,
    queryKey: ["admin", "staff"],
    queryFn: async () =>
      staffSchema
        .parse(await api<unknown>("/api/admin/access/team"))
        .staff.filter((row) => row.active),
    staleTime: 5 * 60_000,
  })
}

export function NewClientDrawer({
  open,
  onClose,
  initial = {},
  title = "Nuevo cliente",
  onCreated,
}: {
  open: boolean
  onClose: () => void
  /** Lo que ya se sabe (quien escribió). */
  initial?: Partial<NewClientValues>
  title?: string
  /** Lo que sigue al guardarlo, con el cliente nuevo o el que ya existía: ligar el mensaje. */
  onCreated?: (clientId: string) => Promise<void>
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [same, setSame] = React.useState<SameClient[] | null>(null)
  // La persona ya vio los parecidos y dijo «Es otro»: vale para ese envío.
  const confirmNew = React.useRef(false)
  const { origin = "otro", originDetail, ...known } = initial

  const finish = async (clientId: string, name: string) => {
    // Si ligar falla, el cliente ya quedó: se dice y se sigue.
    try {
      await onCreated?.(clientId)
    } catch (error) {
      toast.error(`${name}: el mensaje no se ligó (${submitErrorMessage(error)})`)
    }
    void queryClient.invalidateQueries({ queryKey: ["admin"] })
    setSame(null)
    form.reset()
    onClose()
    if (!onCreated) void navigate({ to: "/clients/$clientId", params: { clientId } })
  }

  const form = useAppForm({
    defaultValues: { ...EMPTY_CLIENT, ...known } as NewClient,
    validators: { onSubmit: formSchema },
    onSubmit: async ({ value }) => {
      const isOther = confirmNew.current
      confirmNew.current = false
      const name = value.name.trim()
      try {
        const created = clientCreatedSchema.parse(
          await api<unknown>("/api/admin/clients", {
            method: "POST",
            body: JSON.stringify({
              name,
              product: value.product,
              contact: { name: value.person.trim(), ...reachOf(value.reach) },
              origin,
              ...(originDetail ? { originDetail } : {}),
              ...(isOther ? { confirmNew: true } : {}),
            }),
          }),
        )
        toast.success(`${name} quedó como cliente`)
        // Lo que se parecía solo por el celular no frena: se dice para que se revise.
        for (const hint of created.duplicates) toast.message(hint.words)
        await finish(created.id, name)
      } catch (error) {
        const found = sameClientsOf(error)
        if (!found) throw error
        setSame(found)
      }
    },
  })
  const surface = useFormSurface(form, { fieldMap: NEW_CLIENT_FIELDS })

  return (
    <FormDrawer
      {...surface}
      open={open}
      onClose={() => {
        setSame(null)
        onClose()
      }}
      title={title}
      description="Lo demás se completa en su ficha."
      submitLabel="Guardar cliente"
      cancelLabel={common.actions.cancel}
    >
      <div className="flex flex-col gap-5">
        <NewClientFields form={form} />
        {same ? (
          <SameClientQuestion
            same={same}
            pending={surface.isSubmitting}
            pickLabel="Es ese"
            newLabel="Es otro: guardarlo"
            onPick={(hint) => void finish(hint.clientId as string, form.state.values.name)}
            onNew={() => {
              confirmNew.current = true
              setSame(null)
              void submitForm(form, { fieldMap: NEW_CLIENT_FIELDS })
            }}
          />
        ) : null}
      </div>
    </FormDrawer>
  )
}
