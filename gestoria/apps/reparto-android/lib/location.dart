import 'dart:async';
import 'dart:convert';

import 'package:geolocator/geolocator.dart';

import 'ask.dart';
import 'client.dart';
import 'config.dart';
import 'phone.dart';

/// El GPS del celular; las pruebas ponen uno de mentira. Android lo mantiene con un aviso fijo
/// mientras se comparte, y lo apaga si la app se cierra.
class Gps {
  StreamSubscription<Position>? _points;

  /// Sin los servicios de Google: solo lo que da Android.
  bool _plain = false;

  /// Cambia al empezar o parar: un reintento que venía en camino ya no enciende nada.
  int _round = 0;

  bool get running => _points != null;

  Future<LocationPermission> permission() => Geolocator.checkPermission();

  /// La primera vez pide la ubicación con la app en uso; si ya la tiene, «todo el tiempo».
  Future<LocationPermission> ask() => Geolocator.requestPermission();

  /// Sin Google, para que su pregunta de «Precisión de la ubicación» salga una sola vez ([start]).
  Future<Position> current({required bool low}) => Geolocator.getCurrentPosition(
    locationSettings: AndroidSettings(
      accuracy: low ? LocationAccuracy.medium : LocationAccuracy.high,
      forceLocationManager: true,
    ),
  );

  Future<void> start({
    required bool low,
    required String names,
    required void Function(Position) onPoint,
  }) async {
    await stop();
    final round = _round;
    late final StreamSubscription<Position> mine;
    Future<void> ended() async {
      if (_points != mine) return;
      _points = null;
      // Dijo que no a la «Precisión de la ubicación» de Google: con el GPS basta para compartir.
      if (_plain || !await Geolocator.isLocationServiceEnabled() || !_granted(await permission())) return;
      if (round != _round) return;
      _plain = true;
      await start(low: low, names: names, onPoint: onPoint);
    }

    mine = Geolocator.getPositionStream(
      locationSettings: AndroidSettings(
        accuracy: low ? LocationAccuracy.medium : LocationAccuracy.high,
        distanceFilter: 50,
        forceLocationManager: _plain,
        intervalDuration: Duration(seconds: low ? 120 : 30),
        foregroundNotificationConfig: ForegroundNotificationConfig(
          notificationTitle: 'Compartes tu ubicación con $names',
          notificationText: 'Hasta tu última entrega. Abre Reparto para pausar.',
          notificationChannelName: 'Tu ubicación',
          notificationIcon: const AndroidResource(name: 'ic_notice'),
          enableWakeLock: true,
          setOngoing: true,
        ),
      ),
    ).listen(onPoint, onError: (_) => unawaited(mine.cancel().whenComplete(ended)), onDone: ended);
    _points = mine;
  }

  Future<void> stop() async {
    _round++;
    final old = _points;
    _points = null;
    await old?.cancel();
  }
}

Gps gps = Gps();

const _tripKey = 'courier.trip';

/// El viaje: un token que solo manda puntos, cuándo se cierra y quién lo ve.
typedef TripPass = ({String token, String expires, List<String> stores});

final _tokenShape = RegExp(r'^[\w-]{43}$');

/// Cambia al activar o apagar: una renovación que venía en camino ya no guarda ni apaga nada.
int _turn = 0;
DateTime _lastSent = DateTime.fromMillisecondsSinceEpoch(0);
bool _lowMode = false;

/// Con la batería baja (menos de 15 %) el punto va cada 2 minutos: la franja lo dice.
Future<bool> batteryLow() async {
  try {
    final level = await phone.battery();
    return level >= 0 && level < .15;
  } catch (_) {
    return false;
  }
}

Future<void> _save(TripPass trip) =>
    phone.write(_tripKey, jsonEncode({'token': trip.token, 'expires': trip.expires, 'stores': trip.stores}));

Future<TripPass?> _saved() async {
  try {
    final found = jsonDecode((await phone.read(_tripKey))!) as Map;
    return (
      token: found['token'] as String,
      expires: found['expires'] as String,
      stores: [...(found['stores'] as List).cast<String>()],
    );
  } catch (_) {
    return null;
  }
}

bool _over(TripPass trip) => !(DateTime.tryParse(trip.expires)?.isAfter(DateTime.now()) ?? false);

Future<void> stopLocation() async {
  _turn++;
  await phone.delete(_tripKey);
  await gps.stop();
}

Future<void> _listen(TripPass trip) => gps.start(
  low: _lowMode,
  names: trip.stores.join(' y '),
  onPoint: (point) => unawaited(sendPoint(point).catchError((_) {})),
);

