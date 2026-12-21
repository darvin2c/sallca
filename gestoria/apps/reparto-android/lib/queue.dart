import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/foundation.dart';

import 'client.dart';
import 'models.dart';
import 'phone.dart';
import 'photos.dart';

/// La cola de lo marcado (tablero 23: «funciona con poca señal»). Lo que marca el repartidor y sus
/// fotos se guardan primero en el celular y se envían al servidor; sin señal, al volver. Cada acción
/// lleva su clave (un UUID) desde que se marca: si la respuesta se pierde y se envía otra vez, no se
/// hace dos veces (ADR 0247). Un rechazo del servidor no se reintenta: se dice.
///
/// Espera unos segundos antes del primer envío, y mientras tanto se puede deshacer. Solo guarda lo
/// marcado y sus fotos, nunca la lista del día (direcciones, teléfonos).

/// La ruta de cada acción y el campo de su foto.
const actionRoutes = <String, ({String path, String? field})>{
  'shipped': (path: 'shipped', field: null),
  'delivered': (path: 'delivered', field: 'voucher'),
  'proof': (path: 'receipt', field: 'captura'),
  'agency': (path: 'agency', field: 'proof'),
  'picked_up': (path: 'picked-up', field: 'recojo'),
  'not_delivered': (path: 'not-delivered', field: null),
};

/// Una acción marcada. Se guarda con los mismos nombres que la app anterior: lo que quedó sin enviar
/// al actualizar sale igual.
class Pending {
  Pending({
    required this.key,
    required this.kind,
    required this.who,
    required this.storeId,
    required this.orderId,
    required this.at,
    required this.label,
    this.data = const {},
    this.photo,
    this.tries = 0,
    this.rejected,
  });

  Pending.of(Json j)
    : key = j['key'] as String,
      kind = j['kind'] as String,
      who = j['who'] as String,
      storeId = j['storeId'] as String,
      orderId = j['orderId'] as String,
      data = j['data'] as Json? ?? const {},
      photo = j['photo'] as String?,
      at = j['at'] as int,
      label = j['label'] as String? ?? '',
      tries = j['tries'] as int? ?? 0,
      rejected = j['rejected'] as String?;

  final String key, kind, storeId, orderId, label;

  /// La cuenta que la marcó: con otra cuenta en el mismo celular no se envía.
  final String who;
  final Json data;

  /// La dirección `file://` de su foto.
  final String? photo;

  /// Cuándo se marcó, en milisegundos: el primer envío espera [undoWindow].
  final int at;

  /// Intentos sin respuesta.
  final int tries;

  /// Lo que dijo el servidor al rechazarla; null mientras espera.
  final String? rejected;

  Json get json => {
    'key': key, 'kind': kind, 'who': who, 'storeId': storeId, 'orderId': orderId, 'data': data, //
    'photo': photo, 'at': at, 'label': label, 'tries': tries, 'rejected': rejected,
  };

  Pending next({int? tries, String? rejected}) =>
      Pending.of({...json, 'tries': tries ?? this.tries, 'rejected': rejected ?? this.rejected});
}

/// Cuánto espera antes del primer envío: lo que dura «Deshacer».
const undoWindow = Duration(seconds: 5);

/// Cuántas veces se reintenta lo que el servidor recibió y no pudo guardar: después se dice, para que
/// no frene lo demás ni se reintente para siempre.
const maxServerTries = 5;

/// Con la app abierta se vuelve a mirar cada tanto: la señal vuelve sin avisar.
const _retryEvery = Duration(seconds: 20);

/// Un envío que no responde no puede detener la cola: se corta y se repite con la misma clave.
const _sendLimit = Duration(seconds: 60);

/// Lo más que se espera a que la lista se ponga al día antes de quitar lo enviado.
const _refreshLimit = Duration(seconds: 8);

/// Dónde se guarda la cola. En la memoria, para las pruebas y para cuando el celular no deja guardar.
class QueueStore {
  final _items = <String, Pending>{};
  Future<List<Pending>> all() async => [..._items.values];
  Future<void> put(Pending item) async => _items[item.key] = item;
  Future<void> remove(String key) async => _items.remove(key);
}

/// Qué hacer cuando un envío falla. Las dos cosas vacías: sin señal, no llegó nada y todo espera.
/// [wait]: el servidor no pudo, o hay que entrar otra vez. [rejected]: el motivo con que dijo que no.
({bool wait, String? rejected}) outcomeOf(Object error) {
  if (error is! HttpError || error.status == 0) return (wait: false, rejected: null);
  final s = error.status;
  if (s == 401 || s == 408 || s == 429 || s >= 500) return (wait: true, rejected: null);
  return (wait: false, rejected: error.message);
}

