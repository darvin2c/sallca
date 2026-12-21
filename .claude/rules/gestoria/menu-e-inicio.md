---
paths:
  - "gestoria/apps/app/src/lib/settings*.ts"
  - "gestoria/apps/app/src/settings.tsx"
  - "gestoria/apps/api/src/settings.ts"
  - "gestoria/apps/api/src/onboarding*.ts"
  - "gestoria/apps/api/src/setup-list.test.ts"
  - "gestoria/apps/app/src/lib/setup-checklist.ts"
  - "gestoria/apps/app/src/setup-menu.tsx"
  - "gestoria/apps/app/src/stores.tsx"
  - "gestoria/apps/app/src/chat-style.css"
  - "gestoria/apps/app/src/lib/back-to-list.ts"
  - "gestoria/apps/api/src/brand*.ts"
  - "gestoria/apps/api/src/link-rules.ts"
  - "gestoria/apps/api/src/home*.ts"
  - "gestoria/apps/app/src/home.tsx"
  - "gestoria/apps/app/src/lib/home*.ts"
  - "gestoria/apps/app/src/brand.tsx"
  - "gestoria/e2e/home.spec.ts"
  - "gestoria/apps/api/src/permissions.ts"
  - "gestoria/packages/db/drizzle/0135_store_links_and_setup.sql"
  - "gestoria/apps/app/src/lib/brand.test.ts"
  - "gestoria/apps/app/src/lib/brand.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/brand.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/index.tsx"
---

# El menú, Configuración e Inicio

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## El menú y Configuración (ADR 0225)

