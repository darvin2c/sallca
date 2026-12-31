---
paths:
  - "gestoria/apps/api/src/sofi/**"
  - "gestoria/apps/api/src/agent.ts"
  - "gestoria/apps/api/src/stock-watch.ts"
  - "gestoria/apps/api/src/proposals*.ts"
  - "gestoria/apps/app/src/sofi.tsx"
  - "gestoria/apps/app/src/lib/sofi.ts"
  - "gestoria/apps/app/src/delivery-settings/sofi.tsx"
  - "gestoria/apps/api/eval/sofi.json"
  - "gestoria/e2e/sofi*.spec.ts"
  - "gestoria/e2e/try-as-customer.spec.ts"
  - "gestoria/apps/app/src/argos.tsx"
  - "gestoria/packages/db/drizzle/0007_reglas_sofi.sql"
  - "gestoria/apps/app/src/reports.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/argos.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/reports.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/sofi.tsx"
---

# Sofi y Argos

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Sofi y Argos

- Sofi usa las operaciones de `orders.ts` (`quoteOrderIn`, `createOrderIn`, `addReceiptIn`,
  `createPaymentLinkWith`, `cancelOrderIn`); sus herramientas (`apps/api/src/sofi/tools.ts`)
  no repiten reglas de precio, stock ni estados. Solo ve y toca los pedidos de su conversación.
- Sofi y Argos entran con el rol de la aplicación y su remitente (`withAgent`, `agente:sofi`,
  `agente:argos`), nunca con el dueño de la base. La base les niega revisar pagos, mover stock,
  dar un pedido por pagado y tocar la configuración (`0007_reglas_sofi.sql`): toda tabla nueva
  que el agente no deba escribir suma su regla restrictiva. Solo el agente escribe como Sofi.
- Lo que escribe el cliente va siempre como mensaje del cliente, nunca en el mensaje de sistema.
  Nada sale sin `checkReply` (`review.ts`): importes, porcentajes y pagos. Si no pasa dos veces,
  sale el aviso fijo y la conversación pasa a una persona.
- Toda conversación de venta sigue el mismo orden, en cualquier rubro y canal:
  1. Saluda una vez y responde primero lo último que ella preguntó.
  2. Muestra: el catálogo entero si lo pide, o lo que calza con lo que busca. Nunca lo que dijo que no
     quiere, ni otra vez lo que ya vio.
  3. Lo que falta elegir se pregunta de a una cosa, solo con lo que hay, y no se da por elegido
     (`notChosenIn`: el carrito y el pedido no reciben una opción que ella no dijo ni aceptó).
  4. Lo que elige va a su pedido, y puede seguir mirando.
  5. La entrega: a dónde, cuánto cuesta y qué día llega.
  6. Primero se paga (abajo). El pedido armado dice su total y cómo se paga; no se separa.
  7. Una duda (garantía, cambios, envíos, un descuento) se responde en cualquier momento con lo de la
     tienda, y se vuelve al paso en que iba.
  8. Siempre hay respuesta: si gasta sus pasos buscando, escribe con lo que tiene (`SOFI_MAX_STEPS`); si no
     le toca decidirlo, lo deja a una persona y se lo dice.
  Una corrección de Sofi sirve para todas las tiendas: ni sus reglas ni sus patrones nombran un producto,
  un material o una opción de un solo rubro como si fuera el único.
- Arma un pedido solo con una cotización que el cliente ya vio y, si es reparto, con su dirección exacta (el
  distrito no basta, `hasStreetIn`). Lo anota antes de decir a dónde pagar. Nunca confirma un pago.
- Primero se paga, siempre: el pago al recibir es solo a pedido de la clienta (`payFirst` de `load`,
  `asksOnDelivery`). Mientras no lo pida y la tienda cobre de otra forma, Sofi no lo lee en sus datos,
  no lo cotiza ni lo arma, y un mensaje que lo ofrece no sale (`offersOnDelivery`). Decir que no tiene
  un medio no es pedirlo: Sofi le pregunta con qué quiere pagar, sin repetirle los mismos ni decir que no
  hay más (`cannotPayWith`, `saysNoOtherWay`). Si lo pide con el pedido ya armado, lo cambia Sofi, una
  sola vez y salvo que lo esté pagando en ese momento (`payingNowIn`). En servicios no aplica.
