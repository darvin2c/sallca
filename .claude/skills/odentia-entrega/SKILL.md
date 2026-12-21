---
name: odentia-entrega
description: Llevar un cambio de las clínicas (odentIA, latidIA, vistIA), de gestorIA, de la administración o de la web de punta a punta en un solo PR, hasta que esté unido y desplegado en producción. Pone las puertas propias de este negocio (lienzo aprobado, pruebas, revisión, pasada de QA, capturas y el sí del usuario) y deja el cómo programar a Ponytail y pstack. Usar cuando se aprueba un lienzo («aprobado», «empieza», «implementa el lienzo»), cuando piden construir una función nueva o corregir un error reportado, aunque no mencionen PR ni merge. No usar para preguntas, ideas o estudios sin construir, ni para una etapa suelta como «corre las pruebas» o «revisa este diff».
allowed-tools: Bash(node "${CLAUDE_SKILL_DIR}/scripts/pstack.mjs")
---

# Entregar un cambio

El recorrido de un cambio desde que se decide hasta que está en producción. Aquí están las puertas y lo que es propio de este negocio; las reglas de cada área siguen en su `AGENTS.md`, que se lee antes de tocarla. Las rutas parten de la raíz del repositorio.

## Lo que no se salta

Vale siempre: con plugins o sin ellos, en Claude o en Codex, y aunque la conversación se haya resumido.

1. **Un solo PR** con todo lo pedido. Termina cuando está unido y su despliegue comprobado, no cuando se abre. No se divide en fases ni se deja la mitad para otra sesión.
2. **Unir es desplegar a producción, y pide el sí del usuario.** Pedir esta skill autoriza la rama, los commits, subirla y abrir el PR; no autoriza unir. «Únelo al terminar», dicho al pedir el trabajo, es ese sí, salvo con algo en rojo o una medición que falta o no mejoró. Claude Code pregunta antes de unir; ese permiso lo da el usuario, y no se busca otro camino para unir sin él.
3. **Sin lienzo aprobado no se programa** una pantalla o un recorrido que admite más de una forma razonable.
4. **Nadie revisa lo suyo:** un revisor nuevo lee el diff.
5. **No se pide el sí sin haber mirado cada pantalla que cambió**, a 1440 y a 390, en sus capturas.
6. **No se pide el sí con un error propio abierto**, ni sin el informe de `voz-ux` cuando le tocaba, ni con un hallazgo alto suyo abierto.
7. **Lo que no corrió no pasó.** Se dice qué no se comprobó, sin suavizarlo.
8. **El repositorio es público.** Un fallo de permisos, de aislamiento o de datos va solo al informe privado y se le avisa al usuario; nunca a un PR, un commit ni un issue. Tampoco van datos de personas reales.
9. **Ningún mensaje sale a una persona real** y nada real se toca a mano sin permiso: producción, la base, los contenedores de otras sesiones.
10. **No se borra una columna o tabla en el mismo despliegue que deja de leerla:** `migrate` corre antes de levantar la API y el worker, y la versión anterior se quedaría sin poder leer. Se borra en otro PR, con este ya en producción.
11. **El sistema no decide lo clínico:** muestra el hecho y, como mucho, «Sugerencia: …» (ADR 0221).

## Cómo se programa

Con Ponytail, activo en toda la sesión, y con el método de pstack:

- **Un error** se reproduce en la superficie donde falla (la pantalla, la API o una prueba) y su causa se busca descartando hipótesis con lo que se ve al correr, no adivinando. La prueba que falla va en un commit antes del arreglo, y se arregla lo mínimo que esa evidencia justifica.
- **Una función** empieza por recorrer el área que toca y por elegir la forma de los datos antes de escribir lógica: un estado o una tabla antes que banderas sueltas. Se construye en unidades pequeñas que se comprueban y se commitean una por una.
- **Ordenar código sin cambiar lo que hace** empieza por una prueba que fija lo que hace hoy, y sigue en pasos chicos que la mantienen en verde. Una API que cambia de forma se cambia en todos los que la llaman, y la vieja se borra en el mismo cambio.
- **Lo que no se vio funcionar en la superficie real no pasó.**
- **El código lo escribe esta sesión.** Un subagente sirve para trabajo en paralelo o para revisar sin haber escrito, no para que escriba mejor. Nada de `arena` ni de paneles de varios modelos sin que el usuario lo pida. El modelo de cada papel está en `.claude/rules/pstack-models.md`.
- Los comentarios dicen el porqué y citan su ADR, así que `no-comments` no se usa. Lo que se escribe para la gente va en español simple, no en el formato de pstack.

