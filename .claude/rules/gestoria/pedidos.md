---
paths:
  - "gestoria/apps/api/src/orders*.ts"
  - "gestoria/apps/api/src/order-detail*.ts"
  - "gestoria/apps/api/src/counter*.ts"
  - "gestoria/apps/api/src/balance*.ts"
  - "gestoria/apps/api/src/time*.ts"
  - "gestoria/apps/api/src/receipt-check*.ts"
  - "gestoria/apps/api/src/payment-link*.ts"
  - "gestoria/apps/api/src/payment-gateway.ts"
  - "gestoria/apps/api/src/secrets.ts"
  - "gestoria/apps/api/src/sofi/photos*.ts"
  - "gestoria/apps/api/src/sofi/jev.ts"
  - "gestoria/apps/app/src/orders.tsx"
  - "gestoria/apps/app/src/order/**"
  - "gestoria/apps/app/src/sell*.tsx"
  - "gestoria/apps/app/src/lib/orders*.ts"
  - "gestoria/apps/app/src/lib/my-turn*.ts"
  - "gestoria/apps/app/src/inbox-order.tsx"
  - "gestoria/e2e/order-and-drawer.spec.ts"
  - "gestoria/e2e/partial-payments.spec.ts"
  - "gestoria/e2e/correct-without-cancelling.spec.ts"
  - "gestoria/apps/api/src/pricing.ts"
  - "gestoria/apps/app/src/deliveries.tsx"
  - "gestoria/apps/app/src/components/skeletons/order.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/orders/$orderId.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/orders/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/sell.tsx"
---

# Los pedidos y vender en la tienda

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Los pedidos

- Una sola operación arma un pedido para el equipo y para Sofi: `createOrderIn` (`apps/api/src/orders.ts`),
  con el precio de `pricing.ts`. Ningún precio negociado baja del mínimo; lo cedido (descuento, envío que pone
  la tienda, regalo a su mínimo) sale de un solo margen y queda escrito; el precio negociado vence
  a las 24 horas (ADR 0207).
- Un pedido se corrige sin anularlo (ADR 0226): «Cambiar» (`changeOrderIn`) es el mismo pedido,
  con su número y sus pagos, mientras no sale; vuelve a calcular el precio y el saldo con el total
  nuevo. Las líneas se reemplazan enteras, nunca se editan. «No se entregó» y «Pasar a…» solo
  mueven el día. «Entregado» sin «Salió» deja las dos. Deshacer la confirmación de una captura
  pide motivo; un pago solo da los pasos de su revisión (`order_payment_step`).
- Lo que un pedido tiene fuera del stock es lo vendido menos lo que volvió en todas sus
  referencias («Pedido 0147», «Pedido 0147 · cambio 1»). Cada paso mueve solo la diferencia con
  sus líneas (`recordSale`), con su propia referencia; nunca se vuelve a descontar por la
  referencia del pedido. «Falta stock» compara las líneas con eso (`stockShortSql`).
- El stock baja al confirmar el pago, o al salir si se paga al recibir, y vuelve al anular. Si al
  pagar no alcanza, el pago se confirma igual y el pedido no sale hasta que entre stock. Mientras
  está por pagar, lo suyo queda separado (abajo, «El pedido por dentro»).
- «Hoy» es el de la tienda, con su zona horaria (`store.time_zone`, `apps/api/src/time.ts`; ADR
  0222): nunca el del servidor ni el del navegador. Todo lo que cuenta días la usa.
- Un solo saldo por pedido: la vista `order_balance` (`balance.ts`). Falta cobrar = total −
  confirmado − por confirmar; «Pagado» es no deber nada con todo confirmado; «Pago doble», solo si
  lo confirmado pasa del total. Ninguna pantalla ni respuesta lo recalcula. Un pedido acepta varios
  pagos mientras falte cobrar, cada uno con su medio (el de la tienda, copiado).
- El cobro va en orden: link de pago (se confirma solo), captura (la confirma quien tiene
  `payments.confirm`; «No coincide» pide motivo) y al recibir (quien entrega anota lo que cobró y
  con qué medio; si pagó una parte antes, cobra lo que falta).
  Un pedido con un pago lo anula solo quien confirma pagos; uno entregado no se anula: se cambia o
  se devuelve con un pedido nuevo (abajo).
