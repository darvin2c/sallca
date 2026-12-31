import 'package:qr/qr.dart';

import 'models.dart';
import 'money.dart';

/// Las cuentas de la pantalla de Reparto, sin nada del celular: cómo se ordena «Hoy», qué parada se
/// propone ahora, los montos rápidos, lo que falta marcar al salir y cómo se dice «Mi plata». Los
/// cobros, los pasos y las reglas los manda el servidor (ADR 0247): aquí solo se agrupan y se dicen.

typedef Mark = ({String orderId, String kind});

/// Lo marcado que todavía está en la cola ya se ve hecho en la lista, sin esperar al servidor.
List<Day> withPending(List<Day> days, Iterable<Mark> pending) {
  final kinds = <String, Set<String>>{};
  for (final mark in pending) {
    (kinds[mark.orderId] ??= {}).add(mark.kind);
  }
  if (kinds.isEmpty) return days;
  Order shown(Order order) {
    final marked = kinds[order.id];
    if (marked == null) return order;
    if (marked.contains('delivered')) return order.copyWith(step: 'delivered');
    // Recogido: el recojo se ve hecho; en un cambio, lo que falta es entregar lo nuevo.
    if (marked.contains('picked_up')) {
      return order.copyWith(
        pickup: order.pickup?.picked,
        step: order.pickup?.kind == 'return' ? 'picked_up' : null,
      );
    }
    // No se entregó: ya no hay nada que hacer en la calle (vuelve a salir o vuelve a la tienda).
    if (marked.contains('not_delivered')) {
      return order.copyWith(
        step: 'returning',
        missed: const Missed('Ya lo anotaste: se envía a la tienda', true),
      );
    }
    if (marked.contains('agency')) return order.copyWith(step: 'on_the_way');
    return order.copyWith(
      step: marked.contains('shipped') ? 'on_the_way' : null,
      waitingStore: marked.contains('proof') ? true : null,
    );
  }

  return [
    for (final day in days) Day(day.raw, orders: [for (final order in day.orders) shown(order)]),
  ];
}

extension OrderState on Order {
  /// No cobra nada: nada falta ni espera a una persona.
  bool get isPaid => dueCents == 0 && pendingCents == 0;

  /// Espera que la tienda confirme una captura.
  bool get isWaiting => waitingStore || pendingCents > 0;

  /// Ya lo hizo: entregado, recogido, o dejado en la agencia.
  bool get isDone => step == 'delivered' || step == 'picked_up' || (byAgency && step == 'on_the_way');

  /// No se entregó y vuelve a la tienda con él (o ya está en ella).
  bool get isBack => step == 'returning' || step == 'at_store';

  bool get isOpen => !isDone && !isBack;

  /// Lo que recoge todavía (un cambio o una devolución): su botón es «Recoger».
  bool get toPick => pickup != null && !pickup!.done;

  /// Lo hecho que sigue en la cola: se ve hecho pero no llegó a la tienda.
  bool get isSaved => doneAt == null && !isBack && !(byAgency && tracking != null);
}

/// Lo de un día por grupos: por salir, la ruta (en la calle o ya hecho), la agencia y cuántos se
/// empacan todavía.
typedef DayGroups = ({List<Order> toLeave, List<Order> route, List<Order> agency, int packing});

DayGroups groupsOf(Day day) {
  final own = day.orders.where((o) => !o.byAgency);
  return (
    toLeave: [...own.where((o) => o.step == 'to_ship')],
    route: [
      ...own.where(
        (o) => const {'on_the_way', 'delivered', 'to_pick_up', 'picked_up'}.contains(o.step) || o.isBack,
      ),
    ],
    agency: [
      ...day.orders.where((o) => o.byAgency && (o.step == 'to_ship' || o.step == 'preparing' || o.isDone)),
    ],
    packing: own.where((o) => o.step == 'preparing').length,
  );
}

List<Order> _streetOf(Day day) {
  final groups = groupsOf(day);
  return [...groups.route, ...groups.agency];
}

