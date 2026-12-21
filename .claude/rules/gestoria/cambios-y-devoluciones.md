---
paths:
  - "gestoria/apps/api/src/exchanges*.ts"
  - "gestoria/apps/api/src/return-*.ts"
  - "gestoria/apps/api/src/store-credit.ts"
  - "gestoria/apps/api/src/sofi/return-tools*.ts"
  - "gestoria/apps/api/src/topics.ts"
  - "gestoria/apps/api/src/fit-learning*.ts"
  - "gestoria/apps/api/src/warranty*.ts"
  - "gestoria/apps/app/src/return-*.tsx"
  - "gestoria/apps/app/src/return-policy*.tsx"
  - "gestoria/apps/app/src/lib/return-*.ts"
  - "gestoria/apps/app/src/order/return-case.tsx"
  - "gestoria/apps/app/src/order/not-coming.tsx"
  - "gestoria/apps/app/src/storefront/returns*.tsx"
  - "gestoria/apps/app/src/lib/warranty.ts"
  - "gestoria/e2e/exchanges-and-returns.spec.ts"
  - "gestoria/packages/db/drizzle/0031_reglas_cambios_y_devoluciones.sql"
  - "gestoria/apps/api/src/stock.ts"
  - "gestoria/apps/api/src/payment-link.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/returns.tsx"
  - "gestoria/apps/app/src/warranty-fields.tsx"
---

# Cambios y devoluciones

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Cambios y devoluciones (ADR 0230)

- El entregado no se toca: el cambio es otro pedido (`exchange_of_id`, `createExchangeIn` de
  `apps/api/src/exchanges.ts`), con lo que se lleva en sus líneas y lo que vuelve en
  `sale_order_return`. Lo que vuelve vale lo que se pagó y se descuenta del total; un total bajo
  cero es lo que la tienda devuelve. Lo arma una persona: Sofi no (`0031_reglas_cambios_y_devoluciones.sql`).
- Lo que vuelve entra al kardex como «devolución», con su motivo y la referencia del cambio, al
  marcar «Entregado» el cambio (`recordReturn` de `stock.ts`); nunca antes. No vuelve dos veces lo
  mismo, salvo que el cambio se anule. Un cambio no se «Cambia».
- El dinero devuelto se anota en `order_refund` (medio y quién, `payments.confirm`) y el saldo único
  lo resta de lo pagado: lo que sobra es lo que falta devolver. Reportes resta lo devuelto, y el cobro
  del 1 % también lo descuenta. `agentReturnsIn` solo mide lo que volvió de lo que vendió Sofi.

## Cambios y devoluciones con la política de la tienda (ADR 0243)

- La política es de cada tienda (`store_return_policy`, Configuración › Vender › «Cambios y
  devoluciones», `configuracion`): dos tarjetas con su sí o no y «Qué pasa» (ADR 0256): el Cambio (se
  lleva otro producto) y la Devolución (lo devuelve y recupera lo que pagó: saldo a favor, su dinero
  o lo elige ella, `returnMoney`), con un plazo y un recojo guardados en `credit_*` y `refund_*`
  (`returnToStored`/`returnFromStored`; nadie escribe esas columnas a mano: `policyColumns`). «Si vino
  fallado», «Cómo lo devuelve», las reglas y la nota van en «Para los dos». Viene la que le proponemos por rubro (`DEMO_POLICIES` de
  `apps/api/src/return-policy.ts`); «Productos con otra regla» (`store_return_rule`, copiada en
  `sale_order_line.return_rule` al vender, como la garantía). Hasta «Usar esta política»
  (`adopted_at`) Sofi no promete nada y lo pasa a una persona (`no_policy`). La clienta lee siempre
  las mismas tres líneas (`customerPolicy`: cambio, devolución y si vino fallado) en la tienda en línea, el carrito, su pedido y lo que
  dice Sofi. El monto fijo por cambio va en `sale_order.exchange_fee_cents`. Se evalúa en un solo lugar
  (`checkPolicy`): Sofi, «Te toca», la página y «Así lo dice Sofi» la usan; lo que dice Sofi son
  frases fijas (`sofiWords`, `policyLines`), las mismas que muestra la pantalla al editar (el servidor
  las arma: `POST …/return-policy/preview`). Nada se escribe a mano.
- El caso (`return_case`, `apps/api/src/return-cases.ts`) va enlazado al entregado, que no se toca:
  solicitado → aprobado (o «No se hizo», con su motivo) → recibido → revisado → cerrado, cada paso con
  quién y cuándo (el disparador `return_case_steps` lo exige a nombre de quien lo da). Mientras está
  solicitado se evalúa con la política de hoy; al aprobar queda lo acordado (`terms`) y sale el pedido
  del cambio o de la devolución con `createExchangeIn` (`fromCase`): su viaje es el recojo, en un cambio
  el mismo viaje que lleva lo nuevo. «Entregado» de ese pedido marca recibido el caso solo si es un
  recojo; lo que trae a la tienda o manda por agencia se anota con «Ya llegó». Anular ese pedido deja
  el caso «No se hizo» si todavía no volvió nada; si ya volvió, primero se revisa. La excepción
  fuera de la política la decide una persona con su motivo escrito (`…/decide`).
