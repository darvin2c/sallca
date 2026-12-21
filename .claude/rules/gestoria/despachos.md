---
paths:
  - "gestoria/apps/api/src/dispatch*.ts"
  - "gestoria/apps/api/src/touch-dispatch.test.ts"
  - "gestoria/apps/api/src/cash.ts"
  - "gestoria/apps/api/src/courier-availability.ts"
  - "gestoria/apps/api/src/couriers*.ts"
  - "gestoria/apps/app/src/dispatch*.tsx"
  - "gestoria/apps/app/src/dispatch*.ts"
  - "gestoria/apps/app/src/deliveries.tsx"
  - "gestoria/apps/app/src/cash.tsx"
  - "gestoria/apps/app/src/lib/dispatch*.ts"
  - "gestoria/apps/app/src/lib/cash.ts"
  - "gestoria/apps/app/src/dispatch-card.tsx"
  - "gestoria/e2e/dispatch.spec.ts"
  - "gestoria/e2e/touch-dispatch.spec.ts"
  - "gestoria/apps/api/src/seed-dispatch*.ts"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/cash.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/dispatch.tsx"
---

# Despachos y Caja

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Despachos y Caja (ADR 0228)

- Despachos (`apps/api/src/dispatch.ts`) es una vista: cada botón abre el cajón del pedido con su
  acción, la misma operación de `orders.ts` que usa Pedidos (los formularios de `deliveries.tsx`).
  «No se entregó» es la última novedad de entrega del pedido, nunca una columna aparte. La única
  operación que mueve una entrega es «Pasar a…» (`rescheduleIn`): arrastrar solo abre el cajón con
  ella ya llena (abajo, «Despachos táctil»).
- La franja y el repartidor son opcionales: un pedido sin ellos sale igual. La franja es una copia
  en el pedido (de `store.delivery_slots`); el repartidor es de la tienda (`store_courier`, del
  equipo o un nombre externo, listo para enlazarse a gestorIA Reparto) y no se borra.
- Sin pago confirmado no se entrega: «Entregado» con saldo anota en ese paso todo lo que falta, y un
  pago por confirmar se confirma antes, en la misma ventana (la revisión del pedido). Lo cobrado en
  la puerta queda a nombre del repartidor del pedido (`order_payment.courier_id`). Sofi no asigna
  repartidor, franja ni agencia: la base lo frena al anotar y al cambiar (`0027`). Al repartidor de
  siempre lo asigna gestorIA (arriba, «El pedido por dentro»).
- Lo que suma Caja de las entregas del día usa el mismo filtro que las filas de Despachos
  (`onBoard`), y «Sale hoy» de Inicio, que abre Despachos, el de lo que sale hoy (`dueOn`): una
  cifra nueva de entregas no arma su propia consulta.
- Caja (`apps/api/src/cash.ts`, `caja`: Dueño y Administrador) recibe el efectivo con «Recibí», que
  solo se agrega y toma cada pago una vez. Lo cobrado es la misma consulta de Reportes e Inicio
  (`collectedBetween`) y lo que falta cobrar, el saldo de las filas de Despachos: ninguna pantalla
  lo recalcula. El efectivo por recibir (`cashToReceiveIn`) es también una línea de «Te toca», solo
  para quien ve Caja.
- «Avisar» abre el WhatsApp del celular con el texto y queda «enviado por usted»: nunca entregado.

## Despachos táctil (ADR 0245 y 0259)

- Arriba, una sola fila: el día con sus flechas, «Día | Semana», el buscador, «Filtros» (una capa,
  nunca una tira) y, en el día, «Mapa · Etapas · Repartidores» (`?show=map|stages|couriers`). La
  barra de avance cuenta los hechos («15 de 38 entregadas»). Todo en la dirección (`dispatchSearch`;
  las direcciones viejas, `center`, `sort` y `view=street`, llevan a lo de ahora).
- «Etapas»: Te toca en entregas → Por empacar → Listas para salir → En camino → Entregadas
  (`stageOf`, de `order-steps.ts`). «Repartidores»: una columna de ancho fijo por persona, «Sin
  repartidor» primero, sus paradas en el orden del servidor, lo entregado plegado; quien está libre,
  una nota angosta. «Mapa»: «Pedidos» a la izquierda y «Repartidores» a la derecha, dos paneles
  espejo que se minimizan a píldoras iguales; las etiquetas dicen el pedido y la clienta, nunca un
  código. La semana: siete columnas, hoy con «Te toca en entregas» y sus etapas en acordeón (una
  abierta a la vez); el día sin entregas es angosto.
