# El lienzo

Una propuesta que se toca antes de programarla. Mientras el diseño se discute no se cambia el código del producto, ni «para adelantar». Se programa cuando el usuario aprueba el lienzo.

## Qué lleva

- **Solo lo real:** las funciones, los estados, los textos y los componentes que hoy tiene el repositorio. Simplificar es presentarlos más fácil, no inventar funciones ni borrar las que se usan. Lo que la app todavía no hace se marca.
- **«Hoy» al lado de «Propuesta»**, con la captura real de hoy. No se entiende un cambio que hay que descubrir recorriendo pantallas.
- **Todas las pantallas que cambian.** Si cambia el menú o la estructura, todas las que quedan dentro, navegables.
- **El flujo completo** de la persona, de donde llega a donde termina, en celular y en computadora.
- **Las decisiones numeradas**, cada una con una recomendación, y lo que queda fuera de este PR.
- **Lo que se quita o se mueve**, dicho aparte.

Cada promesa se cruza con el permiso (`clinics/packages/auth/src/permissions.ts`, `gestoria/apps/api/src/permissions.ts`) y con el servicio que la haría.

## Dónde va

- **gestorIA, Reparto y la vitrina:** un archivo local que abre sin internet, en `.tmp/` (ignorado por git). No se publica como artefacto de Claude.
- **Las clínicas, la administración y la web:** un Artifact privado de tipo Design, con tableros numerados.
- Una propuesta sobre un lienzo que ya existe entra en ese mismo lienzo.
- Al usuario se le da siempre **un solo enlace**, que apunta a la versión más nueva, y se le pide recargar. Un servidor en `127.0.0.1` abre solo en su computadora, no en su celular.

## Antes de mostrarlo

1. Abrirlo y mirar cada pantalla a 390, a 1440 y en una ventana de computadora más baja (unos 900 px de alto), con los detalles abiertos.
2. Pasar las reglas de `SKILL.md` una por una.
3. Compararlo con la versión anterior y confirmar que no se perdió nada.
4. Arreglar todo error de consola. Un lienzo roto no se muestra.

Se entrega diciendo qué cambió y por qué, en una línea por cambio, y qué se espera que decida.

## Si lo hace otro

Cuando el usuario pide pasarle un diseño a otro agente, el encargo lleva el resultado que se espera y los límites que no son de diseño (dónde dejarlo, no tocar el producto ni git). Sin diagnóstico, estructura ni criterios propios: se busca otra mirada.
