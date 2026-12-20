---
name: negocio-clinicas
description: Conoce el negocio de las clínicas (odentIA dental, latidIA médica, vistIA óptica), cómo va una persona desde que escribe hasta su control, qué hace y qué ve cada rol, qué es clínico y no se decide por el profesional, y qué cifras deben cuadrar. Leer antes de diseñar, programar, revisar o proponer algo de pacientes, agenda, atención, odontograma, plan, presupuesto, receta, caja, óptica, portal, o de Sofi, Clío y Kairós, también si solo preguntan «¿cómo debería funcionar…?». No trata de gestorIA (negocio-gestoria).
---

# El negocio de las clínicas

Una clínica no vende citas: acompaña a una persona durante meses o años. Lo que más se pierde no está dentro de una pantalla, sino entre una etapa y la siguiente. Las reglas exactas están en el `AGENTS.md` de cada área, y cada proceso clínico con sus comprobaciones, en los catálogos de `odentia-qa`.

Los `AGENTS.md` de `clinics/packages/services` y `clinics/apps` son muy largos y no entran enteros: se buscan por tema con `grep -n -i '<palabra>'` y se leen los párrafos que tocan lo que se cambia.

## El recorrido de la persona

1. **Escribe** por WhatsApp, Instagram, la web o el teléfono. Es un contacto: una persona, todavía sin historia.
2. **Reserva.** Quien escribe puede no ser el paciente: una madre, un hijo, un responsable de pago.
3. **La reciben.** Se confirma quién es, se ven sus alergias y se completa lo que falta, sin trabar la llegada.
4. **La atienden.** Examen, diagnóstico, y el plan con sus caminos y sesiones.
5. **Decide.** El presupuesto se acepta entero, en parte o después. Lo pospuesto no se pierde.
6. **Se trata** sesión por sesión. Cada cita sabe qué sesión toca, y se cobra cuando se hace.
7. **Termina y vuelve** a su control. Quien deja de venir a medio tratamiento se nota pronto.

En vistIA lo masivo es el mostrador: gente de la calle que se mide la vista al paso y compra ahí mismo. Se juzga por cuánto tarda cada cliente, no por la consulta completa.

## Quién es quién

| Rol | Hace | No ve |
|---|---|---|
| **Recepción** | Registra, agenda, conversa, envía el presupuesto y anota la respuesta | La historia clínica ni la caja. Sí las alergias |
| **Profesional** (odontólogo, médico, optómetra) | Atiende, diagnostica, planifica, receta, firma y pone el precio de lo que indica | La caja ni las oportunidades |
| **Caja** | Cobra, devuelve, cierra el día y sigue las deudas | La historia clínica ni la agenda |
| **Ventas y Taller** (solo vistIA) | Ventas atiende el mostrador y cobra; Taller arma los pedidos | Ventas ve solo la receta vigente; Taller, solo los pedidos |
| **Propietario y Administrador** | Todo en la clínica | — |
| **Paciente o apoderado** | Reserva, llena, acepta, firma y paga desde su enlace | Lo de otra persona, aunque compartan teléfono |

Fuente única: `clinics/packages/auth/src/permissions.ts`.

**Los agentes:** Sofi conversa con las personas, Clío toma el dictado de la atención y Kairós propone tareas en la administración. Proponen; lo que compromete a la clínica lo decide una persona.

## Lo que no se rompe

- **Una persona, una historia.** Paciente, interlocutor y responsable son distintos. No se abren fichas paralelas ni se verifica identidad porque coincide un teléfono (ADR 0001).
- **Lo clínico lo decide el profesional** (ADR 0200 y 0221). Se guarda lo que se dijo; lo que el sistema deduce va como «Sugerencia: …» y espera un toque. Ninguna regla clínica frena; frenan los permisos, la protección de datos y lo que exige una norma citada.
- **Lo firmado no cambia.** Se corrige con una adenda o anulando, con su motivo y su rastro.
- **El mismo hecho dice lo mismo en todas partes:** el tratamiento en el Plan, la historia, la caja, el portal y lo que contesta Sofi.
- **El dinero cuadra:** falta pagar = debe − a favor, y nunca baja de cero. Cada pago dice a qué se aplicó y una devolución deja rastro.
- **Nadie espera por el sistema.** Recepción y caja tienen a la persona delante: lo opcional va como aviso, y lo frecuente toma pocos toques.
- **Un error se explica por lo que le pasó a la persona**, y si alguien real quedó afectado, primero se dice quién debe avisarle.

## Qué leer según lo que se toca

Los catálogos están en `.claude/skills/odentia-qa/references/`. Se lee el índice (`grep -n '^##' <catálogo>`) y solo las entradas que se tocan.

| Si se toca | Se lee |
|---|---|
| Atención, odontograma, plan, receta o historia en odentIA | `clinica/odontologia.md` (`P-ODO-…`), empezando por «El recorrido del paciente en el tiempo» |
| Lo mismo en latidIA o vistIA | `clinica/medicina.md` (`P-MED-…`) o `clinica/optica.md` (`P-OPT-…`) |
| Portal, consentimientos, papeles, datos personales o urgencias | `clinica/comunes.md` (`P-COM-…`) |
| Cobros, presupuesto, caja, comisiones o estados | `catalogos/verdad.md` (`V-…`): cada cifra, dónde aparece y cómo rehacerla a mano |
| La tarea diaria de un rol | `catalogos/tareas.md` (`T-…`) |
| Una operación que otro puede hacer a la vez o repetir | `catalogos/operaciones.md` (`O-…`) |
| Lo que ayuda a que el paciente acepte | «Lo que vende en las clínicas» de `catalogos/ventas.md` |
| Una pantalla | `odentia-ux` |
| Traer los pacientes de una clínica nueva | `odentia-carga` |

Lo común vale para los tres productos. Las palabras cambian con cada uno (odontólogo o médico, unidad dental o sala) y salen del código, nunca escritas en la pantalla.
