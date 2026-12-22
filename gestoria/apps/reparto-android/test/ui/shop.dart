import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:reparto/ask.dart';
import 'package:reparto/client.dart';
import 'package:reparto/location.dart';
import 'package:reparto/mail_link.dart';
import 'package:reparto/main.dart';
import 'package:reparto/models.dart';
import 'package:reparto/phone.dart';
import 'package:reparto/photos.dart';
import 'package:reparto/trip.dart';
import 'package:reparto/vault.dart';

import '../fakes.dart';

/// Las dos tiendas inventadas del lienzo, que contestan como el servidor. Nada sale a la red.
final _now = DateTime.now();
String at(int hour, [int minute = 0]) =>
    DateTime(_now.year, _now.month, _now.day, hour, minute).toUtc().toIso8601String();
final _today = _now.toIso8601String().substring(0, 10);

Json line(String name, String variant, String photo) => {
  'name': name,
  'variant': variant,
  'quantity': 1,
  'photoId': photo,
};

Json stop(String id, String customer, String address, String zone, int cents, [Json over = const {}]) =>
    orderJson(id, {
      'customerName': customer, 'phone': '+51900000000', 'address': address, 'zone': zone, 'day': _today, //
      'slot': '2 a 6 p. m.', 'atDoor': cents > 0, 'totalCents': cents > 0 ? cents : 9900, 'doorCents': cents,
      'dueCents': cents, 'confirmedCents': cents > 0 ? 0 : 9900, ...over,
    });

class Shop {
  Shop([String story = '']) {
    void drop(List<String> ids) {
      for (final day in days) {
        (day['orders'] as List).removeWhere((o) => ids.contains((o as Json)['id']));
      }
    }

    switch (story) {
      case 'agencia':
        drop(['0163', '0165', '0167', '0042', '0043']);
        _pink.add(
          stop('0168', 'Marta Quispe', '', 'Arequipa', 0, {
            'trip': 'agency', 'agency': 'Shalom', 'slot': null, 'step': 'to_ship', //
            'lines': [line('Mocasín Paseo', 'Negro · 37', 'loafer-2')],
          }),
        );
      case 'recoger':
        drop(['0163', '0042', '0043']);
        _pink.insert(
          1,
          stop('0151', 'Sonia Vidal', 'Jr. Las Orquídeas 77', 'San Borja', 0, {
            'confirmedCents': 0,
            'lines': [line('Botín Lluvia', 'Negro · 37', 'ankle-boot-2')],
            'pickup': {
              'kind': 'exchange', 'said': 'Me quedó grande, quiero la 37', 'done': false, //
              'back': [line('Botín Lluvia', 'Negro · 38', 'ankle-boot-2')],
            },
          }),
        );
      case 'salir':
        days[0]['orders'] = <Json>[];
        days[0]['tomorrow'] = 0;
      case 'vacio':
        for (final day in days) {
          day['orders'] = <Json>[];
        }
      case 'espera':
        order('0163').addAll({
          'waitingStore': true, 'pendingCents': 15200, 'dueCents': 0, 'doorCents': 0, //
          'changeCents': null, 'paysWithCents': null,
        });
      case 'varios':
        (order('0163')['lines'] as List).add(line('Sandalia Brisa', 'Blanca · 37', 'platform-1'));
        for (final o in days[1]['orders'] as List) {
          (o as Json)['step'] = 'on_the_way';
        }
      case 'pausa':
        trip = 'paused';
      case 'senal':
        down = true;
      case 'entrar':
        signedIn = false;
    }
  }

  bool signedIn = true, down = false;
  String trip = 'on';

  /// Lo que la app pidió, en orden: «POST /api/courier/…».
  final asked = <String>[];

