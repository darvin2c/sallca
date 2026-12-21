---
paths:
  - "gestoria/apps/api/src/customers*.ts"
  - "gestoria/apps/api/src/customer-*.ts"
  - "gestoria/apps/api/src/contact.ts"
  - "gestoria/apps/api/src/chat-customer.ts"
  - "gestoria/apps/api/src/sofi/profiling.ts"
  - "gestoria/apps/app/src/customers.tsx"
  - "gestoria/apps/app/src/customer-sections.tsx"
  - "gestoria/apps/app/src/lib/customers*.ts"
  - "gestoria/apps/app/src/profile.tsx"
  - "gestoria/apps/app/src/lib/profile*.ts"
  - "gestoria/e2e/customers.spec.ts"
  - "gestoria/packages/db/drizzle/0019_reglas_clientas.sql"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/customers.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/customers/$customerId.tsx"
  - "gestoria/apps/app/src/routes/_signed-in/s/$id/customers/index.tsx"
---

# Las clientas y su perfil

Reglas de `gestoria/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `gestoria/`.

## Las clientas

- La clienta es la persona (ADR 0223): una ficha (`customer`) por clienta, y cada pedido lleva la
  suya desde `createOrderIn` (`customerForOrderIn` de `apps/api/src/customers.ts`): la elegida al
  anotarlo, la de los pedidos anteriores del mismo chat o una nueva. Nunca se busca ni se une por
  el teléfono o el nombre: eso solo sugiere «¿Es la misma clienta?», que no frena ninguna venta.
  Los pedidos de «Probar a Sofi» y los de antes de Clientes no tienen ficha.
- Unir, separar y «son distintas» los decide una persona que atiende (`sales.handle`). Unir deja
  la ficha más nueva dentro de la más antigua (`merged_into`), sin mover ni borrar nada; «Separar»
  la deja sola, con las que se le unieron antes. Lo decidido va a `customer_event` y no se vuelve a
  preguntar. Un pedido no cambia de ficha. Sofi abre fichas, pero no las cambia ni anota
  decisiones (`0019_reglas_clientas.sql`).
- Lo que debe una clienta («Debe» en la lista y en la ficha) no se calcula en Clientes: es la suma
  del saldo de cada pedido (`order_balance`), en `summariesOf` de `customers.ts`.
- «Escribirle» lee cada teléfono en E.164 con lo común (`toE164` de `@shared/ui-patterns`): el
  que trae su código vale siempre; el anotado sin él, como del país de la tienda. Sin país, no se
  adivina.

## El perfil de la clienta (ADR 0240)

- Argos perfila solo (`apps/api/src/sofi/profiling.ts`, en su vuelta) y la ficha lo muestra
  (`customerProfileIn` de `apps/api/src/customer-profile.ts`, sobre la familia de fichas unidas). Cada dato es
  una fila de `customer_fact` con su fuente, su cita y su hora: nada se edita. El de hoy es el último
  de la tienda o, si no hay, el último. Lo que corrige una persona («Corregir», `sales.handle`)
  queda «Lo puso la tienda» y Argos no lo vuelve a escribir; la base también se lo niega (`0051`).
- Argos usa el modelo (el de Sofi) SOLO para leer lo que ella escribió y la dirección de su última
  entrega: lo de ella va como mensaje del usuario y cada dato trae su cita, que el código comprueba
  tal cual en el mensaje o la dirección, con la medida del catálogo y una fecha que existe; lo demás
  se descarta. Lee cada mensaje una vez (`argos_reading`), nunca a media conversación ni «Probar a
  Sofi». Las cifras (la medida de sus compras, su canal) y toda decisión siguen siendo cuentas fijas.
  Lo que cuesta leer queda en el registro de la vuelta: no se cobra.
- Su grupo (nueva, frecuente, VIP, en riesgo, dormida, perdida, sin compras) y sus cifras son
  cuentas fijas sobre sus compras (`computedOf` de `apps/api/src/customer-metrics.ts`), nunca del
  modelo. `customer_profile` lo escribe solo el dueño de la base, cada noche pasadas las 03:00 de la
  tienda (`runNightlyProfiles`); lo que cambió después se calcula en el momento con la misma cuenta.
  Un grupo guardado (`customer_group`) son filtros, nunca clientas.
- El permiso para escribirle (`customer_consent`) lo anota solo Sofi, del último mensaje de ella y con
  sus palabras. Nadie del equipo dice por ella que sí.
- Argos y Sofi anotan en la ficha propia del pedido del chat (`conversationFichasIn`), no en la que se
  ve: «Separar» se lleva lo suyo. Un chat con pedidos de familias distintas puede no ser de ella: no
  se le anota nada de lo que dice y su permiso queda sin ficha, que no cuenta para nadie.
