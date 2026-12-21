import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';

import 'ask.dart';
import 'client.dart';
import 'day.dart';
import 'location.dart';
import 'models.dart';
import 'phone.dart';

/// Lo del celular mientras reparte: compartir la ubicación (solo con pedidos en la calle, después de
/// «Salí»; con pausa), los avisos de entregas y la versión publicada. Nada de esto frena las
/// entregas. Aquí está la lógica, siempre encendida; lo que se ve va en la franja de «Hoy» y en «Yo».

/// `ask`: todavía no se activó en esta salida; se activa sola al tener pedidos en la calle. `other`:
/// comparte otro celular.
enum TripMode { ask, on, paused, off, other }

const _deviceKey = 'reparto.device', _modeKey = 'reparto.trip-mode', _reminderKey = 'courier.reminder';
const _noticeToken = 'reparto.notice-token', _noticeLater = 'reparto.notice-later';

/// Avisos apagados, o un alta sin terminar: si queda un token, falta darlo de baja.
const _noticeOff = 'reparto.notice-off';

/// Lo lee también `NoticeService.kt`: solo la instalación vinculada muestra avisos.
const _noticeDevice = 'courier.notice-device';

/// Las tiendas que lo pueden ver: las de los pedidos que lleva en la calle (la agencia no).
List<String> routeStores(List<Day> days) => [
  for (final day in days)
    if (day.orders.any((o) => o.step == 'on_the_way' && !o.byAgency)) day.store.name,
];

/// Qué hacer con pedidos en la calle, según lo de este celular y lo que dice el servidor. [pause] y
/// [end]: lo de este celular no llegó al servidor y se vuelve a enviar.
enum TripStep { auto, verify, pause, end, adopt, none }

(TripStep, TripMode?) nextTripStep(TripMode mode, TripMode server) => switch ((mode, server)) {
  (TripMode.other, TripMode.other) => (TripStep.none, null),
  (_, TripMode.other) => (TripStep.adopt, TripMode.other),
  (TripMode.on, TripMode.on) => (TripStep.verify, null),
  (TripMode.on, _) => (TripStep.adopt, server),
  (TripMode.ask, TripMode.paused) => (TripStep.adopt, TripMode.paused),
  (TripMode.ask, _) => (TripStep.auto, null),
  (TripMode.paused, TripMode.on) => (TripStep.pause, null),
  (TripMode.off, TripMode.on) => (TripStep.end, null),
  _ => (TripStep.none, null),
};

typedef SavedTrip = ({TripMode mode, String reason, String? since});

/// Lo elegido, con el motivo y la hora de la pausa, vale por el día: al siguiente se empieza de nuevo.
SavedTrip savedTrip(String? raw, String today) {
  try {
    final saved = jsonDecode(raw!) as Map;
    if (saved['day'] == today) {
      final mode = TripMode.values.byName(saved['mode'] as String);
      return (
        mode: mode,
        reason: saved['reason'] as String? ?? 'none',
        since: mode == TripMode.paused ? saved['since'] as String? : null,
      );
    }
  } catch (_) {
    // Sin nada guardado.
  }
  return (mode: TripMode.ask, reason: 'none', since: null);
}

/// Cambia al pausar, activar o salir: lo que estaba en camino ya no enciende nada.
int _tripTurn = 0;

/// Cambia al apagar los avisos o salir de la cuenta: un alta en camino ya no vincula nada.
int _noticeTurn = 0;

/// Se salió de la cuenta: nada se vuelve a encender solo.
bool _closed = false;

/// Con la pantalla de trabajo abierta otra vez, vuelve a funcionar.
void openDevice() => _closed = false;

/// Una fila: cada trabajo empieza cuando termina el anterior, aunque ese haya fallado.
class _Line {
  Future<void> _last = Future.value();
  Future<T> add<T>(Future<T> Function() work) {
    final next = _last.then((_) => work());
    _last = next.then((_) {}, onError: (_) {});
    return next;
  }
}

/// Los cambios del viaje, y las altas y bajas de avisos, llegan en el orden en que se hicieron.
_Line _tripLine = _Line(), _noticeLine = _Line();

/// Cada prueba tiene su propio reloj: una fila de la anterior no avanza en la siguiente.
@visibleForTesting
void freshLines() {
  _tripLine = _Line();
  _noticeLine = _Line();
}

