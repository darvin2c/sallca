---
paths:
  - "gestoria/apps/api/src/appointments*.ts"
  - "gestoria/apps/api/src/sofi/services*.ts"
  - "gestoria/apps/api/src/sofi/reminders*.ts"
  - "gestoria/apps/api/src/seed-salon.ts"
  - "gestoria/apps/app/src/agenda*.tsx"
  - "gestoria/apps/app/src/services*.tsx"
  - "gestoria/apps/app/src/schedule-settings.tsx"
  - "gestoria/apps/app/src/lib/agenda*.ts"
---

# Servicios y agenda

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`. El porqué, en el ADR 0262.

## Servicios y agenda (ADR 0262)

- Un servicio es un producto sin stock y la cita es la venta con hora: una venta, una cita. «Cita» es la
  hora reservada; «venta» es lo que se cobra. La base impide el cruce de dos citas de una persona
  (`appointment_no_overlap`); no se revisa a mano en el código.
- «No vino» no suma en los totales de lo que falta cobrar (Bandeja, Reportes y «Debe» de Clientes:
  `expectedToPaySql`). El saldo de la venta no cambia: sigue abierta y, con otra hora, vuelve a sumar.
- Dónde se atiende (`placeOf`): con varios lugares se elige. A domicilio, Sofi y la vitrina exigen la
  dirección; el equipo puede dejarla para después («Falta la dirección», «Cambiar la dirección»). El
  lugar va en la propuesta que la clienta confirma. No hay tiempo de traslado, zonas ni recargo.
- El borrador de «Nuevo servicio» es la misma carga de uno solo de «Nuevo producto» (`draft.service`), y
  `createService` la cierra con `draftId`.
- Una tienda de productos no cambia: `SOFI_TOOLS`, `SOFI_RULES` y sus campañas son los de siempre. Lo
  de servicios se elige por `store.sells` (`toolsOf`, `campaignsOf`) y una prueba lo comprueba.
- Sofi en una tienda de servicios (`sofi/services.ts`): no tiene envío, stock ni carrito. Solo
  propone una hora que miró en el mismo turno (`trace.slots`). Agendar, cambiar la hora y cancelar piden la
  propuesta que la clienta ya vio en una respuesta anterior (`detail.proposals`, solo si la
  respuesta dice la hora) y su sí. Nunca agenda fuera de horario ni sobre otra cita (usa `bookIn`,
  `moveIn` y `cancelAppointmentIn` con el rol de agente) y siempre dice el precio y la duración.
  Una cita con un pago la anula una persona. Solo toca las citas de su conversación. En «Probar a
  Sofi» valida y no anota ninguna cita.
- La base le da a Sofi lo mínimo: leer y escribir `appointment`, y cambiar la venta de una cita suya que
  nace «por salir» (se paga en el local); nunca darla por pagada (`0171`).
- Los recordatorios de una cita (`sofi/reminders.ts`, en la vuelta de pedidos de cada 5 minutos (`runOrderRound`)):
  24 h y 3 h antes, uno por cita, momento y hora, y no a quien agendó con menos margen ni con la vuelta
  muy atrasada. Dentro de las 24 h del último mensaje de la clienta sale un texto; pasadas, solo el
  mensaje aprobado `gestoria_recordatorio_cita`, y si no está aprobado el envío queda esperando
  (`waiting_template`) con «No se pudo avisar por WhatsApp»: nunca se da por enviado. Antes de salir
  se comprueba que la cita siga igual (`staleReminderReason`). Se apaga con `store_agent.follow_reminders`.
- La clienta responde que sí al recordatorio → Sofi anota la asistencia con `confirm_attendance`, que
  solo informa: la cita sigue por atender. Solo si le salió un recordatorio.
- Argos en una tienda de servicios tiene una sola campaña, «Ofrecer otra hora a quien no vino»
  (`rebook`), por omisión «Pide permiso». Ninguna campaña de una tienda de servicios habla de envío,
  stock ni carrito.
- La tienda de ejemplo, Salón Aura (`seed-salon.ts`), es solo de desarrollo y nunca se importa en
  pruebas. Sus fotos son de licencia libre, con sus créditos junto a las fotos, en la carpeta `seed-photos`.