/// Lo que le toca todavía, en el orden en que lo recorre: la ruta y lo de la agencia.
List<Order> pendingOf(Day day) => [..._streetOf(day).where((o) => o.isOpen)];

/// El siguiente de la ruta después del que acaba de atender; si era el último, el primero que falta.
String? nextAfter(List<Day> days, String? doneId) {
  final route = days.expand(_streetOf).toList();
  // Lo recién marcado todavía puede verse por hacer (la cola no se puso al día): no cuenta.
  bool left(Order o) => o.isOpen && o.id != doneId;
  final from = route.indexWhere((o) => o.id == doneId);
  return route.skip(from + 1).where(left).firstOrNull?.id ?? route.where(left).firstOrNull?.id;
}

/// Lo de una tienda en «Hoy», sin la parada de «Ahora» y sin mezclar tiendas.
typedef StoreSection = ({
  Day day,
  List<Order> street,
  List<Order> toLeave,
  List<Order> agency,
  List<Order> done,
  int packing,
});

typedef Stop = ({Order order, Day day});

/// [now] es la parada de ahora; [stops], las paradas en la calle por hacer contando esa; [total],
/// todo lo de hoy de todas sus tiendas.
typedef TodayPlan = ({Stop? now, List<StoreSection> sections, int stops, int total});

/// La parada de ahora es la elegida si sigue por hacer; si no, la primera en la calle y, sin calle,
/// la primera de la agencia.
TodayPlan todayPlan(List<Day> days, String? chosen) {
  final street = <Stop>[
    for (final day in days)
      for (final order in groupsOf(day).route)
        if (order.isOpen) (order: order, day: day),
  ];
  final agency = <Stop>[
    for (final day in days)
      for (final order in groupsOf(day).agency)
        if (order.isOpen) (order: order, day: day),
  ];
  final all = [...street, ...agency];
  final now = all.where((one) => one.order.id == chosen).firstOrNull ?? all.firstOrNull;
  bool rest(Order o) => o.isOpen && o.id != now?.order.id;
  return (
    now: now,
    stops: street.length,
    total: days.fold(0, (sum, day) => sum + day.orders.length),
    sections: [
      for (final day in days)
        if (groupsOf(day) case final groups)
          (
            day: day,
            street: [...groups.route.where(rest)],
            toLeave: groups.toLeave,
            agency: [...groups.agency.where(rest)],
            done: [..._streetOf(day).where((o) => !o.isOpen)],
            packing: groups.packing,
          ),
    ],
  );
}

int chargeCents(Order order) => order.doorCents != 0 ? order.doorCents : order.dueCents;

/// «S/ 152», «Pagado», «No cobra» o lo que espera a la tienda: lo de la derecha de una fila.
String chargeText(Order order, String currency) {
  if (order.isWaiting) return 'Espera a la tienda';
  if (order.isPaid) return order.confirmedCents > 0 ? 'Pagado' : 'No cobra';
  return money(chargeCents(order), currency);
}

/// Lo que dice un paquete al salir: qué cobra, si ya está pagado o lo que recoge.
String leaveNote(Order order, String currency) {
  if (order.toPick) return order.pickup!.kind == 'return' ? 'Recoge una devolución' : 'Recoge un cambio';
  if (order.isWaiting) return 'Espera a la tienda';
  if (order.isPaid) return 'Pagado: no cobra';
  return 'Cobra ${money(chargeCents(order), currency)}';
}

/// La franja sin pedidos en la calle. Con la lista guardada la ubicación todavía no se revisó: no se
/// dice ni lo uno ni lo otro.
String idleBandText(int toLeave, {bool saved = false}) {
  if (saved) return 'Tu ubicación se revisa cuando llegue la lista.';
  if (toLeave == 0) return 'No compartes tu ubicación: no llevas pedidos.';
  return '$toLeave por salir. Tu ubicación empieza con «Salí».';
}

/// «Calzados Rosa puede», «Calzados Rosa y Hoja Viva pueden» (ver su ubicación).
String whoCan(List<String> stores) => '${stores.join(' y ')} ${stores.length > 1 ? 'pueden' : 'puede'}';

