---
paths:
  - "gestoria/apps/api/src/chat-location.ts"
  - "gestoria/apps/api/src/storefront*.ts"
  - "gestoria/apps/storefront/**"
  - "gestoria/apps/app/src/storefront/**"
  - "gestoria/apps/app/src/lib/storefront*.ts"
  - "gestoria/apps/api/src/policy-pages*.ts"
  - "gestoria/e2e/try-as-customer.spec.ts"
---

# La vitrina: chat y compra con Sofi

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## La conversación privada en la vitrina (`apps/api/src/storefront-chat.ts`)

- Son dos enlaces. El del pedido (`/order/<clave>`) se comparte: muestra el pedido tapado y deja
  pagar, y nunca lleva ni devuelve el personal. El personal (`/chat#<clave>`) lo emite solo Sofi, con
  `payment_link`, para un pedido de verdad de su conversación de WhatsApp (la base lo vuelve a
  mirar): vale 24 horas y una vez. Nada se reconoce por teléfono ni por el número del pedido.
- Se canjea solo con el toque de la clienta (POST): la clave va tras «#», así abrirlo o
  previsualizarlo no lo gasta. Queda en una cookie `__Host-`, `httpOnly` y `Secure`, por 7 días; la
  base guarda solo las huellas y la aplicación solo puede emitir.
- La página `/chat` (privada, sin caché) muestra lo que escribió la clienta y lo que de verdad le
  llegó, nunca lo «sin enviar» ni el detalle de Sofi (`publicMessages`). Con la sesión se escribe en
  esa misma conversación; sin ella, en el chat web del carrito.

## Una sola compra entre WhatsApp y la tienda (`apps/api/src/storefront-session.ts`)

- El pedido en curso, la persona y su entrega son los mismos en los dos lados: el carrito de su
  conversación. Lo que pone Sofi se ve en la tienda; lo que elige o escribe en la tienda lo lee Sofi.
  Un dato que falta (nombre, número, dirección) se pide una vez, donde ella esté.
- La dirección es una sola (`chat-location.ts`, ADR 0266): vale lo último que dio, la ubicación del
  chat o lo que puso en la tienda. La tienda dice solo el distrito de la que mandó por WhatsApp, nunca
  su punto ni su calle, ni el punto del local. El distrito que elige o el del punto fija la zona y
  el precio en el servidor (`setCartDelivery`), no en la página.
- El equipo no lee el carrito de la tienda (`storefront_cart`, solo `agente:vitrina` y
  `agente:sofi`): si ahí escribió otra dirección, la Bandeja no lo sabe hasta que hay pedido.
- El botón a la tienda sale solo cuando da el siguiente paso, y lo dice: «Ver catálogo» si lo pide,
  «Ver en la tienda» la primera vez que Sofi habla de un producto, «Ver lo que llevas» al poner algo en
  el pedido y «Completar mi pedido» cuando pregunta cómo pagar. Al responder una duda no va ninguno
  (`productLinkOf`). Lo decide el servidor, no el modelo; el enlace se emite al enviar y nunca queda en
  el mensaje guardado.
- Es el enlace personal de arriba, sin pedido: vale 24 horas y una vez, y al usarlo vencen los demás
  de la tienda de esa conversación. Se canjea con el primer toque en la página. Su sesión abre solo el
  carrito de esa conversación (`CHAT_CART`) y lo hablado en la web, nunca lo de WhatsApp (`full`). Al
  responder ahí, Sofi tampoco lo lee ni lo busca (`storeOnly`); por WhatsApp sigue leyendo todo.
- Quien lo abre ve «Compras como …» y puede decir «No soy yo»: la sesión termina en el servidor y lo
  que sumó ese navegador (`brought`) vuelve a su carrito. Del carrito que ya tenía pasan solo los
  productos: nunca sus datos ni un pedido hecho. Con un pedido por pagar no pasa nada.
- «WhatsApp» en la tienda abre su chat tal cual, sin mensaje escrito, cuando ya se sabe quién es.
- Del anuncio de una promoción de un solo producto, Sofi ya sabe por cuál llega (`adProductOf`); con
  varios no se adivina.
- Los días para recoger son los que la tienda abre (`openDaysOf` con su horario): el día va con cada
  forma de entrega (`days`) y el servidor rechaza uno cerrado.
- A dónde pagar (número, monto y «Subir comprobante») va en la misma página del pedido, sin cajón, y
  en el celular «Confirmar pedido» queda a la vista. Por agencia, esa página dice cuál y la ciudad,
  nunca quién recoge ni su documento.

## Conversar con Sofi desde la vitrina (`apps/api/src/storefront-messages.ts`)

- Es la tubería de siempre (`answer`). Sin cuenta, la clave del carrito abre una conversación `web`
  aislada: no se une a otra por teléfono ni por número de pedido, no la leen `search_history` ni
  Argos, y un carrito de un chat de otro canal no la abre.
- Lo respondido en la web queda `delivery = 'web'`: el envío toma solo `unsent`. Lo escrito en la web
  (`canal:web`) no toca `last_customer_at`. Si hay algo de WhatsApp sin responder, la respuesta sale
  por WhatsApp (`answersOnWeb`).
- Cada envío lleva el id del navegador (repetirlo no duplica y vuelve a pedir la respuesta que
  faltó), con tope por minuto, por tienda y 60 al día por conversación. Se entrega solo texto: sin
  fotos, avisos de stock ni permisos de promociones; el equipo no responde un chat web.
- «Seguir por WhatsApp» lleva un código al azar del carrito (24 horas, una vez, solo su huella). Al
  llegar por WhatsApp pasa lo elegido como dato de ese mensaje; no une las conversaciones ni le
  muestra a la web nada de WhatsApp.
