---
paths:
  - "clinics/packages/clinic-app/src/routes/_org/settings.integrations*.tsx"
  - "clinics/packages/clinic-app/src/components/integrations/**"
  - "clinics/packages/clinic-app/src/components/whatsapp/**"
  - "clinics/packages/clinic-app/src/lib/integrations.ts"
  - "clinics/packages/clinic-app/src/lib/whatsapp.ts"
  - "clinics/apps/api/src/routes/whatsapp-signup.ts"
  - "clinics/apps/api/src/routes/webchat.ts"
  - "clinics/apps/api/src/routes/webhooks.ts"
  - "clinics/apps/api/src/routes/connections.ts"
  - "clinics/apps/panel/src/routes/whatsapp.conectar.tsx"
  - "clinics/apps/panel/src/components/whatsapp/facebook-signup.tsx"
  - "clinics/apps/api/src/lib/clinic-return.ts"
  - "clinics/apps/api/src/lib/meta-signed-request.ts"
  - "clinics/apps/api/src/routes/inbound-email.test.ts"
  - "clinics/apps/api/src/routes/inbound-email.ts"
  - "clinics/apps/api/src/routes/mailboxes.ts"
  - "clinics/apps/api/src/routes/meta-pages.test.ts"
  - "clinics/apps/api/src/routes/meta-pages.ts"
  - "clinics/apps/api/src/routes/webhooks.test.ts"
  - "clinics/apps/api/src/routes/whatsapp-own-app.test.ts"
  - "clinics/apps/api/src/routes/whatsapp-signup.test.ts"
  - "clinics/apps/worker/src/mailboxes.ts"
  - "clinics/apps/worker/src/meta-pages.ts"
  - "clinics/apps/worker/src/sender-mode.test.ts"
  - "clinics/apps/worker/src/sender-mode.ts"
  - "clinics/apps/worker/src/whatsapp-tokens.test.ts"
  - "clinics/apps/worker/src/whatsapp-tokens.ts"
---

# Integraciones y WhatsApp

Reglas de `clinics/apps/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `clinics/apps/`.

- Chat web (`/settings/integrations/webchat`, ADR 0076): una sola pantalla para el único chat de la clínica: estado («Instalado en…», «Desactivar» con confirmación), la línea con «Copiar código», «Enviar a quien hace mi web» y cómo pegarla, «Dónde responde» con «Permitir · Bloquear», «Opciones avanzadas» con su «Guardar» y al lado la vista previa en modo prueba con «Borrar esta prueba». El visitante usa `/embed` (sin nombre previo, burbujas con hora, «Enviado», «escribiendo…», «¿Dónde te avisamos?», Esc y campos de 16 px); `/embed/$connectionId` solo redirige. `public/chat.js` es lo único que se pega: deduce la clínica y la API de su dirección y no lleva configuración. Pregunta `/site` sin cuerpo (el sitio lo dice el navegador) y pasa el `ticket` que recibe a la ventana, que lo presenta al abrir la sesión. La lista de Integraciones mira el chat con `?peek=1`, sin crearlo.
- Integraciones (`/settings/integrations`): una fila por integración en tres líneas —estado en palabras, para qué sirve y la cuenta con su actividad, qué hace falta para conectarla o por qué necesita atención—. Lo que dice cada fila sale de `lib/integrations.ts`, que omite lo que el servidor no entrega en vez de suponerlo. WhatsApp, Chat web y el modelo abren su pantalla; Instagram, Messenger, Telegram y los buzones, su detalle en la superficie lateral. Un dato se pide con su nombre en palabras y, debajo, cómo se llama en el proveedor; desconectar confirma diciendo qué deja de funcionar. La fila mide por su contenedor: estrecha, queda una sola acción y se toca entera. El modelo dice «Responde» o «No responde» con `GET /api/agent/model`, la misma comprobación que el cajón «Encender Recepción», donde el canal y el modelo impiden encender. Ninguna pantalla de la clínica nombra variables de entorno ni el motivo técnico del proveedor.

- WhatsApp (`/settings/integrations/whatsapp`, `components/integrations/whatsapp/`; lo que dice sale de `lib/whatsapp.ts`): un solo número por clínica, así que la página no ofrece conectar otro (el servidor lo rechaza); sin conectar, una pantalla con los dos caminos —el botón de Facebook, que solo se dibuja si la instalación lo tiene, y los datos de la app de Meta en tres pasos—. El paso en curso sale del servidor (`/setup`: dirección verificada, primer mensaje) y la pantalla lo detecta sola, así que una conexión a medias se retoma donde quedó. Conectado: la tarjeta dice el número, el estado y, solo si el servidor los entrega, calidad y límite diario; «Cambiar la clave» pide solo las claves, y una conexión hecha con el botón no la ofrece: se vuelve a conectar con él y muestra sus pasos pendientes (`signup.pending`). Los mensajes van en dos grupos (los envía el agente —uno por línea que escribe, también «Retomar una oportunidad», y los tres avisos de «Recordar la cita»—, los envía el equipo) con el estado, el motivo y el «mientras tanto» que entrega el servidor; un aviso que WhatsApp pasó a promoción lleva «Meta lo considera promoción» y una plantilla de la cuenta que odentIA no sabe enviar, la frase del servidor (`promotion`, `unsendable`). `?mensaje=` abre un mensaje: «Cambiar el texto» de «Te espera» llega así. Un mensaje se ve, se edita y se crea en la misma superficie lateral: en el campo cada dato es su nombre entre corchetes y al servidor viaja por nombre (`toFieldText`, `toServerBody`); las reglas del texto no viven en la pantalla: la vista previa sale de `/messages/check` y cada comprobación que no pasa (con su `field`) se dice en su campo mientras se escribe y al enviar, como los rechazos al guardar. Nadie escribe ni lee un nombre de plantilla.

- WhatsApp con «Conectar con Facebook» (`/api/channels/whatsapp/signup`) existe solo con las cuatro `META_*` y nunca con `CHANNEL_VALIDATE_EXTERNAL=false`; la clave secreta de la app no sale de la API. Sus avisos llegan a una sola dirección, `/api/webhooks/meta/whatsapp`, que reparte cada cambio a su conexión y sigue el mismo camino que la dirección de cada conexión (`ingest` en `routes/webhooks.ts`): no duplicarlo. Lo que no es de ninguna conexión se descarta con registro y responde 200. La ventana de Meta se abre solo en el panel (`/whatsapp/conectar?org=<slug>`): Meta exige que el dominio de la página esté en su lista y la lista no admite comodín. En la clínica, `FacebookSignupButton` (`platform/src/components/whatsapp/facebook-signup.tsx`) no se dibuja si el servidor dice que no está habilitado y solo lleva al panel, en la misma pestaña. La página del panel (`panel/src/components/whatsapp/facebook-signup.tsx`) carga el SDK al abrirse, abre la ventana con el clic de esa página y envía el código a la misma `POST /api/channels/whatsapp/signup` con `x-odentia-org`: la membresía y el permiso los decide la API, no la dirección. Al terminar vuelve a `/settings/integrations/whatsapp?conectado=<id>`, que lo dice como conectado aquí; lo que falle se dice en el panel, con «Volver a intentar» y «Volver a» la clínica.
