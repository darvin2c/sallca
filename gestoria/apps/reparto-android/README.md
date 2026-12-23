# gestorIA Reparto en Android

La app del repartidor, en Flutter (ADR 0263).

## Trabajar en ella

Hace falta Flutter 3.50.3 (la versión del flujo de GitHub), el SDK de Android y Java 21. No es un paquete de pnpm: desde esta carpeta, `flutter pub get`, `flutter analyze` y `flutter test`. `SHOTS=<carpeta> flutter test test/ui` guarda cada pantalla, de día y de noche.

Hay tres versiones (`--flavor`): `web`, el APK de `gestoria24.com/android`; `play`, la de Google Play; y `preview`, **Reparto de prueba**, que se instala al lado y nunca habla con producción:

```sh
flutter build apk --release --flavor preview --dart-define=PREVIEW_ACCOUNT=https://… --dart-define=PREVIEW_API=https://…
```

`gestoria/e2e/android/journey.py` recorre esa versión en un emulador contra el servidor de `gestoria/e2e` (los pasos, en `.github/workflows/courier-android.yml`).

# Publicarla

## La prueba en GitHub

El flujo **APK de prueba de Reparto** compila **Reparto de prueba** contra un servidor de ensayo y lo recorre en un emulador. No publica el APK ni lo guarda, y ese archivo no sirve para un celular. Publicar es siempre un paso del dueño (abajo).

## Publicar la versión para los repartidores

Estos pasos los hace el dueño con **soporte@gestoria24.com**.

