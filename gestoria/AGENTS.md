# gestorIA

La app del Grupo Sallca para quien vende productos con envío por WhatsApp, Instagram y Messenger
(lienzo B). Es otro sistema: 100 % aparte de las clínicas (ADR 0203). Comparte solo la cuenta
única (ADR 0201) y, más adelante, la administración.

## Objetivo

Un sistema lo más simple posible, con todo el proceso lo más automático posible. La facilidad va
siempre primero: antes que cualquier función, opción o botón.

- Si quien usa la tienda no entiende para qué sirve algo, sobra o está mal explicado. Ante la
  duda, se quita.
- Lo que el sistema puede hacer solo, lo hace solo; la persona interviene solo donde hace falta
  su decisión.
- La Bandeja es el inicio y el centro: desde ella se ve lo pendiente de cada cliente y se hace
  todo.

## Límites

- Nunca importa paquetes de las clínicas (`clinics/`) ni de la administración (`admin/`),
  ni ellas a gestorIA: lo prueba `apps/api/src/gestoria-boundaries.test.ts`. Usa lo de uso general
  (`shared/packages/`) como biblioteca. Si algo de las clínicas le sirve, se mueve a `shared/` en
  su propio cambio.
- Nunca lee la base de las clínicas. La persona llega con el token firmado de la cuenta
  (`apps/api/src/account.ts`, `aud` gestoria); lo que gestorIA guarda de ella es su copia
  (`account_copy`), que nadie edita: se pone al día con cada token, con los avisos firmados de la
  cuenta (`/webhooks/account`) y con la revisión diaria.
- Las rutas de la API van en inglés y en kebab-case, como en las clínicas (`/api/stores/:id/orders`,
  `/webhooks/whatsapp`); lo que ve la gente, en español. El glosario está en el PR que las pasó al
  inglés. Una dirección que tiene otro servicio (un aviso, una vuelta) no se cambia sin dejar la
  de antes contestando hasta que ese servicio tenga la nueva.
- Las páginas van en inglés con /s/$tienda, como en las clínicas (`/s/$id/orders`,
  `/s/$id/settings/team`, `/account`, `/invitation/$id`). Las direcciones de antes, en español,
  llevan a las de ahora desde una sola tabla (`apps/app/src/lib/legacy-paths.ts`): hay enlaces que ya
  salieron con ellas. Los parámetros tras `?` también van en inglés, la clave y el valor
  (`?order=…`, `?filter=to_deliver`, `?view=planned`): los valores que en la API o la base siguen
  en español se traducen solo en el borde de la dirección, con la misma tabla en la web
  (`lib/url-params.ts`) y en la API (`url-params.ts`). La misma `legacy-paths.ts` pasa las claves y los
  valores de antes a los de ahora, y la API lee también la clave de antes.
- La app (`apps/app`) es TanStack Start como las clínicas, en modo SPA (ADR 0258): cada página en
  su archivo de `src/routes/` (`__root.tsx` con lo de toda la app y el aviso de versión nueva;
  `_signed-in.tsx`, lo que pide sesión), y `src/router.tsx` con la espera y los errores. Las
  pantallas viven fuera de `routes/`; la ruta solo las pone en su dirección. Se publica como solo
  archivos (`dist/client`, con la página de arranque escrita al armar): ningún código de la app
  corre en un servidor.
- Todo el código interno va en inglés: las apps (`apps/app` es la plataforma, `apps/web` la web de
  marketing), las carpetas, los archivos, los nombres, las claves y los valores. En español solo lo
  que ve la gente, los comentarios, los errores, los commits y las direcciones públicas de la web
  de marketing (los archivos de `apps/web/src/pages`, por el SEO). Lo que todavía está en español
  (las claves del JSON entre la API y la app, los valores guardados en la base, los permisos, los
  eventos de la historia y las herramientas de Sofi) se pasa en su propio cambio; uno nuevo nace
  en inglés.
- Su base es `gestoria` (`packages/db`), con sus migraciones y sus reglas por tienda (RLS). Toda
  tabla nueva nace cerrada a `gestoria_app`: su migración de reglas concede solo lo que la
  aplicación usa. Lo que hace el sistema por su cuenta (avisos, revisión, la copia) usa el dueño.
