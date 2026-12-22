import 'dart:convert';
import 'dart:io';

import 'models.dart';
import 'phone.dart';

/// Quién entró y su lista de hoy, para abrir sin esperar al servidor (ADR 0253). Va cifrado en la
/// carpeta privada de la app y su llave, en el almacén seguro. Solo se escribe para la cuenta
/// abierta, y todo se borra al cerrar sesión o cambiar de cuenta.
const _cacheKey = 'courier.cache-key';

/// La única cuenta para la que se puede escribir; null después de borrar.
String? _owner;
Future<String>? _making;

File _fileOf(String drawer) => File('${phone.filesDir}/reparto-$drawer.bin');

Future<String> _key() {
  return _making ??= () async {
    try {
      final found = await phone.read(_cacheKey);
      if (found != null && found.length == 64) return found;
      final fresh = await phone.newKey();
      await phone.write(_cacheKey, fresh);
      return fresh;
    } catch (_) {
      _making = null;
      rethrow;
    }
  }();
}

Future<void> _keep(String drawer, String who, Object value) async {
  if (_owner != who) return;
  try {
    final box = await phone.seal(await _key(), '$drawer:$who', jsonEncode(value));
    // Mientras se cifraba pudo cerrarse la sesión: entonces no se escribe nada.
    if (_owner == who) _fileOf(drawer).writeAsBytesSync(box);
  } catch (_) {
    // Sin poder guardar, la próxima vez se abre esperando al servidor.
  }
}

Future<Object?> _recall(String drawer, String who) async {
  try {
    final key = await phone.read(_cacheKey);
    if (key == null) return null;
    final text = await phone.unseal(key, '$drawer:$who', _fileOf(drawer).readAsBytesSync());
    return text == null ? null : jsonDecode(text);
  } catch (_) {
    return null;
  }
}

void _discard(String drawer) {
  try {
    _fileOf(drawer).deleteSync();
  } catch (_) {
    // No estaba; y sin la llave (se borra al cerrar sesión) no se puede abrir.
  }
}

/// Borra los archivos y la llave: lo que quedara ya no se puede leer.
Future<void> wipeVault() async {
  _owner = null;
  _making = null;
  _discard('identity');
  forgetDays();
  try {
    await phone.delete(_cacheKey);
  } catch (_) {}
}

typedef SavedDays = ({DateTime savedAt, List<Day> days});
typedef Opening = ({String id, Me me, SavedDays? saved});

Future<void> rememberIdentity(String who, Me me) {
  _owner = who;
  return _keep('identity', who, {'id': who, 'me': me.raw});
}

Future<void> rememberDays(String who, List<Day> days, [DateTime? now]) => _keep('today', who, {
  'savedAt': (now ?? DateTime.now()).millisecondsSinceEpoch,
  'days': [for (final d in days) d.raw],
});

void forgetDays() {
  _discard('today');
  _discard('money');
}

typedef SavedMoney = ({DateTime savedAt, List<Cash> stores});

/// «Mi plata» como la dijo el servidor la última vez, para verla sin señal.
Future<void> rememberMoney(String who, List<Object?> stores, [DateTime? now]) =>
    _keep('money', who, {'savedAt': (now ?? DateTime.now()).millisecondsSinceEpoch, 'stores': stores});

/// La de hoy; null si no hay o es de otro día.
Future<SavedMoney?> rememberedMoney(String who, [DateTime? now]) async {
  try {
    final saved = await _recall('money', who) as Map;
    final at = DateTime.fromMillisecondsSinceEpoch(saved['savedAt'] as int);
    if (!stillToday(at, now ?? DateTime.now())) return null;
    return (savedAt: at, stores: [for (final one in saved['stores'] as List) Cash(one as Json)]);
  } catch (_) {
    return null;
  }
}

/// La lista vale el mismo día en que se guardó, según el reloj del celular.
bool stillToday(DateTime savedAt, DateTime now) =>
    !savedAt.isAfter(now) && savedAt.year == now.year && savedAt.month == now.month && savedAt.day == now.day;

SavedDays? _parseDays(Object? found, DateTime now) {
  try {
    final saved = found! as Map;
    final at = DateTime.fromMillisecondsSinceEpoch(saved['savedAt'] as int);
    return stillToday(at, now) ? (savedAt: at, days: Day.listOf(saved['days'])) : null;
  } catch (_) {
    return null;
  }
}

/// Lo guardado del dueño del celular; null si no hay nada que le sirva.
Future<Opening?> remembered(String who, [DateTime? now]) async {
  final Me me;
  try {
    final found = await _recall('identity', who);
    if (found is! Map || found['id'] != who) return null;
    me = Me(found['me'] as Json);
  } catch (_) {
    return null;
  }
  _owner = who;
  final found = await _recall('today', who);
  final saved = _parseDays(found, now ?? DateTime.now());
  if (found != null && saved == null) forgetDays();
  return (id: who, me: me, saved: saved);
}
