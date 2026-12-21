---
paths:
  - "gestoria/apps/api/src/on-delivery*.ts"
  - "gestoria/apps/api/src/charges.ts"
  - "gestoria/apps/api/src/door-methods.ts"
  - "gestoria/apps/app/src/order/door.tsx"
  - "gestoria/apps/app/src/on-delivery.tsx"
  - "gestoria/apps/app/src/lib/on-delivery.ts"
  - "gestoria/e2e/pay-on-delivery.spec.ts"
  - "gestoria/apps/api/src/seed-on-delivery.ts"
---

# El pago contra entrega

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## El pago contra entrega (lienzo de Pedidos, tablero 12; ADR 0248)

- La política de pago al recibir es de cada tienda (`store_on_delivery_policy`, Configuración ›
  Cobros, `configuracion`): el monto máximo, lo que pide adelantar con el link (nada, el
  envío o la mitad) y si es solo para clientas con compras. No lleva interruptor (ADR 0260): se
  acepta si hay un medio al recibir encendido (`hasDoorMethodIn`) y el lugar está marcado en Entregas.
  Sin medio, ningún lugar se muestra como vigente aunque guarde su marca, y marcar uno deja elegir
  Efectivo o POS ahí mismo (`turnOnDoorMethodIn`). Quién paga el viaje es `store.failed_trip`. Por
  agencia, nunca, tampoco para el equipo (gestorIA no puede seguir un cobro de la agencia): no se
  ofrece al anotar ni al cambiar, y el servidor lo rechaza (`onDeliveryBlocks`). Sin guardarla vale la
  de siempre.
- Una sola regla dice si se puede y por qué no (`checkOnDelivery`/`onDeliveryCheckIn` de
  `apps/api/src/on-delivery.ts`): cotizar, armar y cambiar un pedido, Sofi y «Así lo dice Sofi» la usan.
  A Sofi la frena (también al anotar el pedido, en `createOrderIn`; la base no mira la regla) y le da
  su frase fija (`onDeliveryWords`), que deja el link o los datos para pagar antes; al equipo le avisa
  (`onDeliveryWarning`, en «Anotar pedido» y «Cambiar») y lo deja anotar, salvo por agencia.
  Con adelanto, el pedido al recibir empieza por pagar y su link es por lo que adelanta.
- Con cuánto paga en efectivo se guarda en el pedido (`pays_with_cents`: Sofi lo pregunta con
  `pays_with`, el equipo con `…/paga-con`); el vuelto sale del saldo único (`changeOf`), nunca se guarda
  ni lo calcula la pantalla. «Entregado» acepta con cuánto le pagó y deja el vuelto en la historia.
- Desde las 8 a. m. del día de la entrega, Sofi le recuerda lo que paga en la puerta con un link por lo
  que falta (`remindPayBeforeIn`, una vez por día, la clave antes del proveedor, sin reintentar). Si
  paga con él, ya no debe nada y no se cobra en la puerta.
- «No se entregó» pide qué pasó: no estaba (otro día), no quiso recibirlo o no pagó. En los dos últimos
  vuelve a la tienda: «Vuelve a la tienda» y, cuando Caja recibe a quien lo llevaba, «De vuelta en la
  tienda» (`backSql`/`backOf` de `order-steps.ts`); queda sin día y no sale ni lo prepara gestorIA hasta que
  una persona lo pasa a otro día («Pasar a…» o «Cambiar» con su día) o lo anula, y no se marca otra
  vez. «Que Sofi le avise» deja su aviso fijo; su texto y el cargo que dejaría se ven antes de
  confirmar (`POST …/pedidos/:id/aviso` con `tipo: "no_entregado"`, `missedNotice`/`missedTripIn`).
- El viaje que no se entregó, si la regla dice que lo paga la clienta, es un cargo del pedido
  (`order_charge`, `apps/api/src/charges.ts`; dinero): uno por viaje, solo se agrega, solo en reparto
  propio y no en un cambio. El mismo viaje anotado otra vez ese día sin salir otra vez (`repite`) no
  deja otro. El saldo único lo suma (falta cobrar = total + cargos − pagado − por
  confirmar) y en un anulado no se cobra. No es venta: no va al total (el 1 %) y Reportes lo resta de
  lo vendido (`tripChargesCollectedIn`); Caja lo cuenta como dinero cobrado. Sofi no deja cargos
  (`0103`).
- «Perdonar el cargo» (dinero): quien confirma pagos (`pagos.confirmar`) deja de cobrar un cargo con su
  motivo escrito, siempre (`waiveCharge`, `…/charges/:chargeId/waive`). No se borra nada: el cargo
  queda y su anulación también (`order_charge_waiver`, una por cargo, con su `charge_waived` en la
  historia); el saldo único y Reportes dejan de sumarlo. Sofi no perdona ni lo perdonado se borra
  (`0105`).
- En pantalla, todo en el cajón común (`order/door.tsx`): «En la puerta» con lo que cobra, con
  cuánto paga y el vuelto, y «Anotar con cuánto paga»; «Era al recibir y pagó antes»; «No se entregó»
  con lo que pasó, lo que dijo y el viaje; los cargos en el saldo con «Perdonar el cargo». «Entregado»
  trae «Recibí» lleno con lo que dijo. El cierre en Caja es `ReceiveCashDrawer` (`cash.tsx`), la misma
  pieza que abre Despachos.
- El cierre del repartidor es la misma operación y cifra en Caja y Despachos (`cashToReceiveIn`,
  `receiveCash` de `cash.ts`): su efectivo, lo cobrado ese día con POS y con Yape o Plin, lo que le
  queda y lo que trae de vuelta; la diferencia, a su nombre con su motivo escrito. Recibirlo pasa lo que
  trajo a «De vuelta en la tienda», una vez. En Despachos, solo para quien ve Caja.