- Sus variables llevan `GESTORIA_` (nunca `DATABASE_URL` a secas): así no toma la base ni la cuenta
  de las clínicas por error.

## La cuenta de la persona

- Mi perfil y Soporte de la cuenta son las pantallas comunes de `@shared/ui-patterns`
  (`AccountProfilePage`, `AccountSupportPage`; ADR 0218), en `/account` y `/account/support`, con la
  API de la cuenta en su dominio (`ACCOUNT_API`). No se rehacen aquí: lo propio de gestorIA entra
  por sus ranuras. Cerrar la cuenta no se ofrece mientras sea el único Dueño de una tienda
  (`onlyOwner` de `/api/me`).

## Tiendas y permisos

- Una persona puede tener o atender varias tiendas y elige al entrar en «Elige tu tienda»
  (`apps/app/src/stores.tsx`, con la misma cabecera de cuenta que odentIA y acceso a la
  administración solo para personal interno vía `/api/account/admin-access`, ADR 0251). Quien no
  es Dueño puede salir de una tienda (`POST /api/stores/:id/leave`) y cualquier invitado puede
  rechazar una invitación (`POST /api/invitations/:id/reject`).
- Crear una tienda («Crea tu tienda», `/s/new`, `apps/app/src/create-store.tsx`) toma 3 pasos:
  nombre, dirección web (`<nombre>.gestoria24.com`, comprobada antes de crear con
  `GET /api/stores/link-check` bajo límite por cuenta e IP y sin revelar nada de otra tienda) y
  país con moneda en palabras (ISO 4217; Perú y soles por defecto, editable solo sin ventas). La
  tienda y su dirección nacen en la misma transacción (`POST /api/stores`). Si la cuenta no trae
  nombre (p. ej. entró con Google), pide nombre y apellidos en el paso 1. Lo escrito se guarda como
  borrador por cuenta en el navegador.
- Roles: Dueño, con todo y el plan; Administrador, todo menos el plan; Ventas atiende,
  confirma pagos y entrega, sin tocar la configuración ni el equipo. La matriz única es
  `apps/api/src/permissions.ts`; el servidor la aplica en cada pedido. Solo un Dueño da, quita o toca
  el rol de Dueño, y una tienda nunca se queda sin Dueño. El repartidor no es del equipo: entra a
  su app con el lugar «Reparto» (abajo, «gestorIA Reparto»).
- La tienda de cada pedido sale del equipo de la persona, nunca del navegador (`inStore`).
- Una invitación se acepta solo entrando con la cuenta del correo invitado; el enlace no basta.
  No cambia lo que dice: se anula y se hace otra («Corregir» lo hace en un paso, con `replaces`;
  «Anular» se confirma). Cada cambio del equipo queda en `store_event`
  con quién lo hizo.
- Equipo y repartidores (`apps/app/src/team.tsx`; ADR 0235): la invitación lleva nombre y celular
  (E.164) y sale por el WhatsApp del celular de quien invita. Lo envía la persona: se anota solo que
  se abrió (`shared_at`) y se dice «enviada por ti», nunca que llegó.
- El repartidor de fuera lleva su celular y lo que la tienda le paga por entrega
  (`apps/api/src/team-couriers.ts`, `team.manage`): es un dato de la tienda, gestorIA no
  le paga ni lo suma a ninguna cifra, y Ventas y soporte no lo ven. «Sacar» deja «sin repartidor»
  lo que no salió (`unassignCourierIn`), con su línea en cada pedido. A su app se le agrega en
  persona, con «Mi QR» (abajo, «gestorIA Reparto»).

## Las piezas comunes

