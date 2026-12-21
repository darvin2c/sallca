import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';

/// Lo que solo sabe hacer Android (`android/…/Phone.kt`): el almacén seguro, las cookies de la
/// cuenta, el cifrado, los avisos, el instalador. Guarda en los mismos lugares y con el mismo
/// formato que la app anterior, para que al actualizar nadie pierda su sesión ni lo que marcó.
class Phone {
  static const _channel = MethodChannel('reparto/phone');

  /// [zone]: la zona horaria con su nombre de la IANA («America/Lima»); Dart solo da su abreviatura.
  late String filesDir, cacheDir, brand, version, zone;
  late int build;

  Future<T?> _call<T>(String name, [Map<String, Object?>? args]) => _channel.invokeMethod<T>(name, args);

  /// Se llama una vez al abrir: da el enlace con que se abrió, y [onLink] recibe los que llegan
  /// con la app ya abierta.
  Future<String?> open({required void Function(String) onLink}) async {
    _channel.setMethodCallHandler((call) async {
      if (call.method == 'link') onLink(call.arguments as String);
    });
    final info = (await _channel.invokeMapMethod<String, Object?>('open'))!;
    filesDir = info['filesDir']! as String;
    cacheDir = info['cacheDir']! as String;
    brand = info['brand']! as String;
    version = info['version']! as String;
    zone = info['zone']! as String;
    build = info['build']! as int;
    return info['link'] as String?;
  }

  Future<String?> read(String key) => _call('read', {'key': key});
  Future<void> write(String key, String value) => _call('write', {'key': key, 'value': value});
  Future<void> delete(String key) => _call('delete', {'key': key});

  Future<String?> cookies(String url) => _call('cookies', {'url': url});
  Future<void> setCookies(String url, List<String> values) =>
      _call('setCookies', {'url': url, 'values': values});

  /// AES-256-GCM (NIST SP 800-38D): el número único, lo cifrado y su etiqueta. [label] ata cada
  /// archivo a su nombre y a su dueño.
  Future<Uint8List> seal(String keyHex, String label, String text) async =>
      (await _call<Uint8List>('seal', {'key': keyHex, 'label': label, 'text': text}))!;

  /// Null si la llave, la etiqueta o un solo byte no son los de cuando se guardó.
  Future<String?> unseal(String keyHex, String label, Uint8List box) =>
      _call('unseal', {'key': keyHex, 'label': label, 'box': box});

  /// Un UUID v4 (RFC 9562) y una llave de 32 bytes en hexadecimal, del azar seguro de Android.
  Future<String> uuid() async => (await _call<String>('uuid'))!;
  Future<String> newKey() async => (await _call<String>('newKey'))!;

  /// De 0 a 1; -1 si el celular no lo dice.
  Future<double> battery() async => await _call<double>('battery') ?? -1;
  Future<bool> savesBattery() async => await _call<bool>('savesBattery') ?? false;
  Future<void> openBatterySettings() => _call('openBatterySettings');
  Future<void> openSettings() => _call('openSettings');

  /// Abre el mapa, el teléfono o una página; false si ninguna app puede.
  Future<bool> openUrl(String url) async => await _call<bool>('openUrl', {'url': url}) ?? false;

  /// La app de correo; false si no hay ninguna.
  Future<bool> openMail() async => await _call<bool>('openMail') ?? false;

  /// Abre el instalador solo si el archivo tiene la huella que publicó la API.
  Future<bool> install(String path, String sha256) async =>
      await _call<bool>('install', {'path': path, 'sha256': sha256}) ?? false;

  /// Achica una foto a [side] px con su giro aplicado y sin sus datos (ni el lugar donde se tomó).
  Future<String> shrink(
    String path, {
    required int side,
    required int maxBytes,
    required List<int> qualities,
  }) async => (await _call<String>('shrink', {
    'path': path,
    'side': side,
    'maxBytes': maxBytes,
    'qualities': qualities,
  }))!;

  /// Si los avisos están permitidos; con [ask], Android lo pregunta si todavía puede.
  Future<({bool granted, bool canAsk})> notices({bool ask = false}) async {
    final found = (await _channel.invokeMapMethod<String, Object?>('notices', {'ask': ask}))!;
    return (granted: found['granted']! as bool, canAsk: found['canAsk']! as bool);
  }

  /// El código de este celular en los avisos de Google; null si no hay.
  Future<String?> noticeToken() => _call('noticeToken');
  Future<void> clearNotices() => _call('clearNotices');
  Future<void> remind(String title, String body, Duration after) =>
      _call('remind', {'title': title, 'body': body, 'seconds': after.inSeconds});
  Future<void> cancelReminder() => _call('cancelReminder');
}

/// El celular; las pruebas ponen uno de mentira.
Phone phone = Phone();

/// Si la app está a la vista, y avisa cuando se vuelve a ella. Lo mueve `main.dart`.
class Life extends ChangeNotifier {
  bool active = true;
  void change(bool next) {
    final back = next && !active;
    active = next;
    if (back) notifyListeners();
  }
}

final life = Life();
