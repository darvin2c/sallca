# odentIA

Plataforma odontológica inteligente, centrada en el cliente y omnicanal. Monorepo pnpm 9.15 + Turbo; Node >=24 y TypeScript strict. Comentarios, errores y commits en español (`feat(scope): descripción`).

## Primero, la skill

Antes de la primera búsqueda en el código se abre la skill de lo que piden, con la herramienta `Skill` o leyendo `.claude/skills/<nombre>/SKILL.md`. El código dice cómo está hecho; la skill, qué necesita el negocio y qué ya decidió el usuario.

| Piden | Se abre |
|---|---|
| Construir algo o corregir un error, aunque parezca chico | `odentia-entrega` y la del negocio que toca |
| Una idea, una propuesta o una duda de gestorIA, su vitrina o Reparto | `negocio-gestoria` |
| Lo mismo de odentIA, latidIA o vistIA | `negocio-clinicas` |
| Cambiar o revisar una pantalla, o un lienzo | `odentia-ux` y la del negocio que toca |
| Una ronda de QA, sin corregir de paso | `odentia-qa` |
| Stack, topología, tenancy, proveedores o storage | `docs/arquitectura.md` |
| Traer los datos de una clínica nueva | `odentia-carga` |

Programar lo saben los plugins Ponytail y pstack; donde choquen, mandan las nuestras. Unir a `main` despliega a producción: ninguna skill ni plugin une sin el sí del usuario. Claude Code pregunta antes de unir (`.claude/settings.json`), y GitHub no deja cambiar `main` sin un PR que tenga el estado `ci/codigo-probado`.

## Visión del software

Ser una plataforma que conecte la relación con el cliente y el trabajo de la clínica, con un agente que orqueste sus capacidades y una experiencia que haga sencilla esa coordinación.

Superar el CRM pasivo donde el equipo registra, busca y conecta todo manualmente. No intentar hacerlo todo ni acumular funciones: ofrecer capacidades conectadas que aporten valor. Esta visión orienta el desarrollo; no afirma que toda la autonomía esté implementada.

## Objetivo del software

Ayudar a la clínica a ofrecer una atención continua, oportuna y personalizada, coordinando información, comunicaciones y acciones alrededor de cada cliente, con menos carga operativa y control humano.

- Cliente como eje, no módulos ni registros. La omnicanalidad conserva la relación y el contexto al cambiar de canal.
- El agente es un orquestador, no un chatbot añadido: coordina y ejecuta dentro de las facultades concedidas y solicita intervención cuando corresponde. El equipo conserva el control.
- Antes de añadir una capacidad: ¿qué valor aporta al cliente o al equipo, cómo se integra con lo existente y justifica la complejidad que introduce? No incorporarla solo porque otros CRM la tienen.

## Objetivo de la UX

Permitir que cada usuario complete su trabajo con facilidad mediante una experiencia intuitiva, simple, minimalista y profesional, con el contexto y las ayudas necesarias en cada momento.

- «Menos es más»: menos esfuerzo, ruido y decisiones innecesarias; no menos capacidad ni menos ayuda. Presentar complejidad progresivamente, sin esconder lo necesario.
- Fluido, no prohibitivo: el sistema avisa siempre lo que pasa, donde se decide, y la persona decide; lo clínico lo decide el profesional. Un aviso no frena ni pide pasos obligatorios: la constancia de que se vio la guarda el sistema. No aplica a permisos, protección de datos ni lo que exige la ley.
- El sistema no es médico ni odontólogo: nunca decide lo clínico ni le dice al profesional qué hacer o no hacer con el paciente; muestra el hecho y, como mucho, una «Sugerencia: …» (ADR 0221). No se escribe «no hace falta avisarle», «no es urgente», «ya no necesita control», «debe…» ni «contraindicado», tampoco en un texto que parece de mensajes o de cobro.
- Elegir interacciones por su utilidad, no por novedad. Arrastrar y soltar solo cuando facilite la tarea y con alternativa accesible; las ayudas son oportunas y contextuales.
- El usuario entiende qué ocurre, cómo avanzar y qué consecuencias tienen sus acciones. La conversación con el agente es una vía, no una obligación para realizar cualquier tarea.
- Conservar contexto y borradores, distinguir pendiente de confirmado y permitir recuperación ante errores. Accesibilidad WCAG, teclado y móvil forman parte de la facilidad de uso.
- Componentes, patrones y tecnologías son medios de implementación, no objetivos del producto o de la UX.

## Invariantes globales

