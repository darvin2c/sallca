import 'package:flutter/services.dart' show appFlavor;

/// Las tres apps que salen de aquí son sabores de Android (`android/app/build.gradle.kts`): `web`
/// (el APK de la página), `play` (Google Play) y `preview` (la de prueba, que se instala al lado).
const preview = appFlavor == 'preview';
const fromPlay = appFlavor == 'play';

const _account = String.fromEnvironment('PREVIEW_ACCOUNT');
const _api = String.fromEnvironment('PREVIEW_API');
const _site = String.fromEnvironment('PREVIEW_SITE');

/// La de prueba nunca habla con producción: sin sus direcciones, no tiene ninguna.
const account = preview ? _account : 'https://account.gestoria24.com';
const api = preview ? _api : 'https://api.gestoria24.com';

/// El sitio cuyos enlaces de correo abre la app (`/courier/email`, ADR 0252).
const String? site = preview ? (_site == '' ? null : _site) : 'https://gestoria24.com';

/// La web de gestorIA, donde se cierra la cuenta (Mi perfil › Cerrar cuenta), como pide Google Play
/// para las apps en que uno se registra. La de prueba no la ofrece.
const String? webApp = preview ? null : 'https://app.gestoria24.com';