  static const _rosa = <String, dynamic>{
    'storeId': 'rosa', 'courierId': 'k1', 'name': 'Calzados Rosa', 'color': '#be185d', //
    'currency': 'PEN', 'payCents': 800, 'team': false,
  };
  static const _lino = <String, dynamic>{
    'storeId': 'lino', 'courierId': 'k2', 'name': 'Lino Norte', 'color': '#1d4ed8', //
    'currency': 'PEN', 'payCents': 700, 'team': false,
  };
  static const _ways = [
    {'id': 'e', 'name': 'Efectivo', 'kind': 'cash'},
    {'id': 'y', 'name': 'Yape', 'kind': 'yape', 'phone': '+51900000001', 'holder': 'Rosa Paredes'},
    {'id': 'p', 'name': 'POS', 'kind': 'pos'},
  ];
  final Json me = {
    'person': {'name': 'Kevin Salas', 'email': 'kevin@ejemplo.pe'},
    'profile': {'name': 'Kevin Salas', 'vehicle': 'Moto', 'plate': 'ABC-123', 'photo': false},
    'stores': [_rosa, _lino],
  };
  final days = <Json>[
    {
      'store': _rosa,
      'today': _today,
      'methods': _ways,
      'shippedAt': at(13, 40),
      'sencilloCents': 0,
      'tomorrow': 3, //
      'orders': <Json>[
        stop('0160', 'Valeria Soto', 'Jr. Las Palmeras 118', 'Surco', 0, {
          'step': 'delivered',
          'doneAt': at(14, 12),
          'lines': [line('Zapatilla Nube', 'Blanca · 38', 'white-1')], //
        }),
        stop('0163', 'Rocío Paredes', 'Av. Los Ruiseñores 312', 'Santa Anita', 15200, {
          'notes': 'Puerta verde, al lado de la bodega', 'paysWithCents': 20000, 'changeCents': 4800, //
          'lines': [line('Zapatilla Nube', 'Negra · 37', 'black-1')],
        }),
        stop('0165', 'Carla Mendoza', 'Calle Los Cedros 45', 'Ate', 0, {
          'lines': [line('Sandalia Brisa', 'Blanca · 36', 'platform-1')],
        }),
        stop('0167', 'Lucía Ramos', 'Av. La Molina 1520', 'La Molina', 8900, {
          'slot': '4 a 8 p. m.', 'lines': [line('Botín Lluvia', 'Negro · 38', 'ankle-boot-2')], //
        }),
      ],
    },
    {
      'store': _lino,
      'today': _today,
      'methods': _ways,
      'shippedAt': null,
      'sencilloCents': 3600,
      'tomorrow': 0, //
      'orders': <Json>[
        stop('0042', 'Andrea Flores', 'Jr. Los Pinos 230', 'Surquillo', 6400, {
          'step': 'to_ship', 'paysWithCents': 10000, 'changeCents': 3600, //
          'lines': [line('Vestido Jardín', 'Talla M', 'clothing-dress')],
        }),
        stop('0043', 'Paola Ríos', 'Av. Angamos 810', 'Miraflores', 0, {
          'step': 'to_ship', 'lines': [line('Casaca Denim', 'Talla S', 'clothing-jacket')], //
        }),
      ],
    },
  ];
  List<Json> get _pink => days[0]['orders'] as List<Json>;
  Json order(String id) =>
      [for (final day in days) ...(day['orders'] as List).cast<Json>()].firstWhere((o) => o['id'] == id);

  Future<Reply> answer(Call call) async {
    final path = call.url.path;
    asked.add('${call.method} $path');
    Reply say(Object? body) => Reply(200, call.url, utf8.encode(jsonEncode(body)));
    if (down && !RegExp('session|token').hasMatch(path)) throw HttpError(0, noSignal);
    if (path.endsWith('/get-session')) {
      return say(
        signedIn
            ? {
                'user': {'id': 'u1', 'name': 'Kevin Salas', 'email': 'kevin@ejemplo.pe'},
              }
            : null,
      );
    }
    if (path.contains('/photos/')) {
      return Reply(
        200,
        call.url,
        File('../api/src/seed-photos/${call.url.pathSegments.last}.jpg').readAsBytesSync(),
      );
    }
    final mark = RegExp(r'orders/(\w+)/(.+)$').firstMatch(path);
    if (mark != null) {
      final o = order(mark[1]!);
      switch (mark[2]) {
        case 'delivered':
          o.addAll({'step': 'delivered', 'doneAt': at(15), 'dueCents': 0, 'doorCents': 0, 'pendingCents': 0});
        case 'shipped':
          o['step'] = 'on_the_way';
        case 'not-delivered':
          o.addAll({
            'step': 'returning',
            'missed': {'reason': 'No estaba', 'back': true},
          });
      }
      return say({'ok': true, 'already': false});
    }
    return say(switch (path.split('/').last) {
      'token' => {'token': 'x'},
      'me' => me,
      'today' => {'days': days},
      'money' => {
        'stores': [
          {
            'store': _rosa,
            'today': _today,
            'toHandOverCents': 18400,
            'earlierCents': 0,
            'handovers': <Json>[], //
            'posCents': 0, 'walletCents': 7500,
            'collected': [
              {
                'number': '0158',
                'customerName': 'Diana Torres',
                'cents': 9500,
                'at': at(11, 5),
                'received': false,
              },
              {
                'number': '0159',
                'customerName': 'Elena Vega',
                'cents': 8900,
                'at': at(11, 50),
                'received': false,
              },
            ],
          },
        ],
      },
      'app-version' => {
        'latest': 2,
        'minimum': 1,
        'url': null,
        'sha256': null,
        'notes': '',
        'notices': false,
      },
      'status' => {'mode': trip},
      'trip' => {
        'active': true,
        'token': 'a' * 43,
        'expires': at(23, 59),
        'stores': ['Calzados Rosa'],
      },
      'pairing' => {
        'code': 'K7M42QX9',
        'expiresAt': DateTime.now().add(const Duration(minutes: 5)).toUtc().toIso8601String(),
      },
      _ => <String, dynamic>{},
    });
  }
}

