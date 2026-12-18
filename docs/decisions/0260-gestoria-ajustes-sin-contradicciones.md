# 0260 · En gestorIA, el pago al recibir no lleva interruptor propio y lo que falta es una sola lista

Fecha: 2026-12-17 · Estado: aceptada por el dueño · Cambia el ADR 0248 (la política decía si se
aceptaba) y el ADR 0227 (los primeros pasos quedaban listos para siempre)

## Problema

Tres interruptores decían lo mismo y se contradecían: «Aceptar pago al recibir» podía estar encendido
sin efectivo ni POS, o con todas las zonas sin marcar, y Sofi llegaba a decir que sí sin tener con qué
cobrar. Aparte, el menú, la Bandeja, Ajustes y Sofi armaban cada uno su lista de lo que falta: un paso
decía «Listo» en una y «Apagada» en otra, y la lista no volvía aunque un chat se desconectara.

## Decisión

1. **Con qué, en Cobros; dónde, en Formas de entrega.** El pago al recibir se ofrece si hay un medio al recibir
   encendido y el lugar está marcado. No hay un tercer interruptor: `store_on_delivery_policy.enabled`
   ya no se lee. Marcar una zona o el recojo sin tener con qué deja elegir ahí mismo Efectivo o POS, y
   guardar lo enciende en la misma operación (`turnOnDoorMethodIn`). Ninguno viene marcado.
2. **Las marcas se guardan, pero no se muestran como vigentes.** Sin efectivo ni POS toda zona dice
   «Paga antes»; al encender uno, vuelven a valer y la pantalla lo dice.
3. **Una sola lista, del servidor.** `setupSteps` da los pasos, su estado y cuáles se cuentan; el menú,
   la Bandeja, Ajustes y «Lo que sabe» la muestran con las mismas palabras (`setup-checklist.ts`).
4. **«Listo» es que funciona hoy:** un producto que se pueda vender, un medio con que se pueda cobrar
   un pedido (solo con efectivo, hace falta una entrega que lo acepte), una entrega encendida, un chat que
   no se cayó y Sofi atendiendo. Si algo deja de funcionar, vuelve a la lista. A Sofi se le puede decir
   «No la uso».

## Alternativas

- *Impedir encender el interruptor sin un medio.* Deja tres controles para una sola respuesta y frena
  a la persona en vez de resolverlo donde decide.
- *Borrar las marcas al apagar el efectivo.* Apagarlo un día obligaría a marcar otra vez cada zona.

## Consecuencias

- La migración 0165 quita las marcas de las tiendas que tenían el interruptor apagado: ninguna empieza
  a ofrecer pago al recibir sin haberlo pedido.
- `enabled` y `store_setup.finished_at` quedan en la base sin leerse; borrarlas es otro cambio, cuando
  este ya esté en producción.
- Una tienda que ya vendía puede volver a ver la lista si le falta algo de verdad, como Sofi apagada.