- La captura revisada (`apps/api/src/receipt-check.ts`; mesa «Imágenes en gestorIA»): el sistema lee
  cada captura por confirmar con el mismo modelo de Sofi, a ciegas (sin lo anotado), en su vuelta y
  fuera del candado del pedido; lo leído va a `order_payment_check`, que solo se agrega y escribe el
  dueño. La API dice solo qué se ve distinto (`differencesOf`), nunca lo leído ni el número de
  operación que «leyó»; siempre con «Confírmalo solo si el pago está en la cuenta de la tienda».
  Sin lectura posible queda «no se pudo revisar». La captura repetida sale de la huella de la imagen
  (`photo_sha256`) o del número de operación anotado, sin modelo. «Corregir lo anotado» cambia solo
  el monto y la operación de una captura por confirmar (`correctPayment`, `payments.confirm`), sin
  aviso a la clienta; confirmar con un aviso a la vista lo deja en la historia (`avisoCaptura`).
- «¿Tienen esto?» (`apps/api/src/sofi/photos.ts`; mesa «Imágenes en gestorIA»): la foto de la
  clienta se mira una vez antes de que Sofi responda, y lo visto va a `conversation_photo_look`
  (solo se agrega, la escribe el sistema). Una sola fuente dice si es un pago (el lector de
  capturas); si no, Jev (`sofi/jev.ts`, versión fija `jev-1.13.0`, adaptador propio) elige entre
  los productos que se venden, también los agotados, con nombre, categoría y colores, nunca con las
  fotos del catálogo. La nota a Sofi la arma el código (`noteOf`), como mensaje de la tienda. Sofi
  manda la foto del producto con `mostrar_foto`; nunca arma un pedido por una foto. Con
  `record_payment` y `con_la_foto` adjunta la última foto vista como pago; sin monto dicho, anota lo
  que falta cobrar.
- El link de pago es un adaptador (`payment-link.ts`). El aviso del proveedor solo dice qué pago
  mirar: se lee del proveedor con el token de la tienda. Lo que no coincide queda por confirmar,
  nunca se descarta. Las credenciales van cifradas (`secrets.ts`) y nunca vuelven al navegador.
- La pasarela tiene dos puertas (`payment-gateway.ts`; ADR 0232): entrar a la cuenta con la aplicación de
  gestorIA (OAuth con PKCE; el intento vale 10 minutos, una vez y para quien lo empezó; el token se
  renueva solo antes de vencer), o las claves de la tienda: el Access Token de su propia aplicación,
  que se revisa con el proveedor antes de guardarlo (`keysProblem`, `tryKeys`), no vence y se
  vuelve a revisar una vez al día (`checkKeyLinks`). Sin la aplicación de gestorIA, solo se ofrecen
  las claves. Si el proveedor deja de reconocer el token al usarlo, queda «sin permiso»
  (`revokeLinkIn`). En modo prueba (`store_payment_link.mode`) solo se paga el link de S/ 1 de la
  tienda: ningún pedido se cobra por link, Sofi no lo ofrece (`chargesOrders`) y un pago de prueba
  nunca paga un pedido. El aviso `mp-connect` se comprueba con el proveedor antes de creerlo.
- Los avisos al cliente quedan en la historia del pedido (`order_event`, `notice`) sin enviarse
  mientras no salgan por el WhatsApp de la tienda. Ninguna pantalla dice que se enviaron.

## Vender en la tienda

- «Vender» (`apps/app/src/sell.tsx`, `apps/api/src/counter.ts`) es la caja de una tienda pequeña:
  gana la velocidad, no la complejidad. Fotos, la talla como botón, el buscador lee el código de
  barras y «producto talla» + Enter. Lo que tiene 0 dice «Agotado» y no se vende: el stock se
  corrige con una entrada en Catálogo, nunca desde la caja.
- «Aquí en la tienda» (`sellAtCounter`, canal `counter`): cobrar es terminar. En una sola
  transacción, con las operaciones de siempre: `createOrderIn` (forma de entrega: el «Recojo en la
  tienda» encendido; sin él, 409 que dice dónde encenderlo), el pago y `markDeliveredIn`. Efectivo y
  POS se cobran como en la puerta (con el vuelto de `tenderedCents`); Yape, Plin o transferencia los
  confirma la persona con «Ya me llegó» (`addReceiptIn` + `reviewPaymentIn`), nunca Sofi ni el
  sistema solo. Sin nombre queda «Venta en tienda» y sin ficha; con nombre o teléfono abre o usa su
  ficha como un pedido. No se le escribe ningún aviso: la clienta está delante.
- El doble toque no vende dos veces: la pantalla arma `client_key` una vez por venta y el mismo
  cobro devuelve la venta ya hecha (`sale_order_client_key_uidx`). Si falla, la venta queda en la
  pantalla (`localStorage`) con la misma clave.
- Despachos no cuenta lo vendido en la tienda como entrega (`onBoardAt`); su efectivo cae en Caja
  «En la tienda» y su POS no pide la foto del voucher.