/// La franja mientras comparte: quién lo ve.
String sharingText(List<String> stores, {required bool lowBattery}) => lowBattery
    ? 'Batería baja: mandamos tu punto cada 2 minutos.'
    : '${stores.join(' y ')} ${stores.length > 1 ? 'te ven' : 'te ve'}';

/// «Tu ubicación está en pausa desde las 3:20 p. m.»; sin la hora, solo que está en pausa.
String pausedText(String? since) {
  if (since == null || DateTime.tryParse(since) == null) return 'Tu ubicación está en pausa.';
  // «p. m.» ya termina en punto: no se dobla.
  return 'Tu ubicación está en pausa desde ${atClock(since).replaceFirst('a ', '')}';
}

String streetLabel(int n, String store, {required bool manyStores}) =>
    manyStores ? 'Después, de $store · $n' : 'Después · $n';

String leaveLabel(int n, {required bool onStreet}) => onStreet ? 'Por salir · $n' : 'Recoge en la tienda';

/// «Rocío P. · entregado»: una parada ya hecha.
String doneTitle(Order order) {
  final word = order.isBack
      ? (order.toPick ? 'no se recogió' : 'no se entregó')
      : order.byAgency
      ? 'en la agencia'
      : order.pickup != null
      ? 'recogido'
      : 'entregado';
  return '${shortName(order.customerName)} · $word';
}

/// «Sandalia Lima · 37 Camel ×2»: cada producto con su variante y cantidad.
String lineText(Line line) =>
    '${line.name}${line.variant.isEmpty || line.variant == 'Única' ? '' : ' · ${line.variant}'} ×${line.quantity}';

/// La línea de debajo de una parada: la franja, el vuelto o lo que recoge.
String stopLine(Order order, String currency) => [
  ?order.slot,
  if (order.toPick)
    order.pickup!.kind == 'return' ? 'recoger una devolución' : 'recoger un cambio'
  else if ((order.changeCents ?? 0) != 0)
    'lleva vuelto de ${money(order.changeCents!, currency)}',
  if (order.isWaiting) 'espera que la tienda confirme',
].join(' · ');

const _queued = 'Guardado en el celular: se envía solo';

/// Lo que dice debajo una parada ya hecha: la hora, o que está guardada y se envía sola.
String doneText(Order order) {
  if (order.step == 'at_store') return 'Ya está en la tienda';
  if (order.isBack) {
    final reason = order.missed?.reason;
    // La tienda guarda un solo motivo; en un recojo se dice con sus palabras.
    if (order.toPick) {
      for (final c in missedChoices(order)) {
        if (c.value == 'no_quiso' && reason == _refused.label) return c.label;
      }
    }
    return reason ?? 'Vuelve a la tienda';
  }
  if (order.byAgency) return order.tracking != null ? 'N.º ${order.tracking}' : _queued;
  return order.doneAt != null ? clockText(order.doneAt!) : _queued;
}

enum StopAction { deliver, pickup, agency }

/// Lo que se hace en una parada y lo que dice su botón; con algo que cobrar, el botón dice cuánto.
({StopAction action, String label}) actionOf(Order order, String currency) {
  if (order.byAgency) return (action: StopAction.agency, label: 'Dejar en ${order.agency ?? 'la agencia'}');
  if (order.toPick) {
    return (
      action: StopAction.pickup,
      label: order.pickup!.kind == 'return' ? 'Recoger la devolución' : 'Recoger el cambio',
    );
  }
  return (
    action: StopAction.deliver,
    label: order.isWaiting
        ? 'Ver si ya confirmó'
        : order.isPaid
        ? 'Entregar'
        : 'Cobrar ${money(chargeCents(order), currency)}',
  );
}

/// Lo que abre «Mapa»: su punto exacto o la dirección con su ciudad, como lo manda la tienda. Un día
/// guardado por una versión anterior no lo trae: se busca la dirección.
String mapUrl(Order order) =>
    order.mapUrl ??
    'https://www.google.com/maps/search/?api=1&query=${Uri.encodeComponent(order.address)}';