- Una venta es un solo pedido: uno al recibir ya va a salir y Sofi no lo anula ni anota otro con lo mismo
  (`goingWithIn`); el vuelto se pregunta antes de anotarlo. Cambiar entre medios que se pagan antes no
  rehace el pedido ni le cambia el número.
- Un pago se anota cuando ella dice que ya pagó o manda la prueba (`saysPaid`), no cuando dice con qué va a
  pagar: anotarlo aparta el producto. Un aviso se anota solo si lo pide o contesta que sí
  (`agreesToNotice`), y un «no» solo si Sofi le habló de los avisos: «ahora no tengo plata» no se los quita.
  La baja se anota solo si su mensaje puede ser una (`asksToStop`): «los datos para pagar» no lo es.
- «Completar mi pedido» abre el carrito de la web, que cobra el precio de siempre: con una rebaja en pie, o
  si ella prefiere el chat (`staysInChat`), el pedido se toma en el chat y Sofi no nombra ese botón.
- Sofi nunca dice que separa, guarda o reserva un producto (`HOLDS` de `review.ts`, ADR 0265); si se lo
  piden, lo primero que dice es que no (`asksToHold`).
- Las opciones para tocar responden a lo que pregunta el mensaje; si pide otra cosa, no salen (`asksForOther`).
- `answer` lee la conversación en su orden: solo lo que quedó al final sin respuesta está por responder.
  Si ella siguió escribiendo mientras Sofi pensaba y el turno no dejó nada hecho (`LEAVES_NOTHING`), esa
  respuesta no sale y se contesta todo junto.
- Encender a Sofi le devuelve los chats que esperaban por estar apagada, nunca los que tomó una persona;
  al volver a ella, contesta lo pendiente de las últimas 24 horas (`answerWaiting`).
- A Sofi se la configura eligiendo (ADR 0234): cada opción de `store_agent` (tono, trato, emojis,
  lo que ofrece, cuándo pasa el chat, el horario) tiene su frase fija en `sofi/options.ts`; nada
  que escriba la tienda va como instrucción. Lo que puede ofrecer lo frenan también cotizar y
  build_order. «Lo que sabe» llega por `read_knowledge` (las preguntas, como JSON en los datos);
  «Lo que aprendió» lo anota solo Sofi, en chats de verdad, y lo cierra solo una persona: nada se
  agrega solo. «Por qué» en la prueba sale solo de lo anotado en su respuesta (`whyOf`).
- Lo que no es de Sofi no se cambia en Sofi: los mensajes
  de después de la venta son «Qué le encarga a Sofi» en Argos › Reglas (`PATCH …/sofi/tasks`,
  `saveSofiTasks`, `settings`). Agradecer y avisar lo que vuelve, queda uno o se
  acaba (`stock-watch.ts`) son ajustes; recordar el pago e
  invitar a volver SON campañas («Carrito sin pagar»; «Recuperar en riesgo» y «Despertar a las
  dormidas») y su línea es el modo de la campaña: apagar pausa, encender pasa a «sale solo» solo lo
  pausado (lo que pide permiso lo sigue pidiendo).
- «Lo que sabe» muestra todo lo de cara a la clienta que Sofi lee, por de dónde sale
  (`GET …/sofi/sources`, `sofi/sources.ts`, con las mismas consultas que `load`): entregas, cobros en
  su orden y con el nombre que puso la tienda, política, horario, contacto, local, factura,
  catálogo, promociones vigentes y lo que mira de cada clienta (sin datos de nadie). Aquí solo se
  ve: cada grupo enlaza a su página. En naranja, lo que falta: entregas y
  cobro salen de la lista de la tienda (`setupSteps`); horario y política son solo de Sofi; no tener local no falta: Sofi dice que vende por internet y
  envía (`storeFacts`). Un dato nuevo que Sofi lea suma su línea aquí.