Future<String> _deviceId() async {
  final saved = await phone.read(_deviceKey);
  if (saved != null) return saved;
  final id = await phone.uuid();
  await phone.write(_deviceKey, id);
  return id;
}

Future<Map<String, dynamic>> _timed(String path, {String method = 'GET', Object? data}) async =>
    await request(path, method: method, data: data).timeout(
      waitLimit,
      onTimeout: () => throw HttpError(0, 'El servidor no respondió.'),
    ) as Map<String, dynamic>? ??
    const {};

Future<Map<String, dynamic>> _changeTrip(String action, [String reason = 'none']) => _tripLine.add(
  () async => _timed(
    '/api/courier/trip',
    method: 'POST',
    data: {'action': action, 'device': await _deviceId(), 'version': phone.build, 'reason': reason},
  ),
);

/// La pausa o el cierre que el servidor todavía no tiene; la pausa conserva su motivo.
Future<void> resendTrip(TripStep step, String reason) =>
    _changeTrip(step.name, step == TripStep.pause ? reason : 'none');

/// Sin sesión no queda nada que avisar al servidor.
Future<void> _unlessSignedOut(Future<Object?> work) async {
  try {
    await work;
  } on HttpError catch (error) {
    if (error.status != 401) rethrow;
  }
}

Future<void> _bindNotices(String device) => phone.write(_noticeDevice, device);

Future<void> _silence() async {
  await phone.delete(_noticeDevice);
  await phone.clearNotices();
}

/// Da de baja en el servidor lo que quedó apagado. Dice si había algo y ya se hizo.
Future<bool> removeNotices() => _noticeLine.add(() async {
  if (await phone.read(_noticeOff) == null) return false;
  final token = await phone.read(_noticeToken);
  if (token == null) return false;
  await _unlessSignedOut(_timed('/api/courier/native-device', method: 'DELETE', data: {'token': token}));
  await phone.delete(_noticeToken);
  return true;
});

Future<void> forgetNotices() async {
  _noticeTurn++;
  // Primero la intención y el celular: desde ya no se muestra ningún aviso ni se activan solos.
  await phone.write(_noticeOff, '1');
  await _silence();
  await removeNotices();
}

Future<void> _clearReminder() async {
  await phone.cancelReminder();
  await phone.delete(_reminderKey);
}

/// Antes de salir de la cuenta: deja de compartir y de avisar, y se lo dice al servidor. Si falla
/// (sin señal), lo del celular ya está apagado y se puede volver a intentar.
Future<void> disableDevice() async {
  _closed = true;
  _tripTurn++;
  Object? failed;
  Future<void> attempt(Future<void> work) => work.catchError((Object error) {
    failed ??= error;
  });
  // Cada cosa se intenta aunque otra falle.
  await Future.wait([
    attempt(stopLocation()),
    attempt(_clearReminder()),
    attempt(_unlessSignedOut(_changeTrip('end'))),
    attempt(forgetNotices()),
  ]);
  if (failed != null) throw failed!;
  await phone.delete(_modeKey);
  await phone.delete(_noticeLater);
}

/* ------------------------------------------------------------------------ ubicación */

/// Cuando el servidor no abre el viaje (pasadas las 23:00 de la tienda), no se vuelve a pedir en cada
/// vuelta: se espera este rato.
const tripRetry = Duration(minutes: 2);

bool mayRetryTrip(DateTime? refusedAt, DateTime now) =>
    refusedAt == null || now.difference(refusedAt) >= tripRetry;

const _still = 'Tus entregas siguen disponibles.';

/// La ubicación del viaje: se enciende sola con pedidos en la calle y se apaga al terminar.
class Trip extends ChangeNotifier {
  Trip() {
    life.addListener(cycle);
    _every = Timer.periodic(const Duration(seconds: 20), (_) => cycle());
  }

  late final Timer _every;
  bool _alive = true;

  /// Las tiendas que lo ven ahora («Calzados Rosa y Hoja Viva»); vacío sin pedidos en la calle.
  List<String> stores = const [];
  String get names => stores.join(' y ');
  String _today = '';
  TripMode _mode = TripMode.ask;
  bool _loaded = false;

  /// null mientras lee lo guardado.
  TripMode? get mode => _loaded ? _mode : null;
  bool offline = false;
  String problem = '';

  /// Por qué pausa: `none`, `lunch` o `personal`.
  String reason = 'none';
  String _savedReason = 'none';

