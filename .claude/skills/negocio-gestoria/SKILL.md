---
name: negocio-gestoria
description: Conoce el negocio de gestorIA, cómo vende una tienda por WhatsApp, qué hacen la dueña, quien atiende, el repartidor, la clienta, Sofi y Argos, y qué no se puede romper al tocar la Bandeja, los pedidos, los pagos, las entregas, la vitrina, Reparto o los agentes. Leer antes de diseñar, programar, revisar o proponer algo en gestorIA, también si solo preguntan «¿cómo debería funcionar…?» o «¿qué falta para vender?». No trata de las clínicas (negocio-clinicas).
---

# El negocio de gestorIA

gestorIA es para quien vende productos con envío por WhatsApp, Instagram y Messenger: casi siempre una persona sola, con el celular en la mano, que atiende, cobra, empaca y despacha. Aquí está lo que el código no dice. Las reglas exactas están en `gestoria/AGENTS.md`.

`gestoria/AGENTS.md` trae lo general («Objetivo», «Límites») y, al final, qué archivo de `.claude/rules/gestoria/` tiene cada tema; se lee el del tema que se va a tocar.

## Cómo se vende de verdad

1. La clienta ve un anuncio en Meta y toca: se abre WhatsApp. Ahí empieza casi toda venta.
2. Sofi responde, da el precio, muestra opciones y arma el pedido.
3. La vitrina es el catálogo interactivo de ese chat: se abre desde la conversación, para ver y elegir con comodidad. Entrar a la tienda sin venir de WhatsApp es el caso menos común.
4. Primero se paga: por link, o por Yape o transferencia con su comprobante. Al recibir, solo si la clienta lo pide.
5. La tienda confirma, empaca y entrega con su repartidor, con uno de fuera o por agencia.
6. Argos hace que vuelva: recuerda el pago, agradece, avisa lo que volvió e invita otra vez.

De ahí sale lo que no se negocia:

- **Una sola compra.** El pedido, la persona y la entrega son los mismos en el chat y en la vitrina. Cada paso se puede hacer completo en cualquiera de los dos, en cualquier orden, y lo ya dicho no se vuelve a pedir.
- **La clienta no hace de mensajera.** Nada de un botón que le deja un mensaje escrito para que ella lo reenvíe.
- **La vitrina es para vender:** simple, con toda la información a la mano y con Sofi siempre presente. Repite el orden y las palabras de WhatsApp. Es como un asistente que puede hacer compras, pero cada cosa aparece una sola vez.
- **Antes de mandar a pagar se puede seguir mirando:** agregar al pedido y comprar ahora son dos botones distintos.

## La Bandeja es el centro

- Se entra por la Bandeja. Muestra lo pendiente de cada clienta en su fila, y desde ahí se hace todo lo operativo de un pedido.
- Toda pantalla nueva se conecta con ella en los dos sentidos: del pedido se llega al chat, y lo que se hace en la pantalla se puede hacer y se ve desde el chat. No se pregunta si «también» va en la Bandeja: va.
- No reemplaza buscar y filtrar. Pedidos, Clientes y Anuncios están siempre en el menú, con su nombre.
- Antes de proponer algo nuevo, se mira si la Bandeja ya lo hace.

## Quién es quién

| Quién | Qué quiere | Cuidado con |
|---|---|---|
| **Dueña** (rol Dueño) | Vender más sin estar pegada al celular | No configura: elige. Ve la plata, el plan y el equipo |
| **Quien atiende** (rol Ventas) | Responder, confirmar pagos y entregar rápido | No toca la configuración ni el equipo, ni ve lo que se le paga al repartidor |
| **Repartidor** | Saber a dónde ir, cuánto cobrar y marcar que entregó | No es del equipo. Usa solo Reparto, en la calle y con una mano |
| **Clienta** | Comprar en el chat, sin cuenta y sin repetir sus datos | Es una persona, no un teléfono: dos fichas las une una persona, nunca una coincidencia (ADR 0223) |
| **Sofi** | Vende y atiende, con la voz de la tienda | Da siempre un número, nunca confirma un pago, nunca baja del mínimo |
| **Argos** | Trae de vuelta a quien ya compró | Le encarga a Sofi; la clienta nunca lee su nombre |

La matriz de permisos es `gestoria/apps/api/src/permissions.ts`.

## Lo que no se rompe

- **El dinero lo confirma una persona o la pasarela.** Una captura es una promesa, no un pago.
- **El precio de la venta se respeta:** al cambiar un pedido, lo ya vendido conserva su precio y lo que se agrega va al de hoy.
- **Nada se separa sin pagar:** el producto es de quien lo paga primero, en todas las tiendas (ADR 0265).
- **El stock no se vende dos veces**, y lo agotado se dice antes de cobrar, no después.
- **Lo que la tienda prometió se cumple:** día, costo de envío, cambios y garantía se dicen antes de pagar y quedan con el pedido.
- **Cada pedido sale una sola vez por vista**, y dos cifras con nombre parecido cuentan lo mismo o se llaman distinto.
- **Se avisa a la clienta lo que le importa:** salió, se entregó, se anuló. Quien atiende ve ese aviso antes de que salga.
- **Nada a medio hacer se muestra como hecho:** lo que todavía no existe no se dibuja ni se promete.
- **Las palabras sirven para cualquier rubro:** «talla» solo donde el producto tiene talla.

## Lo que ya se rechazó

- Tableros de repartidor por horario, tiras de filtros en Despachos y pantallas que necesitan explicación.
- Un chat y un panel que preguntan lo mismo a la vez.
- Interruptores que se contradicen y listas de pendientes distintas en cada pantalla.
- Preguntar lo que el sistema puede hacer solo.

## Qué leer según lo que se toca

| Si se toca | Se lee |
|---|---|
| Una pantalla | `odentia-ux` |
| Lo que hace vender | «gestorIA» de `.claude/skills/odentia-qa/references/catalogos/ventas.md` |
| Sofi o Argos | `.claude/rules/gestoria/sofi-y-argos.md`, `.claude/rules/gestoria/argos-marketing.md` y `.claude/skills/odentia-entrega/references/medir-agentes.md` |
| Pagos, saldos o stock | `.claude/rules/gestoria/pagos.md`, `.claude/rules/gestoria/pedidos.md` y `.claude/rules/gestoria/pago-contra-entrega.md` |
| La vitrina | `.claude/rules/gestoria/vitrina.md` |
| Reparto | `.claude/rules/gestoria/reparto.md` y `.claude/rules/gestoria/despachos.md` |
| Para probar | Calzados Rosa, la tienda de ejemplo («Trabajo» de `gestoria/AGENTS.md`) |
