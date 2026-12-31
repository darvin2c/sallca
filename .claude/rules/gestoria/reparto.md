---
paths:
  - "gestoria/apps/reparto-android/**"
  - "gestoria/apps/api/src/courier*.ts"
  - "gestoria/apps/api/src/android-*.ts"
  - "gestoria/apps/api/src/delivery-status.ts"
  - "gestoria/apps/api/src/team-couriers*.ts"
  - "gestoria/apps/app/src/courier-pairing.tsx"
  - "gestoria/apps/app/src/couriers-live.tsx"
  - "gestoria/apps/app/src/map/courier-*"
  - "gestoria/apps/app/src/lib/pairing-code*.ts"
  - "gestoria/apps/web/src/scripts/delivery-tracking.ts"
  - "gestoria/apps/web/src/scripts/courier-scooter.ts"
  - "gestoria/e2e/courier.spec.ts"
  - "gestoria/packages/db/src/reparto.test.ts"
  - "clinics/packages/auth/src/courier-mail.ts"
  - "gestoria/apps/api/src/app.ts"
  - "gestoria/apps/api/src/permissions.ts"
  - "gestoria/packages/db/drizzle/0111_reglas_gestoria_reparto.sql"
  - "gestoria/packages/db/drizzle/0122_courier_pairing.sql"
  - "gestoria/packages/db/drizzle/0113_reglas_recoger_y_no_entregado.sql"
  - "gestoria/packages/db/drizzle/0115_reglas_mi_plata_hoy.sql"
  - "gestoria/apps/api/src/app.test.ts"
---

# gestorIA Reparto

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## gestorIA Reparto (ADR 0247, 0249 y 0263)

- Es la app del repartidor y es nativa de Android: `apps/reparto-android`
  (Flutter; lo del sistema, en Kotlin por el canal `phone.dart`), sin WebView ni pantallas web. Una
  sola app para todas sus tiendas. Usa la misma API (`/api/courier/*`). No puede importar los tipos
  de `courier-view.ts` (y un campo que ya leen los teléfonos instalados no cambia de sentido: se suma
  otro, como `place` junto a `address`): al cambiarlos se rehace el ejemplo común (`courier-contract.test.ts` dice
  cómo) y se ajusta `models.dart`. Corre fuera de pnpm: `flutter analyze` y `flutter test`.
- La descarga es `gestoria24.com/android` (`apps/web`), pública y sin cuenta: ofrece el archivo solo
  si el servidor encuentra en el bucket el manifiesto y su APK (`android-release.ts`). El CI no
  publica ningún APK.
- La clienta sigue su entrega en `gestoria24.com/delivery#<clave>` (`trackingURL` de
  `delivery-status.ts`, en el aviso de «Salí» con repartidor propio): logo y color de la tienda,
  primer nombre de quien reparte y si está a menos de 1 km, sin mapa y sin el punto. La pieza es
  `apps/web/src/scripts/delivery-tracking.ts` (con `lib/courier.ts` y sus estilos): el link del
  pedido la monta, no la repite. Esa página va con `noindex`, fuera del mapa del sitio y sin dar
  su dirección a otros.
- Mientras va en camino, esa página muestra a Sofi en su moto (`gestoria/apps/web/src/scripts/courier-scooter.ts`, ADR
  0252) con el color de la tienda (`lib/sofi-palette.ts`; sin color, el verde de `@gestoria/sofi`). Es un adorno:
  three.js se carga solo entonces y, sin WebGL o si falla, no se muestra y el seguimiento sigue
  igual. Quieta con «reducir movimiento», no dibuja sin verse y suelta el contexto al quitarse.
- Los correos de la cuenta que pide la app abren la app (ADR 0252): con `x-courier-app: 1`, solo la
  cuenta de gestorIA manda `gestoria24.com/courier/email#verify=…` o `#password=…`
  (`clinics/packages/auth/src/courier-mail.ts`); el cambio de correo y los demás no cambian. Esa página no
  llama a ningún servidor ni carga nada de otro sitio (así no gasta ni filtra el enlace), va con
  `noindex` y fuera del mapa, y `public/.well-known/assetlinks.json` lleva la huella de la llave que
  firma el APK: con otra llave se suma antes de publicar.