/// El celular para llamar: solo los dígitos y su «+».
String telUrl(String phone) => 'tel:${phone.replaceAll(RegExp(r'[^\d+]'), '')}';

/// «3:10 p. m.», en la hora del celular y como la escribe es-PE.
String clockText(String iso) {
  final at = DateTime.parse(iso).toLocal();
  final hour = at.hour % 12 == 0 ? 12 : at.hour % 12;
  return '$hour:${'${at.minute}'.padLeft(2, '0')} ${at.hour < 12 ? 'a' : 'p'}.\u00a0m.';
}

/// «a la 1:05 p. m.» o «a las 3:10 p. m.».
String atClock(String iso) =>
    '${DateTime.parse(iso).toLocal().hour % 12 == 1 ? 'a la' : 'a las'} ${clockText(iso)}';

/* --------------------------------------------------------------------------- Salir */

/// El pie de «Salir»: marcar es opcional y el botón nunca se apaga por eso.
({String text, bool ready}) unmarkedText(List<Order> orders, Set<String> marked, String store) {
  final missing = [...orders.where((o) => !marked.contains(o.id))];
  final n = orders.length;
  if (missing.isEmpty) {
    return (
      text: '${n == 1 ? 'Llevas el paquete' : 'Llevas los $n'}. Al salir, $store puede ver dónde estás.',
      ready: true,
    );
  }
  if (n > 1 && missing.length == n) return (text: 'No marcaste ninguno. Puedes salir igual.', ready: false);
  final named = [for (final o in missing.take(3)) '${o.number} · ${shortName(o.customerName)}'];
  final more = missing.length - named.length;
  final list = more > 0
      ? '${named.join(', ')} y $more más'
      : named.length > 1
      ? '${named.take(named.length - 1).join(', ')} y ${named.last}'
      : named.first;
  // «Jorge P.» ya termina en punto: no se dobla.
  return (text: 'Sin marcar: $list${list.endsWith('.') ? '' : '.'} Puedes salir igual.', ready: false);
}

/* ------------------------------------------------------------------- Cobrar en la puerta */

/// Una forma de cobrar: `link`, `cash`, `pos` o `wallet:<id>` (cada billetera es la suya).
typedef Way = ({String value, String label, DoorMethod? method});

bool isWalletWay(String? way) => way?.startsWith('wallet:') ?? false;

/// En su orden (decisión 33): primero el link. La API manda toda billetera como «yape» (o «plin», lo
/// de antes) con su nombre real.
List<Way> waysOf(Order order, List<DoorMethod> methods) {
  DoorMethod? first(String kind) => methods.where((m) => m.kind == kind).firstOrNull;
  return [
    if (order.link != null) (value: 'link', label: 'Su link', method: null),
    if (first('cash') case final cash?) (value: 'cash', label: 'Efectivo', method: cash),
    if (first('pos') case final pos?) (value: 'pos', label: 'Tarjeta, POS', method: pos),
    for (final m in methods)
      if (m.kind == 'yape' || m.kind == 'plin') (value: 'wallet:${m.id}', label: m.name, method: m),
  ];
}

/// Los billetes comunes de cada moneda (ISO 4217), en su unidad mayor. Una moneda que no está aquí
/// solo ofrece «Justo» y «Otro»: no se inventan billetes.
const _bills = {
  'PEN': [10, 20, 50, 100, 200],
  'USD': [1, 5, 10, 20, 50, 100],
  'EUR': [5, 10, 20, 50, 100, 200],
  'BOB': [10, 20, 50, 100, 200],
  'MXN': [20, 50, 100, 200, 500, 1000],
  'COP': [2000, 5000, 10000, 20000, 50000, 100000],
  'CLP': [1000, 2000, 5000, 10000, 20000],
};

/// [cents] null es «Otro», que abre el teclado.
typedef Quick = ({String key, String label, String? small, int? cents});