- «Deshacer la venta» (`undoCounterSale`, `…/orders/:id/undo-sale`): solo `counter`, entregado y del
  mismo día de la tienda, con motivo escrito y `payments.confirm`. Anula con `cancelOrderIn`
  (`counterUndo`): el stock vuelve con su movimiento y la devolución se anota a nombre de quien lo
  hizo; si tenía boleta o factura, su corrección queda en «Te toca» de quien tiene `settings`. Lo
  de otro día va por Cambios y devoluciones; un pedido entregado de otro canal sigue sin anularse.
- «Para enviar» es el pedido de siempre (`POST …/orders`) con lo mínimo: clienta, por dónde llegó,
  cómo se envía y su zona, dirección y cómo paga. Sin dirección se guarda y el pedido dice «Falta la
  dirección». «Anotar un pedido» no ofrece el canal `counter`.

## La página del pedido y su cajón

- Cada pedido tiene su página (`/s/$id/orders/$orderId`, `apps/app/src/order/page.tsx`):
  qué pasa ahora («Te toca» con su único botón solo si le toca a quien mira; si no, «Sigue
  solo»), los pasos a lo ancho (`path`), el carrito, el saldo y la entrega, y el seguimiento siempre
  a la vista, nunca en pestañas: cada línea con quién la hizo (`actor` del servidor), el trozo del
  chat (`quote`), la captura, los avisos «sin enviar» y «Lo que falta» (`missing`). Las correcciones
  a mano van en el ⋯ (`correctionsOf`). Tocar una fila de Pedidos abre la página.
- Un solo cajón «pedido + lo que toca» (`apps/app/src/order/drawer.tsx`): `DetailDrawer
  size="split"` con `DetailSplit`, cajón encima (`dock={false}`) salvo en «El día» de Despachos, donde va
  pegado a la izquierda (abajo, «Despachos táctil»). Su contenido (`useOrderPanel`) es también el
  pedido del chat en la Bandeja (`inbox-order.tsx`): una sola pieza. «Escribirle» lleva
  a la conversación donde se vendió (`chatId`, con `sales.handle`), con `?from=` para «Volver a…». Se abre desde cualquier pantalla
  de la tienda con `useOrderDrawer().open(id, acción?)`, que lo deja en la dirección
  (`?order=…&action=…&payment=…`, `orderDrawerSearch`): «Atrás» lo cierra, al cerrarlo se vuelve a lo
  que había debajo e ir a otra pantalla lo cierra. Pedidos, la página, Inicio y Despachos no tienen
  otra forma de hacer lo mismo. Al terminar una acción se vuelve a donde se estaba (`done`): al
  pedido, si ya estaba abierto, como en la Bandeja y en su página; a la lista, si la acción se abrió
  desde su botón.
- Volver a una pantalla anterior la deja en el mismo lugar (`useKeepPlace`); lo que llena la ventana
  (la Bandeja, el tablero de Entregas) mide lo que tiene arriba con `fillHeight`, sin números fijos.
- Ningún botón actúa en un toque: todos abren el cajón y ahí se confirma. Cada acción es la
  operación de siempre de `orders.ts` (los formularios de la entrega son los de `deliveries.tsx`,
  dentro del cajón con `ActionForm`); el cajón no repite reglas ni recalcula el saldo. Una acción
  nueva se suma en `ORDER_ACTIONS` (`lib/my-turn.ts`), en `ActionPanel` (`order/actions.tsx`) y,
  si es una corrección a mano, en `correctionsOf`. Qué dice cada línea de «Te toca» y qué abre su
  botón está en un solo lugar (`taskOf`).
- «Que Sofi le avise» (confirmar o no coincide un pago, «Cambiar», «Pasar a…») viene marcada y
  muestra el texto que se escribiría, del servidor (`POST …/orders/:id/notice-preview`, `noticeText`): la
  pantalla no lo redacta. Sin marcar, a la clienta no le llega nada (`notify: false`), ni Sofi le
  cobra lo que falta. Ningún texto dice que se envió.
- «Empacar» muestra lo que va en el paquete y confirma «Listo: se lo di a…»; el aviso trae
  «Deshacer» (`…/packed/undo`).
- La lista de Pedidos no lleva tarjetas de cifras: las etapas en `ViewTabs` y los filtros en
  `FilterBar`, todos en la dirección y contados en el servidor (`views` y `facets`); «Te toca · N»
  va en el encabezado (en el celular, bajo el título). En el celular cada pedido es una tarjeta
  con su foto y, si algo toca, su botón.