- Todo cambio de la app es un APK nuevo con «Actualizar» (ADR 0263). `/api/courier/updates`
  (`android-updates.ts`) solo contesta a los celulares que siguen en la versión 2; no se publica
  nada nuevo ahí. La versión 3 lee la sesión, lo cifrado y la cola donde los dejó la 2
  (`SafeStore.kt`, `vault.dart`, `queue.dart`): cambiar un lugar o un formato pide migrarlo.
- `/api/courier/app-version` y `/api/courier/delivery-status` no piden cuenta y responden a
  cualquier origen, sin cookies (`PUBLIC_PATHS` de `app.ts`); una ruta nueva no entra ahí sola.
- El lugar «Reparto» (`courier` en `permissions.ts`) no es un rol del equipo: es quien es repartidor
  de la tienda con su cuenta (`store_courier.user_id`: el de fuera enlazado con su QR,
  `linked_at`, o una persona del equipo). El servidor entra a una tienda por vez en su modo
  (`asCourier`: `app.store_id` y `app.courier_id`) y la base le deja ver solo los pedidos asignados
  a él de hoy y mañana (y lo que sigue en la calle), lo que cuelga de ellos, y nada más de la
  tienda (`0111_reglas_gestoria_reparto.sql`). Toda tabla nueva con reglas suma su regla restrictiva
  del modo repartidor (lo prueba `packages/db/src/reparto.test.ts`). Ninguna tienda ve para qué
  otras reparte.
- Sus avisos al celular son los de la tienda (ADR 0229) con su app propia (`push_device.app`): qué
  avisar lo anota la base (`push_notice`, disparadores; cerrada a `gestoria_app`) y
  `courier-notices.ts` lo envía una vez por vuelta, agrupado y sin tocar la asignación si falla.
- Lo que marca es la operación de siempre de `orders.ts` con su transacción (`courierRun`, un
  `StoreRun`): «Salí» (`markShipped`), «Cobrar y entregar» o «Entregado» (`markDelivered`, que no
  entrega sin pago confirmado), el Yape o Plin a la tienda en la puerta (`addReceipt`, por
  confirmar: va primero en «Te toca» como «Kevin está en la puerta…», `atDoor`) y la agencia (el
  N.º de envío con `markShipped` o `setShipping`, y la foto del comprobante en el bucket,
  `order_photo`). La app no repite reglas: recibe del servidor el paso, lo que falta cobrar y las
  formas de cobro de la puerta (`courier-view.ts`).
- La interfaz es limpia y con un poco de WhatsApp: una sola cosa en negrita por bloque, verde solo
  para la acción principal (letra blanca, nunca negra), sin recuadro dentro de recuadro, toques de
  44 o más (54 la acción principal), texto desde 14, Geist (la cursiva solo al entrar y en la bienvenida) y noche según el
  celular; tres pestañas: Hoy, Mi plata y Yo. «Hoy» va por tienda, nunca mezclada por hora (eso
  necesita servidor); la parada de ahora va arriba y tocar otra la cambia, sin marcar nada. Las
  cuentas de la pantalla son puras, en `day.dart`; los colores y tamaños, en `ui/theme.dart`.
- Cada acción en su pantalla completa: arriba la clienta, compacta, con «Llamar» y «Mapa» y la
  salida («No se entregó»; en un recojo, «No se pudo recoger»), en el medio lo que cobra y entrega,
  abajo lo que falta y el botón que confirma, apagado hasta que está todo. En la puerta, primero el
  código del link (si el pedido tiene uno vigente), luego efectivo (montos rápidos con billetes de
  la moneda y el vuelto sobre el botón), POS con la foto del voucher y Yape o Plin a la tienda. Al
  salir, marcar paquetes es opcional: «Salí» nunca se apaga por eso. De una captura no confirmada
  la API no da el motivo: la app solo dice que no se confirmó.