/// «Justo», dos montos con billetes comunes por encima de lo que cobra y «Otro»: el primero redondea
/// al billete más chico (S/ 152 → S/ 160) y el segundo al siguiente billete grande (S/ 200).
List<Quick> quickAmounts(int due, String currency) {
  var unit = 1;
  for (var i = 0; i < fractionDigits(currency); i++) {
    unit *= 10;
  }
  final bills = [for (final bill in _bills[currency] ?? const <int>[]) bill * unit];
  int up(int bill) => due ~/ bill * bill + bill;
  Quick amount(String key, int cents) => (key: key, label: money(cents, currency), small: null, cents: cents);
  final out = <Quick>[(key: 'exact', label: money(due, currency), small: 'Justo', cents: due)];
  if (bills.isNotEmpty && due > 0) {
    final first = up(bills.first);
    out.add(amount('a', first));
    final second = bills
        .skip(1)
        .where((b) => b >= 5 * bills.first)
        .map(up)
        .where((v) => v > first)
        .firstOrNull;
    if (second != null) out.add(amount('b', second));
  }
  return out..add((key: 'other', label: 'Otro', small: null, cents: null));
}

/// Con el monto que dijo la clienta (Sofi le preguntó con cuánto paga): si no está entre los rápidos,
/// ocupa el lugar del billete más grande, así se elige de un toque sin abrir el teclado.
List<Quick> quickWithSaid(List<Quick> quick, int? said, int due, String currency) {
  if (said == null || said <= due || quick.any((q) => q.cents == said)) return quick;
  final Quick mine = (key: 'said', label: money(said, currency), small: null, cents: said);
  return [
    for (final q in quick)
      if (q.key != 'b') ...[if (q.key == 'other') mine, q],
  ];
}

/// El vuelto o lo que falta, con lo que dio la clienta.
({bool ok, String text})? changeText(int? given, int due, String currency) {
  if (given == null) return null;
  if (given > due) return (ok: true, text: 'Dale de vuelto ${money(given - due, currency)}');
  if (given == due && due > 0) return (ok: true, text: 'Justo: no hay vuelto');
  return (ok: false, text: 'Faltan ${money(due - given, currency)} para completar el pago.');
}

/// La captura que mandó y la tienda no confirmó. Se decide solo con lo que dijo el servidor: antes
/// esperaba, ahora ya no espera y todavía falta cobrar, sin otra captura en la cola.
bool proofNotConfirmed(Order? before, Order now, {required bool queued}) =>
    !queued && before != null && before.isWaiting && !now.isWaiting && now.dueCents > 0;

/// Lo que cobró en efectivo una entrega que el servidor rechazó: solo esa plata la tiene en la mano.
int cashInHand(Json data, List<DoorMethod> methods) {
  final payments = data['payments'];
  if (payments is! List) return 0;
  final cash = {
    for (final m in methods)
      if (m.kind == 'cash') m.id,
  };
  return payments.fold(0, (sum, p) {
    final one = p as Map, cents = one['amountCents'];
    return sum + (cents is int && cash.contains(one['methodId']) ? cents : 0);
  });
}

/// Qué falta para dejarlo en la agencia; null si está todo.
String? agencyMissing(String tracking, String? photo) {
  final short = tracking.length < 5;
  if (short && photo == null) return 'Escribe el N.º de envío y toma la foto del comprobante.';
  if (short) return 'Escribe el N.º de envío.';
  return photo != null ? null : 'Toma la foto del comprobante.';
}

final _refused = missedReasons.firstWhere((c) => c.value == 'no_quiso');

/// «No pagó» solo si había algo que cobrar en la puerta; en un recojo no recibe: entrega o cambia.
List<Choice> missedChoices(Order order) => [
  for (final c in missedReasons)
    if (c.value != 'no_pago' || order.doorCents > 0)
      if (c.value == 'no_quiso' && order.toPick)
        (
          value: c.value,
          label: order.pickup!.kind == 'return' ? 'No quiso entregarlo' : 'No quiso hacer el cambio',
        )
      else
        c,
];

