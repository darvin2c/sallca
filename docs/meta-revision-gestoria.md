# Revisión de la app gestorIA ante Meta (WhatsApp)

Lo que se envía para que «Conectar WhatsApp» sirva a cualquier tienda, no solo a
las cuentas con rol en la app (`1470990151803975`). Meta revisa en inglés: los textos van en
inglés, listos para pegar. Es la solicitud 1, aprobada en diciembre de 2026; Messenger e Instagram
van en la solicitud 2, al final.

## Antes de enviar

- Configuración › Básica (hecho el 6 dic): ícono 1024, privacidad
  `https://gestoria24.com/privacidad`, términos `https://gestoria24.com/terminos`, borrado de
  datos (instrucciones en la página de privacidad), categoría «Negocios y páginas», dominio
  `gestoria24.com`. Negocio verificado.
- Avisos: `https://api.gestoria24.com/webhooks/whatsapp`, verificados, campo `messages` suscrito.
- Configuración de «Conectar WhatsApp» (registro insertado, token de 60 días que el servidor
  renueva): `GESTORIA_META_CONFIG_ID` en OpenShip. SDK de JavaScript permitido en
  `https://app.gestoria24.com/`.
- Cada permiso necesita al menos una llamada a la API en los últimos 30 días (columna «Llamadas a
  la API» de Permisos y funciones). Se hacen con el número de prueba desde el explorador de la API.
- Una cuenta de prueba para el revisor: una tienda en gestorIA con su correo y contraseña. El
  revisor necesita rol de «Evaluador» en la app mientras dure la revisión.

## Qué pedir (solicitud 1)

| Permiso | Para qué |
| --- | --- |
| `whatsapp_business_management` | Conectar la cuenta de WhatsApp Business de la tienda y suscribir sus avisos |
| `whatsapp_business_messaging` | Recibir y responder los mensajes, y enviar los avisos del pedido |

No se piden `business_management`, `email`, `ads_management` ni los de marketing: gestorIA no los
usa. Si Meta exige `business_management` para el registro insertado, se agrega con su propio texto.

## Texto común

> gestorIA is a sales and order-management app for small online stores in Latin America. Each
> store connects its own WhatsApp Business number with Embedded Signup so that the messages its
> customers send arrive in the store's shared inbox inside gestorIA, where the store's team (or
> the store's AI assistant, under the team's control) replies, and so the store can send order
> updates (confirmation, payment link, dispatch, delivery). We only access the WhatsApp Business
> account and phone number the store selects in Meta's window, only to receive and answer its
> messages. We do not use the data for advertising and do not sell or share it. Tokens are stored
> encrypted. The store can disconnect at any time from Settings › Integrations › WhatsApp.

## Por permiso

- **whatsapp_business_management:** «During Embedded Signup the store selects or creates its
  WhatsApp Business account and phone number. We use this permission to read that account and
  number (display number, verified name, quality), subscribe our app to the account's webhooks
  and register the number, so the store's messages reach its inbox in gestorIA.»
- **whatsapp_business_messaging:** «We receive the messages sent to the store's WhatsApp number
  and send the replies written by the store's team from gestorIA's inbox, within the customer
  service window. Outside the window we only send the store's approved order-update templates
  (for example, "your order was dispatched") to customers who placed an order.»

## Pasos para el revisor

1. Go to `https://app.gestoria24.com` and sign in with the test account provided.
2. Open Settings › Integrations › WhatsApp, choose «Un número nuevo» (a new number) and click
   «Conectar WhatsApp» (Connect WhatsApp). Complete Meta's window with a phone number
   you control.
3. You return to gestorIA with the number connected. Send a WhatsApp message to that number from
   another phone: it appears in «Bandeja» (Inbox). Reply from gestorIA: the reply arrives in
   WhatsApp.

## Video (uno, 2–3 minutos, pantalla completa, sin cortes que oculten pasos)

1. gestorIA › Configuración › Integraciones › WhatsApp → «Conectar WhatsApp».
2. La ventana de Meta: entrar, elegir el negocio, crear la cuenta de WhatsApp Business, el número
   y su código, aceptar los permisos (se tienen que ver los dos).
3. De vuelta en gestorIA: «Conectado» con el número.
4. Un mensaje desde otro celular (WhatsApp Web en otra ventana) → aparece en la Bandeja →
   responder desde gestorIA → la respuesta llega a WhatsApp.

La ventana de Meta se abre aparte: se graba la pantalla entera, no solo la pestaña.

## Solicitud 2: Messenger e Instagram

Se piden los permisos que pide la ventana de Facebook en producción
(`GESTORIA_META_PAGES_CONFIG_ID` y `GESTORIA_META_INSTAGRAM_CONFIG_ID`), todos en el caso de uso
«Messenger from Meta». `instagram_business_basic` e `instagram_business_manage_messages` no van:
son del inicio de sesión propio de Instagram, que producción no usa. Tampoco «Business Asset User
Profile Access»: gestorIA no le pide a Meta el nombre ni la foto de quien escribe.

### Antes de enviar

- La tienda con la que Meta revisa: su id en `GESTORIA_META_REVIEW_STORE`. Usa los dos botones
  aunque sigan en `GESTORIA_META_IN_REVIEW`; en las demás tiendas abren la guía de su propia app.
  Al aprobarse, se quitan las dos.
- Una página de Facebook y un Instagram profesional de prueba, nunca los de una tienda real.
- Quien escribe en el video acepta antes su invitación de «Evaluador» o de «Evaluador de
  Instagram». Sin la aprobación, a un Instagram con rol en la app también le llegaron mensajes de
  personas sin rol; en Messenger, y para responderles, no está comprobado.

### Texto por permiso

- **pages_show_list:**