- El enlace del correo lo lee la app (`mail_link.dart`, de `#` o de `?`) y lo canjea solo en su
  cuenta configurada. Nunca cambia de cuenta en silencio: con una sesión abierta pregunta, y si la
  app no pidió ese correo (lo guarda sin el token) dice qué cuenta quedó antes de seguir.
- Poca señal: lo marcado y sus fotos se guardan en el celular (`queue.dart`) y se envían en
  orden a los 5 segundos (lo que dura «Deshacer») o al volver la señal, cada uno con su clave
  (`courier_action`): reenviarlo no lo repite. Lo que el servidor rechaza se dice y no se reintenta;
  si el servidor no puede, espera solo lo de ese pedido y a los 5 intentos lo dice.
- Abre al instante (ADR 0253): quién entró, la lista del día y «Mi plata» quedan cifrados en el celular
  (`vault.dart`), atados a su cuenta, y se borran al cerrar sesión, al cambiar de cuenta y de día.
  Antes de pedir un permiso se comprueba la sesión (`requireCheck`), la ubicación usa solo la lista
  del servidor y toda consulta tiene límite de espera. La versión es mayor.menor.fix
  (`pubspec.yaml`) y se sube en cada APK publicado.
- Se le agrega en persona (Equipo y repartidores, `team.manage`; `courier-pairing.ts`): muestra
  «Mi QR» y la tienda lo escanea o escribe su código, ve su nombre y su foto y toca «Agregar», sin
  un segundo paso de él. El código vence en 5 minutos, sirve una vez, no lleva datos de nadie, se
  guarda solo su huella y los intentos tienen tope. Un disparador no deja enlazar una cuenta de
  fuera de otra forma (`0122_courier_pairing.sql`). No hay invitaciones por correo, link ni
  WhatsApp. Él puede dejar una tienda: lo que no salió queda sin repartidor.
- Su perfil (`courier_profile`): foto (en el bucket), nombre y moto con placa, una vez para todas
  sus tiendas; la tienda lo ve en Equipo y repartidores.
- «Recoger» (`receiveCaseIn` de `return-cases.ts`, la misma de «Ya llegó»): el recojo de un cambio o una
  devolución es una parada más, con lo que recoge (foto y talla), lo que deja si es un cambio, la
  foto de cómo está y cómo está; la tienda lo revisa después. «No se entregó» (`markMissed`, con los
  motivos de Despachos): «No estaba» vuelve a salir mañana, «No quiso» y «No pagó» vuelven a la
  tienda con él (en un recojo los motivos se dicen con sus palabras, `missedChoices`), lo anotado hoy
  sigue en «Listo» aunque salga mañana, y la pantalla dice el cargo del viaje que pone la regla de Cobros. Las reglas de la
  base para las dos son `0113_reglas_recoger_y_no_entregado.sql`.
- El vuelto (`doorCentsOf` y `changeOf`, la misma cuenta del pedido): la pantalla de cobro dice cuánto
  cobrar y parte de con cuánto dijo la clienta que paga; «Salí» avisa el sencillo que conviene llevar
  (`sencilloCents`). Por agencia no se cobra al recibir. «Recoger» le cuenta a la clienta que ya
  recogimos con `courier_case_original` (`0112`), que da solo seis datos del pedido original.
- «Mi plata hoy» (`GET /api/courier/money`, `courierPlataIn`): su efectivo cobrado hoy pedido por
  pedido, lo que le falta entregar (el mismo efectivo de Caja, `CASH`) y lo que la tienda le recibió
  (`cash_handover`). Reparto solo lo muestra; recibir sigue siendo de Caja. Sus reglas de lectura son
  `0115_reglas_mi_plata_hoy.sql`.
- Todavía no: los avisos al celular (del repartidor y «Kevin se unió» a la tienda).

## Ubicación de Reparto
La app entra con correo y contraseña, comparte la ubicación y guarda su cola en el celular.
Cada tienda puede leer únicamente el último punto tomado mientras el repartidor llevaba pedidos suyos. El enlace de la clienta devuelve el primer nombre y la cercanía. El token de viaje autoriza exclusivamente el envío del punto.
