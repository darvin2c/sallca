import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter_test/flutter_test.dart';
import 'package:geolocator/geolocator.dart';
import 'package:reparto/client.dart';
import 'package:reparto/location.dart';
import 'package:reparto/models.dart';
import 'package:reparto/phone.dart';

/// El celular, en la memoria y en una carpeta que se borra al terminar.
class FakePhone extends Phone {
  FakePhone() {
    final folder = Directory.systemTemp.createTempSync('reparto');
    addTearDown(() => folder.deleteSync(recursive: true));
    filesDir = cacheDir = folder.path;
    brand = 'Google';
    version = '3.0.0';
    zone = 'America/Lima';
    build = 7;
  }

  final saved = <String, String>{};
  final opened = <String>[];
  double level = 1;
  bool noticesGranted = true;
  int silenced = 0, _ids = 0;
  Future<String?> Function() token = () async => 'token-del-celular';

  @override
  Future<String?> read(String key) async => saved[key];
  @override
  Future<void> write(String key, String value) async => saved[key] = value;
  @override
  Future<void> delete(String key) async => saved.remove(key);
  @override
  Future<String?> cookies(String url) async => null;
  @override
  Future<void> setCookies(String url, List<String> values) async {}

  // No cifra: solo dice si la llave, la etiqueta y los bytes son los mismos.
  @override
  Future<Uint8List> seal(String keyHex, String label, String text) async {
    final body = base64.encode(utf8.encode(text));
    return utf8.encode('$keyHex|$label|$body|${body.hashCode}');
  }

  @override
  Future<String?> unseal(String keyHex, String label, Uint8List box) async {
    final parts = utf8.decode(box, allowMalformed: true).split('|');
    if (parts.length != 4 || parts[0] != keyHex || parts[1] != label) return null;
    return '${parts[2].hashCode}' == parts[3] ? utf8.decode(base64.decode(parts[2])) : null;
  }

  @override
  Future<String> uuid() async => 'id-${++_ids}';
  @override
  Future<String> newKey() async => '${++_ids}'.padLeft(64, 'a');
  @override
  Future<double> battery() async => level;
  @override
  Future<bool> savesBattery() async => true;
  @override
  Future<bool> openUrl(String url) async {
    opened.add(url);
    return true;
  }

  @override
  Future<bool> openMail() async => true;
  @override
  Future<void> openSettings() async => opened.add('ajustes');
  @override
  Future<void> openBatterySettings() async => opened.add('batería');
  @override
  Future<String> shrink(
    String path, {
    required int side,
    required int maxBytes,
    required List<int> qualities,
  }) async => path;
  @override
  Future<({bool granted, bool canAsk})> notices({bool ask = false}) async =>
      (granted: noticesGranted, canAsk: false);
  @override
  Future<String?> noticeToken() => token();
  @override
  Future<void> clearNotices() async => silenced++;
  @override
  Future<void> remind(String title, String body, Duration after) async {}
  @override
  Future<void> cancelReminder() async {}
}

class FakeGps extends Gps {
  LocationPermission now = LocationPermission.whileInUse;
  int stops = 0, starts = 0;
  bool _on = false;
  @override
  bool get running => _on;
  @override
  Future<LocationPermission> permission() async => now;
  @override
  Future<LocationPermission> ask() async => now;
  @override
  Future<Position> current({required bool low}) async => throw Exception('sin GPS');
  @override
  Future<void> start({
    required bool low,
    required String names,
    required void Function(Position) onPoint,
  }) async {
    starts++;
    _on = true;
  }

  @override
  Future<void> stop() async {
    stops++;
    _on = false;
  }
}

Reply replyOf(Object? body, {int status = 200, String url = 'https://x.test/'}) =>
    Reply(status, Uri.parse(url), utf8.encode(jsonEncode(body)));

/// Un pedido como lo manda la API; [over] cambia lo que el caso necesita.
Json orderJson(String id, [Json over = const {}]) => {
  'id': id, 'number': id, 'customerName': 'Rocío Paredes', 'phone': '+51987654321', //
  'address': 'Av. Los Ruiseñores 312', 'zone': 'Santa Anita', 'notes': '', 'trip': 'route', 'agency': null,
  'tracking': null, 'day': '2026-11-27', 'slot': null, 'step': 'on_the_way', 'atDoor': true,
  'totalCents': 15200, 'dueCents': 15200, 'doorCents': 15200, 'paysWithCents': null, 'changeCents': null,
  'pendingCents': 0, 'confirmedCents': 0, 'waitingStore': false, 'link': null, 'lines': <Json>[],
  'doneAt': null, 'pickup': null, 'missed': null, 'failedTrip': null, ...over,
};

Order order(String id, [Json over = const {}]) => Order(orderJson(id, over));

Json storeJson([String name = 'Calzados Rosa']) => {
  'storeId': name, 'courierId': 'k', 'name': name, 'color': '#be185d', 'currency': 'PEN', //
  'payCents': 800, 'team': false,
};

Day day(List<Json> orders, [String name = 'Calzados Rosa']) => Day({
  'store': storeJson(name), 'today': '2026-11-27', 'methods': <Json>[], 'shippedAt': null, //
  'orders': orders, 'sencilloCents': 0, 'tomorrow': 0,
});

DoorMethod method(String id, String name, String kind) => DoorMethod({'id': id, 'name': name, 'kind': kind});
