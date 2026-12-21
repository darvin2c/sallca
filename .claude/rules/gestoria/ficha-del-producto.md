---
paths:
  - "gestoria/apps/api/src/product-sheet*.ts"
  - "gestoria/apps/api/src/pricing*.ts"
  - "gestoria/apps/api/src/questions.ts"
  - "gestoria/apps/api/src/catalog*.ts"
  - "gestoria/apps/app/src/product/**"
  - "gestoria/apps/app/src/lib/product*.ts"
  - "gestoria/apps/app/src/lib/new-product*.ts"
  - "gestoria/apps/app/src/catalog.tsx"
  - "gestoria/apps/app/src/inventory*.tsx"
  - "gestoria/apps/app/src/storefront/**"
  - "gestoria/apps/storefront/src/lib/events.ts"
  - "gestoria/e2e/product-sheet.spec.ts"
  - "gestoria/e2e/screenshots-product.spec.ts"
  - "gestoria/apps/api/src/industries.ts"
  - "gestoria/apps/app/src/lib/price-alert.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/catalog/$productId.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/catalog/index.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/catalog/inventory.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/catalog/new.tsx"
---

# La ficha del producto

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## La ficha del producto

- Las plantillas de los rubros son fijas en `apps/api/src/industries.ts`; la tienda guarda solo lo que
  ajusta (`store_template_field`). Los datos del rubro se validan contra esa plantilla, con «No
  aplica». Lo que falta nunca frena una venta: es el nivel de `readinessOf`, calculado en la API.
- Qué colores hay y su orden son los valores de la opción del color (`product.color_option`);
  `product_color` guarda solo su hex y la foto que manda Sofi. No hay dos listas de colores.
- «Tallas y stock» (`product-sheet.ts`, `saveGrid`) guarda todo de una vez: cambiar un nombre no rehace
  la variante y el stock entra al kardex como ajuste «Cambio manual» (bajar o quitar con stock
  pide motivo). Todo lo demás entra por el formulario único de movimiento
  (`POST /products/:productId/movements`: compra, ajuste o conteo, corregir costo).
- El estado lo pone la tienda (encargo, cupo, preventa, liquidación, ya no se vende); disponible
  y agotado salen del stock (`saleStateOf`). Por encargo, cupo o preventa se anota sin stock; lo
  que ya no se vende no entra a un pedido nuevo. El cupo por día todavía no se cuenta.
- El precio de revendedora, el combo, las promociones de un color o una talla y la liquidación
  son opciones de `autoUnit`/`floorOf` en `pricing.ts`; lo que Sofi puede ofrecer de cada producto
  solo la frena a ella (`byAgent`). El simulador es `lowestQuote`: nunca otra cuenta.
- Lo que Sofi no supo (`questions.ts`, ADR 0237): Sofi solo anota la pregunta (`record_question`);
  va a «Te toca» (iguales del mismo producto, una línea) y al celular, salvo las de la prueba, que
  quedan solo en la ficha. Ventas responde (una vez para todas, `answerQuestions`) y propone
  guardarla; quien tiene `configuracion` la guarda. «Que Sofi se lo diga» le escribe a cada clienta
  por su tubería (`tellAnswer`), sin prometer una hora. Cada cambio de la ficha va al historial
  (`product_event`), campo por campo, con la forma de `productPatch`.
- La página del producto en la vitrina (`storefront.ts`, `apps/app/src/storefront/`) es una pieza: la
  vista previa de la ficha y «Probar como clienta» la usan y la usará el catálogo por link. Da
  solo lo vendible (ni costo, ni mínimo, ni lo que Sofi puede ofrecer, ni códigos, ni el stock
  exacto: «quedan pocas» hasta 3); la ruta pública, solo si `web_visible`.
- La web de cada tienda es `apps/storefront` (Astro y React, armada en el servidor): la portada con el
  catálogo (`GET /storefront/:link`, `publicCatalog`) y la página del producto, con las piezas de
  `apps/app/src/storefront/` (sus `exports`), nunca una copia. El catálogo usa las cuentas del pedido
  (`variantPrices`, `autoUnitCents`), filtra cada consulta por la tienda del link y dice solo lo
  vendible; con el nombre de antes responde y la web lleva al de ahora. Grupos, categorías y tallas
  salen de los datos; lo que no tiene productos no se ofrece. Agregar, chat y carrito se piden con
  los `CustomEvent` de `src/lib/events.ts`: sin nadie que los atienda (`preventDefault`) se dice, y
  nunca se da por agregado.
- La pantalla de la ficha (`apps/app/src/product/`) es una página completa que se guarda sola: un
  borrador (`FichaStore` de `product/draft.ts`) con deshacer y rehacer, que envía solo lo que
  cambió y dice siempre cómo está («Guardando…», «Guardado», lo rechazado en su campo). Cada
  celda de la cuadrícula va con el stock que vio la pantalla (`seenStock`): el servidor guarda la
  diferencia sobre el stock de ahora (`saveGrid`), nunca un total que pise una venta, y dice lo
  que se vendió mientras tanto (`meanwhile`); si baja el stock, espera el motivo sin frenar lo
  demás. El margen se dibuja con el costo
  que da el servidor solo con `costs.view`; lo que cobraría Sofi es siempre `POST /simular`. Las
  propuestas de la IA entran con `AiSuggestion`, nunca dibujadas a mano.
  Los campos de la ficha son `useAppForm` unido al almacén por un adaptador (`product/sheet-form.tsx`):
  `ProductSheetStore` sigue siendo la fuente de verdad y quien guarda (cuadrícula primero, `PATCH` con
  `version`, 409 `STALE`, deshacer, fusión por campo); el formulario solo pinta. Lo que cambia el
  borrador (deshacer, IA, otra pestaña) pasa a los valores del formulario sin escuchas; quien escribe
  en un campo usa `SheetField` y `set(valor, rótulo, { group })`, y la escucha lo entrega a
  `store.change` con el mismo rótulo y grupo de deshacer. Lo que el servidor rechaza (`errors` del
  almacén) sale en su campo con `addSubmitErrors`. Un campo nuevo de la ficha es un `SheetField`, no
  un `useState` ni un `change` suelto; la cuadrícula de celdas (`sheet.tsx`) es el control del dato
  `grid` y sigue por `store.change`.