1. Tras aprobar el PR y el despliegue de la API, prepara la firma. Si ya distribuiste una versión con el paquete `com.gestoria24.reparto`, usa su llave original. Para una app nueva, con el JDK ejecuta `keytool -genkeypair -storetype PKCS12 -keystore reparto.p12 -alias reparto -keyalg RSA -keysize 3072 -validity 10000`. Guarda el archivo y la contraseña en una copia cifrada. Con PKCS12 la contraseña del alias coincide con la del archivo.
2. En GitHub abre Settings → Environments y crea `android-distribution`, restringido a `main` y con aprobación del dueño. Guarda como secretos `ANDROID_KEYSTORE_BASE64` (el archivo en base64), `ANDROID_STORE_PASSWORD` y `ANDROID_KEY_PASSWORD`. Como variables guarda `ANDROID_KEY_ALIAS` y `ANDROID_CERT_SHA256`. La huella se consulta con `keytool -list -v -keystore reparto.p12 -alias reparto`; cópiala en minúsculas y sin los dos puntos.
3. Los avisos son opcionales. Para un ensayo con avisos, el paquete es `com.gestoria24.reparto.preview` y el secreto de esa app es `ANDROID_TEST_GOOGLE_SERVICES_BASE64`. Para activarlos en distribución registra el paquete en Firebase, guarda el archivo de configuración codificado en base64 como secreto `ANDROID_GOOGLE_SERVICES_BASE64` del entorno, habilita FCM v1 y guarda las credenciales de envío en `GESTORIA_FCM_SERVICE_ACCOUNT` del servidor. [Guía de Firebase](https://firebase.google.com/docs/cloud-messaging/send/v1-api)
4. En Actions abre **APK de prueba de Reparto**, elige `main`, marca **Preparar el APK firmado con autorización del dueño** e introduce un número de versión mayor al anterior. Al pasar el recorrido en el emulador, aprueba la firma. Para tu celular deja marcada **Conectar el APK al entorno de ensayo**. En ese entorno configura `ANDROID_TEST_ACCOUNT_ORIGIN` (dirección HTTPS del servicio de cuentas de ensayo) y `ANDROID_TEST_API_ORIGIN` (dirección HTTPS del servidor de pedidos de ensayo). Ambas deben ser accesibles desde tu celular. Usa una tienda y pedidos de ensayo. Descarga el APK del resultado con tu cuenta de GitHub y pásalo a tu celular. Para publicar, desmarca esa opción en una compilación nueva y aprobada. Solo el APK de distribución se ofrece a los repartidores. El enlace público se habilita en el paso 6.
5. Antes de ofrecer la descarga, usa el APK un día en Samsung, Xiaomi y Motorola. Prueba correo y contraseña, la cámara y la galería, una pausa, dos tiendas, pantalla apagada, última entrega, falta de señal, batería baja, reinicio y un aviso FCM con la app cerrada. Prueba una actualización firmada sobre la versión anterior, con la sesión abierta y algo marcado sin señal. Anota versión de Android, batería y datos usados. El emulador no prueba estos pasos.
6. Con el APK firmado y probado, abre en Actions **Publicar Reparto**, elige `main` y escribe el número de la ejecución que lo firmó, su número de versión y lo que leerá el repartidor. Comprueba la firma, sube el APK y después `releases/android/current.json` al bucket privado de gestorIA, y al final lo descarga como un celular. El APK firmado se guarda 3 días. Usa el secreto `CLOUDFLARE_API_TOKEN` del repositorio, que debe poder escribir en R2.
   Abre `https://gestoria24.com/android`, pública y sin cuenta. La página ofrece descargar solo cuando el servidor encuentra el manifiesto y el archivo; hasta entonces dice que aún no está disponible. Publicar conserva `minimum`; súbelo a mano en ese archivo solo si el servidor deja de entender la ubicación de versiones anteriores.
7. En Android se entra por correo y contraseña. Quien creó la cuenta con Google puede usar «¿Olvidaste tu contraseña?», abrir su correo, elegir una contraseña y volver a Reparto. La entrada con Google dentro de Android queda pendiente.

## Cada versión nueva

Todo cambio llega con un APK nuevo: el repartidor ve «Hay una versión nueva» y toca «Actualizar». Antes de publicarlo se sube el número en `pubspec.yaml` (mayor.menor.fix); el número entero que pide el flujo es el que compara la app. Se firma con el paso 4, se prueba sobre la versión anterior y se publica con el paso 6.

La versión 2 (la de React Native) recibía cambios por aire. Ya no se publica ninguno: quien siga en ella los recibe al actualizar a la 3, que conserva su sesión y lo que tenía marcado. El secreto `REPARTO_UPDATES_PRIVATE_KEY` ya no se usa; la publicación `reparto-updates` se deja hasta que nadie tenga la 2.

## El correo que abre la app

- El App Link se verifica con `gestoria24.com/.well-known/assetlinks.json` (ADR 0252), que lleva la huella de la llave del APK. La versión de prueba no reclama `gestoria24.com`; para probar el correo en ella, compila con `--dart-define=PREVIEW_SITE=` y el sitio de ensayo que sirva esa página y su `assetlinks.json`.
- Al probar en celulares reales: tocar el botón del correo en Gmail y en el correo de Samsung o Xiaomi, con la app cerrada y abierta; un enlace de otra cuenta con la sesión abierta (debe preguntar); y la letra grande del sistema en «Cobrar» a 360 de ancho con el teclado abierto.
- Las letras (Geist, Geist Mono e Instrument Serif, licencia OFL) y las imágenes de Sofi van dentro del APK.

## Google Play

La cuenta es **personal**, a nombre del dueño («Grupo Sallca», `darvin.2c@gmail.com`), porque la de organización espera el número D-U-N-S de SALLCA GROUP E.I.R.L. Cuando llegue, se crea la de organización y la app se le transfiere sin perder usuarios. La app ya está creada en Play Console: **gestorIA Reparto**, paquete `com.gestoria24.reparto`.

### Qué cambia en la versión de Play

La arma el mismo código con `--flavor play` (`android/app/build.gradle.kts`):

- **Sin ubicación «todo el tiempo»** (`ACCESS_BACKGROUND_LOCATION`). Compartir sigue con la pantalla apagada por el servicio en primer plano, que se enciende con la app abierta al tocar «Salí» y muestra su aviso fijo. La hoja «Para seguir con el celular en el bolsillo» no aparece. Si Android corta el servicio, el aviso de «Ubicación en tu celular» sigue ayudando.
- **Sin instalar APK**: se actualiza solo desde Play. «Yo» no ofrece «Actualizar».

El APK de `gestoria24.com/android` sí lleva esos dos permisos.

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
