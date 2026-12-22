import 'dart:io';

import 'package:flutter/services.dart';

import 'client.dart';
import 'config.dart';
import 'phone.dart';
import 'trip.dart';

/// Un APK pesa unos 35 MB: lo que pase de aquí no es la app y no llena el celular.
const _most = 200 * 1024 * 1024;

/// Baja el APK publicado y se lo pasa al instalador de Android, que solo recibe el archivo completo
/// con la huella que publicó la API (la comprueba `Phone.kt`).
Future<void> installUpdate(Release release) async {
  if (fromPlay) throw HttpError(400, 'Actualiza Reparto desde Google Play.');
  final url = Uri.tryParse(release.url ?? ''), sha256 = release.sha256 ?? '';
  if (url == null || url.scheme != 'https' || !RegExp(r'^[a-f0-9]{64}$').hasMatch(sha256)) {
    throw HttpError(400, 'La actualización aún no está disponible.');
  }
  final target = File('${phone.cacheDir}/reparto-${release.latest}.apk');
  final http = HttpClient()..connectionTimeout = waitLimit;
  try {
    final response = await (await http.getUrl(url)).close().timeout(waitLimit);
    if (response.statusCode != 200) throw const HttpException('sin el archivo');
    var got = 0;
    await response
        .timeout(waitLimit)
        .map((part) => (got += part.length) > _most ? throw const HttpException('demasiado grande') : part)
        .pipe(target.openWrite());
  } catch (_) {
    if (target.existsSync()) target.deleteSync();
    throw HttpError(0, 'La descarga se cortó. Vuelve a intentar.');
  } finally {
    http.close(force: true);
  }
  final bool same;
  try {
    same = await phone.install(target.path, sha256);
  } on PlatformException {
    throw HttpError(0, 'No pudimos abrir el instalador de Android. Vuelve a intentar.');
  }
  if (!same) {
    if (target.existsSync()) target.deleteSync();
    throw HttpError(400, 'La descarga no coincide con la versión publicada.');
  }
}