Para profundizar, las skills de pstack se leen del disco, en `<pstack>/skills/`, porque la herramienta `Skill` las rechaza: `tdd/SKILL.md` para la prueba que falla primero, `why/SKILL.md` para la historia de una regresión, `how/SKILL.md` para entender un área, `blast-radius/SKILL.md` para qué rompe un cambio y `benchmark-checklist/SKILL.md` para medir algo lento. Sus playbooks (`poteto-mode/playbooks/`) no se siguen, porque delegan el código. Están escritas para Cursor: las equivalencias están en `<pstack>/docs/harness/claude-code.md`.

!`node "${CLAUDE_SKILL_DIR}/scripts/pstack.mjs" || echo "No se pudo ubicar pstack: sigue con las etapas."`

Si arriba se ve un comando y no la carpeta de pstack, tu herramienta no lo corre al abrir la skill: se corre a mano, `node .claude/skills/odentia-entrega/scripts/pstack.mjs`. Sin pstack (en Codex no hay), lo de este apartado vale igual.

## El gasto

- **Esfuerzo medio** en la sesión y en cada subagente (bajo en el verificador); nunca xhigh ni max. **Subagentes en Sonnet**, y el verificador en Haiku. Opus o Fable solo para una revisión que lo necesite, como la de un cambio donde una regla del negocio se puede perder sin que nada falle, y se dice por qué.
- **Ningún subagente de horas.** Cada uno hace una tarea corta y termina, con pocas capturas: cada imagen se vuelve a leer en cada paso.
- **No se espera más de 15 minutos** a que haya memoria o levante la demo. Lo que no se pudo correr se dice en el PR, y cuentan los recorridos del CI.

## Cuándo se detiene

Solo en estos casos; en el resto sigue sin pedir permiso. Si el trabajo ya empezó, se ubica la etapa por el lienzo, la rama, el PR y el CI y se sigue desde ahí.

- Hay una decisión que depende del producto, o un lienzo nuevo que espera el visto bueno.
- El lienzo aprobado choca con una regla vigente o con los permisos, o se equivoca en dinero o firmas: lo dice con el caso concreto y propone cómo seguir. Una diferencia menor se resuelve y se informa.
- Se va a gastar en una medición con el modelo real: dice cuántas rondas y el costo aproximado.
- Hay que tocar algo real a mano.
- Todo está listo para unir. Después del sí no se vuelve a esperar.

Cada parada pide una sola cosa, con una recomendación, para responder en una línea, y dice qué cambia para la persona, no qué archivo se tocó.

Si el usuario pide ver o revisar un PR listo, se le muestra tal cual: nada extra sin preguntar.

## Por dónde entra cada cambio

La mesa corre solo si el usuario la pide. La QA antes de entregar es una sola vuelta por PR.

| Qué llega | Lienzo | QA antes de entregar |
|---|---|---|
| Lienzo aprobado, o una entrega que una ronda de `odentia-qa` dejó lista | Ya está. Se mira que `main` no cambió lo que da por hecho | La pasada y la crítica de UX |
| Función nueva que cambia una pantalla o un recorrido | Si hay más de una forma razonable | La pasada y la crítica de UX |
| Función pequeña dentro de un patrón que ya existe, o mover algo de lugar | No | La pasada y la crítica de UX |
| Error | No | La pasada y la crítica de UX, sobre los pasos del error |
| Una página de la web (`clinics/apps/web` o `gestoria/apps/web`) o su texto. Antes de escribir, la lista de lo que la app hace de verdad («Una página de la web», en `.claude/skills/odentia-qa/references/mesa.md`) | Solo si estrena un diseño y hay más de una forma razonable | Comercial y auditor, en una sola vuelta |
| Cambio interno, sin efecto visible | No | Ninguna: bastan las pruebas y la revisión |
| Cambio de la administración (`admin/apps/web`) | Si cambia una pantalla y hay más de una forma razonable | Ninguna voz, porque la usa nuestro equipo: la recorre quien implementa. Lleva siempre `security-review`, porque ve todas las clínicas |

Un error se explica antes de arreglarlo: qué le pasó a la persona y de qué es (falló el modelo o una regla nuestra), en palabras simples. Si la causa no está comprobada, se dice así. Si afecta a una persona real, se dice primero quién debe avisarle. Después se arregla sin esperar respuesta, salvo que el arreglo sea una decisión de producto.

## Las etapas

Cada una aplica solo si el cambio la necesita; la que se salta se dice en el PR.

### 1. La mesa

Solo si el usuario la pide, para una función nueva o un recorrido que cambia y no tiene lienzo. Como máximo dos voces: el novato y la del riesgo mayor. Se sigue `.claude/skills/odentia-qa/references/mesa.md` y no se programa hasta cerrar el acta. Una voz simulada no es una clínica real: lo que diga nunca se presenta como evidencia.

### 2. El lienzo

Con `odentia-ux` y `.claude/skills/odentia-ux/references/lienzo.md`. Espera el visto bueno. Si aprueba solo algunas decisiones, se construyen esas y las demás quedan como pendientes.

