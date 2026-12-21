---
paths:
  - "clinics/packages/services/src/new-clinic*.ts"
  - "clinics/packages/services/src/clinic-import*.ts"
  - "clinics/packages/services/src/clinic-setup*.ts"
  - "clinics/packages/services/src/clinic-*-import*.ts"
  - "clinics/packages/services/src/clinic-*-plan.ts"
  - "clinics/packages/services/src/clinic-*-prepare*.ts"
  - "clinics/packages/services/src/specialties*.ts"
  - "clinics/packages/services/src/org-profile-save*.ts"
  - "clinics/packages/services/src/professional-profiles*.ts"
  - "clinics/packages/services/src/portal*.ts"
  - "clinics/packages/services/src/clinic-identity*.ts"
  - "clinics/packages/services/src/product-*.ts"
  - "clinics/packages/services/src/products*.ts"
  - "clinics/packages/services/src/agenda-especialidades.test.ts"
  - "clinics/packages/services/src/clinica-otro-pais.test.ts"
  - "clinics/packages/services/src/country-colombia.test.ts"
  - "clinics/packages/services/src/dental/catalog.ts"
  - "clinics/packages/services/src/dental/clinic-setup.test.ts"
  - "clinics/packages/services/src/dental/everyday-words.test.ts"
  - "clinics/packages/services/src/medical/catalog.test.ts"
  - "clinics/packages/services/src/medical/catalog.ts"
  - "clinics/packages/services/src/medical/everyday-words.test.ts"
  - "clinics/packages/services/src/optical/catalog.ts"
  - "clinics/packages/services/src/optical/portal-orders.test.ts"
  - "clinics/packages/services/src/search-words.test.ts"
  - "clinics/packages/services/src/service-interest.test.ts"
  - "clinics/packages/services/src/team-two-factor.test.ts"
  - "clinics/packages/services/src/team-two-factor.ts"
  - "clinics/packages/services/src/usual-sessions.test.ts"
---

# Clínica nueva, configuración, servicios y portal

Reglas de `clinics/packages/services/AGENTS.md` para este tema. Las rutas que no empiezan en una carpeta raíz parten de `clinics/packages/services/`.

- Especialidades y a quién se ofrece un servicio (ADR 0039): una sola lista, `org_specialty`, que nace con las del perfil de su país (`ensureClinicSpecialties`, al crear el perfil de la clínica o desde el backoffice; ADR 0069: en el Perú, las del DS 023-2020-SA) y se renombra, archiva o amplía. Cada servicio apunta a una sola (`specialty_id`); uno de la biblioteca va a la especialidad del país que recibe su tipo de tratamiento (`librarySpecialtyIds`). Lo que se muestra es el nombre de la clínica; el tipo (`serviceKindOf`: el del tratamiento o el de la especialidad del país) solo clasifica la biblioteca, la fase del plan y las palabras del índice. La regla de qué se ofrece vive solo en `attendingRule` y la usan `listAvailableSlots` y `getAgendaAvailability`: con alguien adscrito y con horario en esa sede, solo sus huecos; sin nadie, cualquiera. Decide lo que se ofrece, no lo que se puede reservar: en `getAgendaAvailability`, quien se pidió al abrir (`professionalUserId`, como quien atendió la sesión anterior) viene igual con sus horas y `outsideService`, y la pantalla lo dice. Los huecos salen por hora; `perProfessionalPerDay` los reparte en la jornada de cada profesional (el primero, el último y los de en medio) antes del tope de 200. El tarifario se pagina con su total (`listServices`), se nombra lo elegido por id (`ids`, `getService`) y ningún selector carga una lista con tope.
- Servicios y su código oficial (ADR 0069): la lista de servicios del país la dice solo `orgClinicalProfile(...).services` (lista, si es obligatoria y su norma). La biblioteca (`listTemplates`, `listMostUsedServices`) lleva el código de esa lista y, si es obligatoria, solo ofrece lo que lo tiene (`TEMPLATE_UNCODED`); una variante de la norma de un país (`coded_only`) solo se ofrece y se agrega donde la lista le da código (`offeredHere`, `assertTemplateUsable`). Un servicio propio guarda el suyo (`procedure_*`, validado por `assertOwnCode` y buscado con `searchOfficialCodes`): obligatorio, opcional o sin campo según la lista; uno de la biblioteca toma el de su tratamiento y no admite otro. El código se exige al crear y editar; al indicar, `resolveServiceCodings` congela el vigente o `[]` y nunca detiene la consulta. No hay servicios «heredados».

