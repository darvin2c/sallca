# 0259 · En gestorIA, Despachos abre en «Hoy» con tres formas de mirar el día y el pedido pegado a la izquierda

Fecha: 2026-12-15 · Estado: aceptada · Prototipo de Despachos aprobado por el dueño (15 dic 2026) ·
Cambia en parte la 0245

## Problema

Despachos cruzaba dos ejes en una grilla (repartidor × franja), tenía una tira de siete días, otra
de etapas y otra de filtros, y el mismo pedido salía en dos lugares. El dueño no entendía los
tableros. Además, con datos reales casi ninguna entrega trae franja ni punto en el mapa: una
pantalla centrada en el mapa o en las franjas quedaba vacía. Y la Bandeja, que es el centro de
gestorIA, mostraba el pedido con otra pieza y otra cifra de lo que toca.

## Decisión y motivo

- **Abre en el día («Hoy»), con tres formas de mirarlo:** «Etapas» (una columna por etapa),
  «Repartidores» (una columna por persona, «Sin repartidor» primero) y «Mapa» (la lista y los
  repartidores en dos paneles espejo que se minimizan). Ninguna cruza dos ejes. La semana es un
  calendario de siete columnas con las mismas tarjetas.
- **Una sola fila arriba**, con los filtros en una capa. Las tiras se pierden y empujan la
  pantalla.
- **Cada pedido sale una sola vez por vista.** Lo que te toca va en «Te toca en entregas» con su
  etapa a la vista, y su etapa dice «Y N más en Te toca». Si sale dos veces parecen dos pedidos.
  Empacar no va ahí, porque eso es justo «Por empacar».
- **El pedido se abre pegado a la izquierda** (`useOrderDrawerInPage`), en todas las vistas del
  día, como en Google Maps. Es la misma pieza del pedido que en la Bandeja (`useOrderPanel`).
- **La Bandeja va alineada:** el chat muestra el mismo pedido, «Te toca en entregas · N» con la
  misma cifra que Despachos (`inDispatchToDo`) y «Volver a Despachos» vuelve a la misma vista y el
  mismo día.
- **Arrastrar no mueve nada:** abre «Pasar a…» ya lleno, con Confirmar, Elegir otro y «Dejarlo
  como estaba». El cupo y el feriado avisan, no prohíben. El botón «Pasar a…» sigue siendo la
  alternativa sin arrastrar.
- **Nada nuevo decide en el servidor.** El tablero suma «Cómo sale» a sus filtros. Lo que toca, el
  cupo, la etapa y los conteos siguen viniendo hechos.

## Alternativas descartadas

- **La grilla repartidor × franja** (la versión anterior de esta ADR). Con pocas franjas reales
  quedaba casi vacía, y con muchas no se entendía.
- **El mapa al centro como vista principal.** Solo unas pocas entregas traen su punto.
- **Un Gantt o una línea de tiempo**, como en otras herramientas de reparto. Es demasiado denso para
  una tienda chica.
- **Agrupar por día dentro de las columnas de etapa en la semana.** No se entendía; el calendario
  sí.

## Consecuencias

- Despachos usa su propia tarjeta (`dispatch-card.tsx`), no `TaskCard`, porque la forma aprobada
  no cabe en la compartida. Si otra pantalla la necesita, se sube a `shared/` en su propio PR.
- Los filtros eligen una opción por grupo, como Pedidos.
- «No viene hoy» desde «Repartidores» se propone sobre la columna de esa persona
  (`NoShowInline`), con la misma consulta y la misma operación del cajón, que sigue para verlo o
  deshacerlo y para entrar desde el cajón de un pedido.
- Las cifras de arriba (cada etapa, «Por empacar», cuántas tienen punto en el mapa) las cuenta el
  servidor con los mismos filtros, no la pantalla con la lista que recibió.

## Referencias

- Prototipo aprobado: https://claude.ai/artifact/KxhbRgSn8QMh5o8VGgoT14
- `gestoria/apps/app/src/dispatch.tsx`, `dispatch-stages.tsx`, `dispatch-couriers.tsx`,
  `dispatch-map-board.tsx`, `dispatch-week.tsx`, `dispatch-filters.tsx`, `lib/dispatch.ts`
- `gestoria/apps/app/src/order/drawer.tsx` (`useOrderPanel`, `useOrderDrawerInPage`),
  `inbox-order.tsx`
- `gestoria/apps/api/src/dispatch.ts` (`inDispatchToDo`, filtro `how`), `inbox.ts`