- gestorIA no repite lo de `@shared/ui-patterns`: todo formulario es `useAppForm` con sus campos
  (`field.TextField`, `field.SelectField`, `field.Control`, `RadioChips`) dentro de `FormDrawer` o
  `FormPanel`, en la columna lateral del armazón (`SideDockProvider`/`SideDockSlot` en `Shell`), con
  el aviso de borrador común (`useDraftSaved`, `UnsavedDialog`); detalles con `DetailDrawer`; estados
  con `EmptyState`, `ErrorState`, `LoadingState`; fechas con los controles de `dates/`. Lo único
  propio es lo que lo común no tiene (`fields.tsx`: el monto con la moneda de la tienda). Una pieza
  que falta se suma a `shared/` en su propio cambio, no se copia aquí. Lo vigila
  `apps/app/src/lib/no-duplicates.test.ts`: falla si vuelve un `Sheet` propio de formulario o una de
  las piezas que se quitaron (`FormSheet`, `useDirty`, `SELECT_CLASSES`, `FormAlert`, `ErrorBlock`…).

## Compatibilidad del navegador

- Antes de usar una capacidad opcional, comprueba que esté disponible y maneja el fallo al usarla. Si no hay respaldo, muestra el aviso en la tarea afectada y conserva la lista, el borrador o la foto para que la persona pueda seguir.
- La app se arma para Chrome 111, Safari 16.4 y Firefox 114. Una API que llegó después (también si
  la usa `shared/` o una biblioteca) se pone en `apps/app/src/lib/compat.ts`, solo si falta (la
  importa primero la entrada del navegador, `src/client.tsx`); ahí
  está también el almacenamiento en memoria para cuando el navegador lo bloquea.
- El video (`lib/media.ts`) se vuelve a codificar con WebCodecs; donde no se puede, el H.264 Main o
  Baseline sin cuadros B se copia sin codificar. El sonido AAC se copia siempre; si no hay cómo
  prepararlo, se sube y se dice que quedó sin sonido.
- Sofi en 3D y su moto piden WebGL 2 con aceleración; sin ella queda la Sofi de CSS y el
  seguimiento sin moto.

## Trabajo

- La mesa y la QA llevan en gestorIA al novato y a la voz del riesgo mayor, con comercial como la
  experta del negocio y nunca la clínica (`.claude/skills/odentia-qa/references/mesa.md`,
  «Quién entra»).
  Su recorrido base: subir un producto con tallas y stock, venderlo en «Probar a Sofi», anotar un
  pedido, cobrarlo con captura y entregarlo.
- La tienda de ejemplo es Calzados Rosa (`apps/api/src/seed.ts`, `seed:dev`), con Tortas Carmen
  para los primeros pasos de una tienda que empieza: cada entrega le suma lo suyo. Nunca se importa
  en pruebas ni corre en producción.
- Las demos de producción las pide la administración por el acuerdo (`demo.build`, `demo.delete`;
  ADR 0254) y las arma `apps/api/src/demo-store/`: una receta por tipo de tienda (zapatería, ropa,
  belleza) y un solo armado, con las operaciones de siempre; el salón, que vende servicios, tiene el
  suyo (`salon.ts`). Un tipo nuevo de productos es una receta nueva; sus
  fotos van en `seed-photos/` con su licencia en `CREDITS.txt`. Solo se borra una tienda con su
  `demo_kind` y su armado; nada de una demo sale a una persona real (teléfonos de ficción, sin
  canales ni pasarela).
- Local: `gestoria/infra/dev/.env` (desde `.env.example`), `pnpm --filter @gestoria/db migrate`,
  `pnpm --filter @gestoria/api local` y `pnpm --filter @gestoria/app local` (la web pública:
  `pnpm --filter @gestoria/web local`; la app del repartidor se arma como dice su README). La
  entrada necesita la API de las clínicas con `GESTORIA_DOMAIN`. No corren con el `pnpm dev` de la
  raíz.
- Pruebas: `pnpm --filter @gestoria/db test` y `pnpm --filter @gestoria/api test` (PostgreSQL con
  testcontainers, imagen `postgres:18.6-bookworm`).

## Reglas por tema

Lo que vale solo para un tema está en `.claude/rules/gestoria/`. Claude Code carga cada archivo solo al abrir un archivo de su tema; otra herramienta lo lee antes de tocar ese tema. Una regla nueva va en el archivo de su tema, en el lugar de la que reemplaza; si no tiene tema, aquí.

