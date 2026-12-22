# 0264 · La administración agenda presentaciones y atiende cualquier app de Sallca

Fecha: 2026-12-21 · Estado: aceptada · Cambia partes de la [0185](0185-el-arm-de-la-administracion.md)
(quién puede ser cliente y dónde vive el Embudo), la [0187](0187-kairos-vigila-el-alta.md) (el resumen
de la semana), la [0190](0190-kairos-vende.md) (quién avisa la presentación), la
[0194](0194-kairos-le-pregunta-a-ariadna.md) (Ariadna también prepara la respuesta de un caso), la
[0196](0196-bandeja-y-fases-de-la-administracion.md) (el menú y la cola de Soporte) y la
[0220](0220-el-correo-de-gestoria-entra-a-la-administracion.md) (lo de gestorIA ya tiene cliente)

## Problema

Una presentación solo se agendaba desde la ficha de un cliente ya creado: nadie veía la semana, el
cliente no sabía con quién hablaría y un partner no podía agendar ni ver quiénes son sus clientes.
La ficha solo existía para las tres apps de clínicas, y Sallca vende otras, dentro y fuera de este
repositorio. El menú tenía catorce entradas y varias mostraban lo mismo.

## Decisión y motivo

- **La app es un dato, no una lista del código** (`admin.saas_app`). Un cliente, un chat o un anuncio
  apunta a una fila; sumar una app no pide desplegar. Lo que solo vale para una clínica (propuesta,
  invitación, alta, demo) se pregunta con `isClinicalProduct`, nunca suponiendo odentIA. Una cuenta de
  otra app es cliente desde que la app avisa que se abrió.
- **La Agenda es una sola operación** (`bookAgenda`) para el equipo y para el partner. La
  presentación sigue siendo una tarea (`saas_task`, `presentacion`): no hay otra tabla de citas. El
  servidor calcula las horas libres; una persona del equipo puede agendar fuera de ellas después de
  ver el aviso.
- **El cliente sabe con quién, cuándo y por dónde.** El aviso viene marcado y se puede desmarcar en
  cada presentación. Lo manda el worker una vez, y la pantalla dice lo que de verdad salió. Sin sala,
  el mensaje dice que quien presenta mandará el enlace antes de empezar. Si WhatsApp solo deja salir
  la plantilla aprobada, antes de agendar se ven los datos que lleva, no el texto libre.
- **El partner agenda consigo o con alguien de Sallca**: de esa persona ve horas libres, nunca a quién
  atiende. Si el negocio ya está en Sallca no se duplica: se le dice que ya lo atienden y que escriba
  a Administración, sin ningún dato del otro. Sigue sin ser personal: sus rutas van aparte
  (`/api/admin/partner/*`) y el servicio filtra por su `sellerId`.
- **Once entradas en el menú.** El Embudo es la vista «Tablero» de Clientes, Demos es una vista de la
  Agenda y Usuarios es una vista de Soporte. Las direcciones de antes redirigen.
- **El detalle abre al lado de la lista**, con el borde que se corre (`DetailDrawer`), para no perder
  el lugar.
- **Soporte son tres grupos**: Te toca, Espera al cliente y Resuelto. Ariadna deja escrita la
  respuesta de un caso con la guía de la Ayuda; una persona la cambia y la envía. No se guarda ni sale
  sola, y si la guía no lo tiene no propone nada.
- **Se retira el resumen semanal de Kairós.** Repetía lo de Hoy y Reportes. La tabla `kairos_weekly`
  queda sin uso y se borra en otro PR.

## Alternativas descartadas

- **Una tabla de citas aparte.** Duplicaría la hora, el responsable y el historial que ya lleva la tarea.
- **Hacer del partner personal con permisos recortados.** Un control olvidado le mostraría todas las clínicas.
- **Un calendario externo (Google, Calendly).** El aviso, el cliente y lo que pasó quedarían fuera de su ficha.
- **Agregar gestorIA a la lista fija.** La próxima app volvería a pedir una migración.

## Consecuencias

- Una app nueva se agrega desde la pantalla, sin marca propia: sus mensajes van como Grupo Sallca.
- La respuesta del cliente al aviso de un partner llega a la Bandeja de Sallca, no al partner.
- Si las presentaciones pasan a durar distinto o a tener varios invitados, se revisa que sigan siendo tareas.

## Referencias

`clinics/packages/services/src/admin-agenda.ts`, `presenters.ts` y `saas-apps.ts`;
`clinics/packages/db/drizzle/0170_agenda_y_apps.sql`; `admin/apps/web/src/components/agenda/`.
