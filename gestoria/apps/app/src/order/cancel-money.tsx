/**
 * Lo que pasa con el dinero al anular (un pedido o una cita): lo pagado, lo que la tienda se queda
 * por su regla del adelanto y lo que falta devolver. Lo calcula el servidor (`…/cancel/preview`);
 * aquí solo se muestra. Lo usan «Anular el pedido» y «Cancelar cita»: una acción, una forma.
 */

/** Lo que dice `POST …/cancel/preview`: lo pagado, lo que se queda la tienda y lo que se devuelve. */
export interface CancelPreview {
  paidCents: number
  keptCents: number
  ruleKeptCents: number
  refundCents: number
  rule: string | null
  refundingCents: number
  /** Lo que diría el aviso a la clienta. */
  notice: string
}

export function CancelMoney({
  plan,
  refunded,
  money,
}: {
  plan: CancelPreview
  /** La persona dice que ya devolvió el dinero. */
  refunded: boolean
  money: (cents: number) => string
}) {
  return (
    <dl
      aria-label="Qué pasa con el dinero"
      className="flex flex-col divide-y rounded-xl border text-sm"
    >
      <div className="flex justify-between gap-4 px-3 py-2">
        <dt className="text-muted-foreground">Pagó</dt>
        <dd className="font-semibold tabular-nums">{money(plan.paidCents)}</dd>
      </div>
      {plan.keptCents > 0 ? (
        <div className="flex justify-between gap-4 px-3 py-2">
          <dt className="text-muted-foreground">Por tu regla del adelanto te quedas</dt>
          <dd className="font-semibold tabular-nums">{money(plan.keptCents)}</dd>
        </div>
      ) : null}
      {plan.refundCents > 0 ? (
        <div className="flex justify-between gap-4 px-3 py-2">
          <dt className="text-muted-foreground">
            {refunded && plan.refundingCents === 0 ? "Le devolviste" : "Falta devolver"}
          </dt>
          <dd className="font-semibold tabular-nums text-warning">{money(plan.refundCents)}</dd>
        </div>
      ) : null}
    </dl>
  )
}
