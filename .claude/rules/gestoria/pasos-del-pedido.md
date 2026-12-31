---
paths:
  - "gestoria/apps/api/src/order-steps.ts"
  - "gestoria/apps/app/src/lib/order-steps.ts"
  - "gestoria/apps/api/src/stock-holds.ts"
  - "gestoria/apps/api/src/stock-watch.ts"
  - "gestoria/apps/api/src/automations.ts"
  - "gestoria/apps/api/src/stock.ts"
---

# Los pasos del pedido por dentro

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## El pedido por dentro (ADR 0241)

- El paso que ve la tienda sale de una sola función del servidor (`apps/api/src/order-steps.ts`): una
  expresión SQL para listas, filtros y conteos (`stepSql`) y su gemela para un pedido (`stepOf`),
  sin estados nuevos en `sale_order.state`. Por pagar · Pago por confirmar · Pagado (no debe nada,
  con todo confirmado: `order_balance.paid`, antes de su día) · Preparando (su día llegó, o no tiene
  día, y nadie lo empacó) · Por salir (con «Se lo di a…») · En camino · Entregado · Anulado, y «No se
  entregó» mientras su nuevo día no llega. Antes de su día, lo que todavía debe (al recibir, o el
  resto de un pago en partes) es «Por pagar», o «Pago por confirmar» con una captura esperando:
  nunca «Pagado» con algo por cobrar (dinero). En su camino, «Pagado» no queda hecho mientras falte
  cobrar: dice quién lo mueve (la clienta con el resto, o quien lo entrega en la puerta).
  La lista, el pedido, Despachos, Inicio, la ficha y la prueba de Sofi lo reciben hecho; la pantalla
  no lo calcula (su nombre y su tono, en `apps/app/src/lib/order-steps.ts`).
- «Se lo di a…» (`packOrder`/`unpackOrder`, `entregas`) es una marca (`packed_at`, `packed_by`) con
  su línea en la historia, no un estado; se borra si cambia el día, el repartidor o lo que lleva, o
  si vuelve sin entregar. Dice con quién sale: el repartidor, la agencia o que lo recogen.
- Nada se separa sin pagar (ADR 0265): lo de un pedido por pagar lo puede comprar otra. Lo que se puede
  vender es el stock menos lo ya pagado que todavía no bajó (la captura por confirmar y lo que
  es al recibir con algo ya pagado): una sola cuenta (`holdsSql` de `stock-holds.ts`, dentro de
  `variantPrices`) para cotizar, armar el pedido, «Para vender», los cambios y lo que Sofi ve.
- Lo que otra pagó antes se dice antes de cobrar: `soldOutIn` (página del pedido, carrito y Sofi) y
  `mustBeAvailable` en todo lo que abre o hace un cobro en línea; uno nuevo también lo llama. La captura
  no se frena. Uno al recibir que se quedó sin lo suyo sale en «Te toca» (`withoutStockIn`).
- La última es de quien la pagó primero (`paidAtSql`): `recordSale` no baja el stock que otra pagó antes
  (`paidBefore`). A la que no alcanzó se le avisa con su pago (`paid_sold_out`).
- Lo que se acaba se avisa desde `stock-watch.ts`, una vez y solo si bajó después de que ella lo eligió. El
  pedido por pagar, en la vuelta de pedidos (`tellSoldOutIn`, de 8 a 21 h, también sin Sofi); si el aviso
  no le llegó, «Te toca» (`untoldSoldOutIn`). El carrito y «queda una» los encarga Argos (`watchedIn`), con
  `follow_restock` y en el horario de la tienda para escribir primero; al enviarlo se mira el stock otra
  vez (`outboundContext`). Un texto nuevo que nombre un aviso
  futuro solo promete uno de estos.
- Pagado y sin stock, le toca a la tienda conseguirlo, cambiarlo o devolverlo: no sale para empacar ni
  para elegir repartidor (`toDoIn`, `orderToDoIn`), y la página de la clienta lo dice.
- Lo de un pedido en el kardex se busca siempre con `movementOfSql` (su índice y sus números de cinco
  cifras): lo que tiene fuera es lo vendido menos lo que volvió.