  /// Desde cuándo está en pausa (ISO 8601), si se sabe.
  String? pausedSince;
  bool lowBattery = false;

  bool _busy = false;

  /// Mientras la persona activa, este celular todavía no dice «on»: no se revisa nada.
  bool _activating = false;
  DateTime? _refusedAt;

  /// Las tiendas que dice el aviso fijo de Android.
  String? _shared;

  void _tell() {
    if (_alive) notifyListeners();
  }

  void _say(String text) {
    problem = text;
    _tell();
  }

  /// La lista cambió: puede haber pedidos nuevos en la calle, o ninguno.
  void update(List<Day> days) {
    final next = routeStores(days), today = days.firstOrNull?.today ?? '';
    final moved = next.join('\n') != stores.join('\n');
    stores = next;
    if (today.isNotEmpty && today != _today) {
      _today = today;
      unawaited(_load(today));
    } else if (moved) {
      _tell();
      unawaited(cycle());
    }
  }

  Future<void> _load(String today) async {
    String? raw;
    try {
      raw = await phone.read(_modeKey);
    } catch (_) {}
    if (!_alive || today != _today) return;
    final found = savedTrip(raw, today);
    _mode = found.mode;
    _savedReason = found.reason;
    pausedSince = found.since;
    _loaded = true;
    _tell();
    await cycle();
  }

  Future<void> _save(TripMode next, {String why = 'none', String? since}) {
    // La hora de la pausa se queda mientras siga en pausa; otro modo la borra.
    pausedSince = next == TripMode.paused
        ? since ?? pausedSince ?? DateTime.now().toUtc().toIso8601String()
        : null;
    _mode = next;
    _savedReason = why;
    _tell();
    return phone.write(
      _modeKey,
      jsonEncode({'mode': next.name, 'day': _today, 'reason': why, 'since': pausedSince}),
    );
  }

  /// Pide el viaje al servidor y enciende la ubicación; quien llama ya tiene el permiso.
  Future<void> _start(String action, int turn) async {
    bool stale() => _closed || turn != _tripTurn;
    if (stale()) return;
    try {
      await _clearReminder();
      final trip = await _changeTrip(action);
      if (stale()) return;
      final token = trip['token'], expires = trip['expires'], stores = trip['stores'];
      if (trip['active'] != true || token is! String || expires is! String || stores is! List) {
        _refusedAt = DateTime.now();
        return _say(
          'Ahora no se comparte tu ubicación: la tienda la recibe con pedidos en camino y hasta las 11 p. m. $_still',
        );
      }
      _refusedAt = null;
      await startLocation((token: token, expires: expires, stores: stores.cast<String>()));
      if (stale()) return await stopLocation();
      _shared = names;
      problem = '';
      await _save(TripMode.on);
    } catch (error) {
      if (stale()) return;
      // Sin señal queda como estaba y se vuelve a intentar.
      if (error is HttpError && error.status == 0) return _say('Sin señal. $_still');
      await stopLocation();
      await _save(TripMode.off);
      _say('No pudimos activar tu ubicación. $_still');
    }
  }

  /// Revisa que lo de este celular y lo del servidor digan lo mismo.
  Future<void> cycle() async {
    // Sin la lista del día no se sabe si lleva algo: no se enciende ni se apaga.
    if (!_alive || !_loaded || _closed || _busy || _activating || !life.active) return;
    _busy = true;
    try {
      if (names.isEmpty) return await _finish();
      final turn = _tripTurn;
      final device = await _deviceId();
      // Lo que ya va en camino llega antes de preguntar cómo está.
      await _tripLine.add(() async {});
      final Map<String, dynamic> status;
      try {
        status = await _timed('/api/courier/trip/status?device=$device');
      } on HttpError catch (error) {
        offline = error.status == 0;
        return _tell();
      }
      final server = TripMode.values.byName(status['mode'] as String);
      final since = status['pausedAt'] as String?;
      offline = false;
      lowBattery = server == TripMode.on && await batteryLow();
      _tell();
      if (_closed || turn != _tripTurn) return;
      final (step, adopt) = nextTripStep(_mode, server);
      switch (step) {
        case TripStep.auto:
          if (!mayRetryTrip(_refusedAt, DateTime.now())) return;
          // La primera vez, antes de que Android pregunte, se dice quién la ve.
          final wants = await hasLocation() || await asks.ask(AskKind.location, whoCan(stores));
          final granted = wants && await locationPermission();
          if (_closed || turn != _tripTurn) return;
          granted ? await _start('start', turn) : await _save(TripMode.off);
        case TripStep.verify:
          if (!gps.running) {
            _tellInterrupted();
            await _start('refresh', turn);
          } else if (_shared != null && _shared != names) {
            await _start('refresh', turn);
          } else {
            _shared = names;
          }
        case TripStep.pause || TripStep.end:
          await stopLocation();
          try {
            await resendTrip(step, _savedReason);
            if (step == TripStep.pause && turn == _tripTurn) _say('');
          } on HttpError {
            // Se repite en la próxima vuelta.
          }
        case TripStep.adopt:
          await stopLocation();
          await _save(adopt!, since: since);
        case TripStep.none:
          if (_mode == TripMode.paused && since != null && pausedSince == null) {
            await _save(TripMode.paused, why: _savedReason, since: since);
          }
      }
    } catch (_) {
      _say('No pudimos revisar tu ubicación. $_still');
    } finally {
      _busy = false;
    }
  }

