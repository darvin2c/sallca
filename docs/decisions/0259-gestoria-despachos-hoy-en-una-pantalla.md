# 0259 · En gestorIA, Despachos abre en «Hoy»: la lista, el pedido pegado a ella y al centro los repartidores o el mapa

Fecha: 2026-12-14 · Estado: aceptada · Propuesta UX de Despachos, entrega 1 · Cambia en parte la
0245

## Problema

En escritorio, Despachos abría en «La semana», el pedido se abría en la columna de la derecha de la
app y el mapa vivía aparte, en «En la calle», sin poder abrir un pedido desde él. Para despachar
el día, Rosa saltaba entre tres pestañas y no veía a la vez lo que le toca, a sus repartidores y
el pedido. Además, desde una entrega no se llegaba a su chat, aunque la Bandeja es el centro de
gestorIA.

## Decisión y motivo

- **Abre en el día («Hoy»).** La semana sigue a un toque en escritorio. Es lo que se despacha.
- **En escritorio grande (≥1280 px) el día es una sola pantalla.** A la izquierda, lo que te toca y
  la lista del día. Al centro, «Repartidores» (una fila por repartidor, «Sin repartidor» y la
  agencia; una columna por franja con el cupo de cada uno) o «Mapa» (cada parada que trae su punto
  y, hoy, dónde va cada repartidor). El pedido se abre **pegado a la lista**, como su extensión, y
  el centro se corre, como en Google Maps. La pantalla monta su propio cajón en su propia columna
  lateral (`useOrderDrawerInPage`), y el del armazón se calla mientras tanto. Es el mismo cajón,
  con la misma dirección y las mismas acciones.
- **Tocar una parada en el centro baja la lista hasta ese pedido y lo marca** (solo si no se ve,
  sin animación si la persona la quitó, y se anuncia). En «Repartidores» también lo abre; en el
  mapa se abre tocándola otra vez, porque ahí los puntos se tapan. No hay tarjeta intermedia
  sobre el mapa, porque la lista ya está al lado. Tocar a un repartidor muestra su ruta (el filtro
  de siempre).
- **«En la calle» queda en el celular** y en ventanas medianas, hasta que el celular tenga su propio
  mapa del día. En escritorio grande, `?view=street` abre el mapa del día.
- **«Abrir el chat» en el cajón del pedido** lleva a la conversación de la Bandeja donde se vendió.
  Sale con un paso en el historial, así «Volver a Despachos» (o «Atrás») deja la pantalla como
  estaba, con el pedido abierto. Solo aparece si el pedido tiene chat y quien mira atiende chats
  (`sales.handle`).
- **Nada nuevo decide en el servidor.** El tablero suma el punto de cada entrega (`pointInText` de
  su dirección, el mismo que lee el repartidor), y el pedido suma su chat (`chatId`). El cupo, lo
  que toca, lo atrasado y la etapa siguen viniendo hechos.

## Alternativas descartadas

- **El pedido en la columna de la derecha de la app**, como antes. Le quita al mapa su lado entero y
  obliga a cruzar la pantalla con la vista entre lo tocado y su pedido.
- **Una tarjeta pequeña sobre el mapa con «Abrir pedido».** Repetía la lista, quedaba tapada o
  cortada con un pedido abierto y agregaba un paso.
- **Tarjetas de cifras arriba.** No llevan a ninguna acción. El resumen de entregadas va en una
  línea.

## Consecuencias

- En escritorio grande se despacha sin cambiar de pestaña, y desde cada entrega se llega a su chat.
- La columna del pedido de Despachos es distinta de la del resto de la app: se abre junto a lo que
  la abre. Si la prueba con dueñas reales la encuentra confusa, se vuelve a la derecha sin tocar el
  cajón.
- Quedan para las entregas siguientes de la propuesta: que la Bandeja haga todo lo operativo del
  pedido (la ficha con «La entrega» y el mismo paso), «Te toca» compacto con las alertas del
  repartidor desde el servidor, el resumen del dinero y el mapa del día en el celular.

## Referencias

- `gestoria/apps/app/src/dispatch.tsx`, `dispatch-center.tsx`, `dispatch-map.tsx`,
  `map/day-pins.ts`
- `gestoria/apps/app/src/order/drawer.tsx` (`useOrderDrawerInPage`, `OpenChat`)
- `gestoria/apps/api/src/dispatch.ts` (`point`), `orders.ts` (`chatId`)
