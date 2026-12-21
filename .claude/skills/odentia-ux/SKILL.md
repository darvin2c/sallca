---
name: odentia-ux
description: Diseñar, cambiar o revisar cualquier pantalla, formulario, menú, navegación o recorrido de odentIA, latidIA, vistIA, gestorIA, Reparto, la vitrina, la administración o la web, y hacer el lienzo de una propuesta. Trae las reglas de diseño que el dueño del producto ya decidió. Usar también cuando digan «se ve mal», «no se entiende», «simplifica», «hazme un lienzo» o «muéstrame cómo quedaría», y para estados, accesibilidad, celular y textos de botones.
---

# Diseñar para quien lo usa

El objetivo de la UX está en el `AGENTS.md` raíz. Aquí están las decisiones de diseño que ya se tomaron, porque no salen del código. Las rutas parten de la raíz del repositorio.

Antes de dibujar se lee para quién es: `negocio-gestoria` (tienda, vitrina, Reparto) o `negocio-clinicas`. Si hay que proponer cómo quedaría, `references/lienzo.md`.

## Reglas que ya están decididas

**Quitar, no esconder**

- Ningún control sin un uso evidente. Si quien lo usa no entiende para qué sirve, sobra o está mal dicho.
- Simplificar no es esconder lo esencial. Quitar, mover o renombrar una entrada del menú o un acceso principal se dice antes, en una frase clara, y espera el sí, aunque venga dentro de un lienzo aprobado.
- Cada dato y cada decisión, una sola vez por pantalla. Dos lugares que preguntan o muestran lo mismo obligan a adivinar cuál manda.
- Nada de códigos internos a la vista.

**Lo que hace falta para decidir, a la mano**

- Precio, total, entrega, pago, cambios y garantía se ven junto a la acción. No van en un desplegable ni detrás de un enlace.
- En una página pública hay un solo desplazamiento vertical, el de la página. En la app, cada columna tiene el suyo con `ScrollArea`. Nunca una caja que se desplaza dentro de otra.
- El celular y la computadora muestran lo mismo, en el mismo orden. Lo principal se ve sin bajar.
- En el celular no se ocupa espacio de más: las opciones van en una fila que se corre con el dedo, no en varias filas abiertas. En Despachos, los filtros van en una capa, «Filtros», nunca en una tira (ADR 0259).
- Tallas, colores y cualquier variante van en una sola fila, a tamaño cómodo y sin apretarlas. La última asoma cortada para que se note que hay más, y la elegida queda a la vista. En computadora, si no entran, una flecha.

**Una acción, una forma**

- La misma acción tiene el mismo nombre, la misma ventana y la misma respuesta en toda la app. Para lo mismo, el mismo componente que en las pantallas vecinas. En gestorIA los nombres viven en `gestoria/apps/app/src/lib/action-words.ts`.
- El botón dice qué pasa después. Dos botones juntos no se parecen ni significan lo mismo.
- Al terminar una acción se vuelve a donde se estaba, con los filtros, lo escrito y el foco.
- Un interruptor no está encendido si falta lo que necesita. Lo pendiente sale de una sola lista, igual en todas partes.
- Se ve cómo está hoy y «Cambiar» abre solo eso, en vez de un formulario largo siempre abierto.
- Arrastrar nunca es la única forma ni cambia nada por sí solo: abre la confirmación.

**Cómo se ve** (gestorIA, Reparto y la vitrina; en las clínicas mandan `shared/packages/ui` y los colores de su marca)

Rige para lo que se diseña o se rehace. No autoriza a repintar una pantalla que ya está en producción: eso pide su lienzo aprobado.

- Poco por pantalla: una sola cosa destacada (el título o el monto) y el resto en peso normal o gris.
- Un solo botón de color, con letra blanca; el secundario, gris pálido o con borde fino. Nunca letra negra sobre el color.
- Nada de recuadro dentro de recuadro: el borde marca lo elegido y lo demás se separa con espacio.
- Lo pendiente no usa el color de lo resuelto, y ningún estado se dice solo con color.
- En gestorIA no van los campos con relleno gris y borde oscuro, ni los avisos beige. Se corrige en el CSS de gestorIA, no en `shared/`.

**Cómo se cambia lo que ya gusta**

- Se parte de la última versión aprobada. Cada cambio tiene un porqué que cabe en una línea; si no, no se hace.
- Antes de mostrarla, se compara con la anterior y se confirma que no se perdió nada.
- Al rehacer el trabajo de otro, primero se anota qué ideas buenas trae.

## Estados

- Cargando, vacío, sin resultados, error y sin permiso son distintos, y cada uno tiene su salida.
- Lo pendiente se distingue de lo confirmado. Ante un error se conserva lo escrito y no se puede guardar dos veces.
- Un aviso no frena ni pide un paso obligatorio. Se confirma solo lo que no se puede deshacer, lo que mueve dinero o lo que le llega a una persona.
- Lo que no se puede hacer se dice donde ocurre, con su salida. Ocultar un control no reemplaza el rechazo del servidor.

## Implementar y comprobar

- Los componentes y su story salen de `shared/packages/ui-patterns` y `shared/packages/ui` (cada uno con su `AGENTS.md`). Una composición compartida nueva lleva su story; una pantalla o entidad nueva, su demo.
- Se abre la pantalla real y se recorre entera: entrada, acción, respuesta y recuperación de un error, a 1440 y a 390, con teclado y con textos largos. Si toca permisos, también el rechazo del servidor.
- Se mira cada captura. Las pruebas automáticas pasan con una pantalla que no se entiende.
- Lo táctil mide 44 px o más, nada se desborda a lo ancho, y el foco, los nombres para el lector de pantalla, el contraste y el movimiento reducido cumplen WCAG AA.

Se informa qué se recorrió de verdad y qué no. No se crea `design.md` ni otro catálogo de componentes.
