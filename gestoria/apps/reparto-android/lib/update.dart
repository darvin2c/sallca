import 'dart:io';

import 'client.dart';
import 'config.dart';
import 'phone.dart';
import 'trip.dart';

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
    final response = await (await http.getUrl(url)).close();
    if (response.statusCode != 200) throw const HttpException('sin el archivo');
    await response.timeout(waitLimit).pipe(target.openWrite());
  } catch (_) {
    if (target.existsSync()) target.deleteSync();
    throw HttpError(0, 'La descarga se cortó. Vuelve a intentar.');
  } finally {
    http.close(force: true);
  }
  if (!await phone.install(target.path, sha256)) {
    if (target.existsSync()) target.deleteSync();
    throw HttpError(400, 'La descarga no coincide con la versión publicada.');
  }
}
