import 'dart:io';
import 'dart:typed_data';

import 'client.dart';
import 'phone.dart';

/// Las fotos que piden sesión (los productos y la suya). Se guardan en la caché privada de la app
/// para verse sin señal y se borran al cerrar sesión.
final _held = <String, Future<Uint8List?>>{};
int _turn = 0;

/// Cambia cuando se olvidan: quien muestra una la vuelve a pedir.
int get photoTurn => _turn;

Directory get _folder => Directory('${phone.cacheDir}/fotos');

String productPhoto(String storeId, String photoId) => '/api/courier/stores/$storeId/photos/$photoId';
const profilePhoto = '/api/courier/profile/photo';

/// null si no se pudo traer; se vuelve a pedir la próxima vez que se muestre.
Future<Uint8List?> photoOf(String path) => _held[path] ??= _load(path, _turn).then((bytes) {
  if (bytes == null) _held.remove(path);
  return bytes;
});

Future<Uint8List?> _load(String path, int turn) async {
  final file = File('${_folder.path}/${path.replaceAll(RegExp('[^A-Za-z0-9-]'), '_')}');
  try {
    if (file.existsSync()) return file.readAsBytesSync();
    final reply = await requestRaw(path);
    if (!reply.ok || reply.bytes.isEmpty || turn != _turn) return null;
    final bytes = Uint8List.fromList(reply.bytes);
    try {
      _folder.createSync(recursive: true);
      file.writeAsBytesSync(bytes);
    } catch (_) {
      // Sin espacio, se ve igual.
    }
    return bytes;
  } catch (_) {
    return null;
  }
}

/// Una foto recién tomada que ya se usó: los originales no se quedan en el celular.
void dropFile(String path) {
  try {
    File(path).deleteSync();
  } catch (_) {}
}

/// La suya cambió, o se cierra la sesión.
void forgetPhotos() {
  _turn++;
  _held.clear();
  try {
    _folder.deleteSync(recursive: true);
  } catch (_) {}
}