typedef FlushResult = ({List<Pending> sent, List<Pending> rejected, bool waiting});

/// Envía lo que toca, en el orden en que se marcó. Sin señal, todo espera. Si el servidor no pudo con
/// una, espera lo que sigue de ese mismo pedido (salir va antes que entregar), no lo de los demás.
/// [active] deja de ser cierto al cambiar de cuenta: lo que falta no se envía con otra.
Future<FlushResult> flush(
  QueueStore store,
  Future<void> Function(Pending) send,
  String who,
  int now, [
  bool Function() active = _always,
]) async {
  final sent = <Pending>[], rejected = <Pending>[];
  var waiting = false;
  final items = [...(await store.all()).where((i) => i.who == who && i.rejected == null)]
    ..sort((a, b) => a.at.compareTo(b.at));
  final held = <String>{};
  for (final item in items) {
    if (!active()) break;
    if (held.contains(item.orderId)) continue;
    if (now - item.at < undoWindow.inMilliseconds) {
      waiting = true;
      held.add(item.orderId);
      continue;
    }
    try {
      await send(item);
      await store.remove(item.key);
      sent.add(item);
    } catch (error) {
      // Se cambió de cuenta a mitad del envío: no cuenta como intento.
      if (!active()) break;
      final outcome = outcomeOf(error);
      if (!outcome.wait && outcome.rejected == null) {
        await store.put(item.next(tries: item.tries + 1));
        waiting = true;
        break;
      }
      // Lo que sigue de ese pedido depende de esto.
      held.add(item.orderId);
      if (outcome.wait && item.tries + 1 < maxServerTries) {
        await store.put(item.next(tries: item.tries + 1));
        waiting = true;
        continue;
      }
      final refused = item.next(
        rejected:
            outcome.rejected ?? 'gestorIA no pudo guardarlo. Avísale a la tienda para que lo marque ella.',
      );
      await store.put(refused);
      rejected.add(refused);
    }
  }
  return (sent: sent, rejected: rejected, waiting: waiting);
}

bool _always() => true;

/// La cola en el celular: un archivo por acción, en la carpeta propia de la app (Android no la borra
/// para hacer sitio). Si no deja escribir, lo marcado queda en la memoria mientras está abierta.
class DeviceQueue extends QueueStore {
  Directory get _folder => Directory('${phone.filesDir}/reparto-queue')..createSync(recursive: true);

  File _file(String name) => File('${_folder.path}/$name');

  Pending? _readItem(File file) {
    try {
      return Pending.of(jsonDecode(file.readAsStringSync()) as Json);
    } catch (_) {
      // A medio escribir: vale su otra copia.
      return null;
    }
  }

  void _drop(String name) {
    final file = _file(name);
    if (file.existsSync()) file.deleteSync();
  }

  @override
  Future<List<Pending>> all() async {
    final found = <String, Pending>{};
    try {
      final files = _folder.listSync().whereType<File>().toList();
      // Primero los `.tmp`: si también está el definitivo, ese manda.
      for (final ending in ['.tmp', '.json']) {
        for (final file in files.where((f) => f.path.endsWith(ending))) {
          final item = _readItem(file);
          if (item != null) found[item.key] = item;
        }
      }
    } catch (_) {
      // Queda lo de la memoria.
    }
    return [...(found..addAll(_items)).values];
  }

  @override
  Future<void> put(Pending item) async {
    try {
      final draft = _file('${item.key}.tmp'), kept = _file('${item.key}.json');
      // Sin el definitivo, el `.tmp` de antes es la única copia: se conserva antes de escribir.
      if (draft.existsSync() && !kept.existsSync()) draft.renameSync(kept.path);
      // Se escribe aparte y reemplaza al anterior de una vez: si la app se cierra, queda uno entero.
      draft.writeAsStringSync(jsonEncode(item.json), flush: true);
      draft.renameSync(kept.path);
      _items.remove(item.key);
    } catch (_) {
      _items[item.key] = item;
    }
  }

  @override
  Future<void> remove(String key) async {
    _drop('$key.tmp');
    _drop('$key.json');
    _items.remove(key);
    try {
      _drop('$key.jpg');
    } catch (_) {
      // La acción ya no está: una foto que sobra no la vuelve a enviar.
    }
  }

  /// La foto sale de la caché de la cámara a la carpeta de la cola, hasta que se envía.
  String keepPhoto(String key, String path) {
    try {
      final target = _file('$key.jpg');
      File(path).copySync(target.path);
      return target.uri.toString();
    } catch (_) {
      throw HttpError(0, 'No pudimos guardar la foto en el celular. Libera espacio y vuelve a intentar.');
    }
  }
}

