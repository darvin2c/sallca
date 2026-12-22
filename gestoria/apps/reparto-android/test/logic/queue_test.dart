import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/client.dart';
import 'package:reparto/phone.dart';
import 'package:reparto/queue.dart';

import '../fakes.dart';

/// La cola: lo marcado se envía en orden y con su clave; sin señal espera (y lo que sigue también); lo
/// que el servidor rechaza no se reintenta; mientras se puede deshacer, no sale; y queda guardado.
const at = 1000000, who = 'kevin', due = at + 5001;

Pending item(
  String key, {
  String kind = 'shipped',
  String? order,
  int later = 0,
  String owner = who,
  int tries = 0,
  String? photo,
}) => Pending(
  key: key,
  kind: kind,
  who: owner,
  storeId: 'tienda',
  orderId: order ?? 'pedido-$key', //
  at: at + later,
  label: key,
  tries: tries,
  photo: photo,
);

Future<QueueStore> storeWith(List<Pending> items) async {
  final store = QueueStore();
  for (final one in items) {
    await store.put(one);
  }
  return store;
}

void main() {
  test('envía en el orden en que se marcó y borra lo que salió', () async {
    final store = await storeWith([item('b', later: 1), item('a')]), sent = <String>[];
    final result = await flush(store, (p) async => sent.add(p.key), who, due + 1);
    expect(sent, ['a', 'b']);
    expect((result.waiting, result.rejected.length, (await store.all()).length), (false, 0, 0));
  });

  test('mientras se puede deshacer, no sale', () async {
    final store = await storeWith([item('a')]);
    final result = await flush(store, (_) async => fail('salió'), who, at + 1000);
    expect(result.waiting, isTrue);
  });

  test('sin señal espera con la misma clave, y lo que sigue también', () async {
    final store = await storeWith([item('salió'), item('entregó', later: 1, kind: 'delivered')]);
    final result = await flush(store, (_) async => throw HttpError(0, 'Sin conexión'), who, due + 1);
    expect(result.waiting, isTrue);
    expect([for (final p in await store.all()) (p.key, p.tries)], [('salió', 1), ('entregó', 0)]);
    final keys = <String>[];
    await flush(store, (p) async => keys.add(p.key), who, due + 1);
    expect(keys, ['salió', 'entregó']);
  });

  test('lo que el servidor rechaza no se reintenta: queda con su motivo', () async {
    final store = await storeWith([item('a', kind: 'delivered')]);
    final result = await flush(
      store,
      (_) async => throw HttpError(409, 'Hay un pago por confirmar.'),
      who,
      due,
    );
    expect(result.rejected.single.rejected, 'Hay un pago por confirmar.');
    await flush(store, (_) async => fail('se reintentó'), who, due + 1);
  });

  test('lo de otra cuenta en el mismo celular no se envía con esta', () async {
    await flush(await storeWith([item('a', owner: 'jhon')]), (_) async => fail('salió'), who, due);
  });

  test('al cambiar de cuenta a mitad, no sigue ni cuenta el intento', () async {
    final store = await storeWith([item('a'), item('b', later: 1)]), tried = <String>[];
    var active = true;
    await flush(
      store,
      (p) async {
        tried.add(p.key);
        active = false;
        throw HttpError(401, 'La cuenta ha cambiado.');
      },
      who,
      due + 1,
      () => active,
    );
    expect(tried, ['a']);
    expect([for (final p in await store.all()) p.tries], [0, 0]);
  });

  test('si el servidor no puede con uno, espera ese pedido y no los demás; al final lo dice', () async {
    final store = await storeWith([
      item('a', order: 'uno', kind: 'delivered'),
      item('b', order: 'uno', later: 1),
      item('c', order: 'dos', later: 2),
    ]);
    Future<void> broken(Pending p) async {
      if (p.orderId == 'uno') throw HttpError(500, 'Algo falló');
    }

    final first = await flush(store, broken, who, due + 2);
    expect(([for (final p in first.sent) p.key].join(), first.waiting), ('c', true));
    for (var i = 1; i < maxServerTries; i++) {
      await flush(store, broken, who, due + 2);
    }
    final left = {for (final p in await store.all()) p.key: p.rejected};
    expect(left['a'], contains('Avísale a la tienda'));
    expect(left['b'], isNull);
  });

  test('sin respuesta o sin sesión, espera; un no del servidor, se dice', () {
    expect(outcomeOf(HttpError(0, 'x')), (wait: false, rejected: null));
    expect(outcomeOf(HttpError(503, 'x')), (wait: true, rejected: null));
    expect(outcomeOf(HttpError(401, 'x')), (wait: true, rejected: null));
    expect(outcomeOf(HttpError(404, 'Ya no está')), (wait: false, rejected: 'Ya no está'));
  });

  group('en el celular', () {
    late Directory folder;
    setUp(() {
      phone = FakePhone();
      folder = Directory('${phone.filesDir}/reparto-queue')..createSync();
    });
    File file(String name) => File('${folder.path}/$name');

    test('sigue ahí al volver a abrir la app, y se borra con su foto', () async {
      file('a.jpg').writeAsStringSync('foto');
      await DeviceQueue().put(item('a'));
      await DeviceQueue().put(item('a', tries: 2));
      expect([for (final p in await DeviceQueue().all()) (p.key, p.tries)], [('a', 2)]);
      await DeviceQueue().remove('a');
      expect(folder.listSync(), isEmpty);
    });

    test('si la app se cierra a medio guardar, queda una copia completa', () async {
      file('a.tmp').writeAsStringSync(jsonEncode(item('a', tries: 1).json));
      file('b.json').writeAsStringSync(jsonEncode(item('b').json));
      file('b.tmp').writeAsStringSync('{"key":');
      expect({for (final p in await DeviceQueue().all()) p.key}, {'a', 'b'});
      await DeviceQueue().put(item('a', tries: 2));
      expect(file('a.tmp').existsSync(), isFalse);
    });

    test('lee lo que dejó sin enviar la app anterior', () async {
      // Tal como lo escribía la versión 2 (`queue.ts`), con su foto como `file://`.
      file('9f.json').writeAsStringSync(
        '{"key":"9f","kind":"delivered","who":"kevin","storeId":"s","orderId":"o",'
        '"data":{"payments":[{"methodId":"c","amountCents":15200}]},"photo":"file://${folder.path}/9f.jpg",'
        '"at":1700000000000,"label":"Entregó el pedido de Rocío","tries":0,"rejected":null}',
      );
      file('9f.jpg').writeAsStringSync('foto');
      final calls = <(String, Upload?)>[];
      request = (path, {method = 'GET', data, upload, limit}) async => calls.add((path, upload));
      addTearDown(() => request = sendRequest);
      final result = await flush(DeviceQueue(), sendAction, who, 1800000000000);
      expect(result.sent, hasLength(1));
      final (path, upload) = calls.single;
      expect(path, '/api/courier/stores/s/orders/o/delivered');
      expect((upload!.field, upload.path), ('voucher', '${folder.path}/9f.jpg'));
      expect(jsonDecode(upload.fields['datos']!), {
        'payments': [
          {'methodId': 'c', 'amountCents': 15200},
        ],
        'key': '9f',
      });
      expect(folder.listSync(), isEmpty);
    });

    test('una foto que ya no está se dice, sin frenar la cola', () async {
      final store = await storeWith([item('a', kind: 'agency', photo: 'file:///no.jpg')]);
      final result = await flush(store, sendAction, who, due);
      expect(result.rejected.single.rejected, contains('ya no está'));
    });

    test('se deshace lo que no salió, y lo de otra cuenta no se ve', () async {
      final store = DeviceQueue();
      await store.put(item('ajeno', owner: 'jhon'));
      final queue = Queue(who, () async {}, store);
      addTearDown(queue.dispose);
      final marked = await queue.enqueue('shipped', storeId: 's', orderId: 'o', label: 'Salió');
      expect([for (final p in queue.pending) p.key], [marked.key]);
      await queue.undo([marked.key, 'ajeno']);
      expect(queue.pending, isEmpty);
      expect([for (final p in await store.all()) p.key], ['ajeno']);
    });
  });
}
