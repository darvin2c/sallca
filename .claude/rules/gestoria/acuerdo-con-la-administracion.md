---
paths:
  - "gestoria/apps/api/src/contract*.ts"
  - "gestoria/apps/api/src/support.ts"
  - "gestoria/apps/api/src/demo-store/**"
  - "gestoria/apps/api/src/invoices.ts"
  - "gestoria/apps/app/src/plan.tsx"
  - "gestoria/apps/app/src/lib/plan*.ts"
  - "gestoria/apps/app/src/lib/support*.ts"
  - "gestoria/e2e/plan-and-support.spec.ts"
  - "gestoria/e2e/team-and-plan.spec.ts"
  - "gestoria/e2e/demo-store.spec.ts"
  - "gestoria/packages/db/drizzle/0009_reglas_acuerdo.sql"
  - "gestoria/apps/api/src/permissions.ts"
  - "gestoria/apps/api/src/account.ts"
  - "gestoria/apps/api/src/signature.ts"
  - "gestoria/apps/api/src/stores.ts"
  - "gestoria/apps/app/src/account.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/account/support.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/invitation/$id.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/plan.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/settings/team.tsx"
  - "gestoria/apps/app/src/team.tsx"
---

# El acuerdo con la administración

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## El acuerdo con la administración

- gestorIA le habla a la administración solo con `@shared/contract` (ADR 0211 y 0212), firmado
  con `GESTORIA_CONTRACT_SECRET`, en la misma entrada de la cuenta. Sin secreto no envía ni pregunta.
- Todo aviso va por `apps/api/src/contract.ts` a `contract_outbox`, en la misma transacción que lo
  que lo causó; nunca se envía directo. Su id es su clave y no cambia al reintentar. Un cambio de
  nombre, país o Dueño de la tienda llama a `noteStoreAccount`; todo cambio del equipo (alta,
  baja, rol) o del nombre, también a `noteStoreTeam` (ADR 0217): el equipo entero, que la cuenta
  usa para el selector de las clínicas y para no cerrar la cuenta del único Dueño.
- Lo que usó Sofi se cuenta con `countConversation`: una vez por conversación cada 24 horas, y sube
  a «pedido» si tomó uno. Lo de prueba nunca se cuenta. Solo el agente anota uso de conversaciones
  (`0009_reglas_acuerdo.sql`); una persona, solo el de una mirada suya de la IA de fotos (`0042`).
- La app nunca se detiene por la administración: se usa lo último guardado en `contract_state`;
  sin nada, se deja trabajar. Solo Sofi se detiene (`agentStopOf`), y solo en lo que se cobra; la
  conversación que no atiende (en pausa o apagada) pasa a «Espera a una persona» con su motivo.
- «Plan y pagos» es del Dueño (`plan`). Los textos los escribe gestorIA; la administración manda datos.
  Arriba, lo que se debe («Por pagar» con la cifra del cobro y su vencimiento); después el plan, el
  saldo usado y lo que pasó del saldo y el tope, tal como lo manda la administración (`budget`). El
  precio del plan no es «pagas X al mes»: esa cifra la manda la administración o no se dice.
  gestorIA no suma, no calcula impuestos ni precios; el total de cada cobro es el suyo. «Subir
  comprobante» se nombra solo donde está el botón (`receiptHere`). Los movimientos por venta llegan cuando el
  acuerdo los mande: hasta entonces, un `EmptyState` que dice qué se verá, sin filas
  inventadas. El 1 % sale del total, con el envío, de cada venta completada (pagada y
  entregada, o despachada por agencia con su número), venga de donde venga; lo devuelto se
  descuenta. Ningún texto dice que algo cuenta para el 1 % por su origen: el origen es para medir. Se pregunta desde la Ayuda de la cabecera, escribiendo a soporte, no con un
  formulario en la página; «Pedir otro tope» abre la Ayuda con ese mensaje ya escrito
  (`openSupportRequest` de `@shared/ui-patterns`), que la persona completa y envía.
  El comprobante de un cargo sale en su aviso (`pago.comprobante`), mirado por su contenido.
- Lo enviado se borra de la bandeja a la semana (`purgeOutbox`), menos el último `cuenta.abierta`.
- Lo que pide la administración (ADR 0214) llega a `/acuerdo/pedidos` y se aplica en
  `apps/api/src/contract-orders.ts`, una vez por su clave (`contract_request_receipt`), con las
  reglas de la tienda: nunca sin Dueño. Responde «hecho» o «falló» con su motivo.
- Soporte de gestorIA entra solo con el sí del Dueño o un Administrador (`support.ts`), con su
  cuenta, solo a mirar (`support` en `permissions.ts`) y hasta que vence o lo sacan. No es del equipo:
  `inStore` lo reconoce por su entrada vigente. Un permiso nuevo de solo lectura se le suma solo
  si leer con él no escribe nada.
- Soporte mira solo desde la administración (ADR 0219): su lugar exige la entrada vigente y la
  marca `staffVerified` del token (la sesión pasó el código del personal), en `/api/me` y en
  `seatIn` a la vez. A quien tuvo una entrada, el servidor le dice cómo está la suya
  (`supportStateOf`); a cualquier otra persona, 404. «Salir» termina solo la entrada, nunca la
  sesión. Ventas ve solo quién mira y hasta cuándo; soporte no ve la lista de soporte.
