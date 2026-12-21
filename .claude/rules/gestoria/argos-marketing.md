---
paths:
  - "gestoria/apps/api/src/sofi/campaigns*.ts"
  - "gestoria/apps/api/src/sofi/argos.ts"
  - "gestoria/apps/api/src/argos-view.ts"
  - "gestoria/apps/api/src/promotion*.ts"
  - "gestoria/apps/api/src/ad-source.ts"
  - "gestoria/apps/api/src/meta-*.ts"
  - "gestoria/apps/api/src/pilot-meta.ts"
  - "gestoria/apps/app/src/argos.tsx"
  - "gestoria/apps/app/src/ads.tsx"
  - "gestoria/apps/app/src/promotion*.tsx"
  - "gestoria/apps/app/src/promotions.tsx"
  - "gestoria/apps/app/src/lib/ads*.ts"
  - "gestoria/apps/app/src/lib/argos*.ts"
  - "gestoria/apps/app/src/lib/promotions.ts"
  - "gestoria/e2e/argos.spec.ts"
  - "gestoria/apps/api/src/pricing.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/ads/$promotionId.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/ads/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/argos.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/promotions.tsx"
---

# Argos hace el marketing solo

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Argos hace el marketing solo (ADR 0240)

- El plan de cada día es una función pura (`planCampaigns` de `apps/api/src/sofi/campaigns.ts`), con
  cuentas fijas y sin modelo: nueve campañas en el orden de `ARGOS_ACTIONS` (sin `rebook`) en una tienda de productos; si una
  clienta entra en dos, gana la primera. Una tienda de servicios tiene solo «Ofrecer otra hora a quien
  no vino» (`rebook`, por omisión «Pide permiso», sin permiso de promociones: es un aviso de su propia
  cita, pero cuenta en los topes y respeta la baja); `campaignsOf` y `defaultModeOf` lo deciden, ninguna
  campaña de servicios habla de envío, stock ni carrito (ADR 0262). Su banco son las pruebas de `campaigns.test.ts` («elegir bien la campaña»).
- Argos le ENCARGA cada campaña a Sofi (`argos_brief`): para quién, por qué (el motivo con su
  dato), qué ofrecer (del precio de hoy y nunca bajo el mínimo de `pricing.ts`), el plazo y lo que no
  debe hacer. El primer mensaje es el texto fijo de la campaña, como de Sofi; ningún texto para ella
  nombra a Argos. Lo escribe solo Argos; una persona solo decide (el sí o quitarla), a su nombre
  (`0055`), y la base no le deja cambiar nada más del encargo (disparador de `0058`). Las reglas de
  Argos las pone una persona.
- La vuelta y una persona pueden tocar el mismo encargo a la vez: todo cambio de estado lleva
  `where state = <el que leyó>` (la vuelta, `argos-view.ts`) y, si cambió, gana lo que dejó la
  persona. Sofi no mejora la oferta: en `quote` y `build_order`, el producto del encargo no baja de
  su `floorCents`, además del mínimo de la tienda.
- Tope por clienta en todo Argos (1 por semana y 4 al mes de entrada), el horario de la tienda. Nunca a quien no aceptó o pidió la baja (`lastConsentIn`), a quien solo
  escribió por Instagram o Messenger, a las perdidas, a quien espera a una persona ni a quien tiene un
  pedido en camino. El mismo producto o la misma promoción no se le ofrece en otra campaña dentro de
  14 días. El carrito es un aviso de su pedido, no una promoción: no pide el permiso de promociones
  (sí respeta su baja, el chat con Sofi y el reclamo), no cuenta en el tope.
- Sus conversaciones son las enlazadas a su ficha por un pedido, por su permiso (`customer_consent`)
  o por un dato (`customer_fact.message_id`), si todo lo enlazado es de su familia. LÍMITE: un chat
  suyo sin pedido, permiso ni dato no se le une (nunca por el teléfono, ADR 0223); un reclamo abierto
  ahí no se ve y no la frena.
- Sin canal, el primer mensaje queda escrito sin enviarse (`sin_enviar`, plantilla pasadas 24 horas)
  y el encargo «escrito» y «en cola». Al enviar de verdad, la Bandeja revisa de nuevo las 24 horas
  desde el último mensaje de la clienta para decidir si necesita plantilla.
- gestorIA no muestra, calcula ni presupuesta el cobro de Meta por mensaje. Las campañas siguen
  las reglas de la tienda y el modo de cada campaña (ADR 0240).
- Un encargo escrito se cierra cuando vence, cuando ella pide la baja o cuando paga un pedido en esa
  conversación después del mensaje (y desde ese pago ya no le manda a Sofi). Con Sofi apagada, lo
  planeado o esperando pasa a «descartado» con su motivo (`end_reason`): la vuelta recorre también
  esas tiendas.
- La venta de una campaña es un pedido de esa clienta pagado (saldo único) dentro de los 7 días del
  mensaje: es solo para medir. El 1 % de gestorIA no depende de dónde vino el pedido; ningún texto
  dice que algo «cuenta» para él.
- El carrito reemplaza al recordatorio de pago, recuperar y despertar al «invitar a volver», y «Lo
  que combina» al «¿Te llegó bien?» del pedido que tiene algo que combine. La pantalla de Argos es
  `reports.view`; Ventas ve las campañas de cada clienta en su ficha.