- La base solo deja a cada agente cambiar los pedidos que anotó: la vitrina deja uno de Sofi, y Sofi
  reemplaza uno de la vitrina, con `actingAs` y solo si ya no alcanza.
- `held_until` es solo el plazo para pagar: las horas de su tienda (`store.hold_hours`, de 1 a 72, 24 de
  entrada; Datos de la tienda), o lo que vale su precio negociado si vence antes (el mismo vencimiento
  de su link). Pedidos y el plazo de lo que ofrece Sofi usan `holdUntil`; cambiarlas no mueve los
  pedidos hechos; tras «No coincide» son 24 horas más. «Cambiar» no lo alarga ni pasa a una variante
  que ya no hay.
- Lo automático corre en la vuelta de la API (`automations.ts`, cada 5 minutos, un servidor a la
  vez), con el dueño de la base y siempre dentro de la tienda del pedido. Cada cosa lleva su clave
  en la historia (`order_event.auto_key`, que solo escribe el sistema; `0088`) y pasa una vez:
  - gestorIA (`GESTORIA_ACTOR`, «gestorIA» en la historia): desde las 8 a. m. de la tienda anota
    «Preparando» lo del día y, en reparto propio sin repartidor, asigna al de siempre
    (`usualCourierIn`: el único activo o el que más llevó a esa zona en 60 días). Si no hay nadie,
    queda «Elegir repartidor» en «Te toca». Anula lo que no se pagó a tiempo 10 minutos
    después de vencer (`CANCEL_GRACE_MS`: un pago o una captura que llega en ese mismo momento lo
    encuentra abierto), con el pedido tomado, nunca si ya tiene un pago o espera una captura.
  - Sofi (`SOFI_ACTOR`): recuerda el link una vez, 3 horas antes de que venza, con texto fijo; y
    cobra lo que falta cuando una persona confirma una captura que no alcanza (abajo). Sin la pasarela
    conectada y usable no recuerda un link.
  Sofi sigue sin asignar repartidor, sin dar más horas para pagar que las de su tienda y sin
  empacar: la base se lo niega (`0027`, `0088` y `0125`).
- «¿Cuánto llegó?» (dinero): al confirmar una captura se confirma lo que llegó, nunca más de lo
  anotado (la base no deja cambiar el monto en ningún otro paso). Si la captura confirmada (Yape,
  Plin, transferencia) no alcanza, anotada por lo que dice o confirmada por menos, y el pedido no
  se paga al recibir, Sofi le deja a la clienta su link por el resto (con la pasarela cobrando de
  verdad) o se lo pide por el mismo medio, una vez por confirmación (`collectRestIn`): la clave se
  anota antes de llamar al proveedor, y si el proveedor falla no se reintenta. La vuelta lo retoma
  sin ventana de horas, solo por la última confirmación de cada pedido (`collectPendingRests`). El
  pago en partes con el resto en la puerta es un pedido que se paga al recibir: lo que falta se
  cobra al entregar. El link guarda por cuánto es (`link_cents`) y su aviso se reconoce por ese
  monto en un pedido que ya sale. Al desconectar la pasarela o cambiar de cuenta se olvidan todos
  los links de los pedidos abiertos (también el del resto), y el pedido muestra un link como
  vigente solo con la pasarela conectada y usable.
- Quién y cuándo de cada paso y «Lo que falta» salen del servidor (`pathOf`, en el detalle del
  pedido), con los textos del prototipo; también de dónde vino (`origin`: la campaña de Argos con
  su nombre y su motivo si lo armó Sofi en la conversación de su encargo, `argos_brief_id`; si no,
  Sofi o el equipo con su nombre; solo información, el 1 % no lo mira). El catálogo se suma en
  `originSql` y `originOf` cuando exista.
- La lista de pedidos acepta la etapa (`vista`) y los filtros Día, Canal, Origen, Repartidor y Cobro
  (`orderListQuery`), cada uno con su número contado en el servidor; sus definiciones están en
  `order-steps.ts` y las usa también Despachos.
- «Te toca» (`toDoIn`) suma «Empacar», «Elegir repartidor» y, empacado para la agencia, anotar su
  número de envío (`envio`); `orderToDoIn` da, para un pedido, lo que le toca a quien lo mira (el
  botón principal). Lo que gestorIA o Sofi hacen solas no entra.