### 3. Simplificar

- Ponytail hace la pregunta de si cada cosa hace falta. Lo nuestro: nada obligatorio que trabe firmar, atender, vender o cobrar (lo opcional va como aviso), y lo legal no frena el diseño, queda anotado como pendiente.
- Lo que nadie pidió queda como pendiente en el PR. Nada que toque lo clínico entra sin que el usuario lo pida.
- Si es demasiado para un PR, se recorta aquí y se dice en la parada del lienzo, antes de programar. Lo de dinero o firmas va en sus propios commits y el PR lo nombra.

### 4. Implementar

Rama nueva desde `origin/main`, con `git fetch` antes. Commits en español: `feat(scope): descripción`.

En las clínicas, toda corrección vale para los tres productos. Se averigua si la lógica vive en lo común (`clinics/packages/services`, `clinical`, `clinic-app`) o tiene variante (`src/dental/`, `src/medical/`, `src/optical/` y las apps `dental-clinic`, `medical-clinic` y `optical-clinic`), se cubre cada una y el PR dice cómo quedó.

| Si cambia | Va en el mismo PR |
|---|---|
| Una pantalla, un botón o un permiso | La guía de la Ayuda: en las clínicas, `clinics/packages/services/src/help-guide.ts` y el `help.ts` de cada producto; en gestorIA, `HELP_SCREENS` |
| Una pantalla o entidad nueva | La demo: `seed-demo.ts`, o `seed-common.ts` si sirve a todos |
| Una composición compartida | Su story, y en su propio PR si vive en `shared/` |
| Tablas o reglas de la base | Migración nueva con su `GRANT` y RLS (`clinics/packages/db/AGENTS.md`; en gestorIA, «Límites» de `gestoria/AGENTS.md`) |
| Una variable de entorno | `turbo.json`, y su valor de producción en «Al desplegar» |
| Una decisión transversal con alternativas reales | Un ADR breve (`docs/decisions/README.md`) |
| Un archivo nuevo de un tema (pantalla, ruta, trabajo del worker) | Su ruta en los `paths:` de la regla de ese tema, para que la cargue |
| Una regla nueva que ya rige | El archivo de su tema en `.claude/rules/<área>/`, o el `AGENTS.md` del área si vale para todo el área, en el lugar de la que reemplaza |

Los textos que ve la gente no nombran ADR, issues ni «decisión N».

### 5. Probar

- Un error se reproduce primero con una prueba que falla sin el arreglo. El CI frena un PR cuyo título empieza con `fix` y cambia código de `clinics/`, `gestoria/`, `shared/` o `admin/` sin una prueba nueva o cambiada (`scripts/ci-prueba-del-arreglo.mjs`). Si de verdad no se puede probar (un texto, un estilo), la descripción lo dice en una línea propia, «Sin prueba: » y el motivo, y se vuelve a correr el CI.
- `pnpm --filter @<sistema>/<paquete> typecheck|test` de los paquetes tocados; si cambió una pantalla de las clínicas, también `pnpm --filter @shared/ui-patterns test`.
- Los recorridos afectados: `pnpm e2e <specs> --workers=2`. La batería completa la corre el CI; antes de una larga aquí, se mira cuántos contenedores quedan y que `pnpm dev` esté apagado.

### 6. Revisar con ojos nuevos

- Un solo revisor: `code-review` en nivel `medium`, o un subagente Sonnet que reciba el diff sin tus conclusiones. `ponytail-review` solo si el diff es grande (más de unas 400 líneas), y sus hallazgos no se publican en el PR.
- `security-review` si toca permisos, RLS, tokens, enlaces públicos o archivos subidos.
- Buscar en el diff todo texto que decida lo clínico («no hace falta avisarle», «no es urgente», «debe…») y cambiarlo por el hecho (ADR 0221). Va en el encargo de cada subagente que escribe o revisa.

Se corrige lo real y se repiten las pruebas de lo que cambió. Lo que no se corrige va al PR con su motivo.

### 7. La pasada antes de entregar

Con el cambio probado y revisado, y al día con `origin/main`, se levanta la rama en local (`entorno.sh up <ronda> <sistema>`, de `odentia-qa`) y se lanzan **dos subagentes a la vez**, los dos en Sonnet y esfuerzo medio:

- **`voz-pasada`**: recorre solo lo que cambió y los casos con su criterio (los del lienzo, del acta o del error), a 390 y a 1440. Tope: 20 minutos y 6 capturas.
- **`voz-ux`**: la crítica de diseño y la QA de UX («Antes de entregar» de «Diseño UX» en `.claude/skills/odentia-qa/references/voces.md`). Con lienzo, compara cada pantalla y cada interacción: lo que no es como el lienzo es un hallazgo alto, aunque funcione. Tope: 25 minutos y 8 capturas.

