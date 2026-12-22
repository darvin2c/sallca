/**
 * Lo que dice el servidor de los casos de Soporte (ADR 0263): la lista por grupos, un caso y su
 * diagnóstico.
 */
import { useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { caseReview } from "../support-review"

export const caseStatus = z.enum(["abierto", "en_atencion", "esperando_clinica", "resuelto"])
export type CaseStatus = z.infer<typeof caseStatus>

/** Los tres grupos de la lista, con el nombre que da el servidor. */
export type CaseView = "te_toca" | "espera" | "resuelto"

const caseItem = z.object({
  id: z.string(),
  organizationId: z.string().nullable(),
  organizationName: z.string().nullable(),
  /** La app de la cuenta; nulo si el caso no es de ninguna. */
  product: z.string().nullable(),
  kind: z.enum(["pregunta", "problema", "acceso", "cobro"]),
  question: z.string(),
  status: caseStatus,
  assigneeStaffId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  waitingOnUs: z.boolean(),
  waitingSince: z.string().nullable(),
  answerBy: z.string().nullable(),
  lastStaffReplyAt: z.string().nullable(),
  accessUntil: z.string().nullable(),
})
export type CaseItem = z.infer<typeof caseItem>

export const casesPayload = z.object({
  items: z.array(caseItem),
  counts: z.object({ te_toca: z.number(), espera: z.number(), resuelto: z.number() }),
})

export const caseDetail = caseItem.extend({
  detail: z.string().nullable(),
  screen: z.string(),
  role: z.string(),
  appVersion: z.string().nullable(),
  reopenedCount: z.number(),
  messages: z.array(
    z.object({
      id: z.string(),
      authorKind: z.enum(["cliente", "staff", "sistema"]),
      body: z.string(),
      isInternal: z.boolean(),
      createdAt: z.string(),
    }),
  ),
  attachments: z.array(z.object({ id: z.string(), filename: z.string() })),
  grants: z.array(
    z.object({
      id: z.string(),
      scope: z.enum(["diagnostico", "rol"]).optional(),
      viewRole: z.string().nullable().optional(),
      endReason: z.string().nullable().optional(),
      expiresAt: z.string(),
      revokedAt: z.string().nullable(),
      active: z.boolean(),
    }),
  ),
  /** Solo en «Revisión de cobro»: la fila que la clínica pidió revisar (ADR 0054). */
  review: caseReview.nullable().optional(),
  accessRequestedAt: z.string().nullable(),
  /** Quien abrió y su rol de hoy (nulo en los automáticos). */
  opener: z.object({ name: z.string(), roleLabel: z.string() }).nullable(),
  openerCanGrant: z.boolean(),
  /** Quienes pueden autorizar el acceso, hoy. */
  granters: z.array(z.object({ name: z.string(), roleLabel: z.string() })),
  accessRequestPending: z.boolean(),
  /** El mensaje que deja el pedido, tal cual lo verá el cliente; nulo si no se puede pedir. */
  accessRequestText: z.string().nullable(),
  accessViewRoles: z.array(z.object({ value: z.string(), label: z.string() })).optional(),
  /** Por qué no se ofrece pedir el acceso. */
  accessRequestBlocked: z.string().nullable(),
  guideGapMarkedAt: z.string().nullable(),
})
export type CaseDetail = z.infer<typeof caseDetail>

export const diagnosticPayload = z.object({
  scope: z.string(),
  organization: z.object({ name: z.string(), slug: z.string() }),
  profile: z
    .object({ countryCode: z.string(), currency: z.string(), timezone: z.string(), locale: z.string() })
    .nullable(),
  branches: z.array(z.object({ name: z.string(), isActive: z.boolean() })),
  agent: z.object({ enabled: z.boolean(), decisionProvider: z.string() }).nullable(),
  channels: z.array(z.object({ displayName: z.string(), status: z.string() })),
  services: z.object({ total: z.number() }),
  /** `label`: el rol en español, en el producto de la clínica (lo dice el servidor). */
  membersByRole: z.array(z.object({ label: z.string(), total: z.number() })),
})

export const clientOf = (item: { organizationName: string | null }) =>
  item.organizationName ?? "Cuenta sin cliente"

/** Por prefijo: la lista, el caso abierto, la ficha del cliente y el número del menú. */
export function useRefreshCases(): () => void {
  const queryClient = useQueryClient()
  return () => {
    for (const queryKey of [["admin-support-cases"], ["admin-support-case"], ["admin", "overview"]])
      void queryClient.invalidateQueries({ queryKey })
  }
}