  /// Ya no lleva pedidos: se apaga y queda listo para la próxima salida.
  Future<void> _finish() async {
    if (_mode == TripMode.ask) return;
    final sharing = _mode == TripMode.on || _mode == TripMode.paused;
    _tripTurn++;
    problem = '';
    await _save(TripMode.ask);
    if (!sharing) return;
    await stopLocation();
    await _clearReminder();
    try {
      await _changeTrip('end');
    } on HttpError {
      // Sin señal, el servidor lo cierra solo al ver que ya no lleva pedidos.
    }
  }

  /// Algunos celulares cortan la ubicación con la pantalla apagada.
  void _tellInterrupted() {
    if (!RegExp(
      'xiaomi|redmi|poco|huawei|honor|oppo|vivo|samsung',
      caseSensitive: false,
    ).hasMatch(phone.brand)) {
      return;
    }
    unawaited(asks.ask(AskKind.interrupted, phone.brand).then((yes) => yes ? phone.openSettings() : null));
  }

  void setReason(String next) {
    reason = next;
    _tell();
  }

  /// «Activar» y «Reanudar»: con el permiso, desde este celular.
  Future<void> activate() async {
    final turn = ++_tripTurn;
    _activating = true;
    try {
      _say('');
      if (!await locationPermission()) return await _save(TripMode.off);
      await _start(_mode == TripMode.paused ? 'resume' : 'start', turn);
    } finally {
      _activating = false;
    }
  }

  Future<void> pause() async {
    _tripTurn++;
    // La pausa queda anotada ya, con su motivo: si no llega al servidor, se vuelve a enviar.
    await Future.wait([_save(TripMode.paused, why: reason), stopLocation()]);
    try {
      await phone.remind(
        'Tu ubicación sigue en pausa',
        'Abre Reparto cuando quieras reanudarla.',
        const Duration(minutes: 30),
      );
    } catch (_) {}
    _say('');
    try {
      await _changeTrip('pause', reason);
    } on HttpError {
      _say('Dejaste de enviar puntos. Sin señal, la tienda aún no ve la pausa.');
    }
  }

  Future<void> later() {
    _tripTurn++;
    return _save(TripMode.off);
  }

  @override
  void dispose() {
    _alive = false;
    life.removeListener(cycle);
    _every.cancel();
    super.dispose();
  }
}

/* ------------------------------------------------------------------------ versión */

/// Lo publicado: `minimum` es la versión más antigua que todavía comparte la ubicación; [notices], si
/// el servidor puede mandar avisos.
typedef Release = ({int latest, int minimum, String? url, String? sha256, String notes, bool notices});

Future<Release> getRelease() async {
  final j = await _timed('/api/courier/app-version');
  return (
    latest: j['latest'] as int,
    minimum: j['minimum'] as int,
    url: j['url'] as String?,
    sha256: j['sha256'] as String?,
    notes: j['notes'] as String? ?? '',
    notices: j['notices'] as bool? ?? false,
  );
}

enum UpdateState { none, available, required }

/// Si hay un APK nuevo; [UpdateState.required], si esta versión ya no comparte la ubicación.
UpdateState updateState(Release? release) {
  if (release?.url == null || release!.latest <= phone.build) return UpdateState.none;
  return release.minimum > phone.build ? UpdateState.required : UpdateState.available;
}

