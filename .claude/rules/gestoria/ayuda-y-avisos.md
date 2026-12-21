---
paths:
  - "gestoria/apps/api/src/help*.ts"
  - "gestoria/apps/api/src/notices*.ts"
  - "gestoria/apps/api/src/firebase.ts"
  - "gestoria/apps/app/src/help.tsx"
  - "gestoria/apps/app/src/notices.tsx"
  - "gestoria/apps/app/src/lib/help*.ts"
  - "gestoria/apps/app/src/lib/notices.ts"
  - "gestoria/e2e/phone-notices.spec.ts"
  - "gestoria/apps/api/src/permissions.ts"
  - "gestoria/apps/app/src/home.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/notifications.tsx"
---

# La Ayuda y los avisos al celular

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## La Ayuda (ADR 0227)

- Es la misma de las clínicas: el botón «Ayuda» de la cabecera abre el panel común (`HelpButton`
  de `@shared/ui-patterns`, en `apps/app/src/help.tsx`) con Ariadna; en el teléfono, o si la
  fila no cabe, va en el menú ⋯. No hay página `/ayuda`, ni «Ayuda» en el menú, ni otro botón para
  escribir a soporte. Abierta en una ventana ancha va en la columna lateral (`SideDockProvider` del
  armazón) y le quita ancho a la página: una tabla mira su propio ancho (`@container`, como
  Pedidos), no el de la ventana, y pasa a tarjetas si no cabe.
- La guía es `apps/api/src/help.ts`, la única fuente: una pregunta por tarea, solo de lo que
  gestorIA hace hoy, y cada pantalla de `HELP_SCREENS` con su `purpose` y sus `terms` para
  Ariadna. Un cambio de pantalla, botón o permiso cambia su respuesta en el mismo cambio, y una
  pantalla nueva suma su pregunta. Quién puede sale de `needs` con `permissions.ts`, nunca del texto;
  lo que va entre «» existe en la pantalla (lo prueban `apps/api/src/help.test.ts`, si cambia la
  guía, y `apps/app/src/lib/help-guide.test.ts`, si cambia la pantalla).
- El servidor responde al panel en `/api/stores/:id/help` (`screen`, `ask`, `ask/:id/feedback`,
  `ask/:id/none`, `requests` y `casos`). Cada pregunta lleva la guía entera, firmada, a Ariadna en
  la administración (`CONTRACT_PATHS.help`, `askAriadna`), sin nada de la tienda ni de la persona;
  vuelve en ids de la guía y aquí se hace texto para el rol (`helpReplyOf`): la pantalla solo si
  el rol la abre y, si no puede hacerlo, a quién pedírselo. Sin el acuerdo o si la administración
  no responde, solo se responde una pregunta que es exactamente de la guía; lo demás, «Ahora no
  puedo buscar bien en la guía.». Lo que dice la persona de una respuesta va a
  `CONTRACT_PATHS.helpFeedback`; si no llega, se dice (502/503).
- Escribir a soporte desde la Ayuda es de todo el equipo (`help.request`; soporte no), con la
  pantalla y el rol: sale por `soporte.pedido` a la Bandeja de la administración. «Tus casos con
  soporte», dentro del panel, muestra a cada persona solo lo suyo y sus respuestas (`helpCases`,
  ADR 0221); «Plan y pagos» del Dueño, las de toda la tienda, y lo del cobro sigue siendo solo de
  `plan`. La administración no dice qué respuestas se leyeron: el botón no lleva número.

## Los avisos al celular (ADR 0229)

- gestorIA se instala desde el navegador (`public/manifest.webmanifest`, íconos en `public/pwa/`)
  y avisa por push web con la app cerrada. Lo del navegador es lo común (`device-push` de
  `@shared/ui-patterns`); el service worker (`public/sw.js`) no tiene `fetch`: no guarda datos.
- El celular es de la persona (`push_device`): se activa una vez y le llega lo de todas sus
  tiendas. Lo que elige es por tienda y vale en todos sus celulares (`push_choice`).
- Qué le llega a cada rol sale de `permissions.ts` (`PUSH_KIND_INFO` de `apps/api/src/notices.ts`),
  mirado al enviar. Un tipo nuevo suma su fuente y su permiso ahí, y su respuesta en la Ayuda.
- No es otra bandeja: avisa lo nuevo de los pedidos (`order_event`, cursor por persona y tienda) y
  de los chats que esperan, y abre la pantalla que lo resuelve. Se anota antes de enviar y nunca
  se reintenta. Lo de la misma persona y lo de «Probar a Sofi» no avisan. Lo que Sofi no supo
  es su tipo (`preguntas`, con `questions_seen` como cursor), para quien atiende.
- La tarjeta para instalar y activar (`InstallCard`) va en la pantalla de entrada de la tienda:
  Inicio (`home.tsx`). En Avisos al celular, cada persona elige los suyos; soporte no.