bool _fonts = false;
Future<void> _loadFonts() async {
  if (_fonts) return;
  _fonts = true;
  for (final family in jsonDecode(await rootBundle.loadString('FontManifest.json')) as List) {
    final loader = FontLoader((family as Map)['family'] as String);
    for (final font in family['fonts'] as List) {
      loader.addFont(rootBundle.load((font as Map)['asset'] as String));
    }
    await loader.load();
  }
}

/// La app entera a 390, con la tienda de [story], abierta y quieta.
class Ride {
  Ride(this.tester, this.shop, this.phone_);
  final WidgetTester tester;
  final Shop shop;
  final FakePhone phone_;
  final link = ValueNotifier<MailLink?>(null);

  /// Deja correr lo que espera (red, archivos, fotos) y los movimientos.
  Future<void> settle([int turns = 8]) async {
    for (var i = 0; i < turns; i++) {
      await tester.runAsync(() => Future<void>.delayed(const Duration(milliseconds: 6)));
      await tester.pump(const Duration(milliseconds: 150));
    }
  }

  /// Espera a que se vea: la red y las fotos no tardan siempre lo mismo.
  Future<Finder> until(Object what) async {
    final found = what is Finder ? what : find.bySemanticsLabel(what as Pattern);
    for (var i = 0; i < 60 && found.evaluate().isEmpty; i++) {
      await settle(1);
    }
    expect(found, findsWidgets);
    return found;
  }

  Future<void> tap(Object what) async {
    final found = await until(what);
    await tester.ensureVisible(found.first);
    await tester.pump();
    await tester.tap(found.first);
    await settle();
  }

  /// Guarda lo que se ve si se pidió con `SHOTS=<carpeta>`: para mirarlo junto al lienzo.
  Future<void> shot(String name) async {
    final folder = Platform.environment['SHOTS'];
    if (folder == null) return;
    await tester.runAsync(() async {
      final layer = tester.binding.renderViews.first.debugLayer! as OffsetLayer;
      final image = await layer.toImage(const Rect.fromLTWH(0, 0, 624, 1350));
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$folder/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
    });
  }
}

/// Una prueba con la app entera, de día, de noche y con la letra al doble en un celular angosto.
void ride(
  String name,
  String story,
  Future<void> Function(Ride) body, {
  Map<String, String> saved = const {},
}) {
  for (final (dark, big) in [(false, false), (true, false), (false, true)]) {
    testWidgets('$name${dark ? ', de noche' : ''}${big ? ', letra grande' : ''}', (tester) async {
      await tester.runAsync(_loadFonts);
      final view = tester.view
        ..devicePixelRatio = 1.6
        ..physicalSize = Size(big ? 576 : 624, 1350)
        // La barra de estado y la de gestos, como en el lienzo.
        ..padding = const FakeViewPadding(top: 64, bottom: 26);
      tester.platformDispatcher
        ..platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light
        ..textScaleFactorTestValue = big ? 2 : 1;
      // Ya se le explicó «todo el tiempo» y la batería: esas hojas no tapan la pantalla.
      final fake = FakePhone()
        ..saved.addAll({'courier.backgroundAsked': '1', 'courier.batteryAsked': '1', ...saved});
      final shop = Shop(story);
      phone = fake;
      gps = FakeGps();
      asks.dismissAll();
      openDevice();
      // La llave guardada era del celular de la prueba anterior.
      await wipeVault();
      freshLines();
      clearIdentity();
      requireCheck(null);
      forgetPhotos();
      transport = shop.answer;
      final trip = Ride(tester, shop, fake);
      addTearDown(() {
        view.reset();
        tester.platformDispatcher.clearAllTestValues();
      });
      await tester.pumpWidget(RepartoApp(link: trip.link));
      await trip.settle();
      try {
        await body(trip);
      } catch (_) {
        await trip.shot(
          'fallo-${big
              ? 'big'
              : dark
              ? 'dark'
              : 'light'}-$name',
        );
        debugPrint(shop.asked.join(' | '));
        debugPrint('${fake.saved}');
        rethrow;
      }
      await trip.shot(
        '${big
            ? 'big'
            : dark
            ? 'dark'
            : 'light'}-$name',
      );
      await tester.pumpWidget(const SizedBox());
      await trip.settle(2);
    });
  }
}