/// Envía una acción con su clave y, si lleva, su foto.
Future<void> sendAction(Pending item) async {
  final route = actionRoutes[item.kind];
  if (route == null) throw HttpError(410, 'Esta acción es de otra versión. Avísale a la tienda.');
  final body = {...item.data, 'key': item.key};
  Upload? upload;
  if (item.photo != null && route.field != null) {
    final path = Uri.parse(item.photo!).toFilePath();
    if (!File(path).existsSync()) {
      throw HttpError(410, 'La foto ya no está en este celular. Avísale a la tienda.');
    }
    upload = (fields: {'datos': jsonEncode(body)}, field: route.field!, path: path, filename: 'foto.jpg');
  }
  await request(
    '/api/courier/stores/${item.storeId}/orders/${item.orderId}/${route.path}',
    method: 'POST',
    data: upload == null ? body : null,
    upload: upload,
    limit: _sendLimit,
    // También corta si lo que no responde es el permiso de la cuenta, antes del envío.
  ).timeout(_sendLimit, onTimeout: () => throw HttpError(0, 'El servidor no respondió.'));
}

/// La cola de una cuenta: guarda, envía a los pocos segundos, al volver a la app y cada 20 segundos.
/// [afterSend] corre cuando algo salió o se rechazó.
class Queue extends ChangeNotifier {
  Queue(this.who, this.afterSend, [DeviceQueue? store]) : _store = store ?? _shared {
    life.addListener(_run);
    _every = Timer.periodic(_retryEvery, (_) => _run());
    unawaited(_refresh().then((_) => _run()));
  }

  static final _shared = DeviceQueue();

  /// Un solo envío a la vez en todo el celular, aunque se cambie de cuenta.
  static bool _sending = false;

  final String who;
  final Future<void> Function() afterSend;
  final DeviceQueue _store;
  late final Timer _every;
  Timer? _next;
  bool _alive = true;

  /// Lo que espera o se rechazó, en orden.
  List<Pending> pending = const [];

  Future<void> _refresh() async {
    final found = [...(await _store.all()).where((i) => i.who == who)]..sort((a, b) => a.at.compareTo(b.at));
    if (!_alive) return;
    pending = found;
    notifyListeners();
    // Lo que todavía se puede deshacer sale cuando vence su espera.
    final now = DateTime.now().millisecondsSinceEpoch;
    final waits = [
      for (final item in found)
        if (item.rejected == null && item.at + undoWindow.inMilliseconds > now)
          item.at + undoWindow.inMilliseconds - now,
    ]..sort();
    _next?.cancel();
    if (waits.isNotEmpty) _next = Timer(Duration(milliseconds: waits.first + 50), _run);
  }

  Future<void> _run() async {
    if (!_alive || _sending) return;
    _sending = true;
    try {
      final result = await flush(
        _store,
        sendAction,
        who,
        DateTime.now().millisecondsSinceEpoch,
        () => _alive,
      );
      // Si la lista tarda o falla, la cola sigue.
      if (_alive && result.sent.length + result.rejected.length > 0) await afterSend().timeout(_refreshLimit);
    } catch (_) {
      // El celular no dejó leer o escribir: lo marcado sigue y se repite en la próxima vuelta.
    } finally {
      _sending = false;
      await _refresh();
    }
  }

  /// [photo] es el archivo que dejó la cámara; [label], lo que dice la lista: «Entregó a Rocío».
  Future<Pending> enqueue(
    String kind, {
    required String storeId,
    required String orderId,
    required String label,
    Json data = const {},
    String? photo,
  }) async {
    final key = await phone.uuid();
    final item = Pending(
      key: key,
      kind: kind,
      who: who,
      storeId: storeId,
      orderId: orderId,
      data: data,
      photo: photo == null ? null : _store.keepPhoto(key, photo),
      at: DateTime.now().millisecondsSinceEpoch,
      label: label,
    );
    await _store.put(item);
    if (photo != null) dropFile(photo);
    await _refresh();
    return item;
  }

  /// «Deshacer» lo que todavía no salió, y «Entendido» de lo rechazado: lo enviado ya está en la
  /// tienda.
  Future<void> undo(Iterable<String> keys) async {
    final now = DateTime.now().millisecondsSinceEpoch;
    for (final item in await _store.all()) {
      if (item.who == who &&
          keys.contains(item.key) &&
          (item.rejected != null || now - item.at < undoWindow.inMilliseconds)) {
        await _store.remove(item.key);
      }
    }
    await _refresh();
  }

  @override
  void dispose() {
    _alive = false;
    life.removeListener(_run);
    _every.cancel();
    _next?.cancel();
    super.dispose();
  }
}