La ficha de cada una trae las direcciones y las cuentas, la lista de lo que cambió, los casos, las preguntas para la Ayuda y, si hay, el lienzo. Otra voz entra solo si el usuario la pide, o una sola más (clínica o el auditor) cuando el cambio toca de verdad lo clínico o los cobros de una función nueva, en la misma vuelta.

Sus informes van en `~/odentia-qa/<fecha>-entrega-<rama>/`, fuera del repositorio. Con lo que devuelven, quien implementa comprueba cada hallazgo en el código o en la pantalla, y entonces:

- **Lo rompió o lo dejó a medias este cambio:** se corrige, se repiten las pruebas y `voz-verificador` repite en pantalla solo esos pasos hasta que pasan. La pasada no se vuelve a lanzar.
- **Ya estaba antes:** pendiente en el PR, salvo lo de permisos, aislamiento o datos (punto 8 de arriba).
- **Es una decisión de producto:** a la parada del sí, con su recomendación.
- **«Para el catálogo»:** se suma a `.claude/skills/odentia-qa/references/` en este PR.

**Las capturas del PR** las toma quien implementa al final, con `qa.mjs`: cada pantalla nueva o cambiada, a 1440 y a 390, con datos de la demo, nunca de una clínica o tienda real. Se miran una por una; si algo se ve mal, cortado o distinto del lienzo, se corrige y se vuelve a capturar.

Si la sesión tiene varios PR abiertos del mismo sistema, se juntan en uno antes de la pasada («Varios PR de una sesión», en `odentia-qa`).

### 8. Medir a los agentes

Solo si cambia lo que un agente lee o puede hacer: prompt, herramientas, camino o modelo. Se sigue `references/medir-agentes.md`, al final, sobre el código ya revisado.

### 9. El PR

Se sigue `references/pr.md`: las secciones, cómo se suben las capturas y cómo ponerse al día con `main`. Se espera el CI con `gh pr checks --watch`; si falla, se lee el registro y se corrige la causa.

### 10. Pedir el sí y unir

Antes: «Lo que el usuario corrigió», abajo. Con todo verde y las pantallas vistas, se envía el resumen de `references/pr.md` y se espera. Con el sí, `gh pr merge <número> --squash`.

### 11. Seguir hasta producción

`main` corre lo afectado y recién después despliega: `gh run list --branch main --limit 5` y `gh run watch <id>`.

- `deploy`, `deploy-gestoria` o `deploy-web` en `skipped` o en rojo: no llegó todo, y producción sigue con la versión anterior. Se dice enseguida y se corrige con un PR de arreglo, el único otro que abre la entrega.
- `deploy` en `success` no basta: si `main` avanzó, la corrida termina bien sin desplegar. Se mira que «Desplegar el commit verificado» haya corrido en un commit que incluya el tuyo.
- Los pasos a mano de «Al desplegar» se confirman con el usuario antes de tocar producción. La semilla no corre ahí: los precios y lo incluido se cambian en los cuatro planes.
- Se abren en producción, solo leyendo, las pantallas que cambiaron (`odentia32.com`, `latidia72.com`, `gestoria24.com`). Si una falla, se le dice al usuario enseguida y se corrige antes de cerrar. Lo que pide entrar a una cuenta real se dice como no comprobado.

### 12. Cerrar

- Apagar `pnpm dev` y la demo (`entorno.sh down <ronda>`), borrar los contenedores propios y devolver lo que las herramientas reescriben. Los de otras sesiones no se tocan.
- Lo que quedó fuera va al informe como pendiente y, si la herramienta tiene memoria, también ahí, con las decisiones por tomar y en qué va el lienzo. No se empieza otro PR sin que lo pidan.
- Informar: el PR unido, el commit desplegado, qué cambia para la persona, qué no se comprobó y qué quedó pendiente.

## Lo que el usuario corrigió

Así se mantiene solo este método. Antes de pedir el sí se repasa la conversación: cada corrección del usuario, y cada error que se escapó hasta él, termina en un solo lugar y en este mismo PR. Se toma el primero que sirva:

1. **Algo que falla solo:** un tipo, una prueba, o un chequeo en `.claude/checks/`. Se comprueba que atrapa el error que lo motivó.
2. **Una línea en la skill o el `AGENTS.md` que la habría evitado**, en el lugar de la que estaba mal. Se busca primero si la regla ya existe: si existe y no se cumplió, no se repite más fuerte; sube al punto 1 o se aclara.
3. **Nada**, si fue un caso único. Se dice en una línea.

Se escribe la regla general, sin nombres, fechas ni citas. Lo que ya no rige se borra en el mismo cambio. Si lo corregido no toca lo de este PR, igual va aquí, en su propio commit.
