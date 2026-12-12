# Publicar gestorIA Reparto en Android

## La prueba en GitHub

El flujo **APK de prueba de Reparto** compila **Reparto de prueba** contra un servidor de ensayo y lo recorre en un emulador. No publica el APK ni lo guarda, y ese archivo no sirve para un celular. Publicar es siempre un paso del dueño (abajo).

## Publicar la versión para los repartidores

Estos pasos los hace el dueño con **soporte@gestoria24.com**.

1. Tras aprobar el PR y el despliegue de la API, prepara la firma. Si ya distribuiste una versión con el paquete `com.gestoria24.reparto`, usa su llave original. Para una app nueva, con el JDK ejecuta `keytool -genkeypair -storetype PKCS12 -keystore reparto.p12 -alias reparto -keyalg RSA -keysize 3072 -validity 10000`. Guarda el archivo y la contraseña en una copia cifrada. Con PKCS12 la contraseña del alias coincide con la del archivo.
2. En GitHub abre Settings → Environments y crea `android-distribution`, restringido a `main` y con aprobación del dueño. Guarda como secretos `ANDROID_KEYSTORE_BASE64` (el archivo en base64), `ANDROID_STORE_PASSWORD` y `ANDROID_KEY_PASSWORD`. Como variables guarda `ANDROID_KEY_ALIAS` y `ANDROID_CERT_SHA256`. La huella se consulta con `keytool -list -v -keystore reparto.p12 -alias reparto`; cópiala en minúsculas y sin los dos puntos.
3. Los avisos son opcionales. Para un ensayo con avisos, el paquete es `com.gestoria24.reparto.preview` y el secreto de esa app es `ANDROID_TEST_GOOGLE_SERVICES_BASE64`. Para activarlos en distribución registra el paquete en Firebase, guarda el archivo de configuración codificado en base64 como secreto `ANDROID_GOOGLE_SERVICES_BASE64` del entorno, habilita FCM v1 y guarda las credenciales de envío en `GESTORIA_FCM_SERVICE_ACCOUNT` del servidor. [Guía de Firebase](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
4. En Actions abre **APK de prueba de Reparto**, elige `main`, marca **Preparar el APK firmado con autorización del dueño** e introduce un número de versión mayor al anterior. Al pasar el recorrido en el emulador, aprueba la firma. Para tu celular deja marcada **Conectar el APK al entorno de ensayo**. En ese entorno configura `ANDROID_TEST_ACCOUNT_ORIGIN` (dirección HTTPS del servicio de cuentas de ensayo) y `ANDROID_TEST_API_ORIGIN` (dirección HTTPS del servidor de pedidos de ensayo). Ambas deben ser accesibles desde tu celular. Usa una tienda y pedidos de ensayo. Descarga el APK del resultado con tu cuenta de GitHub y pásalo a tu celular. Para publicar, desmarca esa opción en una compilación nueva y aprobada. Solo el APK de distribución se ofrece a los repartidores. El enlace público se habilita en el paso 6.
5. Antes de ofrecer la descarga, usa el APK un día en Samsung, Xiaomi y Motorola. Prueba correo y contraseña, la cámara y la galería, una pausa, dos tiendas, pantalla apagada, última entrega, falta de señal, batería baja, reinicio y un aviso FCM con la app cerrada. Prueba una actualización firmada sobre la versión anterior. Anota versión de Android, batería y datos usados. La exportación de JavaScript en CI no prueba estos pasos.
6. Calcula la huella del APK con `Get-FileHash -Algorithm SHA256 -LiteralPath reparto-1.apk`. En el bucket privado de gestorIA, sube primero el APK a `releases/android/reparto-1.apk`. Después sube `releases/android/current.json` con los datos reales. Por ejemplo, para la primera versión:
   ```json
   {"latest":1,"minimum":1,"sha256":"<huella real de 64 caracteres en minúsculas>","notes":"Primera versión para Android."}
   ```
   Abre `https://gestoria24.com/android`, pública y sin cuenta. La página ofrece descargar solo cuando el servidor encuentra el manifiesto y el archivo; hasta entonces dice que aún no está disponible. En versiones futuras, sube `minimum` solo si el servidor deja de entender la ubicación de versiones anteriores.
7. En Android se entra por correo y contraseña. Quien creó la cuenta con Google puede usar «¿Olvidaste tu contraseña?», abrir su correo, elegir una contraseña y volver a Reparto. La entrada con Google dentro de Android queda pendiente.

## La interfaz «Tinta» y el correo que abre la app

- Esta versión suma módulos nativos (`expo-font`, `expo-image`, `expo-linking`, `expo-haptics`), el modo noche (`userInterfaceStyle`), el ícono nuevo (`icon.png` e `icon-foreground.png`, la R entre corchetes) y el App Link de `gestoria24.com/courier/email`: cambia la huella nativa, así que llega con un **APK nuevo** y «Actualizar», no por aire.
- El App Link se verifica con `gestoria24.com/.well-known/assetlinks.json`: publica primero la web, luego la cuenta y al final el APK (ADR 0252). La versión de prueba (`.preview`) no reclama `gestoria24.com`; para probar el correo en ella, configura `EXPO_PUBLIC_PREVIEW_SITE` con el sitio de ensayo que sirva esa página y su `assetlinks.json`.
- Al probar en celulares reales: tocar el botón del correo en Gmail y en el correo de Samsung o Xiaomi, con la app cerrada y abierta; un enlace de otra cuenta con la sesión abierta (debe preguntar); y la letra grande del sistema en «Cobrar» a 360 de ancho con el teclado abierto.
- Las letras (Geist, Geist Mono e Instrument Serif, licencia OFL) van dentro del APK. Las imágenes de Sofi están en `assets/` (`sofi-moto.webp` y `sofi-triste.webp` animadas, quietas si el celular reduce el movimiento).

## Actualizaciones por aire

Lo que es solo JavaScript (pantallas, textos, lógica) llega solo: la app lo baja al abrirse y lo usa la próxima vez que se abre, nunca a media entrega. El repartidor no toca nada. Lo nativo (permisos, módulos, plugins) sigue con un APK nuevo y «Actualizar».

Cómo funciona: cada actualización va firmada con tu llave y se guarda en la publicación **reparto-updates** del repositorio en GitHub. Cuando el repartidor abre la app, la API le dice si hay algo nuevo y el celular lo baja de GitHub. El APK trae `updates-certificate.pem` y rechaza lo que no esté firmado con tu llave. Solo recibe JavaScript hecho para su misma base nativa (la huella de lo nativo, `runtimeVersion`, sin el número de versión). Si una actualización no arranca, la app vuelve sola a la anterior. Si GitHub no responde, abre con lo que tiene.

### Preparar una vez

1. La llave ya está creada: la privada es el secreto `REPARTO_UPDATES_PRIVATE_KEY` del entorno `android-distribution`, y la copia está en `Documents\gestoria-llaves-actualizaciones\` del equipo del dueño. Guárdala en tu copia cifrada junto a la del APK y borra ese archivo suelto. Si se pierde, se hace otra con openssl (abajo) y se publica un APK nuevo con el certificado nuevo: los celulares con el anterior ya no aceptarán actualizaciones hasta instalarlo.
   ```sh
   openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 10950 -keyout updates-private-key.pem -out updates-certificate.pem -subj "/CN=gestorIA Reparto actualizaciones/O=SALLCA GROUP E.I.R.L." -addext "keyUsage=critical,digitalSignature" -addext "extendedKeyUsage=critical,codeSigning" -addext "basicConstraints=critical,CA:FALSE"
   ```
2. Los APK desde la versión 2 traen las actualizaciones por aire. La versión 1 no: se pasa a la 2 una vez con «Actualizar».

No hay que guardar nada más: GitHub sube a su propio repositorio.

### Publicar una actualización

1. Une el cambio a `main` y espera su despliegue.
2. En Actions abre **APK de prueba de Reparto**, elige `main` y marca **Publicar por aire el JavaScript de main**. Corre el recorrido del emulador y, al aprobar el entorno, exporta, firma y sube a **reparto-updates**. Esa publicación no se toca a mano.
3. Si la huella nativa de `main` no es la del APK que hoy se ofrece en `/android`, se detiene sin subir nada y dice que hace falta un APK nuevo. Publica primero ese APK (pasos de arriba) y después la actualización.
4. La pantalla de entrada y «Yo» dicen «Versión 2.1.0 · 30 nov.»: así se sabe qué corre cada celular. «Yo» dice además cuál es la última publicada, la baja y ofrece «Reiniciar».

Antes de cada publicación sube el número en `app-version.json` (mayor.menor.fix): el menor para mejoras y el fix para correcciones; el mayor cambia solo con un APK nuevo y coincide con su número. Sin un número mayor que el publicado, la publicación se detiene.

## Google Play

La cuenta es **personal**, a nombre del dueño («Grupo Sallca», `darvin.2c@gmail.com`), porque la de organización espera el número D-U-N-S de SALLCA GROUP E.I.R.L. Cuando llegue, se crea la de organización y la app se le transfiere sin perder usuarios. La app ya está creada en Play Console: **gestorIA Reparto**, paquete `com.gestoria24.reparto`.

### Qué cambia en la versión de Play

La arma el mismo código con `EXPO_PUBLIC_DISTRIBUTION=play` (`app.config.ts`; lo prueba `app-config.test.ts`):

- **Sin ubicación «todo el tiempo»** (`ACCESS_BACKGROUND_LOCATION`). Compartir sigue con la pantalla apagada por el servicio en primer plano, que se enciende con la app abierta al tocar «Salí» y muestra su aviso fijo. La hoja «Para seguir con el celular en el bolsillo» no aparece. Si Android corta el servicio, el aviso de «Ubicación en tu celular» sigue ayudando.
- **Sin instalar APK ni actualizaciones por aire**: se actualiza solo desde Play. «Yo» no ofrece «Actualizar».
- **Sin micrófono ni dibujar sobre otras apps**, que Play pide justificar.

El APK de `gestoria24.com/android` no cambia: los mismos permisos, la misma huella nativa y sus actualizaciones por aire.

### Armar el AAB

1. En Actions abre **APK de prueba de Reparto**, elige `main`, marca **Preparar el AAB firmado para subirlo a Google Play** y escribe un número de versión mayor que el último que subiste a Play y que el APK publicado. Al pasar el recorrido del emulador, aprueba el entorno.
2. El flujo arma el AAB con la **misma llave del APK**, comprueba que no lleve los permisos de arriba y deja `reparto-<versión>.aab` para descargar (3 días).
3. **En la primera versión**, Play pregunta por la firma: elige subir tu propia llave (la del APK), siguiendo sus pasos con la herramienta PEPK. Así quien instaló el APK de la web puede actualizar desde Play sin desinstalar. Si se deja que Google cree una llave nueva, el APK y Play serían apps incompatibles en el mismo celular.

### La prueba cerrada

Una cuenta personal nueva no puede publicar para todos hasta que **12 personas** estén inscritas en una prueba cerrada **14 días seguidos**. La lista de probadores es un Grupo de Google: las mismas personas sirven para las próximas apps. Después, Play Console pide un formulario sobre la prueba y revisa el acceso a producción.

### Formularios de Play Console

- **Política de privacidad:** `https://gestoria24.com/privacidad` (incluye lo de Reparto).
- **Eliminar la cuenta:** dentro de la app, «Yo» › «Cerrar mi cuenta» abre `app.gestoria24.com/account`; por la web, la misma página o el pedido por correo de `gestoria24.com/privacidad#derechos`.
- **Servicio en primer plano** (ubicación): «Compartir la ubicación del repartidor con la tienda y el cliente durante la ruta, desde que toca Salí hasta su última entrega, con un aviso fijo». Pide un video corto que lo muestre.
- **Acceso a la app:** una cuenta de ensayo de repartidor con una tienda y pedidos de prueba, sin datos de clientes reales.
- **Seguridad de los datos:** ubicación precisa (funcionalidad, se comparte con la tienda), fotos (funcionalidad), nombre y correo (cuenta), identificadores del dispositivo (avisos). Todo cifrado en tránsito; se puede pedir que se borre.

### Ficha de la tienda

- **Nombre:** gestorIA Reparto
- **Descripción corta** (80): Tus entregas del día, la ruta y el cobro en un solo lugar, para repartidores.
- **Descripción larga:**

  gestorIA Reparto es la app de los repartidores de las tiendas que venden con gestorIA.

  - Ve tus entregas del día de cada tienda, en orden, con la dirección, el mapa y el teléfono del cliente.
  - Toca «Salí» y la tienda y su cliente ven por dónde va tu entrega. Compartes la ubicación solo hasta tu última entrega del día y puedes pausarla cuando quieras.
  - Cobra en la puerta en efectivo, POS o Yape, con la foto del comprobante cuando hace falta.
  - Marca cada pedido como entregado o dejado en la agencia, con su número de envío.
  - Recibe un aviso cuando la tienda te asigna una entrega nueva.
  - Funciona también sin señal: lo que marques se envía al volver la conexión.

  Para empezar, crea tu cuenta y muestra tu QR a la tienda para que te sume a su equipo de reparto. Puedes repartir para varias tiendas con la misma cuenta.
