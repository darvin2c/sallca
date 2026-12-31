# 0265 · En gestorIA nada se separa sin pagar

Fecha: 2026-12-31 · Estado: aceptada · Cambia la parte de «separar 24 horas» de la
[0241](0241-gestoria-el-pedido-por-dentro.md)

## Problema

Un pedido por pagar guardaba lo que llevaba durante 24 horas y uno que se paga al recibir, hasta salir.
Quien no pensaba pagar le quitaba el producto a quien sí, y Sofi prometía «te lo separo». La tienda no
trabaja así: el producto es de quien lo paga.

## Decisión y motivo

- **Un pedido por pagar no guarda stock.** Otra clienta puede comprarlo hasta que esta pague. Vale en
  todas las tiendas y no se configura.
- **Mandar la captura cuenta como pagar.** Ella ya envió su dinero: mientras una persona la revisa, no
  se vende a nadie más. Igual lo que se paga al recibir, si adelantó algo: el adelanto que pide la
  tienda o un pago que mandó antes de que salga. Todo lo demás al recibir no separa.
- **`held_until` queda como el plazo para pagar.** Al vencer, gestorIA anula el pedido, como antes. No
  hay migración: cambia quién cuenta contra el stock, en una sola función (`holdsSql`).
- **Lo vendido se dice antes de cobrar.** La página del pedido, el carrito y Sofi dicen que ya se
  vendió, y ningún pago en línea se abre ni se cobra (`mustBeAvailable`). La captura no se frena: si ya
  transfirió, la tienda tiene que saberlo.
- **La clienta lo sabe desde el principio**: donde se le dice hasta cuándo puede pagar, se le dice que lo
  asegura al pagar.

## Alternativas descartadas

- **Dejarlo como ajuste de cada tienda.** Serían dos promesas distintas de Sofi y dos cuentas de stock.
- **Separar pocos minutos mientras paga.** Sigue siendo guardar sin pago; el riesgo que cubre es chico y
  ya tiene salida (abajo).
- **Quitar el plazo.** Los pedidos sin pagar se acumularían y el precio acordado no vencería.

## Consecuencias

- Dos clientas pueden pagar el último a la vez. El dinero de la segunda no se rechaza: el pedido queda
  «falta stock» en «Te toca», para reponer, cambiar o devolver.
- Uno que se paga al recibir puede quedarse sin su producto antes de salir: también sale en «Te toca»
  (`withoutStockIn`).
- El tope de una relámpago sigue contando lo pedido durante su plazo: es el tope de ese precio, no del
  producto.
- La hora de una cita sí se guarda mientras se paga: es un turno, no un producto.

## Referencias

`gestoria/apps/api/src/stock-holds.ts`, `orders.ts` y `storefront-payment.ts`;
`.claude/rules/gestoria/pasos-del-pedido.md`