- Formato regional (#48): odentIA, sus mensajes y sus documentos están en español. El `locale` de la clínica es siempre `es-<país>` (`regionPresetForCountry`; `assertLocale` rechaza otro idioma) y solo cambia cómo se escriben fechas y números; el agente responde en el idioma de quien escribe o, si no se distingue, en español. En los textos que lee el modelo no se dice «turno» por la vuelta de la conversación: en varios países es la cita.

- Cargar los datos de una clínica nueva (`clinic-import-plan.ts`, `clinic-import-prepare.ts`, `clinic-import.ts`; ADR 0104). El plan lo prepara la skill de carga fuera del servidor, con el archivo tal como lo tiene la clínica (`.xlsx` con el lector de `@clinics/db/xlsx`, o CSV), sin plantilla nuestra. La administración lo ensaya (`previewClinicImport`, no escribe) y lo carga por tandas (`applyClinicImportBatch`), solo con rol `admin`, conexión owner y `withOrgContext`. Cada persona se crea con `createPatient` o `createPerson` en su propio punto de guardado; quien ya está en la clínica con ese documento no se toca (`existente`). Lo que entró queda en `clinic_import_row` por su clave de origen: repetir no duplica. Nunca une personas por teléfono o nombre (lo avisa), no envía mensajes y no toca citas, saldos ni historia. Lo dudoso al preparar (una fecha con el año en dos cifras, un valor que el mapa no nombra) deja la fila fuera, con su motivo en `omitted`.

- La firma que se ve (`professional-profiles.ts`, ADR 0131): es el dibujo del profesional, solo lo guarda la propia persona y solo a ella se le entrega. Cada cambio es una fila que no se reescribe (`professional_drawn_signature`) y cada papel lee la que regía al emitirse (`drawnSignatureAt`); el consentimiento la copia al firmar, porque su PDF se guarda con su huella. No acredita nada: el papel sigue diciendo «Firmado electrónicamente».
- Clínica que nace (ADR 0141, `new-clinic.ts`): `setUpNewClinic` corre al guardar sus datos mientras no tiene ninguna sede, en los dos caminos del alta, y enciende con las mismas operaciones de una persona, a su nombre y con su registro, solo lo que aún no tiene fila: Sofi, Clío, Argos y todas sus líneas, el registro con el aviso sugerido («sin revisar» hasta que alguien lo cambia o marca «Lo revisé», `notice_suggested_at`; mientras tanto `refreshSuggestedNotice` lo vuelve a armar con los datos nuevos), el portal, el resumen del lunes de quien la crea y el presupuesto del mes con la cuota del plan. «Sin fila = apagado» sigue valiendo para las de antes. Siguen apagados la verificación en dos pasos obligatoria y «Sumar solas». Cada sede nueva nace con su primera unidad (`createBranch`).
- Portal (ADR 0037): sin fila está apagado; una clínica nueva lo trae encendido con todo su alcance (ADR 0141). Se configura solo el encendido y el alcance máximo; lo demás son valores fijos (`PORTAL_FIXED`: enlace de 72 horas, sesión de 48 horas o 30 días recordada en el teléfono). «Dar acceso» es un paso (`givePortalAccess`): quién entra (la persona mayor de edad o su representante legal), la comprobación en persona con su documento (el número entero, para compararlo) y cómo le llega (QR o su WhatsApp con la ventana abierta), con el código de 6 dígitos aparte. Lo dan, muestran el QR y lo quitan recepción y quien ve la historia, todos igual (`patients.write` o `clinical.read`, en la ruta). «Enviar nuevo enlace» cierra también las sesiones abiertas. Lo que ve no se elige ni depende de los permisos de quien lo da (ADR 0156): es lo que deja ver la clínica (`portalScopeOf(policy)`), también para los accesos de antes; el `scope` guardado en enlaces y accesos ya no se lee. «Tus documentos» lo arma el servidor con una regla por papel (`portal-papers.ts`: `collectPortalPapers`; lo terminado, lo anulado marcado, cada papel una vez, sin lo oculto con «No mostrar en su portal», sin la tomografía y nunca la historia) y cada apertura vuelve a comprobar que el papel está en su lista y deja `portal.document_read`. Un enlace o QR nuevo deja sin efecto los pendientes del mismo par (`revokePendingLinks`). El acceso no vence: dura hasta «Quitar acceso», que cierra sesiones, llaves y enlaces; pero cada uso vuelve a comprobar quién decide (`requireActiveGrant` → `contactDecides`): la tutela revocada o la hija que cumple 18 lo cierran, y `resendPortalAccess` lo rechaza. Volver a entrar lo hace una persona del equipo (`resendPortalAccess`), sin volver a comprobar su identidad; el agente solo deja el pedido (`requestPortalReentry`, tarea `volver_al_portal`) y nunca manda enlace y código juntos. No hay solicitudes públicas ni detección por palabras. Lo que hace la persona en el portal queda a su nombre (`contact:<id>`), nunca al de quien emitió el enlace.
