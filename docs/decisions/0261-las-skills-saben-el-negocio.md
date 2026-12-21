# 0261 · Las skills saben el negocio; programar lo saben los plugins

Fecha: 2026-12-20 · Estado: aceptada

## Problema

Las skills propias explicaban sobre todo cómo programar, que los modelos ya saben, y casi nada del
negocio. Crecían con cada corrección, se contradecían entre sí y citaban archivos que ya no
existían. Nada avisaba cuando dejaban de ser ciertas, y Codex no las encontraba.

## Decisión y motivo

- **El cómo programar lo ponen dos plugins de terceros,** Ponytail (hacer lo mínimo) y pstack
  (la prueba que falla primero, la historia de una regresión, entender un área). Los mantiene quien
  se dedica a eso. Sus playbooks no se usan: delegan el código a otro agente.
- **Las skills propias guardan lo que no sale del código:** el negocio de cada sistema, las
  decisiones de diseño ya tomadas y las puertas de una entrega. Donde choquen, mandan las propias.
- **En Claude, los plugins van fijados por commit** en `.claude/settings.json`: ejecutan código en el equipo de
  cada persona, y una etiqueta se puede mover.
- **Lo escrito se comprueba en cada PR** (`.claude/checks/`). Frena el PR que deja una cita rota; en
  `main` solo avisa, para que un texto viejo nunca detenga un despliegue.
- **Una sola copia para Claude y Codex:** `.agents/skills` enlaza a `.claude/skills`.
- **Lo que vale para un solo tema va en su regla,** `.claude/rules/<área>/<tema>.md` con `paths:`,
  que Claude Code carga al abrir un archivo de ese tema. El `AGENTS.md` del área trae lo general y el
  índice de temas. Un `AGENTS.md` de carpeta se corta a los 40.000 caracteres, y los de servicios,
  gestorIA, las apps y el agente pasaban ese tope: lo de abajo no llegaba.

## Alternativas descartadas

- **Solo los plugins.** No conocen el negocio ni las puertas de producción: pstack trae sus propios
  pasos para abrir y unir un PR, y aquí unir despliega y pide el sí del usuario.
- **Solo las nuestras, recortadas.** Seguiríamos manteniendo a mano un método de programación.
- **Copiar las de pstack al repositorio.** Se quedarían viejas y habría que mantenerlas igual.
- **Un `AGENTS.md` por subcarpeta** en vez de reglas por tema: Codex los leería solo, pero un tema
  cruza carpetas (un pedido toca la API, el panel y la base).

## Consecuencias

- Cada persona instala los plugins una vez (`docs/development.md`). Sin ellos, las etapas de
  `odentia-entrega` valen igual.
- pstack no tiene versión para Codex, y ahí Ponytail sigue la rama `main` de su autor.
- Codex no carga solo las reglas por tema: las encuentra por el índice del `AGENTS.md` del área
  (comprobado: preguntado por un archivo, abrió la regla de su tema).
- El chequeo prueba que lo citado existe y que todo cabe, no que una regla sea buena. Que una skill
  se abra lo mide `.claude/checks/disparo.mjs`, y que mejore lo que hace Claude, `.claude/checks/calidad.mjs`;
  los dos a mano, porque gastan modelo.
- Se revisa si un plugin deja de mantenerse o si chocar con lo nuestro cuesta más de lo que ahorra.
- Las skills de la cuenta de cada persona que nunca se usaron en este repositorio (redes, SEO,
  marketing, video, `engineering`, `design` y otras) se apagan en `.claude/settings.json`: llenaban la
  lista de skills de cada sesión (217, solo 7 nuestras) y competían con las nuestras al abrirse.
- La arquitectura dejó de ser una skill: medida con ella y sin ella, no mejoró la respuesta, porque lo
  que se pregunta ya está en `docs/` y el código. Sus fronteras siguen en `docs/arquitectura.md`, al
  que lleva la tabla «Primero, la skill».

## Referencias

`AGENTS.md` («Primero, la skill»), `.claude/rules/`, `.claude/skills/odentia-entrega/SKILL.md`,
`.claude/checks/skills.test.mjs` y «Herramientas de contexto» de `docs/development.md`.