- «Probar a Sofi» es un botón arriba que abre un `DetailDrawer` (al lado si la columna está libre,
  encima si no, a pantalla completa en el teléfono; `?test=open` lo abre). Lo que
  se ve no usa palabras de un solo rubro: «talla» solo con la política de calzado o ropa.
- Las reglas fijas de Sofi (`SOFI_RULES`) no traen ejemplos de un solo país (moneda, medios de pago,
  documentos, lugares): lo de la tienda le llega en sus datos. Se presenta con el nombre público de
  Tu marca si existe.
- Guardar opciones de Sofi manda solo lo que cambió y la versión que se vio (`version`); sobre una
  versión vieja la API responde 409. Encender o pausar es su propia operación
  (`PATCH …/sofi/estado`, `setAgentEnabled`), que no cambia esa versión: guardar opciones nunca
  enciende ni pausa a Sofi.
- Ofrece una sola vez por conversación, del mismo margen y a cambio de pagar a una hora exacta
  (ADR 0224). Lo frena la herramienta, no solo el prompt (`bargainProblem` de
  `sofi/tools.ts`, en cotizar y build_order): nada se cede antes de que Sofi haya dicho el
  precio completo de lo que lleva, ni sin una duda de la clienta después de oírlo (`isObjection`;
  preguntar el precio no es una duda), y la primera oferta cede como mucho la mitad del margen
  sobre los mínimos. «Por qué» dice la duda que abrió la oferta o por qué no ofreció. Lo que sabe de la clienta para elegirla sale de su ficha, por cualquier chat
  (`conversationCustomerOrdersIn` de `customers.ts`), nunca del teléfono.
- En una tienda de servicios Sofi agenda con otras herramientas (`sofi/services.ts`) y no tiene envío,
  stock ni carrito; qué hace, los recordatorios y la campaña de Argos están en `servicios-y-agenda.md`.
- Los pedidos de «Probar a Sofi» llevan `test`: no mueven stock, no crean un link real y no
  cuentan en Reportes ni en Argos. Ninguna pantalla dice que un mensaje se envió (no hay canal).
- «Probar como clienta» (ficha, ADR 0237) es esa misma conversación de prueba, nunca un panel
  aparte: el chat y la vitrina con el mismo carrito (el pedido de la conversación), la oferta con
  plazo y «Pagar ahora», que se simula (`payTestOrderIn`) y lo dice. Lo que la tienda le pide decir
  (que pagó, una respuesta) va como aviso de sistema (`StoreNotice`), nunca como mensaje de la
  clienta. Lo que llega con el mensaje de la clienta (`detail.desde`, `detail.carrito`) son datos.
- Sofi lee la ficha (`sofi/product-sheet.ts`): los datos del rubro, el estado con lo que dice en cada uno,
  las preguntas guardadas, los colores con su foto, el video y lo que puede ofrecer de ese
  producto. Lo que la ficha no dice no lo afirma: lo deja a la tienda. «Qué usó Sofi» sale de lo
  que leyó y está en lo que escribió (`usedIn`), no del modelo.
- Argos no decide con el modelo: Reportes y «Te toca» son cálculos fijos y los seguimientos son
  textos fijos, uno por motivo y pedido. El modelo solo lee lo que dijo la clienta (abajo, «El perfil
  de la clienta»). Solo Dueño y Administrador ven Reportes (`reports.view`).
- Un cambio en lo que Sofi lee o puede hacer (prompt, herramientas, modelo) se mide con
  `pnpm --filter @gestoria/api eval:sofi` (banco `apps/api/eval/sofi.json`), un solo juez para
  las dos versiones (`--juzgar=a.json,b.json`). Las pruebas usan un modelo controlado, nunca la red.
