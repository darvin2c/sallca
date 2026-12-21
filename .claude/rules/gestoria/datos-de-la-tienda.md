---
paths:
  - "gestoria/apps/api/src/store-details*.ts"
  - "gestoria/apps/api/src/store-rules*.ts"
  - "gestoria/apps/api/src/cci*.ts"
  - "gestoria/apps/api/src/price-alert*.ts"
  - "gestoria/apps/api/src/stock.ts"
  - "gestoria/apps/api/src/read-spreadsheet*.ts"
  - "gestoria/apps/api/src/spreadsheet*.ts"
  - "gestoria/apps/api/src/tax/**"
  - "gestoria/apps/app/src/store-details.tsx"
  - "gestoria/apps/app/src/lib/store-details*.ts"
  - "gestoria/apps/app/src/tax-settings.test.tsx"
  - "gestoria/e2e/store-details.spec.ts"
  - "gestoria/e2e/settings.spec.ts"
  - "gestoria/apps/app/src/settings.tsx"
  - "gestoria/apps/api/src/payment-methods.ts"
  - "gestoria/apps/app/src/lib/price-alert.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/catalog/import.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/details.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/integrations/tax.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/payment-methods.tsx"
  - "gestoria/apps/app/src/tax-settings.tsx"
  - "gestoria/apps/app/src/time.tsx"
---

# Datos de la tienda y su configuración

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Datos de la tienda (ADR 0244)

- La pantalla muestra cómo está hoy, en tarjetas, y «Cambiar» abre solo los campos de esa tarjeta en
  el `FormDrawer` (`SectionDrawer`), como Sofi: un dato nuevo entra en su tarjeta y en su cajón, nunca
  como formulario abierto en la página. Soporte ve las mismas tarjetas sin «Cambiar».
- «Así lo ve tu clienta» de Tu marca es la portada de verdad (`storefront/home-preview.tsx`, con los
  productos de `GET /storefront/:link`): si cambia `CatalogView`, cambia con ella.
- `GET`/`PATCH /api/stores/:id/details` (`apps/api/src/store-details.ts`): la ve y la cambia quien
  tiene `settings`; soporte solo la mira. Una sola operación con sus reglas; lo que no viene
  en el `PATCH` no se toca. Las reglas que también corren en la pantalla (regímenes, IGV, RUC,
  letras, redes) van en `store-rules.ts`, que no importa nada.
- Cada pedido nace con la moneda, el régimen y las letras de su tienda: los pone la base
  (`sale_order_stamp`), nadie los escribe ni los cambia. El número que se muestra es
  `sale_order.code` («CR-0147»); el contador no se reinicia. La referencia del kardex
  (`stockReference`) sigue con el número solo: es una clave.
- La moneda se cambia solo sin ventas (los pedidos de prueba no cuentan; la base lo impide) y no
  convierte nada: con precios o envíos escritos no se pasa a otra cantidad de decimales.
- Los precios siempre incluyen el IGV, sin casilla. Solo RER, MYPE Tributario y General de una
  tienda de Perú lo separan, en el resumen del pedido (`orderTaxOf`) y en Reportes, pedido por
  pedido. Nunca se separa mirando el régimen de hoy.
- El RUC es opcional: nunca frena una venta ni cuenta en «Lo que falta para vender» (va en «Para
  vender más»). La razón social y la dirección fiscal se escriben a mano: el RUC no se consulta a
  ningún servicio (decisión del dueño).
- El recojo en tienda vive en Entregas: Datos lo muestra y enlaza. El horario de atención se cambia
  en Datos (`teamHours` del `PATCH`; se guarda en `store_agent.team_hours`, donde lo lee Sofi, sin
  tocar la versión de sus opciones). Sofi solo elige qué hace fuera de él.
