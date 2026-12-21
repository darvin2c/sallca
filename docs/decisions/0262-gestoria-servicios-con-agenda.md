# 0262 · Servicios dentro de gestorIA: un servicio es un producto sin stock y la cita es la venta con hora

Fecha: 2026-12-21 · Estado: aceptada

## Problema

Una tienda de gestorIA que vende servicios (un salón, un taller) necesita horas, no stock ni envío.
Había que decidir si eso era otro sistema o lo mismo de siempre con una hora, y qué hacen solos Sofi,
Argos y la tienda cuando lo que se vende se agenda. Restricciones: una tienda de productos no cambia
nada; dos citas de una persona nunca se cruzan, ni siquiera si dos clientas piden a la vez; Sofi
no mueve dinero ni da un pago por confirmado.

## Decisión y motivo

- **Un servicio es un producto sin stock** (`product.kind = 'service'`, con duración) y **la cita es
  la venta con hora** (`appointment`, una por venta). Cobros, ficha de la clienta, conversaciones,
  anulaciones y reportes son los de siempre. El cruce de dos citas de una persona lo impide la base
  (`appointment_no_overlap`), no una revisión en el código.
- **Sofi agenda con herramientas propias** (`sofi/services.ts`): mira las horas libres, propone,
  agenda, cambia la hora y cancela. Solo ofrece una hora que miró en ese mismo turno; agenda, cambia
  o cancela solo con el sí de la clienta a lo que ya propuso (la propuesta queda en el detalle de su
  respuesta y se comprueba en el turno siguiente, como las cotizaciones); dice el precio y la
  duración. La tienda de servicios no tiene las herramientas de envío, stock ni carrito. Una cita
  con un pago la anula una persona.
- **Los recordatorios salen en la vuelta de cada 5 minutos** (`remindAppointmentsIn`): 24 h y 3 h
  antes, uno por cita, momento y hora. Dentro de las 24 h del último mensaje de la clienta es un
  texto normal; pasadas, solo sale el mensaje aprobado de WhatsApp. Si no está aprobado, el envío
  queda esperando y la Bandeja lo dice: nunca se da por enviado. Se apaga como los otros avisos de
  Sofi (`store_agent.follow_reminders`). Si la clienta responde que sí, Sofi anota la asistencia
  (`confirm_attendance`), que solo informa.
- **Argos tiene una sola campaña en una tienda de servicios**, «Ofrecer otra hora a quien no vino»
  (`rebook`), que por omisión pide permiso. Las demás hablan de envío, stock o productos y no se
  muestran, tampoco «Carrito sin pagar». Es un aviso de su propia cita: respeta la baja y los topes,
  pero no pide el permiso de promociones, como el carrito.
- **La tienda de ejemplo** es Salón Aura (`seed-salon.ts`), solo para desarrollo.

## Alternativas descartadas

- **Un módulo de agenda aparte, con su propia clienta y sus cobros.** Duplicaría la ficha, los pagos y
  la Bandeja, y la clienta tendría dos historias.
- **Que Sofi proponga cualquier hora y la valide al agendar.** Ofrecería horas que no existen y la
  clienta oiría un «no» después de decir que sí; por eso solo propone lo que miró en el turno.
- **Un recordatorio por campaña de Argos.** Es un aviso de su cita, no marketing: no puede esperar un
  permiso de promociones ni toparse con el límite semanal.

## Consecuencias

- El mensaje aprobado de los recordatorios (`gestoria_recordatorio_cita`) se crea al conectar
  WhatsApp en una tienda de servicios; mientras Meta no lo apruebe, un recordatorio tardío espera.
- Sofi en una tienda de servicios no se midió con el modelo real: hay casos en `eval/sofi.json`
  que solo se corrieron con el modelo de desarrollo. Se revisa esta decisión si medirla muestra que
  ofrece horas sin mirarlas.

## Referencias

`apps/api/src/sofi/services.ts`, `sofi/reminders.ts`, `sofi/campaigns.ts` (`rebook`), `appointments.ts`,
`seed-salon.ts`; migración `0171_recordatorios_y_otra_hora.sql`; regla
`.claude/rules/gestoria/servicios-y-agenda.md`.
