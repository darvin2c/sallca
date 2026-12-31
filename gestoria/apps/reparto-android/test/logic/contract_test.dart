import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/day.dart';
import 'package:reparto/models.dart';
import 'package:reparto/money.dart';

/// Lo que manda la API, leído por la app. El ejemplo lo escribe y lo comprueba
/// `apps/api/src/courier-contract.test.ts` con los tipos del servidor.
void main() {
  final j = jsonDecode(File('test/contract.json').readAsStringSync()) as Json;

  test('quién es, con y sin perfil', () {
    final me = Me(j['me'] as Json), fresh = Me(j['newcomer'] as Json);
    expect(
      [me.name, me.email, me.profile?.plate, me.profile?.photo],
      ['Kevin Salas', 'kevin@ejemplo.pe', 'ABC-123', true],
    );
    expect(
      [for (final s in me.stores) (s.id, s.color, s.currency, s.team)],
      [('s1', '#be185d', 'PEN', false), ('s2', null, 'PEN', true)],
    );
    expect([fresh.profile, fresh.stores], [null, isEmpty]);
  });

  test('el día, sus pedidos y cómo se cobra', () {
    final day = Day.listOf((j['today'] as Json)['days']).single;
    expect([day.today, day.sencilloCents, day.tomorrow], ['2026-11-27', 4800, 3]);
    expect([for (final m in day.methods) m.kind], ['cash', 'pos', 'yape', 'plin']);
    final [street, agency] = day.orders;
    expect(
      [
        street.number,
        street.step,
        street.doorCents,
        street.paysWithCents,
        street.changeCents,
        street.dueCents,
      ],
      ['0163', 'on_the_way', 15200, 20000, 4800, 15200],
    );
    expect(
      [street.zone, street.slot, street.notes, street.link],
      ['Santa Anita', '2 a 6 p. m.', 'Puerta verde', 'https://pago.test/1'],
    );
    expect(
      [street.address, mapUrl(street)],
      ['Av. Los Ruiseñores 312', 'https://www.google.com/maps/search/?api=1&query=-12.04310,-76.97120'],
    );
    expect([street.missed?.reason, street.missed?.back, street.failedTripCents], ['No estaba', false, 800]);
    expect([street.pendingCents, street.confirmedCents, street.waitingStore], [0, 0, false]);
    final line = street.lines.single;
    expect([line.name, line.variant, line.quantity, line.photoId], ['Zapatilla Nube', 'Negra · 37', 2, 'f1']);
    expect([agency.byAgency, agency.agency, agency.tracking, agency.phone], [true, 'Shalom', 'A-1', null]);
    expect([agency.doneAt, agency.failedTripCents], ['2026-11-27T19:12:00.000Z', null]);
    final pickup = agency.pickup!;
    expect(
      [pickup.kind, pickup.said, pickup.done, pickup.back.length],
      ['exchange', 'Me quedó grande', false, 1],
    );
  });

  test('su plata', () {
    final cash = Cash((((j['money'] as Json)['stores']) as List).single as Json);
    expect([cash.toHandOverCents, cash.earlierCents, cash.posCents, cash.walletCents], [15200, 0, 100, 7500]);
    final collected = cash.collected.single, handover = cash.handovers.single;
    expect([collected.number, collected.cents, collected.received], ['0163', 15200, false]);
    expect([handover.receivedCents, handover.differenceCents], [9000, -500]);
  });

  test('las mismas opciones, con las mismas palabras', () {
    List<Choice> choices(String name) => [
      for (final c in j[name] as List) (value: (c as Json)['value'] as String, label: c['label'] as String),
    ];
    expect(choices('conditions'), pickupConditions);
    expect(choices('missed'), missedReasons);
  });

  test('lo que dice el botón de cada parada', () {
    final [street, agency] = Day.listOf((j['today'] as Json)['days']).single.orders;
    expect(actionOf(street, 'PEN'), (action: StopAction.deliver, label: 'Cobrar ${money(15200, 'PEN')}'));
    expect(actionOf(agency, 'PEN').action, StopAction.agency);
  });
}