| Tema | Cuándo se lee |
|---|---|
| `.claude/rules/gestoria/reparto.md`: gestorIA Reparto | Al tocar la app del repartidor (Android), su cola, su ubicación, el emparejamiento o la entrega de un pedido |
| `.claude/rules/gestoria/datos-de-la-tienda.md`: Datos de la tienda y su configuración | Al tocar los datos de la tienda, sus reglas, medios de pago de la tienda, impuestos o la carga por hoja de cálculo |
| `.claude/rules/gestoria/archivos-y-fotos.md`: Archivos, buckets y fotos | Al tocar la subida de archivos, los buckets de almacenamiento, el video, las fotos del producto o la IA de fotos |
| `.claude/rules/gestoria/ficha-del-producto.md`: La ficha del producto | Al tocar la ficha o el borrador de un producto, sus variantes, precio, preguntas o su vista en la vitrina |
| `.claude/rules/gestoria/menu-e-inicio.md`: El menú, Configuración e Inicio | Al tocar el menú, la pantalla de Configuración, el Inicio, los primeros pasos o los enlaces de la tienda |
| `.claude/rules/gestoria/entregas-por-distrito.md`: Entregas por distrito y el mapa | Al tocar las zonas de entrega, los distritos, el costo de envío, los datos geográficos o el mapa |
| `.claude/rules/gestoria/pedidos.md`: Los pedidos y vender en la tienda | Al tocar la lista de pedidos, su página y cajón, anotar una venta en caja o los pasos de cobro de un pedido |
| `.claude/rules/gestoria/pasos-del-pedido.md`: Los pasos del pedido por dentro | Al tocar los pasos de un pedido, sus estados, la reserva de stock o las automatizaciones del pedido |
| `.claude/rules/gestoria/despachos.md`: Despachos y Caja | Al tocar los despachos (tablero, semana, mapa, táctil), la disponibilidad de repartidores o la Caja |
| `.claude/rules/gestoria/cambios-y-devoluciones.md`: Cambios y devoluciones | Al tocar cambios, devoluciones, la política de devoluciones, el crédito de la tienda o la garantía |
| `.claude/rules/gestoria/pago-contra-entrega.md`: El pago contra entrega | Al tocar el cobro en la puerta, el efectivo contra entrega o lo que el repartidor cobra |
| `.claude/rules/gestoria/pagos.md`: Reglas de dinero de los pagos | Al tocar pasarelas de pago, medios de pago, pagos en partes, facturas o cualquier regla de dinero |
| `.claude/rules/gestoria/clientas.md`: Las clientas y su perfil | Al tocar la lista de clientas, sus grupos, su perfil o sus métricas |
| `.claude/rules/gestoria/servicios-y-agenda.md`: Servicios y agenda | Al tocar los servicios, la agenda, las citas, sus recordatorios o lo que Sofi y Argos hacen en una tienda de servicios |
| `.claude/rules/gestoria/sofi-y-argos.md`: Sofi y Argos | Al tocar a Sofi (la vendedora por IA), sus herramientas, su memoria, su modelo o sus pruebas de calidad |
| `.claude/rules/gestoria/argos-marketing.md`: Argos hace el marketing solo | Al tocar las campañas, anuncios de Meta, promociones o el balance de Argos |
| `.claude/rules/gestoria/whatsapp.md`: WhatsApp conectado | Al tocar la conexión de WhatsApp, sus avisos, la conversación del canal o la Bandeja |
| `.claude/rules/gestoria/acuerdo-con-la-administracion.md`: El acuerdo con la administración | Al tocar el acuerdo con la administración, soporte, planes o las demos de producción |
| `.claude/rules/gestoria/ayuda-y-avisos.md`: La Ayuda y los avisos al celular | Al tocar la Ayuda dentro de la app o los avisos que llegan al celular del equipo |
| `.claude/rules/gestoria/vitrina.md`: La vitrina: chat y compra con Sofi | Al tocar la vitrina pública, su chat privado, la compra compartida con WhatsApp o la conversación con Sofi desde la vitrina |
| `.claude/rules/gestoria/web-publica.md`: La web pública de gestorIA | Al tocar la web de marketing de gestorIA (apps/web), su marca, escenas o scripts |