- El pedido del cambio muestra «Por recoger» (el viaje de una devolución, que no lleva nada) y
  «Recogido» (ya volvió, ya se entregó lo nuevo y falta revisar): salen del caso (`returnStageSql`/`returnStage` de
  `order-steps.ts`). No se empaca un viaje que solo recoge.
- Revisar es siempre de una persona (`entregas`): lo que se puede vender entra como «devolución»; lo
  dañado y lo de garantía entran y salen en el mismo paso como «dañado» o «garantía con el
  proveedor», con su motivo (`recordReturn` con `kind`). Los cambios de antes de la política (sin caso)
  siguen entrando al stock al marcar «Entregado».
- El dinero (`…/refund`, `pagos.confirmar`), cuando la política dice y solo si el saldo único dice
  que sobra: «Ya lo devolví» (la persona lo devuelve desde su app) o «Aprobar la devolución» por la
  pasarela (`refund` del adaptador de `payment-link.ts`, fuera de la transacción). Lo que se le pide
  entra antes al libro del dinero como «en curso» (`order_refund.status`, una a la vez por pedido): el
  saldo único ya no dice que falta devolverlo ni que se devolvió (`refunding_cents`), y su clave es esa
  fila (la misma mientras está en duda, una nueva después de un no). Solo «approved» la da por hecha;
  lo que no se sabe si salió (o sigue en proceso) sigue en curso: no se pide otra vez solo ni se anota
  a mano, tampoco desde el pedido. «Ya salió» la da por hecha. Cada paso del caso deja su aviso con
  «Que Sofi le avise» (`notify`, marcada por omisión; `…/returns/:id/notice-preview` muestra el texto antes).
- El saldo a favor (`customer_credit`, `apps/api/src/store-credit.ts`) es dinero de la clienta: se
  deja al revisar (en el pedido del cambio queda como lo devuelto, «Saldo a favor», y el saldo único
  ya no dice que sobra) y se descuenta solo en su próxima compra en `createOrderIn` (`credit_id`,
  `credit_cents`, como lo que vuelve de un cambio). La base no deja usar más de lo que queda, uno
  vencido ni de otra clienta (`sale_order_credit_check`). Sale en su ficha y en Caja, aparte: Reportes
  y Caja cuentan solo dinero. Lo que Sofi armó y pagó entero el saldo lo pasa gestorIA a «por salir».
- Sofi (`apps/api/src/sofi/return-tools.ts`): `view_policy` la informa con frases fijas, también fuera de
  horario; `request_return` deja el caso armado de un pedido entregado de su conversación; un reclamo es
  un tema (`record_complaint`, `conversation_topic`); `add_to_topic` suma lo que pregunta. Ninguno pasa
  la conversación (como «Derivar por camino», ADR 0050 de las clínicas). La casilla de Configuración ›
  Sofi (`store_agent.handoff_returns`): marcada (como viene), una persona aprueba; desmarcada, Sofi
  aprueba sola lo que está dentro, es un cambio con stock y cuesta lo mismo (`agentMayApprove`), y
  el sistema (el dueño de la base, `systemDb` de su herramienta) arma el pedido del cambio en ese
  momento, justo después de su transacción (`openAgentExchangeIn`); si la casilla se volvió a marcar o
  no se puede armar, vuelve a una persona y Sofi lo dice así. La vuelta (`openAgentExchangesIn`) queda
  como red. La base le niega recibir, revisar, cerrar, devolver, asignar el repartidor, enlazar el
  cambio, cerrar temas y aprobar con la casilla marcada.
- «Te toca» (`toDoIn`, Inicio y Pedidos) trae los casos (`returnToDoIn`, `kind: "vuelta"`: aprobar,
  decidir, «Ya llegó», revisar, devolver) y los reclamos (`topicsToDoIn` de `apps/api/src/topics.ts`,
  `kind: "tema"`); su botón abre el cajón del pedido (`caso=`, `tema=`). Pedir se ve antes de guardar
  (`…/orders/:id/returns/preview`). Todo cambio nace de un caso y
  sigue la política: no hay un cambio a mano sin caso. La lista trae el caso de cada fila (`returnCase`), y la vista «Cambios y
  devoluciones» también el entregado con un caso por aprobar.
- Un reclamo (`conversation_topic`) se ve con su conversación y su pedido (`GET …/topics/:id`) y lo
  cierra una persona con lo que se resolvió, escrito (`POST …/topics/:id/close`, `ventas.atender`;
  `resolution`). Sofi no cierra temas.
- «Lo que aprende gestorIA» (`apps/api/src/fit-learning.ts`) cuenta en unidades, sin prueba ni «No se
  hizo», con lo entregado de una sola definición (`deliveredSince`). La tasa de Reportes es, de lo
  entregado en el periodo, cuánto se pidió cambiar o devolver hasta hoy: nunca pasa de 100 %. La
  propuesta de la horma mira lo pedido por la talla en 60 días ÷ lo entregado en esos 60 días; se
  propone en «Lo que aprendió», la aprueba una persona (`product_fit_note`, `configuracion`) y Sofi la
  lee en `buscar_productos` como frase fija (`FIT_WORDS`); la base no la deja escribirla.