/// Lo que pasa después de «No se entregó»: junto al botón y, más largo, en la pantalla.
({String short, String long}) missedNext(Order order, {required bool away}) {
  final name = firstName(order.customerName);
  if (!order.toPick) {
    return away
        ? (short: 'Vuelve a salir mañana.', long: 'Vuelve contigo y sale mañana. Sofi le avisa a $name.')
        : (
            short: 'Lo traes de vuelta.',
            long: 'Lo traes de vuelta a la tienda. Sofi le pregunta a $name si lo quiere otro día.',
          );
  }
  final carried = order.pickup!.kind == 'return' ? '' : 'Lo que le llevabas vuelve contigo a la tienda. ';
  return away
      ? (short: 'Pasas otra vez mañana.', long: '${carried}Pasas otra vez mañana. Sofi le avisa a $name.')
      : (
          short: carried.isEmpty ? 'No recoges nada.' : 'Lo traes de vuelta.',
          long:
              '${carried.isEmpty ? 'No recoges nada. ' : carried}Sofi le pregunta a $name si pasas otro día.',
        );
}

/// A dónde se le paga a la tienda con una billetera: «987 654 321»; null si no lo dijo.
String? walletTarget(DoorMethod method) {
  final phone = method.phone;
  if (phone == null) return method.alias;
  final peru = RegExp(r'^\+51(\d{3})(\d{3})(\d{3})$').firstMatch(phone);
  return peru == null ? phone : '${peru[1]} ${peru[2]} ${peru[3]}';
}

/// El código del link (ISO/IEC 18004), con la corrección media.
QrImage qrOf(String text) =>
    QrImage(QrCode(payload: QrPayload.fromString(text), errorCorrectLevel: QrErrorCorrectLevel.medium));

/* ---------------------------------------------------------------------- «Mi plata» */

/// Lo que se dice de una tienda: el título, lo que le falta entregar (null si nada), cómo se forma
/// esa cifra sin repetirla ni decir ceros, lo que ya recibió y lo que fue directo a su cuenta.
typedef CashRow = ({String label, List<String> detail, int? cents});
typedef CashView = ({String title, int? amount, List<CashRow> rows, List<String> received, String? direct});

String _difference(int cents, String currency) =>
    cents < 0 ? 'faltaron ${money(-cents, currency)}' : 'sobraron ${money(cents, currency)}';
String _capital(String text) => text[0].toUpperCase() + text.substring(1);

/// Lo que entrega es lo cobrado hoy más lo de otros días. Las cifras las cuenta el servidor. Sin nada
/// que decir, null.
CashView? cashView(Cash cash) {
  final currency = cash.store.currency, owed = cash.toHandOverCents, earlier = cash.earlierCents;
  final today = owed - earlier, last = cash.handovers.lastOrNull;
  final direct = [
    if (cash.posCents > 0) 'Con POS cobraste ${money(cash.posCents, currency)}',
    if (cash.walletCents > 0) 'Con billetera cobraste ${money(cash.walletCents, currency)}',
  ];
  final received = [
    for (final one in cash.handovers)
      'La tienda recibió ${money(one.receivedCents, currency)} ${atClock(one.at)}'
          '${one.differenceCents == 0 ? '' : ' ${_capital(_difference(one.differenceCents, currency))}: quedó anotado en Caja.'}',
  ];
  if (owed <= 0 && cash.collected.isEmpty && received.isEmpty && direct.isEmpty) return null;
  final both = today > 0 && earlier > 0;
  return (
    title: owed > 0
        ? 'Entrega a ${cash.store.name}'
        : last != null && last.differenceCents != 0
        ? 'Nada pendiente · ${_difference(last.differenceCents, currency)}'
        : 'Nada pendiente',
    amount: owed > 0 ? owed : null,
    rows: [
      if (owed > 0 && today > 0)
        (
          label: 'Cobrado hoy',
          detail: [
            for (final one in cash.collected)
              if (!one.received) '${one.number} · ${shortName(one.customerName)} · ${clockText(one.at)}',
          ],
          cents: both ? today : null,
        ),
      if (owed > 0 && earlier > 0) (label: 'De otros días', detail: const [], cents: both ? earlier : null),
    ],
    received: received,
    direct: direct.isEmpty ? null : '${direct.join(' y ')}: ya está en la cuenta de la tienda.',
  );
}
