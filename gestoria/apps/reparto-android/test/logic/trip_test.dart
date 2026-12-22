import 'dart:async';
import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:reparto/ask.dart';
import 'package:reparto/client.dart';
import 'package:reparto/location.dart';
import 'package:reparto/phone.dart';
import 'package:reparto/trip.dart';

import '../fakes.dart';

/// La ubicación y los avisos: cuándo se comparte, cómo se apaga al salir y cómo se renueva el token.
const tokenKey = 'reparto.notice-token', offKey = 'reparto.notice-off', tripKey = 'courier.trip';
final old = 'a' * 43, fresh = 'b' * 43;

typedef Sent = ({String line, Object? data});

void main() {
  late FakePhone fake;
  late FakeGps radio;
  final sent = <Sent>[];
  late Future<Object?> Function(String line) answer;

  setUp(() {
    phone = fake = FakePhone();
    gps = radio = FakeGps();
    asks.dismissAll();
    openDevice();
    sent.clear();
    answer = (_) async => <String, dynamic>{};
    request = (path, {method = 'GET', data, upload, limit}) {
      sent.add((line: '$method $path', data: data));
      return answer('$method $path');
    };
  });
  tearDown(() => request = sendRequest);
  List<String> lines() => [for (final s in sent) s.line];
  Future<Never> offline(String _) async => throw HttpError(0, 'Sin conexión');

  group('la ubicación', () {
    test('solo después de «Salí», y nunca por lo de la agencia', () {
      List<String> stores(String step, String trip) => routeStores([
        day([
          orderJson('1', {'step': step, 'trip': trip}),
        ]),
      ]);
      expect(stores('to_ship', 'route'), isEmpty);
      expect(stores('on_the_way', 'agency'), isEmpty);
      expect(stores('on_the_way', 'route'), ['Calzados Rosa']);
    });

    test('se activa sola; la pausa, el «no» y el otro celular se respetan', () {
      const ask = TripMode.ask, on = TripMode.on, paused = TripMode.paused, off = TripMode.off;
      const other = TripMode.other, none = (TripStep.none, null);
      expect(nextTripStep(ask, off), (TripStep.auto, null));
      expect([nextTripStep(paused, paused), nextTripStep(paused, off)], [none, none]);
      expect(
        [nextTripStep(off, off), nextTripStep(off, paused), nextTripStep(other, other)],
        [none, none, none],
      );
      expect(nextTripStep(ask, other), (TripStep.adopt, other));
      expect(nextTripStep(ask, paused), (TripStep.adopt, paused));
      expect(nextTripStep(on, on), (TripStep.verify, null));
      expect(nextTripStep(on, off), (TripStep.adopt, off));
      // Lo que no llegó al servidor se vuelve a enviar.
      expect(nextTripStep(paused, on), (TripStep.pause, null));
      expect(nextTripStep(off, on), (TripStep.end, null));
      expect(nextTripStep(off, other), (TripStep.adopt, other));
    });

    test(
      'la pausa se reenvía con su motivo y el cierre sin ninguno; si falla, el siguiente sale igual',
      () async {
        answer = offline;
        await expectLater(resendTrip(TripStep.pause, 'personal'), throwsA(isA<HttpError>()));
        answer = (_) async => <String, dynamic>{};
        await resendTrip(TripStep.pause, 'lunch');
        await resendTrip(TripStep.end, 'lunch');
        expect(
          [for (final s in sent.skip(1)) ((s.data! as Map)['action'], (s.data! as Map)['reason'])],
          [('pause', 'lunch'), ('end', 'none')],
        );
        expect((sent.last.data! as Map)['version'], 7);
      },
    );

    test('lo elegido, su motivo y la hora de la pausa valen por el día', () {
      const at = '2026-11-27T20:20:00.000Z',
          today = '2026-11-27',
          none = (mode: TripMode.ask, reason: 'none', since: null);
      String saved(String mode) => jsonEncode({'mode': mode, 'day': today, 'reason': 'lunch', 'since': at});
      expect(savedTrip(saved('paused'), today), (mode: TripMode.paused, reason: 'lunch', since: at));
      expect(savedTrip(saved('on'), today).since, isNull);
      expect([savedTrip(saved('paused'), '2026-11-28'), savedTrip(null, today)], [none, none]);
    });

    test('si el servidor no abre el viaje, no se vuelve a pedir en cada vuelta', () {
      final at = DateTime(2026, 11, 27, 23, 5);
      expect(mayRetryTrip(null, at), isTrue);
      expect(mayRetryTrip(at, at.add(const Duration(seconds: 20))), isFalse);
      expect(mayRetryTrip(at, at.add(tripRetry)), isTrue);
    });

    test('con pedidos en la calle se enciende sola, se pausa y se apaga al terminar', () async {
      final expires = DateTime.now().add(const Duration(hours: 3)).toUtc().toIso8601String();
      var server = 'off';
      answer = (line) async => line.startsWith('GET')
          ? {'mode': server}
          : {
              'active': true,
              'token': old,
              'expires': expires,
              'stores': ['Calzados Rosa'],
            };
      final trip = Trip();
      addTearDown(trip.dispose);
      trip.update([
        day([orderJson('1')]),
      ]);
      await pumpEventQueue();
      expect((trip.mode, radio.running, trip.names), (TripMode.on, true, 'Calzados Rosa'));
      server = 'on';
      trip.setReason('lunch');
      await trip.pause();
      expect((trip.mode, radio.running, trip.pausedSince != null), (TripMode.paused, false, true));
      await trip.activate();
      expect((trip.mode, radio.running, trip.pausedSince), (TripMode.on, true, null));
      trip.update([
        day([
          orderJson('1', {'step': 'delivered'}),
        ]),
      ]);
      await pumpEventQueue();
      expect((trip.mode, radio.running), (TripMode.ask, false));
      expect((sent.last.data! as Map)['action'], 'end');
    });

    test(
      'la primera vez dice quién la ve antes de que Android pregunte; «ahora no» la deja apagada',
      () async {
        radio.now = LocationPermission.denied;
        answer = (_) async => {'mode': 'off'};
        final trip = Trip();
        addTearDown(trip.dispose);
        trip.update([
          day([orderJson('1')]),
        ]);
        await pumpEventQueue();
        expect(asks.current, (kind: AskKind.location, detail: 'Calzados Rosa puede'));
        asks.answer(false);
        await pumpEventQueue();
        expect((trip.mode, radio.starts), (TripMode.off, 0));
      },
    );

    test('con el permiso sigue sin esperar las hojas de «todo el tiempo» y de la batería', () async {
      expect(await locationPermission(), isTrue);
      expect(asks.current?.kind, AskKind.background);
      expect((fake.saved['courier.backgroundAsked'], fake.saved['courier.batteryAsked']), ('1', '1'));
      asks.dismissAll();
      expect(asks.current, isNull);
    });
  });

  group('el token de ubicación', () {
    final expires = DateTime.now().add(const Duration(hours: 1)).toIso8601String();
    final points = <Call>[];
    late List<Reply> replies;
    // Cada punto va un minuto después del anterior: antes, cae en el intervalo mínimo.
    var minute = 0;
    Position at(DateTime when) => Position(
      latitude: -12,
      longitude: -77,
      timestamp: when,
      accuracy: 5,
      altitude: 0,
      altitudeAccuracy: 0, //
      heading: 0,
      headingAccuracy: 0,
      speed: 0,
      speedAccuracy: 0,
    );
    Future<void> point() => sendPoint(at(DateTime.now().add(Duration(minutes: ++minute))));
    Reply refused([String code = 'TRIP_ENDED']) => replyOf({
      'error': {'code': code},
    }, status: 403);
    final accepted = Reply(204, Uri.parse('https://x.test/'), const []);
    List<String?> tokens() => [for (final c in points) c.headers['Authorization']];
    String? saved() => fake.saved[tripKey];

    setUp(() {
      points.clear();
      replies = [];
      fake.saved['reparto.device'] = 'device';
      fake.saved[tripKey] = jsonEncode({
        'token': old,
        'expires': expires,
        'stores': ['Calzados Rosa'],
      });
      transport = (call) async {
        points.add(call);
        return replies.length > 1 ? replies.removeAt(0) : replies.first;
      };
    });

    test('si venció, pide otro con la sesión y manda el mismo punto, sin alargar el viaje', () async {
      replies = [refused(), accepted];
      answer = (_) async => {'active': true, 'token': fresh, 'expires': '2999-01-01T00:00:00Z'};
      await point();
      expect(sent.single.data, {'action': 'refresh', 'device': 'device', 'version': 7});
      expect(tokens(), ['Bearer $old', 'Bearer $fresh']);
      expect(points[1].body, points[0].body);
      expect(jsonDecode(saved()!), {
        'token': fresh,
        'expires': expires,
        'stores': ['Calzados Rosa'],
      });
      expect(radio.stops, 0);
    });

    test('mientras vale, manda el punto sin pedir otro, y no más de uno cada 30 segundos', () async {
      replies = [accepted];
      await point();
      await sendPoint(at(DateTime.now().add(Duration(minutes: minute, seconds: 5))));
      expect((tokens().join(), sent.length), ('Bearer $old', 0));
    });

    test('sin señal no renueva ni se apaga', () async {
      transport = (_) async => throw HttpError(0, noSignal);
      await point();
      expect((sent.length, saved()!.contains(old), radio.stops), (0, true, 0));
      replies = [refused()];
      transport = (call) async => replies.first;
      answer = offline;
      await point();
      expect((saved()!.contains(old), radio.stops), (true, 0));
    });

    test('si el token nuevo tampoco sirve, no insiste con el mismo punto', () async {
      replies = [refused()];
      answer = (_) async => {'active': true, 'token': fresh};
      await point();
      expect((points.length, sent.length), (2, 1));
    });

    for (final status in [401, 403, 409]) {
      test('si la cuenta o el viaje responden $status, se apaga', () async {
        replies = [refused()];
        answer = (_) async => throw HttpError(status, 'No');
        await point();
        expect((saved(), radio.stops), (null, 1));
      });
    }

    test('sin pedidos en la calle, o con una versión antigua, se apaga', () async {
      replies = [refused()];
      answer = (_) async => {'active': false};
      await point();
      expect((saved(), points.length), (null, 1));
      sent.clear();
      fake.saved[tripKey] = jsonEncode({'token': old, 'expires': expires, 'stores': <String>[]});
      replies = [refused('UPDATE_REQUIRED')];
      await point();
      expect((saved(), sent.length), (null, 0));
    });

    test('si se pausa mientras renueva, no la vuelve a guardar ni manda el punto', () async {
      replies = [refused()];
      answer = (_) async {
        await stopLocation();
        return {'active': true, 'token': fresh};
      };
      await point();
      expect((saved(), points.length), (null, 1));
    });

    test('pasado el cierre del viaje se apaga sin pedir nada', () async {
      fake.saved[tripKey] = jsonEncode({
        'token': old,
        'expires': '1970-01-01T00:00:00Z',
        'stores': <String>[],
      });
      await point();
      expect((saved(), points.length, sent.length), (null, 0, 0));
    });
  });

  group('los avisos', () {
    const register = 'POST /api/courier/native-device', remove = 'DELETE /api/courier/native-device';
    final active = {'active': true, 'device': 'd1'};
    String? bound() => fake.saved['courier.notice-device'];

    test('el token se guarda antes del alta, y al terminar quedan vinculados', () async {
      fake.saved[offKey] = '1';
      answer = (_) async {
        expect(fake.saved[tokenKey], 'token-del-celular');
        return active;
      };
      expect(await registerNotices(ask: true), NoticeResult.on);
      expect((bound(), fake.saved.containsKey(offKey)), ('d1', false));
    });

    test('apagados sin señal no se reactivan solos y la baja se repite', () async {
      fake.saved[tokenKey] = 'token-del-celular';
      answer = offline;
      await expectLater(forgetNotices(), throwsA(isA<HttpError>()));
      expect(fake.silenced, 1);
      answer = (_) async => <String, dynamic>{};
      expect(await registerNotices(ask: false), NoticeResult.unavailable);
      expect(bound(), isNull);
      expect(await removeNotices(), isTrue);
      expect((lines().toString(), fake.saved.containsKey(tokenKey)), ('[$remove, $remove]', false));
    });

    test('activados, no hay ninguna baja pendiente', () async {
      fake.saved[tokenKey] = 'token-del-celular';
      expect(await removeNotices(), isFalse);
      expect(sent, isEmpty);
    });

    test('un alta que no terminó se da de baja, no queda activa', () async {
      answer = offline;
      await expectLater(registerNotices(ask: true), throwsA(isA<HttpError>()));
      answer = (_) async => <String, dynamic>{};
      expect(await registerNotices(ask: false), NoticeResult.unavailable);
      expect(await removeNotices(), isTrue);
      expect(lines(), [register, remove]);
    });

    for (final (name, leave) in [('apagarlos', forgetNotices), ('salir', disableDevice)]) {
      test('$name durante un alta: no vincula y la baja va después', () async {
        final held = Completer<Object?>();
        answer = (line) => line == register ? held.future : Future.value(<String, dynamic>{});
        final registering = registerNotices(ask: true);
        await pumpEventQueue();
        final leaving = leave();
        await pumpEventQueue();
        expect((lines().contains(register), lines().contains(remove), fake.silenced), (true, false, 1));
        held.complete(active);
        expect(await registering, NoticeResult.unavailable);
        await leaving;
        expect((bound(), lines().contains(remove), fake.saved.containsKey(tokenKey)), (null, true, false));
      });
    }

    test('si sale mientras Android da el token, no se anota nada', () async {
      fake.token = () async {
        await disableDevice();
        return 'token-del-celular';
      };
      expect(await registerNotices(ask: true), NoticeResult.unavailable);
      expect((lines().contains(register), fake.saved.containsKey(tokenKey)), (false, false));
    });
  });

  group('al salir de la cuenta', () {
    test('apaga la ubicación y los avisos, y se lo dice al servidor', () async {
      fake.saved[tokenKey] = 'token-del-celular';
      await disableDevice();
      expect((radio.stops, fake.silenced), (1, 1));
      expect(lines()..sort(), ['DELETE /api/courier/native-device', 'POST /api/courier/trip']);
      expect(fake.saved.containsKey(tokenKey), isFalse);
    });

    test('sin señal falla para repetirlo, con lo del celular ya apagado', () async {
      fake.saved[tokenKey] = 'token-del-celular';
      answer = offline;
      await expectLater(disableDevice(), throwsA(isA<HttpError>()));
      expect((radio.stops, fake.silenced, fake.saved.containsKey(tokenKey)), (1, 1, true));
    });

    test('sin sesión no queda nada que avisar', () async {
      answer = (_) async => throw HttpError(401, 'Entra de nuevo.');
      await disableDevice();
    });
  });
}
