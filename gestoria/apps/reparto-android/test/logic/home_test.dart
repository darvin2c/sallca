import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/client.dart';
import 'package:reparto/home.dart';
import 'package:reparto/location.dart';
import 'package:reparto/models.dart';
import 'package:reparto/phone.dart';
import 'package:reparto/trip.dart';

import '../fakes.dart';

/// La jornada: qué se ve con lo guardado, sin señal, al cambiar de tiendas y con la sesión vencida.
Json meJson(List<String> stores) => {
  'person': {'name': 'Kevin', 'email': 'kevin@ejemplo.pe'},
  'profile': null,
  'stores': [for (final s in stores) storeJson(s)],
};

void main() {
  late Map<String, Object> answers;
  var signedOut = 0;
  final made = <Home>[];

  setUp(() {
    phone = FakePhone();
    gps = FakeGps();
    freshLines();
    signedOut = 0;
    answers = {
      '/api/courier/me': meJson(['Rosa']),
      '/api/courier/today': {
        'days': [
          day([orderJson('1')], 'Rosa').raw,
        ],
      },
      '/api/courier/app-version': {'latest': 9, 'minimum': 1, 'url': 'https://x.test/a.apk'},
    };
    request = (path, {method = 'GET', data, upload, limit}) async {
      final found = answers[path] ?? <String, dynamic>{'mode': 'off'};
      if (found is HttpError) throw found;
      return found;
    };
  });
  tearDown(() {
    for (final home in made) {
      home.dispose();
    }
    made.clear();
    request = sendRequest;
  });

  Home open({List<Day>? saved, List<String> stores = const ['Rosa']}) {
    final home = Home((
      id: 'u1',
      me: Me(meJson(stores)),
      saved: saved == null ? null : (savedAt: DateTime(2026, 11, 27, 9), days: saved),
    ), onSignedOut: () => signedOut++);
    made.add(home);
    return home;
  }

  Future<void> rest() => Future<void>.delayed(const Duration(milliseconds: 20));

  test('abre con lo guardado y lo cambia por lo del servidor', () async {
    final home = open(
      saved: [
        day([orderJson('viejo')], 'Rosa'),
      ],
    );
    expect([home.ready, home.savedAt != null, home.days.single.orders.single.id], [true, true, 'viejo']);
    await rest();
    expect([home.savedAt, home.days.single.orders.single.id, home.error], [null, '1', '']);
    expect(home.update, UpdateState.available);
  });

  test('sin señal sigue lo guardado, y dice que es la señal', () async {
    answers['/api/courier/today'] = HttpError(0, noSignal);
    final home = open(
      saved: [
        day([orderJson('viejo')], 'Rosa'),
      ],
    );
    await rest();
    expect([home.offline, home.ready, home.days.single.orders.single.id], [true, true, 'viejo']);
    // Otro error no es la señal.
    answers['/api/courier/today'] = HttpError(500, 'No se pudo');
    await home.refresh();
    expect([home.offline, home.error], [false, 'No se pudo']);
  });

  test('una tienda nueva se dice una vez; la que dejó se va de la lista aunque hoy no responda', () async {
    answers['/api/courier/me'] = meJson(['Lino']);
    answers['/api/courier/today'] = HttpError(0, noSignal);
    final home = open(
      saved: [
        day([orderJson('1')], 'Rosa'),
      ],
    );
    await rest();
    expect([for (final s in home.joined) s.name], ['Lino']);
    expect(home.days, isEmpty);
    home.sawJoined();
    await home.refresh();
    expect(home.joined, isEmpty);
  });

  test('con la sesión vencida avisa para salir', () async {
    answers['/api/courier/me'] = HttpError(401, 'Entra de nuevo.');
    open();
    await rest();
    expect(signedOut, 1);
  });

  test('«Volver a intentar» no espera a la consulta que quedó colgada', () async {
    final stuck = Completer<Object?>();
    final usual = request;
    request = (path, {method = 'GET', data, upload, limit}) =>
        path == '/api/courier/today' ? stuck.future : usual(path);
    final home = open();
    await rest();
    expect(home.ready, false);
    request = usual;
    await home.retry();
    expect([home.ready, home.days.single.orders.single.id], [true, '1']);
    // La respuesta vieja llega tarde y no cambia nada.
    stuck.complete({'days': <Json>[]});
    await rest();
    expect(home.days, hasLength(1));
  });
}
