# Medir a los agentes

Aplica si cambia lo que un agente lee o puede hacer: prompt, herramientas, camino o modelo. Se mide al final, sobre el código ya revisado y pasado por la pasada, porque cuesta y cualquier cambio posterior lo invalida. Si solo cambia cuándo corre o algo a su alrededor, se juzga por sus pruebas y el PR explica por qué.

- **Sofi de las clínicas:** auditoría al azar con `clinics/packages/agent/src/auditoria-masiva.ts`, con los mismos casos contra `main` y en cada producto que cambia (`PRODUCTO=odentia|latidia|vistia`; los pedidos de vistIA, con `PEDIDOS=1`), y las dos versiones calificadas por un solo juez.
- **Sofi de gestorIA:** `pnpm --filter @gestoria/api eval:sofi`, con un solo juez para las dos versiones («Sofi y Argos», en `.claude/rules/gestoria/sofi-y-argos.md`).
- **Argos, Clío, el modelo de decisión y Ariadna:** el `eval:*` o banco que nombra su regla, en `.claude/rules/clinics/packages/agent/` o `.claude/rules/clinics/packages/services/`.
- **Antes de gastar:** comprobar que la medición puede ver este error. El juez de la auditoría, por ejemplo, no juzga horarios: un error de horarios se mide con casos propios, y la auditoría solo dice si el cambio hace daño.
- **Comprobar que el camino cambiado corrió**, con una línea que lo cuente. Si no corrió, la medición no dice nada.

El sí se pide con la medición completa y a la vista. Si no hay clave del modelo real, se dice que no se midió: una corrida con el modelo de prueba no es una medición.

Si no mejora, no se recomienda unir, aunque la diferencia parezca ruido: se quita lo que actúa en las conversaciones normales sin mejorarlas, o se mide de nuevo. Lo que solo actúa en casos que la auditoría no trae, como las alarmas, se juzga en sus propios casos. Un requisito del usuario o el arreglo de algo falso se queda si no muestra un daño mayor que el ruido de una ronda.