- El contacto sale al pie de la página de la vitrina y Sofi lo da si se lo piden (como datos).
- Sofi nunca se calla (ADR 0247): lo que no puede responder queda marcado en el mensaje de la
  clienta y ella sigue; la persona lo responde citándolo. No se vuelve a pasar el chat entero salvo
  apagada, en pausa o fuera del horario si la tienda eligió que espere.

## La configuración de la tienda

- Medios de pago con los tipos de UN/CEFACT 4461 y cómo se confirma el pago, en el orden en que
  cobrará Sofi: en línea (la pasarela), con captura (lo confirma una persona) y al recibir. Cada
  forma va por su tipo, sin atarse a un país (ADR 0232,
  `apps/api/src/payment-methods.ts`): la billetera (`wallet`) con el nombre que escribe la tienda,
  su celular en E.164 de cualquier país o su alias, su titular y su QR; la transferencia con su
  banco escrito, su cuenta y su código interbancario, que se revisa con sus dígitos de control
  (`cci.ts`) solo si es un CCI del Perú (`checksCci`: tienda del Perú o, sin país, en soles). No
  hay listas por país (ni billeteras, ni bancos, ni pasarelas). «yape», «plin» y `bank_code` son
  de antes: la 0145 los pasó y se quitan en la entrega siguiente; mientras, se leen con
  `isWallet`. Lo que Sofi envía (`details`) lo arma el servidor con esos datos; nunca se pide un
  texto libre para lo que tiene campos. En pantalla se dice «En línea», nunca «link»: lo que
  recibe la clienta es la página de su pedido, y la pasarela cobra dentro. Se cobra en línea con
  una sola pasarela; Integraciones muestra lo conectado y «Agregar conexión» para lo demás. Formas de entrega con la
  lista `DeliveryMethod` de Schema.org, su costo y lo que Sofi puede negociar del envío.
- El catálogo: un producto agrupa hasta tres opciones (Schema.org `ProductGroup`); cada
  combinación es una variante con su código, su stock y, si quiere, su precio y su foto. Sin precio
  mínimo, el producto no se negocia; el aviso del mínimo frente al costo solo avisa. El mínimo es
  el piso de lo negociado: una promoción, el precio por cantidad, por mayor o de una variante
  pueden quedar bajo él o bajo el costo, el servidor los guarda y la ficha avisa en su fila con
  `priceAlert` (`apps/api/src/price-alert.ts`, la única cuenta, que la web importa); bajo el
  costo, solo con `costs.view` (ADR 0207).
- El stock no lo escribe la aplicación: solo cambia con un movimiento del kardex, que la base pone
  al día (ADR 0206). Un ajuste a mano pide motivo escrito. Nunca `on conflict do nothing` al
  agregar un movimiento. Los pedidos usan `recordSale` y `cancelSale` (`apps/api/src/stock.ts`).
- El costo, igual que el stock, sale solo del kardex (lienzo del kardex): costo promedio ponderado
  por variante (`product_variant.cost_cents`), que pone el trigger `stock_movement_apply`. Cada
  movimiento guarda su costo y el promedio de ese momento y no se toca. Una entrada sin costo entra
  al promedio; 0 no vale; lo que sale va al promedio y la venta fija ese costo en su línea. Corregir
  el costo es un movimiento `cost_correction` con cantidad 0 y motivo; sin stock no se corrige. El
  costo de un producto es `productCostIn`, el de una variante `variantCostsIn`; no se escribe a
  mano. `product.cost_cents` ya no se lee (se borra en otra entrega).
- Ventas ve el catálogo y el stock (`catalog.view`), sin cambiarlos (`configuracion`); la API le
  da lo de la tienda que necesita para vender (`store.view`), pero no ve Configuración. Lo que costó cada producto (costo de las entradas y aviso del mínimo) es
  `costs.view`: la API no se lo devuelve a Ventas.
- La hoja del catálogo llega en CSV o Excel (.xlsx), con las tallas en filas o en columnas
  (`read-spreadsheet.ts`); todo pasa por la misma revisión (`planSheet`) y se guarda con `createPlanned`.
