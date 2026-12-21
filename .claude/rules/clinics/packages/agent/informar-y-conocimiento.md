---
paths:
  - "clinics/packages/services/src/agent-clinic-info.ts"
  - "clinics/packages/services/src/agent-clinic-info.test.ts"
  - "clinics/packages/agent/src/embeddings.ts"
  - "clinics/packages/agent/src/decision/knowledge.ts"
  - "clinics/packages/agent/src/decision/eval-knowledge.ts"
  - "clinics/packages/agent/src/busqueda.eval.ts"
  - "clinics/packages/agent/src/catalogo.test.ts"
  - "clinics/packages/agent/eval/busqueda-clinica.json"
  - "clinics/packages/agent/eval/conocimiento-banco.json"
  - "clinics/packages/services/src/agent-search-index.ts"
  - "clinics/packages/agent/src/graph.ts"
  - "clinics/packages/agent/src/channel-format.ts"
---

# Informar, vender y conocimiento de la clínica

Reglas de `clinics/packages/agent/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `clinics/packages/agent/`.

- Buscar dentro de la clínica para el equipo (ADR 0066): cuando un agente interno (Administrador, asistente clínico) necesite buscar personas, citas o cualquier cosa de la clínica, su herramienta llama a `searchEverything` con los permisos de quien pregunta; no una búsqueda propia. Recepción, que habla con pacientes, no la usa: solo ve a su interlocutor y lo que la clínica ofrece.
- Informar (ADR 0021, `agent-clinic-info.ts` de los servicios): horario de atención por sede derivado de los horarios del equipo, profesionales con especialidades y días, servicios y promociones vigentes con su precio dicho como la clínica lo eligió (`formatAgentPrice`). Una clínica chica entra entera en el prompt; una grande lleva solo su índice por especialidad («Especialidad: servicio, servicio…», sin precio ni id) y cada servicio se consulta con `buscar_en_la_clinica`; una búsqueda sin resultado deja la pregunta en «Por revisar» de Aprender (ADR 0123). Con «Informar» apagado no llegan precios, promociones, profesionales, medios de pago ni respuestas oficiales, y los servicios llegan solo para agendar (nombre, id y duración); nunca «Sin servicios publicados» si existen. Nunca el tarifario (ADR 0038): hasta `PRICES_PER_CONVERSATION` servicios con precio por conversación; lo cuenta `checkReply` con el servicio de cada importe (`subject` de la comprobación, guardado en la traza) y no deja salir uno más. La búsqueda por significado (`embedder` del runtime, `rankByMeaning`) solo ordena identificadores; lo que se dice se lee de la base al momento, y la frase se vectoriza fuera de la transacción. Sin vectorizador o si falla, se busca por palabras. Con «solo con evaluación» el número no llega al modelo; con «desde», `verifyReply` no deja salir el importe sin «desde». `enviar_enlace_cita` está en `always`: con Agendar apagado es la vía para sacar una cita. Con segunda moneda (ADR 0135), cada importe va en su moneda y, si es la otra, con lo que vale hoy (`formatOrgMoneyToday`: «USD 1,000.00 (hoy, unos S/ 3,750)»), siempre como aproximado y sin prometer ese cambio (`TODAY_VALUE_RULE`); sin ella lo que lee el modelo no cambia ni un carácter.
- Vender sin decir nada falso (`SELLS` en `graph.ts`): con «Informar» encendido, la promoción vigente que aplica se ofrece aunque no la pidan, dicha como promoción, con su precio, el ahorro y la fecha de fin que trae el dato (`formatAgentPromotion` calcula el ahorro para que la comprobación lo admita), y con un paso siguiente; nunca urgencia, cupos ni condiciones inventadas. Formato por canal (`channel-format.ts`): solo WhatsApp lleva negrita (`*así*`: nombre de la promoción, precio y fecha de fin); en los demás canales `formatForChannel` quita las marcas antes de enviar. Emojis según la voz de la clínica (`emojis`): con «No usar» el prompt lo pide y `formatForChannel` los quita (`stripEmojis`) en toda respuesta y aviso; con «Pocos», uno como mucho y nunca en lo delicado, solo por el prompt. La regla del canal va con lo del hilo, no en el prefijo estable. Idempotencia por mensaje/herramienta/payload; actor, motivo y efecto previsto auditables.

- Conocimiento: al agente solo llega lo publicado y vigente (`listActiveKnowledge`), todo y sin tope. Sin modelo de decisión van todas las respuestas si caben en el bloque y, si no, el índice; con él, el bloque estable lleva el índice y el texto de los temas va en la parte del turno (no rompe el prefijo común). Una búsqueda sin resultado deja la pregunta en `agent_knowledge_gap`, de donde entra a «Por revisar». Los importes llevan su moneda (`formatOrgMoney`): nunca presentar como soles una tarifa en otra moneda.
