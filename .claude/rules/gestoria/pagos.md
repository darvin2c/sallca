---
paths:
  - "gestoria/apps/api/src/payment-*.ts"
  - "gestoria/apps/api/src/page-payments.ts"
  - "gestoria/apps/api/src/invoices.ts"
  - "gestoria/apps/api/src/*-gateway.ts"
  - "gestoria/apps/api/src/storefront-payment.ts"
  - "gestoria/apps/api/src/storefront-izipay.ts"
  - "gestoria/apps/api/src/storefront-niubiz.ts"
  - "gestoria/apps/app/src/culqi.tsx"
  - "gestoria/apps/app/src/izipay.tsx"
  - "gestoria/apps/app/src/niubiz.tsx"
  - "gestoria/apps/app/src/mercado*.tsx"
  - "gestoria/apps/app/src/payment-methods.tsx"
  - "gestoria/apps/app/src/gateway-switch.tsx"
  - "gestoria/apps/app/src/lib/payment-methods*.ts"
  - "gestoria/e2e/payment-methods.spec.ts"
  - "gestoria/apps/app/src/routes/_signed-in/mercadopago/callback.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/culqi.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/izipay.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/mercado-pago.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/niubiz.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/payment-methods.tsx"
---

# Reglas de dinero de los pagos

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Las reglas de dinero de los pagos

- Reglas fijas: un pago manual (captura, transferencia) solo lo confirma una persona; nada se
  entrega sin el total pagado; toda regla comercial es un ajuste de la tienda con su valor por
  defecto.
- Anular con lo pagado (`cancelPlanIn`, `…/cancel/preview` y `…/cancel`): lo pagado que queda, lo
  que la tienda se queda por su regla del adelanto (`keptOnCancelOf`: solo el adelanto de un pedido
  al recibir que volvió porque no lo quiso o no pagó; `store_on_delivery_policy.advance_on_failure`:
  `cover_trip` por defecto, cubrir el cargo del viaje y devolver el resto; `keep`; `refund_all`) y lo
  que falta devolver. Lo que se queda se fija al anular (`sale_order.kept_cents`). La persona dice si
  ya lo devolvió (con el medio, también la pasarela desde su panel: `order_refund`, que ahora acepta
  anulados) o después. El saldo único de un anulado dice que sobra lo confirmado menos lo devuelto,
  lo que está en curso y lo que se queda. Reportes resta lo devuelto.
- Lo que sobra (pago doble o de más, o lo de un anulado) es `refund_due` en «Te toca»
  (`refundsDueIn`, `payments.confirm`), salvo lo que se devuelve en su caso. Nunca pasa a saldo a
  favor sin que una persona lo decida.
- El adelanto: nada, el envío, la mitad o un porcentaje (`advance_percent`, 1 a 99, redondeado hacia
  arriba a la unidad: `advanceOf`). Por agencia no se marca «Enviado» sin `order_balance.paid`
  (`markShipped`, 409 `NOT_PAID`).
- La captura que espera 30 minutos (`PROOF_WAIT_MS`): gestorIA lo anota una vez por pago
  (`remindProofsIn`, `proof_waiting` con su clave), el aviso al celular va a quien confirma pagos y
  «Te toca» la destaca (`late`). Nunca se anula sola. La repetida (misma huella u operación) se
  confirma solo con `confirmRepeated`, después de decir en qué pedido se usó.
- La captura de la página del pedido (`page-payments.ts`): foto o PDF (`receiptTypeOf`, por sus
  primeros bytes), al mismo `order_payment` por confirmar que la de WhatsApp, por lo que paga ahora
  (`pageDueIn`: el adelanto o lo que falta). El PDF no se lee con el modelo. A la clienta solo se le
  dice si parece por menos (`pageProofsIn`), nunca lo leído ni la repetición. La ruta
  `POST /public/stores/:link/orders/:token/proofs` resuelve el enlace de la vitrina (`publicOrderRef`).
- La factura (`invoices.ts`): «Doy factura» (`store.issues_invoices`, Datos de la tienda › Impuestos)
  solo con RUC y en RER, MYPE Tributario o General; pasar a Nuevo RUS o sin RUC lo apaga en el mismo
  cambio. Sin pedirla es boleta. `order_invoice` guarda RUC (dígito de control, sin consultar a nadie),
  razón social, dirección fiscal y correo; lo vacío se conserva del pedido o de la última factura de
  esa clienta en esa tienda (nunca entre tiendas). La página la recibe tapada (`maskedInvoiceOf`).
  Pagado y sin emitir es «Falta facturar» en «Te toca» (`invoicesDueIn`, `sales.handle`); se emite
  subiendo el PDF (bucket de las clientas, `orderInvoiceKey`) o «Ya facturé, sin PDF». Sofi no
  escribe facturas y el repartidor no las ve (`0132`).
