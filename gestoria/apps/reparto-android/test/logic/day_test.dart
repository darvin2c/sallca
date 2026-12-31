import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/day.dart';
import 'package:reparto/models.dart';
import 'package:reparto/money.dart';

import '../fakes.dart';

/// Las cuentas de la pantalla (`day.dart`): lo del servidor se agrupa por tienda, se propone la
/// parada de ahora y se dice como el lienzo.
String plain(String text) => text.replaceAll('\u00a0', ' ');
List<String> ids(List<Order> orders) => [for (final o in orders) o.id];
Json pick(String kind, {bool done = false}) => {'kind': kind, 'said': null, 'back': <Json>[], 'done': done};

void main() {
  group('«Hoy»', () {
    test('agrupa lo de una tienda: por salir, la ruta, la agencia y lo que se empaca', () {
      final groups = groupsOf(
        day([
          orderJson('1', {'step': 'to_ship'}),
          orderJson('2'),
          orderJson('3', {'step': 'delivered'}),
          orderJson('4', {'trip': 'agency', 'step': 'to_ship', 'agency': 'Olva Courier'}),
          orderJson('5', {'step': 'preparing'}),
        ]),
      );
      expect(ids(groups.toLeave), ['1']);
      expect(ids(groups.route), ['2', '3']);
      expect(ids(groups.agency), ['4']);
      expect(groups.packing, 1);
    });

    test('«Ahora» propone la primera en la calle; lo demás queda por tienda, sin mezclarlas', () {
      final rosa = day([
        orderJson('1', {'step': 'delivered'}),
        orderJson('2'),
        orderJson('3'),
        orderJson('4', {'trip': 'agency', 'step': 'to_ship', 'agency': 'Shalom'}),
      ]);
      final hoja = day([
        orderJson('5', {'step': 'to_ship'}),
        orderJson('6', {'step': 'to_ship'}),
      ], 'Hoja Viva');
      final plan = todayPlan([rosa, hoja], null);
      expect(plan.now?.order.id, '2');
      expect((plan.stops, plan.total), (2, 6));
      final [first, second] = plan.sections;
      expect(ids(first.street), ['3']);
      expect(ids(first.agency), ['4']);
      expect(ids(first.done), ['1']);
      expect(ids(second.toLeave), ['5', '6']);
      expect(second.street, isEmpty);
    });

    test('se puede tocar otra parada: pasa a «Ahora» y sale de su lista; una hecha no vuelve', () {
      final plan = todayPlan([
        day([orderJson('2'), orderJson('3')]),
      ], '3');
      expect(plan.now?.order.id, '3');
      expect(ids(plan.sections.single.street), ['2']);
      final done = day([
        orderJson('2'),
        orderJson('3', {'step': 'delivered'}),
      ]);
      expect(todayPlan([done], '3').now?.order.id, '2');
    });

    test('sin nada en la calle, «Ahora» es la agencia; sin nada por hacer, no hay «Ahora»', () {
      final leave = orderJson('1', {'step': 'to_ship'});
      final agency = orderJson('4', {'trip': 'agency', 'step': 'to_ship', 'agency': 'Shalom'});
      expect(
        todayPlan([
          day([leave, agency]),
        ], null).now?.order.id,
        '4',
      );
      expect(
        todayPlan([
          day([leave]),
        ], null).now,
        isNull,
      );
    });

    test('al marcar una, sube la siguiente de la ruta, aunque sea de otra tienda', () {
      final days = [
        day([
          orderJson('1', {'step': 'delivered'}),
          orderJson('2'),
        ]),
        day([orderJson('3')], 'Hoja Viva'),
      ];
      expect([nextAfter(days, '1'), nextAfter(days, '2'), nextAfter(days, '3')], ['2', '3', '2']);
      // Recién marcada (la cola aún no se puso al día): nunca vuelve a ser la siguiente.
      expect(
        nextAfter([
          day([
            orderJson('1'),
            orderJson('2', {'step': 'delivered'}),
          ]),
        ], '1'),
        isNull,
      );
    });

    test('lo marcado sin señal ya se ve hecho', () {
      final shown = withPending(
        [
          day([
            orderJson('1', {'step': 'to_ship'}),
            orderJson('2'),
            orderJson('3'),
          ]),
        ],
        const [
          (orderId: '1', kind: 'shipped'),
          (orderId: '2', kind: 'delivered'),
          (orderId: '3', kind: 'proof'),
        ],
      ).single;
      expect(
        [for (final o in shown.orders) (o.step, o.waitingStore)],
        [('on_the_way', false), ('delivered', false), ('on_the_way', true)],
      );
    });

    test('los recojos van en la ruta; lo que vuelve a la tienda ya no toca', () {
      final one = day([
        orderJson('1', {'step': 'to_pick_up', 'pickup': pick('return')}),
        orderJson('2', {'step': 'picked_up', 'pickup': pick('return', done: true)}),
        orderJson('3', {'step': 'returning'}),
        orderJson('4'),
      ]);
      expect(ids(groupsOf(one).route), ['1', '2', '3', '4']);
      expect(ids(pendingOf(one)), ['1', '4']);
      expect([one.orders[0].toPick, one.orders[1].toPick], [true, false]);
    });

    test('lo recogido y lo que no se entregó se ven hechos sin esperar al servidor', () {
      final shown = withPending(
        [
          day([
            orderJson('1', {'step': 'to_pick_up', 'pickup': pick('return')}),
            orderJson('2', {'pickup': pick('exchange')}),
            orderJson('3'),
          ]),
        ],
        const [
          (orderId: '1', kind: 'picked_up'),
          (orderId: '2', kind: 'picked_up'),
          (orderId: '3', kind: 'not_delivered'),
        ],
      ).single;
      expect([for (final o in shown.orders) o.step], ['picked_up', 'on_the_way', 'returning']);
      // En un cambio, recoger no entrega lo nuevo: sigue su entrega.
      expect(shown.orders[1].toPick, isFalse);
      expect(shown.orders[2].isBack, isTrue);
    });

    test('lo que cobra, el mapa y el teléfono', () {
      expect(plain(chargeText(order('1'), 'PEN')), 'S/ 152');
      expect(chargeText(order('1', {'dueCents': 0, 'confirmedCents': 15200}), 'PEN'), 'Pagado');
      expect(chargeText(order('1', {'dueCents': 0, 'doorCents': 0}), 'PEN'), 'No cobra');
      expect(chargeText(order('1', {'waitingStore': true}), 'PEN'), 'Espera a la tienda');
      expect(
        mapUrl(order('1')),
        'https://www.google.com/maps/search/?api=1&query=Av.%20Los%20Ruise%C3%B1ores%20312',
      );
      const point = 'https://www.google.com/maps/search/?api=1&query=-12.04310,-76.97120';
      final sent = order('1', {
        'address': 'Av. Lima 1 · https://x.test',
        'place': 'Av. Lima 1',
        'mapUrl': point,
      });
      expect([sent.address, mapUrl(sent)], ['Av. Lima 1', point]);
      expect(telUrl('+51 987-654-321'), 'tel:+51987654321');
    });
  });

  group('la franja y los rótulos', () {
    test('sin calle: por salir, nada que llevar, o que la lista guardada no lo sabe', () {
      expect(idleBandText(2), '2 por salir. Tu ubicación empieza con «Salí».');
      expect(idleBandText(0), 'No compartes tu ubicación: no llevas pedidos.');
      expect(idleBandText(3, saved: true), 'Tu ubicación se revisa cuando llegue la lista.');
    });

    test('compartiendo: quién lo ve, y con la batería baja cada cuánto va el punto', () {
      expect(sharingText(['Calzados Rosa'], lowBattery: false), 'Calzados Rosa te ve');
      expect(
        sharingText(['Calzados Rosa', 'Hoja Viva'], lowBattery: false),
        'Calzados Rosa y Hoja Viva te ven',
      );
      expect(
        sharingText(['Calzados Rosa'], lowBattery: true),
        'Batería baja: mandamos tu punto cada 2 minutos.',
      );
    });

    test('en pausa dice desde qué hora, si se sabe', () {
      String at(int h, int m) => plain(pausedText(DateTime(2026, 11, 30, h, m).toIso8601String()));
      expect(at(15, 20), 'Tu ubicación está en pausa desde las 3:20 p. m.');
      expect(at(13, 5), 'Tu ubicación está en pausa desde la 1:05 p. m.');
      expect(at(0, 5), 'Tu ubicación está en pausa desde las 12:05 a. m.');
      expect(pausedText(null), 'Tu ubicación está en pausa.');
    });

    test('los rótulos no repiten la tienda que ya dice la tarjeta', () {
      expect(streetLabel(2, 'Calzados Rosa', manyStores: false), 'Después · 2');
      expect(streetLabel(2, 'Calzados Rosa', manyStores: true), 'Después, de Calzados Rosa · 2');
      expect(leaveLabel(3, onStreet: false), 'Recoge en la tienda');
      expect(leaveLabel(2, onStreet: true), 'Por salir · 2');
    });

    test('lo hecho dice qué fue y cuándo; lo de la cola, que está guardado', () {
      final sent = order('1', {'step': 'delivered', 'doneAt': '2026-11-30T20:10:00.000Z'});
      final queued = order('2', {'step': 'delivered'});
      expect(doneTitle(sent), 'Rocío P. · entregado');
      expect([sent.isSaved, queued.isSaved], [false, true]);
      expect(doneText(queued), 'Guardado en el celular: se envía solo');
      final back = order('3', {
        'step': 'returning',
        'missed': {'reason': 'No estaba', 'back': false},
      });
      expect((doneTitle(back), doneText(back)), ('Rocío P. · no se entregó', 'No estaba'));
    });
  });

  group('Salir', () {
    final orders = [
      order('1', {'number': '0163'}),
      order('2', {'number': '0165', 'customerName': 'María Fernanda del Castillo'}),
      order('3', {'number': '0164', 'customerName': 'Jorge Poma'}),
    ];
    String text(Set<String> marked) => unmarkedText(orders, marked, 'Calzados Rosa').text;

    test('marcar es opcional: dice cuál falta y que puede salir igual', () {
      expect(text({'1', '2'}), 'Sin marcar: 0164 · Jorge P. Puedes salir igual.');
      expect(text({'1'}), 'Sin marcar: 0165 · María F. y 0164 · Jorge P. Puedes salir igual.');
      expect(text({}), 'No marcaste ninguno. Puedes salir igual.');
      expect(
        unmarkedText([orders.first], {}, 'Hoja Viva').text,
        'Sin marcar: 0163 · Rocío P. Puedes salir igual.',
      );
    });

    test('con todo marcado, dice quién lo verá', () {
      expect(unmarkedText(orders, {'1', '2', '3'}, 'Calzados Rosa'), (
        text: 'Llevas los 3. Al salir, Calzados Rosa puede ver dónde estás.',
        ready: true,
      ));
    });

    test('cada paquete dice todos sus productos y qué cobra', () {
      Line line(String name, String variant, int n) =>
          Line({'name': name, 'variant': variant, 'quantity': n, 'photoId': null});
      expect(lineText(line('Sandalia Lima', '37 Camel', 1)), 'Sandalia Lima · 37 Camel ×1');
      expect(lineText(line('Medias', 'Única', 3)), 'Medias ×3');
      expect(leaveNote(order('1', {'waitingStore': true}), 'PEN'), 'Espera a la tienda');
      expect(plain(leaveNote(order('1'), 'PEN')), 'Cobra S/ 152');
      expect(leaveNote(order('1', {'dueCents': 0, 'doorCents': 0}), 'PEN'), 'Pagado: no cobra');
    });
  });

  group('cobrar en la puerta', () {
    test('el link primero, y cada billetera con su nombre y su método', () {
      final methods = [
        method('n', 'Nequi', 'yape'),
        method('c', 'Efectivo', 'cash'),
        method('y', 'Yape', 'yape'),
      ];
      final ways = waysOf(order('1', {'link': 'https://pago.test'}), methods);
      expect(
        [for (final w in ways) (w.value, w.label, w.method?.id)],
        [
          ('link', 'Su link', null),
          ('cash', 'Efectivo', 'c'),
          ('wallet:n', 'Nequi', 'n'),
          ('wallet:y', 'Yape', 'y'),
        ],
      );
    });

    test('montos rápidos: «Justo», dos con billetes comunes y «Otro»', () {
      List<String> show(int due) => [for (final q in quickAmounts(due, 'PEN')) plain(q.label)];
      expect(show(15200), ['S/ 152', 'S/ 160', 'S/ 200', 'Otro']);
      expect(show(12900), ['S/ 129', 'S/ 130', 'S/ 150', 'Otro']);
      expect(show(4000), ['S/ 40', 'S/ 50', 'S/ 100', 'Otro']);
      // Sin billetes conocidos de esa moneda no se inventan.
      expect([for (final q in quickAmounts(5000, 'XAF')) q.key], ['exact', 'other']);
    });

    test('el monto que dijo la clienta va entre los rápidos, sin abrir el teclado', () {
      final quick = quickAmounts(12900, 'PEN');
      final said = quickWithSaid(quick, 20000, 12900, 'PEN');
      expect(
        [for (final q in said) (q.key, q.cents)],
        [('exact', 12900), ('a', 13000), ('said', 20000), ('other', null)],
      );
      for (final other in [15000, null, 10000]) {
        expect(quickWithSaid(quick, other, 12900, 'PEN'), same(quick));
      }
    });

    test('el vuelto, o lo que falta para completar', () {
      expect(plain(changeText(20000, 15200, 'PEN')!.text), 'Dale de vuelto S/ 48');
      expect(changeText(15200, 15200, 'PEN'), (ok: true, text: 'Justo: no hay vuelto'));
      final short = changeText(10000, 15200, 'PEN')!;
      expect((short.ok, plain(short.text)), (false, 'Faltan S/ 52 para completar el pago.'));
      expect(changeText(null, 15200, 'PEN'), isNull);
    });

    test('la captura no confirmada: el servidor esperaba, ya no espera y todavía falta cobrar', () {
      final waiting = order('1', {'waitingStore': true}), now = order('1');
      expect(proofNotConfirmed(waiting, now, queued: false), isTrue);
      expect(proofNotConfirmed(waiting, order('1', {'dueCents': 0}), queued: false), isFalse);
      expect(proofNotConfirmed(null, now, queued: false), isFalse);
      expect(proofNotConfirmed(now, now, queued: false), isFalse);
      // Con una captura todavía en la cola no se dice nada.
      expect(proofNotConfirmed(waiting, now, queued: true), isFalse);
    });

    test('el rechazo del servidor pide guardar la plata solo si fue en efectivo', () {
      final methods = [method('c', 'Efectivo', 'cash'), method('p', 'POS', 'pos')];
      Json paid(String id) => {
        'payments': [
          {'methodId': id, 'amountCents': 15200},
        ],
      };
      expect(
        [cashInHand(paid('c'), methods), cashInHand(paid('p'), methods), cashInHand({}, methods)],
        [15200, 0, 0],
      );
    });

    test('la agencia pide el número y la foto', () {
      expect(agencyMissing('12', null), contains('y toma la foto'));
      expect(agencyMissing('12', 'a.jpg'), 'Escribe el N.º de envío.');
      expect(agencyMissing('12345', null), 'Toma la foto del comprobante.');
      expect(agencyMissing('12345', 'a.jpg'), isNull);
    });

    test('«No pagó» solo si había algo que cobrar', () {
      expect(
        [
          for (final c in missedChoices(order('1', {'doorCents': 0}))) c.value,
        ],
        ['no_estaba', 'no_quiso'],
      );
      expect(missedChoices(order('1')), hasLength(3));
    });

    test('en un recojo los motivos y lo que pasa hablan de recoger', () {
      final back = order('1', {'pickup': pick('return')}), swap = order('2', {'pickup': pick('exchange')});
      String refused(Order o) => missedChoices(o).firstWhere((c) => c.value == 'no_quiso').label;
      expect(
        (refused(order('3')), refused(back), refused(swap)),
        ('No quiso recibirlo', 'No quiso entregarlo', 'No quiso hacer el cambio'),
      );
      expect(
        missedNext(back, away: false).long,
        'No recoges nada. Sofi le pregunta a Rocío si pasas otro día.',
      );
      expect(missedNext(swap, away: true).long, startsWith('Lo que le llevabas vuelve contigo a la tienda.'));
      // Ya enviado, el servidor devuelve el motivo de siempre: se sigue diciendo como recojo.
      final sent = order('1', {
        'step': 'returning', 'pickup': pick('return'), //
        'missed': {'reason': 'No quiso recibirlo', 'back': true},
      });
      expect((doneTitle(sent), doneText(sent)), ('Rocío P. · no se recogió', 'No quiso entregarlo'));
    });

    test('a dónde se le paga a la tienda', () {
      DoorMethod wallet(String? phone, String? alias) =>
          DoorMethod({'id': 'y', 'name': 'Yape', 'kind': 'yape', 'phone': phone, 'alias': alias});
      expect(
        [
          walletTarget(wallet('+51987654321', null)),
          walletTarget(wallet('+573001234567', null)),
          walletTarget(wallet(null, 'rosa.pe')),
          walletTarget(method('y', 'Yape', 'yape')),
        ],
        ['987 654 321', '+573001234567', 'rosa.pe', null],
      );
    });

    test('el código del link se puede dibujar entero', () {
      final code = qrOf('https://pago.test/abc');
      // Las tres esquinas de todo QR.
      final end = code.moduleCount - 1;
      expect([code.isDark(0, 0), code.isDark(0, end), code.isDark(end, 0)], [true, true, true]);
    });
  });

  group('la plata', () {
    test('los importes se escriben y se leen como en el servidor', () {
      expect(plain(money(129950, 'PEN')), 'S/ 1,299.50');
      expect(plain(money(-500, 'PEN')), '-S/ 5');
      expect(plain(money(1234567, 'COP')), 'COP 1,234,567');
      expect(
        [
          parseMoney('129,90', 'PEN'),
          parseMoney('S/ 20', 'PEN'),
          parseMoney('1.234', 'PEN'),
          parseMoney('', 'PEN'),
        ],
        [12990, 2000, null, null],
      );
      expect([parseMoney('5000', 'COP'), parseMoney('5000.5', 'COP')], [5000, null]);
    });

    const at = '2026-11-27T20:10:00Z';
    CashView? view(Json over) => cashView(
      Cash({
        'store': storeJson(), 'collected': <Json>[], 'toHandOverCents': 0, 'earlierCents': 0, //
        'handovers': <Json>[], 'posCents': 0, 'walletCents': 0, ...over,
      }),
    );

    test('entrega a la tienda = lo de hoy + lo de otros días, cada uno una vez', () {
      final found = view({
        'collected': [
          {'number': '0163', 'customerName': 'Rocío Paredes', 'cents': 15200, 'at': at, 'received': false},
        ],
        'toHandOverCents': 21200,
        'earlierCents': 6000,
      })!;
      expect((found.title, found.amount), ('Entrega a Calzados Rosa', 21200));
      expect(
        [for (final r in found.rows) (r.label, r.cents)],
        [('Cobrado hoy', 15200), ('De otros días', 6000)],
      );
      expect(found.rows.first.detail.single, startsWith('0163 · Rocío P. · '));
    });

    test('una sola parte no repite la cifra de arriba', () {
      final rows = view({'toHandOverCents': 6000, 'earlierCents': 6000})!.rows;
      expect([for (final r in rows) (r.label, r.detail.length, r.cents)], [('De otros días', 0, null)]);
    });

    test('nada pendiente, con lo que faltó al recibir y sin ceros', () {
      final found = view({
        'handovers': [
          {'at': at, 'receivedCents': 7500, 'differenceCents': -500},
        ],
        'walletCents': 8900,
      })!;
      expect(plain(found.title), 'Nada pendiente · faltaron S/ 5');
      expect((found.amount, found.rows.length), (null, 0));
      expect(
        plain(found.received.single),
        matches(RegExp(r'^La tienda recibió S/ 75 a las? .*Faltaron S/ 5: quedó anotado en Caja\.$')),
      );
      expect(plain(found.direct!), 'Con billetera cobraste S/ 89: ya está en la cuenta de la tienda.');
    });

    test('una tienda sin nada hoy no ocupa lugar', () => expect(view({}), isNull));
  });

  test('los nombres cortos', () {
    expect(
      [shortName('Rocío Paredes Luna'), shortName(' Rocío '), firstName('Rocío Paredes')],
      ['Rocío P.', 'Rocío', 'Rocío'],
    );
    expect([initials('Calzados Rosa'), initials('')], ['CR', '·']);
  });
}