> gestorIA is a sales and order-management app for small online stores in Latin America. Each store
> connects its own Facebook Page so that the messages its customers send in Messenger arrive in the
> store's shared inbox inside gestorIA. After Facebook Login for Business we use pages_show_list to
> list the Pages the store authorized, so the store chooses which one to connect. Value for the
> user: a store with no technical knowledge picks its Page by name instead of copying IDs or tokens.
> Without this permission the store could not choose its Page. We do not use the data for
> advertising or sell it.

- **pages_read_engagement:**

> gestorIA is a sales and order-management app for small online stores. We use
> pages_read_engagement to read the name of the Page the store authorized and the Instagram
> professional account linked to it, shown to the store when it chooses which Page to connect and,
> later, in Settings > Integrations as the connected account. Value for the user: the store confirms
> it connected the right Page. We do not read or store the Page's posts, followers or insights.

- **pages_manage_metadata:**

> gestorIA is a sales and order-management app for small online stores. When a store connects its
> Page, we use pages_manage_metadata to subscribe our app to that Page's messaging webhooks
> (/{page-id}/subscribed_apps), so new messages reach the store's inbox in gestorIA as they are
> sent. Value for the user: the store answers in time and no customer message is lost. Without it we
> would not be notified of new messages. We do not change any other setting of the Page.

- **pages_messaging:**

> gestorIA is a sales and order-management app for small online stores. We use pages_messaging to
> receive the messages customers send to the store's Page and to send, from gestorIA's inbox, the
> replies written by the store's team or by the store's AI assistant under the team's control, and
> updates about the customer's own order. The team sees every conversation, can take it over at any
> time, and the assistant hands it to a person when needed. Messages are sent only within 24 hours
> of the customer's last message; after that gestorIA does not send them. Value for the user: the
> store answers all its customers from one place and turns the conversation into an order. We do not
> use messages for advertising and do not sell them. We share them only with the service providers
> that run gestorIA, such as hosting and OpenAI, whose model powers the assistant, as listed in our
> privacy policy. Tokens are stored encrypted. The store can disconnect at any time from Settings >
> Integrations > Messenger.

- **instagram_basic:**

> gestorIA is a sales and order-management app for small online stores. We use instagram_basic to
> read the ID and username of the Instagram professional account the store authorized, to show which
> account is connected and to route its messages to that store's inbox. Value for the user: the store
> confirms it connected the right account. We do not read or store its posts, followers or insights.

- **instagram_manage_messages:**

> gestorIA is a sales and order-management app for small online stores. We use
> instagram_manage_messages to receive the direct messages customers send to the store's Instagram
> professional account and to send, from gestorIA's inbox, the replies written by the store's team or
> by the store's AI assistant under the team's control, and updates about the customer's own order.
> The team sees every conversation, can take it over at any time, and the assistant hands it to a
> person when needed. Messages are sent only within 24 hours of the customer's last message. Value
> for the user: the store answers Instagram, Messenger and WhatsApp from one place. We do not use
> messages for advertising and do not sell them. We share them only with the service providers that
> run gestorIA, such as hosting and OpenAI, whose model powers the assistant, as listed in our
> privacy policy. Tokens are stored encrypted. The store can disconnect at any time from Settings >
> Integrations > Instagram.

### Pasos para el revisor

1. Go to `https://app.gestoria24.com` and sign in with the test account provided. The app is in
   Spanish; the button names below are given in both languages.
2. Open Ajustes > Integraciones > Messenger (Settings > Integrations > Messenger) and click
   «Conectar Messenger» (Connect Messenger). In Facebook's window, select a Page and accept the
   permissions.
3. You return to gestorIA, which asks «¿Cuál es la página de tu tienda?» (Which is your store's
   Page?). Choose it, uncheck «Conectar también @…» (Also connect its Instagram) if it appears, to
   try Instagram on its own in step 5, and click «Conectar esta página» (Connect this Page).
4. From another Facebook account, send a message to that Page: it appears in «Bandeja» (Inbox).
   Reply from gestorIA: the reply arrives in Messenger.
5. Open Ajustes > Integraciones > Instagram and click «Conectar Instagram» (Connect Instagram).
   Select an Instagram professional account and accept.
6. From another Instagram account, send a direct message to that account: it appears in «Bandeja».
   Reply from gestorIA: the reply arrives in Instagram.

### Videos (uno por botón, 1 a 2 minutos)

Se graba la pantalla entera, sin cortes, porque la ventana de Facebook se abre aparte y se tienen
que ver los permisos que pide. Meta rechaza el video en el que no se ve cada una de estas cosas:

- El inicio de sesión de Facebook completo, y la página o la cuenta elegida, con su nombre.
- La respuesta escrita y enviada desde gestorIA, y ese mismo mensaje llegando a Messenger o a
  Instagram, con las dos ventanas a la vista.
- Para `pages_manage_metadata`: el momento en que gestorIA se suscribe a los avisos de la página
  («Conectar esta página») y un mensaje que entra después, de esa misma página.
- Subtítulos en inglés que digan qué hace cada botón, porque la app está en español.

1. **Messenger** (los cuatro permisos `pages_*`): Ajustes › Integraciones › Messenger › «Conectar
   Messenger» → la ventana de Facebook con sus permisos → de vuelta, elegir la página, desmarcar
   «Conectar también @…» y «Conectar esta página» → un mensaje desde otra cuenta → aparece en la
   Bandeja → responder → llega a Messenger.
2. **Instagram** (los dos permisos `instagram_*`): Ajustes › Integraciones › Instagram › «Conectar
   Instagram» → la ventana de Facebook → elegir la cuenta → de vuelta, conectada con su usuario → un
   mensaje directo desde otra cuenta → aparece en la Bandeja → responder → llega a Instagram.