- Cada pedido sale **una sola vez** por vista: lo que te toca va en «Te toca en entregas» con su
  etapa a la vista y su etapa dice «Y N más en Te toca». Empacar no va ahí: es justo «Por empacar».
  «Te toca en entregas» de la Bandeja cuenta lo mismo (`inDispatchToDo` en `dispatch.ts`). «Te toca
  · N» del encabezado es la pieza común de toda la tienda, no esa cifra.
- En escritorio grande (≥1280 px) el pedido se abre pegado a la izquierda en el día
  (`useOrderDrawerInPage`) y las columnas se corren; en la semana, encima; en el celular, a pantalla
  completa. Tocar una parada del mapa baja la lista hasta ella y la marca (`data-delivery`); nada
  del mapa actúa. El punto de cada parada lo trae el tablero (`point`); la pantalla no geocodifica.
  En el celular, una columna a la vez con «‹ 1 de 5 ›».
- El tablero (`dispatchBoard`) trae el día o su semana con los filtros de Pedidos (`order-steps.ts`:
  Etapa, Repartidor, Cobro, Zona y Cómo sale, `zoneSql`), cada opción contada en el servidor
  con lo demás puesto; y, de cada entrega, lo que toca a quien mira (`toDoIn`) y lo primero de «Lo
  que falta» (`missingOf`). Con un repartidor elegido, su ruta y lo que cobra en la puerta. La
  pantalla no cuenta ni calcula.
- Cada entrega es una tarjeta (`dispatch-card.tsx`: quién y cuándo, el pedido, su etapa y el botón
  de lo que toca). Tocarla o tocar su botón abre el cajón común.
- Arrastrar (`ScheduleDropProvider`) a otro repartidor, en «Repartidores», o a otro día, en la
  semana, no mueve nada: abre el cajón con «Pasar a…» ya lleno (`?destino=día~franja~repartidor`),
  con Confirmar, Elegir otro y «Dejarlo como estaba». En «Etapas» no se arrastra. Nunca acciones al
  deslizar una fila.
- El feriado (`store_holiday`, Configuración › Entregas), el cupo por franja de cada repartidor
  (`store_courier.per_slot`, Equipo y repartidores) y «no viene hoy» (`courier_absence`) salen de
  `courier-availability.ts` y avisan, no prohíben: «Pasar a…» los dice antes de confirmar (`/dispatch/availability`). La
  asignación sola (`usualCourierIn`) los mira en la misma función; Sofi no ofrece un feriado
  (`arrivalDay`); lo que quedó en un feriado va a «Te toca» con el día siguiente ya propuesto.
- El repartidor se elige siempre con las mismas pastillas (`CourierField`/`courierChipOptions` de
  `deliveries.tsx`, `RadioChips` como la franja), con su cupo o «no viene» del servidor
  (`useCourierPlaces`): «Pasar a…», «Cambiar repartidor», «No se entregó» y la Bandeja. No se
  arma otra lista, tarjeta o desplegable para lo mismo.
- «No viene hoy» (`absencePlanIn`/`markAbsent`): gestorIA propone sin mover nada y una persona
  confirma «Hacerlo así»; el servidor rechaza todo si algo cambió desde que se vio, o si algo cae
  en un feriado. Desde «Repartidores» la propuesta va sobre su columna (`NoShowInline`); el cajón
  queda para verlo o deshacerlo y para entrar desde un pedido. Sofi no escribe feriados ni ausencias (`0107`).
- Los recojos son paradas (`pickupsIn`): el viaje de un cambio o una devolución sale en su día con
  lo que recoge; «Pasar a…» de ese viaje mueve también el día del caso (`rescheduleIn`).
- El vuelto, lo que cobra en la puerta y el cierre de cada repartidor son los de Pedidos y Caja
  (`doorCentsOf`, `changeOf`, `cashToReceiveIn`, `ReceiveCashDrawer`): Despachos no los recalcula.
