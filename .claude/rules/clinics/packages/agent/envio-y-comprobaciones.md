---
paths:
  - "clinics/packages/agent/src/verify.ts"
  - "clinics/packages/agent/src/verify.test.ts"
  - "clinics/packages/agent/src/claims.ts"
  - "clinics/packages/agent/src/claims.test.ts"
  - "clinics/packages/agent/src/language.ts"
  - "clinics/packages/agent/src/language.test.ts"
  - "clinics/packages/agent/src/treatment.ts"
  - "clinics/packages/agent/src/channel-format.ts"
  - "clinics/packages/agent/src/channel-format.test.ts"
  - "clinics/packages/agent/src/graph.ts"
  - "clinics/packages/agent/src/run.ts"
  - "clinics/packages/agent/src/two-currencies.test.ts"
  - "clinics/packages/agent/src/tools.ts"
  - "clinics/packages/agent/src/treatment.test.ts"
---

# Envío de respuestas y comprobaciones previas

Reglas de `clinics/packages/agent/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `clinics/packages/agent/`.

- El interlocutor solo recibe lo enviado con `send_reply` o con el `message` de `request_human_handoff`. El envío va solo en su paso (junto a otras herramientas no se ejecuta y el modelo debe repetirlo; solo lo que guarda lo que dijo, `MEMORY_TOOLS` de `graph.ts`, puede ir con `send_reply`) y cierra el turno cuando el mensaje sale o queda pendiente de decisión; si falla, el turno continúa para reproponer o derivar. El agente no elige plantillas (ADR 0040): no tiene herramienta de plantillas y, fuera de las 24 horas, el sistema envía «Retomar la conversación» (`resumeConversationBySystem`) y el turno termina; si no está aprobada no sale nada y el caso pasa a una persona con lo que dice «Te espera» (`windowClosed`: no se intenta el aviso).
- Justo antes de enviar (`send_reply`, `despedirse_y_cerrar`), `agentReplyBlockedReason` vuelve a leer la conversación: si mientras el modelo redactaba el equipo la tomó o la cerró, no sale nada, la corrida queda `omitida` (`team-took-over`) y no se cobra. La clave de un mensaje es disparador + herramienta, no el texto: un reintento con otra redacción no manda un segundo mensaje. Ningún agente se calla por un tope (ADR 0085): quien escribe mucho sigue atendido. El único límite es el presupuesto del mes de la clínica: al llegar, quien no estaba conversando pasa al equipo con el mensaje fijo del presupuesto (`budgetNotice`), sin modelo ni cobro y una sola vez por persona y día (`contactHadRunToday`); lo que siga escribiendo ese día lo ve el equipo (`omitida` · `presupuesto-ya-avisado`). Lo que ya empezó se termina. Imagen, archivo o audio sin transcribir llegan al modelo dichos como tales («Envió una imagen que no puedes ver…»), nunca como «[adjunto]».
- Antes de enviar (ADR 0104), una vez por corrida cada una, se pide reescribir lo que va en otro idioma (`languageOf`), lo que tutea a quien escribe de usted (`treatmentOf`), lo que dice que el equipo lo verá o que se anotó sin que conste (`claimsOf`, con lo hecho en esa corrida y lo que ya tiene el caso), lo que dice que la cita quedó reservada mientras la que propuso espera su sí (`booked`, con `awaitingYes`: una cita reservada en su enlace, por recepción o en otra atención no espera nada), lo que en el chat web dice que guardó su WhatsApp o su correo, que el equipo ya lo tiene o que ya lo dejó, sin que haya por dónde avisarle (ni `guardar_contacto` lo guardó en esa corrida ni lo permite `webchatReplyRoutes`; también en el aviso de un pase y en la despedida; el pedido nombra `guardar_contacto` solo si el paso la tiene a la vista, `offeredTools`), lo que pregunta su nombre dos veces (`nameQuestionsIn`) y lo que vuelve a empezar con «Entiendo…» o a decir «anoté que…» en la misma atención (`formulasIn`). Con el caso ya en el equipo, un pedido de reescribir no cierra el turno con el aviso fijo: vuelve al modelo (`rewriteAsked` en `routeAfterTools`). Son comprobaciones por forma, como `verifyReply`: no garantizan una buena respuesta. Lo que espera el sí del interlocutor se pregunta y nunca se afirma antes (`ASK_YES` de `tools.ts`, por acto); a quien la clínica aún no puede reservarle con su sí, su enlace con la hora que eligió (ADR 0109); no se le repite a cada «ya», pero si lo pide de nuevo, la misma herramienta se lo vuelve a pedir al servicio, que da el mismo enlace vivo con su referencia, para escribírselo tal cual: el historial lo muestra sin token y copiado de ahí no abre. Un `serviceId` que no es de la clínica se rechaza antes de proponer o dar el enlace.
- Una corrida por mensaje entrante que deja el hilo sin respuesta ni derivación queda `sin_respuesta` y avisa al equipo; nunca se registra `ok` ni apaga el agente del hilo. Si el modelo escribe texto sin herramienta, antes de darla por sin respuesta recibe una sola vez por corrida el aviso de que no salió (`UNSENT_TEXT` en `graph.ts`) y vuelve a escribir; si aun así no envía, sigue el «Dame un momento» de ADR 0050. Con el caso derivado o el hilo ya respondido (también por ese «momento») no se avisa, y el texto nunca sale tal cual. Lo que lanza una herramienta vuelve al modelo como mensaje de error: no reintenta la corrida.
