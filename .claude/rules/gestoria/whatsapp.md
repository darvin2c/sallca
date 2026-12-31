---
paths:
  - "gestoria/apps/api/src/whatsapp*.ts"
  - "gestoria/apps/api/src/inbox*.ts"
  - "gestoria/apps/api/src/channel-*.ts"
  - "gestoria/apps/api/src/social-*.ts"
  - "gestoria/apps/api/src/conversation-history.ts"
  - "gestoria/apps/app/src/inbox*.tsx"
  - "gestoria/apps/app/src/inbox-*.ts"
  - "gestoria/apps/app/src/integrations*.tsx"
  - "gestoria/apps/app/src/meta-chats.tsx"
  - "gestoria/apps/app/src/lib/whatsapp-signup.ts"
  - "gestoria/apps/app/src/lib/meta-channels*.ts"
  - "gestoria/apps/app/src/lib/message-delivery.ts"
  - "gestoria/e2e/inbox.spec.ts"
  - "gestoria/e2e/integrations.spec.ts"
  - "gestoria/apps/api/src/receipt-check.ts"
  - "gestoria/apps/app/src/lib/integrations.test.ts"
  - "gestoria/apps/app/src/lib/integrations.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/inbox.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/instagram/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/instagram/own-app.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/messenger/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/messenger/own-app.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/whatsapp/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/whatsapp/notices.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/whatsapp/own-app.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/whatsapp/profile.tsx"
  - "gestoria/apps/app/src/whatsapp-settings.tsx"
  - "gestoria/apps/app/src/whatsapp.tsx"
---

# WhatsApp conectado

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## WhatsApp conectado

- Se conecta con «Conectar WhatsApp» (registro insertado, `connectWhatsAppWithFacebook`) en el
  modo que conserva la app WhatsApp Business del celular; pegar los datos (`connectWhatsApp`) queda
  solo para una tienda demo (`DEMO_STORE` y las de `store_demo_build`, con el número de prueba de
  Meta) y cuando el servidor no tiene `GESTORIA_META_CONFIG_ID`.
  gestorIA no escribe la ruta dentro de la app: «Meta te dice dónde tocar en tu app». No trae los
  chats de antes: con el número del celular pide la agenda y el historial, porque Meta lo exige en
  24 horas, y no los guarda. Si el número es del celular o nuevo lo dice Meta al terminar
  (`businessApp`), no lo que se marcó antes. La versión de la ventana (`signupExtras`) y lo que se
  lee de ella (`readSessionEvent`) cambian juntas: cada versión nombra distinto la cuenta. El paso «Conecta tu WhatsApp» cuenta solo con «Conectar WhatsApp» en el
  servidor (`configureChats`).
- «Se cayó» es `store_whatsapp.lost_at` con su motivo: lo anota el sistema por `account_update` o
  por una clave que Meta ya no acepta; volver a conectar lo limpia. Con el número caído no sale
  nada: queda esperando. Avisa al celular de quien tiene `settings` (`whatsapp` de
  `PUSH_KIND_INFO`) y la Bandeja lo dice a todo el equipo.
- Con la app propia de la tienda, Instagram y Messenger se conectan con la clave de un usuario del
  sistema (`connectSocial`): `/me` no es la página, así que la página y su clave salen de
  `me/accounts`. Se guardan las dos: con la de la página van los mensajes y las publicaciones, y con
  la del usuario, las cuentas de anuncios y los anuncios (`adsConnection`). Mientras Meta no aprueba
  el botón de uno de esos dos (`GESTORIA_META_IN_REVIEW`), «Conectar …» abre esa guía: la tienda ve
  lo que ya puede hacer, nunca «Muy pronto».
- El perfil y las frases para empezar son de cada tienda (`store_whatsapp_profile`; nulo: las
  sugeridas, vacío: ninguna) y se cambian en Integraciones › WhatsApp, no en Sofi. Si Meta no deja
  escribirlos, se dice y nada falla.
- Los cuatro avisos del pedido (`whatsapp-notices.ts`) llevan el mismo texto sugerido en todas las
  tiendas, sin palabras de un país, y salen solo pasadas las 24 horas, con el botón a la página del
  pedido. La tienda ajusta las palabras (otro mensaje aprobado, `_t<versión>`; mientras, sale el
  sugerido) o apaga uno (`store_whatsapp_notice`). Nunca llevan una oferta.
- El recordatorio de una cita (24 h y 3 h antes) es un quinto mensaje aprobado, `gestoria_recordatorio_cita`
  (`sofi/reminders.ts`), que se crea al conectar solo en una tienda de servicios. Pasadas las 24 horas sale
  solo con él; sin aprobar, el envío queda esperando y nunca figura como enviado (ADR 0262).
- Lo que solo existe en WhatsApp va en `detail.whatsapp` del mensaje (`whatsapp-chat.ts`), nunca
  como texto para el modelo: el carrusel de Sofi (`show_products`, hasta 6 tarjetas con el precio
  de la tienda, sin agotados ni sin foto, botón «Lo quiero»), las opciones (`offer_choices`) y
  pedir la ubicación (`ask_location`). La página del pedido en un texto sale como «Ver mi pedido».
  En Instagram, Messenger, la web y la prueba esas herramientas responden que no existen.
- Una foto que ya vio no se manda otra vez salvo que la pida (`again`), y con las tarjetas no van fotos
  sueltas. «Ver otros» llega como `othersThanProductId`: ese producto no vuelve a salir.
- «Lo quiero» llega con el producto (`wantedProductId`) y `add_to_cart` lo pone en el carrito de
  la conversación (el de la vitrina); el carrito de WhatsApp (`order`) pasa ahí con el precio de
  hoy, por su código (`sku`). Ninguno separa stock, tampoco al pedir (ADR 0265).
- En la Bandeja, debajo del carrito de WhatsApp sin pedido va «Anotar este carrito» (el formulario de
  la ficha con sus líneas, `inbox-cart.tsx`); el pedido que sale lleva el mensaje en su historia
  (`created`, `cartMessageId`) y de ahí sale «anotado de este carrito» (`cartOrdersOf`), nunca del
  texto. La ubicación que entra la pone el sistema en el pedido que no salió (`locationOnOrderIn`)
  y el mensaje guarda en cuál (`detail.orders`): la Bandeja solo lo dice, sin botón. Si el pedido ya
  tiene un punto, vale la última de la misma zona; la de otra zona no lo cambia: queda en «Te toca»
  como «Cambio de dirección», que decide quien atiende en «Cambiar el pedido» (ADR 0266). La que llegó
  antes del pedido se usa al anotarlo (`earlierLocationIn`, en `createOrderIn`): solo con reparto
  propio, sin punto en la dirección, de la última semana y posterior al último pedido vivo del chat;
  queda en la historia (`created`, `locationMessageId`). «Vender» desde el chat la trae puesta y ahí vale
  lo que quien atiende deje (`locationShown`).
- Al confirmar un pago se muestra a nombre de quién estaba el medio de la tienda al anotarlo
  (`order_payment.method_holder`, lo copia la base con `order_payment_holder`), nunca lo que el
  modelo leyó de la captura (`receipt-check.ts`). Editar el medio después no cambia los pagos ya
  anotados.
- «Escribiendo…» y leído salen solo si Sofi va a responder ese chat (`typingIn`).
