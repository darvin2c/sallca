# Servicios de negocio

Objetivo: una operación de negocio coherente para personal, portal y agente, con aislamiento e integridad transaccional.

- Los servicios de tenant reciben `tx: Db` con `withOrgContext` abierto por rutas/worker. El backoffice usa una conexión propietaria explícita solo después de autorizar staff y segundo factor; las operaciones multiescritura y su auditoría son transaccionales. Los servicios de cuenta verifican identidad y membresía antes de consultar datos globales.
- Secretos de conexión: AES-256-GCM mediante `encryptJson`/`secretsKeyFromEnv` de `secrets.ts`.
- Un error de un dato del cuerpo lleva su campo (`invalidField`, `fieldsError`, `ServiceError.fields`; ADR 0113), con el nombre que tiene en el cuerpo de la petición: la pantalla lo dice junto a ese campo. Un mapa de errores por campo nunca se reduce al primero.
- Campos de una operación que comparten una pantalla y un agente: se declaran una vez en `operation-fields.ts` (`OPERATIONS`), con descripción y con quién los pone cuando actúa el agente. La ruta valida con `operationBodySchema` y la herramienta con `operationAgentSchema`; no repetir límites en ninguno de los dos. Motivos en `docs/decisions/0008-fichas-de-agentes-y-declaracion-unica-de-campos.md`.

## Verificación

Tests con fixtures mínimas y PostgreSQL efímero; nunca importar la semilla (`dental/seed-demo.ts`, `seed-common.ts`). La semilla es CLI manual, determinista e idempotente; extenderla para nuevas pantallas/entidades, sin enviar mensajes ni activar automatizaciones.

## Reglas por tema

Lo que vale solo para un tema está en `.claude/rules/clinics/packages/services/`. Claude Code carga cada archivo solo al abrir un archivo de su tema; otra herramienta lo lee antes de tocar ese tema. Una regla nueva va en el archivo de su tema, en el lugar de la que reemplaza; si no tiene tema, aquí.

| Tema | Cuándo se lee |
|---|---|
| `.claude/rules/clinics/packages/services/agente.md`: Agente: aprender, memoria y catálogo | Al tocar lo que aprende el agente, su memoria, sus reglas, su catálogo, el resumen de casos o el administrador de líneas |
| `.claude/rules/clinics/packages/services/su-enlace.md`: Su enlace y Antes de tu cita | Al tocar el enlace personal de reserva, «Antes de tu cita», «¿Cambió algo?» o lo que ve recepción de eso |
| `.claude/rules/clinics/packages/services/mensajes-automaticos.md`: Mensajes automáticos, recordatorios y permisos | Al tocar los mensajes automáticos, recordatorios de cita, la puerta de envío, el permiso de mensajes o los botones de respuesta |
| `.claude/rules/clinics/packages/services/whatsapp-canales.md`: WhatsApp, plantillas y conexiones de canales | Al tocar los mensajes de WhatsApp de cada clínica, plantillas, conexiones, el registro con Facebook o el chat web |
| `.claude/rules/clinics/packages/services/bandeja.md`: Bandeja, temas y cierre de conversaciones | Al tocar la Bandeja, el estado de una conversación, los temas derivados, spam o bloqueados, el cierre o las tareas |
| `.claude/rules/clinics/packages/services/ventas.md`: Ventas, oportunidades y contactos | Al tocar oportunidades, etapas de venta, retomar una oportunidad o la paginación de contactos |
| `.claude/rules/clinics/packages/services/dictado-clinico.md`: Dictado clínico | Al tocar el dictado de una atención, sus hallazgos, su revisión o el dictado de cada producto |
| `.claude/rules/clinics/packages/services/ayuda-ariadna.md`: Ayuda con Ariadna | Al tocar la ayuda, la guía de Ariadna, sus videos o la ayuda de las apps que son otro sistema |
| `.claude/rules/clinics/packages/services/administracion.md`: Administración de la plataforma | Al tocar la administración: clínicas, clientes, ventas, correo entrante, el chat de la administración, el libro de reclamaciones o la actividad del equipo |
| `.claude/rules/clinics/packages/services/cobro-saas.md`: Suscripción, cobro por acción y planes SaaS | Al tocar el plan, la prueba, el cobro por acción, la facturación, el alta de clínicas, las invitaciones o las demos |
| `.claude/rules/clinics/packages/services/agenda-citas.md`: Agenda, citas y controles | Al tocar la agenda, la llegada, quién atiende, las sedes, las citas por agendar o los controles del tratamiento |
| `.claude/rules/clinics/packages/services/caja-cobros.md`: Caja, cobros, gastos y dos monedas | Al tocar la caja, los cobros, el documento de cobro, impuestos, comisiones, gastos, pedidos o la segunda moneda |
| `.claude/rules/clinics/packages/services/plan-presupuesto.md`: Plan de tratamiento y presupuesto | Al tocar el plan de tratamiento, el presupuesto, lo que falta agendar o el presupuesto visto desde Recepción |
| `.claude/rules/clinics/packages/services/inventario.md`: Inventario y materiales | Al tocar el inventario, los lotes, los materiales de un servicio o su descuento en una venta |
| `.claude/rules/clinics/packages/services/configuracion-clinica.md`: Clínica nueva, configuración, servicios y portal | Al tocar el alta de una clínica nueva, su carga de datos, especialidades, servicios, formato regional, la firma que se ve o el portal |
| `.claude/rules/clinics/packages/services/persona-identidad.md`: Persona única, identidad y protección de datos | Al tocar la persona, su identidad, el alta desde fuera, los datos personales, quién decide por un paciente o los pedidos sobre sus datos |
| `.claude/rules/clinics/packages/services/consentimientos-papeles.md`: Consentimientos y papeles de salud | Al tocar consentimientos, órdenes, papeles de salud, lo emitido, la hoja membretada o los PDF del paciente |
| `.claude/rules/clinics/packages/services/formularios-salud.md`: Formularios y lo que dijo el paciente de su salud | Al tocar formularios, fichas de consulta, alergias, antecedentes o lo que falta saber de su salud |
| `.claude/rules/clinics/packages/services/atencion-clinica.md`: Atención, odontograma y registro clínico | Al tocar la atención, su firma, el odontograma, el periodontograma, la copia de la historia, las tomografías o el producto de la clínica |
| `.claude/rules/clinics/packages/services/reportes.md`: Inicio, avisos, reportes y Argos | Al tocar Inicio, los avisos, los reportes, las metas, Argos o sus cifras |