- La persona es el centro: paciente ≠ interlocutor ≠ responsable. Estar centrado en el cliente no confunde esas identidades. Todos los canales convergen en la misma persona y su única historia clínica; nunca crear fichas paralelas ni verificar identidad por coincidencia de teléfono.
- Persona única: el contacto es la persona y el paciente su historia clínica; todo paciente es exactamente una persona y comparten identidad (`docs/decisions/0001-persona-unica.md`).
- Recepción coordina atención; clínicos atienden con contexto autorizado; caja gestiona cobros. Facilitar la tarea de cada rol sin exponer información ajena a sus permisos.
- Usar estándares internacionales y, cuando corresponda, nacionales. Justificar en el código cualquier desviación; no inventar formatos equivalentes.
- El núcleo conoce contactos, conversaciones y mensajes; los proveedores son adaptadores intercambiables.
- La organización es la frontera de aislamiento. Autorización en servidor y RLS; ocultar controles no concede ni restringe permisos por sí solo. Matriz canónica: `clinics/packages/auth/src/permissions.ts`.
- Una misma operación de negocio para recepción, portal y agente. No duplicar reglas en rutas, UI o herramientas del modelo.
- No reintentar efectos externos ambiguos como si fuera seguro duplicarlos. Aprobación humana, confirmación del interlocutor y ejecución son estados distintos.
- No presentar simulaciones, proveedores controlados o ausencia de errores como evidencia de éxito real ni de cumplimiento jurídico.

## Contexto bajo demanda

Leer el `AGENTS.md` del área antes de modificarla; sus reglas complementan este núcleo, no lo contradicen.

Cada sistema en su carpeta: las clínicas en `clinics/` (`apps/`, `packages/` y `e2e/`); la administración en `admin/` (`apps/web` y sus recorridos en `e2e/`); gestorIA en `gestoria/`, aparte de las clínicas, con su base, su servidor y su despliegue (`gestoria-boundaries.test.ts`); lo de uso general en `shared/packages/` (ui, ui-patterns, channels, mail, brand-scene, contract: el acuerdo de las apps con la administración, ADR 0211), que no importa a ningún sistema (`shared-boundaries.test.ts`). Un cambio en `shared/` va en su propio PR y corre todas las pruebas de las clínicas.

- `clinics/apps/AGENTS.md`: responsabilidades de panel, dental-clinic, API y worker.
- `gestoria/AGENTS.md`: límites, tiendas y permisos de gestorIA.
- `clinics/packages/AGENTS.md`: límites de paquetes compartidos.
- `clinics/packages/services/AGENTS.md`: contratos e invariantes de negocio.
- `clinics/packages/db/AGENTS.md`: esquema, migraciones y catálogos.
- `clinics/packages/agent/AGENTS.md`: contexto, herramientas y autonomía.
- `shared/packages/ui/AGENTS.md` y `shared/packages/ui-patterns/AGENTS.md`: primitivas y composición de interfaz.
- `clinics/e2e/AGENTS.md`: aislamiento y verificación de recorridos.
- `docs/development.md`: instalación, operación local y herramientas.
- `docs/decisions/README.md`: cuándo registrar una decisión y formato MADR breve.

Lo que vale solo para un tema está en `.claude/rules/<área>/<tema>.md`, con `paths:`: Claude Code lo carga solo al abrir un archivo de ese tema, y el `AGENTS.md` del área dice al final qué archivo tiene cada tema, para leerlo con otra herramienta. Una regla nueva va en el archivo de su tema.

## Trabajo y evidencia

- Consultar definiciones, referencias y tipos mediante LSP; código y contratos son la fuente de estructura, no inventarios manuales. LSP no sustituye ejecución ni autorización.
- Reutilizar patrones existentes. Nueva pantalla o entidad → extender la demo de odentIA (`clinics/packages/services/src/dental/seed-demo.ts`, `pnpm --filter @clinics/services seed:dev`) en el mismo cambio; lo que sirve a cualquier producto va en `seed-common.ts` o en un `seed-*.ts` común. Nunca importar esa semilla manual en tests o CI.
- Verificar el recorrido afectado en runtime; para UI, observar la superficie real y sus estados. Informar exactamente lo ejecutado y sus límites.
- Comandos raíz: `pnpm dev`, `pnpm build`, `pnpm test`, `pnpm typecheck`; por paquete: `pnpm --filter @<sistema>/<paquete> test|typecheck` (`@clinics/`, `@admin/`, `@shared/`, `@gestoria/`).
- Mantener contexto breve y sin duplicación: objetivos/reglas en AGENTS, procedimientos especializados en skills, motivos duraderos en ADR, ejemplos en código/stories. No crear `design.md`.
- Lo que el usuario corrige no se repite: termina en algo que falla solo (tipo, prueba o chequeo) o, si no se puede, en la línea que lo habría evitado, en el lugar de la que estaba mal («Lo que el usuario corrigió», en `odentia-entrega`). `node --test .claude/checks/skills.test.mjs` comprueba lo escrito para los agentes.
- Resultados de ejecuciones, tiempos, IDs y fallos transitorios van en el reporte o PR, no en instrucciones permanentes. Conservar aquí solo restricciones vigentes y referencias necesarias.