- gestorIA va en el verde de WhatsApp (lienzo «gestorIA en verde WhatsApp», PR #905):
  `apps/app/src/chat-style.css` sobreescribe los colores de `shared/` sin tocarlo. Cada color dice
  una sola cosa: verde, tocar; naranja, falta algo; azul, en qué va. La tienda que eligió su color
  en «Tu marca» lo conserva en botones y menú; el chat (globos, fondo, números) va en verde para
  todas. La Bandeja tiene la forma de un chat, sin el fondo con dibujos ni presentarse como WhatsApp.
- En el celular, abajo, la barra «Atajos» (`BottomNav`): las cuatro primeras entradas del menú y
  «Más», que abre el menú entero. Al entrar a algo (`isInsideScreen`) la barra se va y queda una sola
  flecha junto al título (`BackArrow`), que hace lo que haría la miga o el enlace de vuelta; si se
  vino de la lista (`lib/back-to-list.ts`), es un paso atrás y la lista queda donde estaba.
- El menú del día: Bandeja, Vender, Pedidos, Entregas y Clientes; en «Gestión», Catálogo, Promociones, Anuncios, Caja y
  Reportes; en «Tus agentes», Sofi y Argos; al pie, Ajustes. Empieza angosto, con el nombre de cada entrada debajo de su
  icono (`iconLabels`); quien lo abre lo encuentra abierto la próxima vez, menos en la Bandeja, que entra con él angosto para dejarle el ancho al chat. La Ayuda está en la cabecera, no en el menú. Va en el menú lo que se usa cada
  día o cada semana, lo que se busca por su nombre y lo que espera un sí; en Ajustes, lo que se configura una vez. Cada pantalla
  está en un solo lugar, con el nombre de su título: Sofi y Argos no van además en el índice de Ajustes, y nada de ese índice
  saca de `/settings/…` ni de su marco (`inConfig`). No se quita ni se mueve una entrada sin el sí del dueño.
- Configuración es `SectionNav` con los grupos de `apps/app/src/lib/settings.ts`, con nombres
  de tarea (Tu tienda, Vender, Conexiones, Tu equipo, Para ti, Tu cuenta gestorIA): cada apartado
  lo ve quien puede cambiarlo (su `needs` de `permissions.ts`), soporte mira lo que su permiso lee y
  quien no ve ninguno no ve la entrada. Abrir uno ajeno lo dice, sin mostrarlo; quien no ve «Lo
  que falta» (Ventas) entra directo a lo suyo. Sus nombres y rutas son los de `HELP_SCREENS` de la
  Ayuda. En Integraciones se conectan los canales. La Bandeja usa la ficha comprobada para reunir chats (ADR 0247).
- Abre en «Lo que falta» (`/settings`; Datos de la tienda en `/settings/details`): lo que
  falta para vender, cada cosa con su botón, y cada parte en una línea con su estado y un punto
  con texto si tiene algo pendiente. Todo sale de `GET /api/stores/:id/settings/summary`
  (`configOverview` de `apps/api/src/settings.ts`): lo guardado en cada apartado y los mismos
  datos de los primeros pasos (`setupFactsIn`), nunca marcas a mano. Lo que todavía no existe no
  viene ni se dibuja. Soporte lo mira sin Sofi ni el plan; a nadie le llegan llaves, costos ni
  datos de cobro. Una parte nueva suma su línea ahí y en `configLines`.
- «Lo que falta» es una sola lista (ADR 0260): los pasos, su estado y cuáles se cuentan (`sells`)
  los dice el servidor (`setupSteps` de `onboarding.ts`) y sus palabras y enlaces están solo en
  `apps/app/src/lib/setup-checklist.ts`; el menú, la Bandeja, Ajustes y «Lo que sabe» la muestran
  igual. Un paso está «Listo» solo si funciona hoy (`setup-list.test.ts`): un medio que no puede
  cobrar un pedido, un chat caído o Sofi apagada no cuentan. Lo que no frena la venta (Tu marca, el
  RUC, el pago en línea) va en «Para vender más» y nunca se cuenta. El resumen de Ajustes cuelga de
  `HOME_KEY`: lo que cambia un paso invalida esa clave.
- Un interruptor no está encendido sin su requisito: si algo depende de otra cosa, se deriva de ella
  o se elige ahí mismo, nunca se agrega otro interruptor que pueda contradecirla.
- El buscador de Configuración no es el de Ctrl+K: es el `Combobox` común sobre `SEARCH_INDEX`
  (lo que hay dentro de cada parte, con las palabras de quien vende) y los nombres que guardó la
  tienda (`namesIndex`). Una pantalla que suma algo que se busca suma su entrada, solo de lo que
  existe.
- En el teléfono Configuración no lleva la barra de `SectionNav`: la portada es el índice y cada
  parte vuelve a ella con «Configuración». `SectionNav` aún no tiene ese modo: `ConfigFrame` esconde
  su barra (anotado para moverlo a `shared/` en su propio cambio).
- El pedido de soporte para mirar la tienda y quién mira ahora salen una sola vez, en la franja
  de arriba (`StoreStrip` de `stores.tsx`, una `NoticeStrip`), para quien puede responder
  (`team.manage`), y se responden en Equipo y repartidores: nunca una tarjeta en cada
  apartado.
- «Tu marca» (`apps/api/src/brand.ts`): el color pinta la app con `brandColorCss` de
  `@shared/ui/lib/brand-color`, la cuenta común con las clínicas; no se copia aquí. El nombre del
  link es único entre tiendas (`store_link`), los reservados los bloquea `linkNameProblem`
  (`link-rules.ts`) y al cambiarlo en Tu marca se pide confirmación avisando qué direcciones viejas
  siguen redirigiendo: se guardan hasta 3 direcciones anteriores (`current = false`) y, en el
  cuarto cambio, la más antigua se libera y queda bloqueada 90 días en `store_link_cooldown`
  (disparadores `0135_store_links_and_setup.sql`, ADR 0251; tabla cerrada a `gestoria_app`). Si
  está libre se dice al escribirlo (`checkLinkName` / `checkAvailableLinkName`); de otra tienda
  nunca se revela cuál ni si el nombre está activo, redirigiendo o en bloqueo de 90 días
  (`store_link_taken`).
- Tu marca se guarda una sola vez (`saveStoreBrand`): el nombre, el color, el link, el logo y la
  portada en una transacción; si algo no se puede, no queda nada a medias. El logo se suelta, se
  elige o se pega (arrastrar nunca es la única forma), se recorta con `ImageAdjust` y sube como
  imagen con `renderAdjustedImage`: un SVG se pasa a imagen en el navegador, nunca se guarda como
  SVG (el servidor mira el contenido). La vista previa de la clienta dice que el catálogo con link
  aún no se publica.

## Inicio y los primeros pasos (ADR 0227)

- gestorIA abre en Inicio, primero en el menú, para quien atiende (`sales.handle`); soporte entra
  por el catálogo. Sus cifras salen de las mismas funciones que Reportes (`collectedSinceIn`,
  `pendingNowIn` de `sofi/reports.ts`), sobre el saldo único: Inicio no recalcula nada. Los
  montos del día son de `reports.view`; no se crea un permiso para ellos.
- «Te toca» (`apps/api/src/home.ts`) es lo principal de Inicio y va también en el encabezado de
  Pedidos («Te toca · N»): cada línea, para quien puede resolverla, con su único botón. Lo de un
  pedido va en `TaskCard` y abre su cajón (abajo, «La página del pedido y su cajón»); lo demás
  («Comparar», «Responder» lo que Sofi no supo, «Ir a Caja», «Registrar una entrada»), en su línea. Una línea que depende de una
  pantalla que no existe va en `waiting` y no se dibuja.
- Los primeros pasos (`onboarding.ts`) son «Lo que falta» (arriba): se marcan con lo que funciona hoy,
  nunca a mano; `store_setup` guarda solo lo saltado («No la uso», a Sofi) y la lista vuelve si algo
  deja de funcionar. En computadora vive en el espacio libre del menú lateral (`setup-menu.tsx`,
  comprimible a una línea `▾`/`▸` recordado por persona) y en «Tu tienda» de la Bandeja
  (`MobileSetupChecklist`); al tocar un pendiente, su apartado muestra una línea corta de ayuda
  (`?setup=`). Lo ve quien tiene `settings`. Mientras `CHATS_READY` siga en falso, no se muestra el
  paso de los chats (ADR 0251).