/// El token vence pronto: otro se pide con la sesión de la cuenta. Sin señal o con el servidor caído
/// se sigue, y se vuelve a intentar con el próximo punto.
Future<String?> _renew(TripPass trip, int owner) async {
  try {
    final device = await phone.read('reparto.device');
    final next = await request(
      '/api/courier/trip',
      method: 'POST',
      data: {'action': 'refresh', 'device': device, 'version': phone.build},
    ) as Map?;
    if (owner != _turn) return null;
    final token = next?['token'] as String?;
    if (next?['active'] != true || token == null) {
      await stopLocation();
      return null;
    }
    // `expires` no cambia: el cierre del viaje nunca se alarga.
    final stores = (next!['stores'] as List?)?.cast<String>() ?? trip.stores;
    await _save((token: token, expires: trip.expires, stores: stores));
    return token;
  } on HttpError catch (error) {
    if (owner == _turn && const {401, 403, 409}.contains(error.status)) await stopLocation();
    return null;
  }
}

Future<void> sendPoint(Position? point, [int? turn]) async {
  final owner = turn ?? _turn;
  if (owner != _turn) return;
  final trip = await _saved();
  if (owner != _turn) return;
  if (trip == null || _over(trip)) return stopLocation();
  if (point == null || DateTime.now().difference(point.timestamp) > const Duration(minutes: 1)) return;
  final low = await batteryLow();
  if (owner != _turn) return;
  if (low != _lowMode && life.active) {
    _lowMode = low;
    await _listen(trip);
  }
  if (point.timestamp.difference(_lastSent) < Duration(seconds: low ? 120 : 30)) return;
  if (owner != _turn) return;
  _lastSent = point.timestamp;
  final body = jsonEncode({
    'lat': point.latitude,
    'lng': point.longitude,
    'accuracy': point.accuracy,
    'batteryLow': low,
    'mocked': point.isMocked,
    'recordedAt': point.timestamp.toUtc().toIso8601String(),
    'version': phone.build,
  });
  Future<Reply?> send(String token) async {
    try {
      return await transport(
        Call(
          Uri.parse('$api/api/courier/location'),
          method: 'POST',
          headers: {'Authorization': 'Bearer $token', 'Content-Type': 'application/json'},
          body: body,
        ),
      );
    } on HttpError {
      return null;
    }
  }

  final reply = await send(trip.token);
  if (reply?.status != 403 || owner != _turn) return;
  final refused = reply!.json;
  if (refused is Map &&
      (refused['code'] == 'UPDATE_REQUIRED' ||
          (refused['error'] is Map && (refused['error'] as Map)['code'] == 'UPDATE_REQUIRED'))) {
    return stopLocation();
  }
  final token = await _renew(trip, owner);
  // Una sola vez: si el token nuevo tampoco sirve, el próximo punto vuelve a preguntar.
  if (token != null && owner == _turn) await send(token);
}

bool _granted(LocationPermission found) =>
    found == LocationPermission.always || found == LocationPermission.whileInUse;

Future<bool> hasLocation() async => _granted(await gps.permission());

/// Pide el permiso. Las explicaciones de «todo el tiempo» y de la batería salen una vez y no se
/// esperan: compartir empieza ya.
Future<bool> locationPermission() async {
  var found = await gps.permission();
  if (!_granted(found)) found = await gps.ask();
  if (!_granted(found)) {
    if (found == LocationPermission.deniedForever) {
      unawaited(asks.ask(AskKind.settings).then((yes) => yes ? phone.openSettings() : null));
    }
    return false;
  }
  // La versión de Google Play no trae el permiso de «todo el tiempo»: no se ofrece.
  if (!fromPlay && found != LocationPermission.always && await _first('courier.backgroundAsked')) {
    unawaited(asks.ask(AskKind.background).then((yes) => yes ? gps.ask() : null));
  }
  if (await phone.savesBattery() && await _first('courier.batteryAsked')) {
    unawaited(asks.ask(AskKind.battery).then((yes) => yes ? phone.openBatterySettings() : null));
  }
  return true;
}

/// Cierto solo la primera vez en este celular.
Future<bool> _first(String key) async {
  if (await phone.read(key) != null) return false;
  await phone.write(key, '1');
  return true;
}

Future<void> startLocation(TripPass trip) async {
  if (!_tokenShape.hasMatch(trip.token) || _over(trip)) return;
  final owner = ++_turn;
  await _save(trip);
  try {
    await _listen(trip);
  } catch (_) {
    await stopLocation();
    rethrow;
  }
  // Marca también el punto de partida, si todavía no se movió.
  unawaited(gps.current(low: _lowMode).then((point) => sendPoint(point, owner)).catchError((_) {}));
}