/* ------------------------------------------------------------------------ avisos */

enum NoticeResult { on, denied, unavailable }

/// Anota este celular para los avisos y lo deja vinculado. Con [ask] lo pide la persona y Android
/// pregunta el permiso; sin él, nunca vuelve a activar lo apagado.
Future<NoticeResult> registerNotices({required bool ask}) async {
  final turn = _noticeTurn;
  bool stale() => _closed || turn != _noticeTurn;
  if (stale()) return NoticeResult.unavailable;
  if (!(await phone.notices(ask: ask)).granted) return NoticeResult.denied;
  final token = await phone.noticeToken();
  if (token == null) return NoticeResult.unavailable;
  return _noticeLine.add(() async {
    if (stale()) return NoticeResult.unavailable;
    // Lo que pide la persona queda como apagado hasta que el alta termine: a medias, se da de baja.
    if (ask) {
      await phone.write(_noticeOff, '1');
    } else if (await phone.read(_noticeOff) != null) {
      return NoticeResult.unavailable;
    }
    // Antes del POST: aunque la respuesta se pierda, siempre se puede dar de baja.
    await phone.write(_noticeToken, token);
    if (stale()) return NoticeResult.unavailable;
    final result = await _timed('/api/courier/native-device', method: 'POST', data: {'token': token});
    final device = result['device'];
    if (stale() || result['active'] != true || device is! String) return NoticeResult.unavailable;
    await _bindNotices(device);
    if (stale()) {
      await _silence();
      return NoticeResult.unavailable;
    }
    await phone.delete(_noticeOff);
    return NoticeResult.on;
  });
}

const _noticePending =
    'Ya no verás avisos en este celular. Falta confirmarlo con el servidor; se volverá a intentar.';

/// Los avisos de entregas son opcionales: sin ellos en el servidor, no se ofrecen. Siempre encendido
/// (repite las bajas que no llegaron); el interruptor está en «Yo».
class Notices extends ChangeNotifier {
  Notices() {
    life.addListener(_retry);
    _every = Timer.periodic(const Duration(seconds: 20), (_) => _retry());
    unawaited(_load());
    unawaited(_retry());
  }

  late final Timer _every;
  bool _alive = true, _available = false, _loaded = false;
  bool active = false;
  String problem = '';

  /// El servidor los tiene, o quedó algo de antes que mostrar.
  bool get shown => _loaded && (_available || active || problem.isNotEmpty);

  void _tell() {
    if (_alive) notifyListeners();
  }

  set available(bool next) {
    if (next == _available) return;
    _available = next;
    _tell();
    unawaited(_renew());
  }

  Future<void> _load() async {
    try {
      active = await phone.read(_noticeToken) != null && await phone.read(_noticeOff) == null;
      _loaded = true;
      _tell();
      await _renew();
    } catch (_) {}
  }

  /// El token puede cambiar: se vuelve a anotar sin preguntar nada.
  Future<void> _renew() async {
    if (!_available || !active) return;
    try {
      await registerNotices(ask: false);
    } catch (_) {}
  }

  /// Una baja que no llegó se repite al abrir, al volver a la app y mientras siga abierta.
  Future<void> _retry() async {
    try {
      if (await removeNotices() && problem == _noticePending) {
        problem = '';
        _tell();
      }
    } catch (_) {}
  }

  Future<void> enable() async {
    problem = '';
    _tell();
    try {
      switch (await registerNotices(ask: true)) {
        case NoticeResult.on:
          active = true;
        case NoticeResult.denied:
          problem = 'Los avisos están apagados. Puedes activarlos en los ajustes de Reparto.';
        case NoticeResult.unavailable:
          problem = 'Los avisos todavía no están disponibles.';
      }
    } catch (_) {
      problem = 'No pudimos activar los avisos. Puedes seguir repartiendo.';
    }
    _tell();
  }

  Future<void> disable() async {
    problem = '';
    try {
      await forgetNotices();
    } on HttpError {
      problem = _noticePending;
    } catch (_) {
      problem = 'No pudimos apagar los avisos. Vuelve a intentar.';
      return _tell();
    }
    active = false;
    _tell();
    await phone.write(_noticeLater, '1');
  }

  @override
  void dispose() {
    _alive = false;
    life.removeListener(_retry);
    _every.cancel();
    super.dispose();
  }
}
