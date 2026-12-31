/// Lo que la API le da a Reparto (`apps/api/src/courier-view.ts`). La app no calcula cobros, pasos
/// ni reglas: los recibe hechos (ADR 0247). `courier-contract.test.ts` y `contract_test.dart` leen
/// el mismo ejemplo para que los dos lados no se separen.
library;

typedef Json = Map<String, dynamic>;

List<Json> _list(dynamic value) => [for (final one in value as List? ?? const []) one as Json];

class Store {
  Store(Json j)
    : id = j['storeId'] as String,
      name = j['name'] as String,
      color = j['color'] as String?,
      currency = j['currency'] as String,
      team = j['team'] as bool? ?? false;
  final String id, name, currency;
  final String? color;

  /// Es del equipo de la tienda: no se va de aquí.
  final bool team;
}

class Profile {
  Profile(Json j)
    : name = j['name'] as String,
      vehicle = j['vehicle'] as String? ?? '',
      plate = j['plate'] as String? ?? '',
      photo = j['photo'] as bool? ?? false;
  final String name, vehicle, plate;
  final bool photo;
}

class Me {
  Me(this.raw)
    : name = (raw['person'] as Json)['name'] as String? ?? '',
      email = (raw['person'] as Json)['email'] as String,
      profile = raw['profile'] == null ? null : Profile(raw['profile'] as Json),
      stores = [for (final s in _list(raw['stores'])) Store(s)];

  /// Tal como llegó: así se guarda para abrir sin esperar.
  final Json raw;
  final String name, email;
  final Profile? profile;
  final List<Store> stores;
}

/// Cómo se paga en la puerta. «yape» es cualquier billetera: su nombre va en [name].
class DoorMethod {
  DoorMethod(Json j)
    : id = j['id'] as String,
      name = j['name'] as String,
      kind = j['kind'] as String,
      phone = j['phone'] as String?,
      alias = j['alias'] as String?,
      holder = j['holder'] as String?;
  final String id, name, kind;

  /// A dónde le pagan a la tienda y a nombre de quién; solo en una billetera.
  final String? phone, alias, holder;
}

class Line {
  Line(Json j)
    : name = j['name'] as String,
      variant = j['variant'] as String? ?? '',
      quantity = j['quantity'] as int,
      photoId = j['photoId'] as String?;
  final String name, variant;
  final int quantity;
  final String? photoId;
}

class Pickup {
  Pickup(Json j)
    : kind = j['kind'] as String,
      said = j['said'] as String?,
      back = [for (final l in _list(j['back'])) Line(l)],
      done = j['done'] as bool;
  Pickup._(this.kind, this.said, this.back, this.done);

  /// «exchange» o «return».
  final String kind;
  final String? said;
  final List<Line> back;
  final bool done;
  Pickup get picked => Pickup._(kind, said, back, true);
}

class Missed {
  const Missed(this.reason, this.back);
  Missed.of(Json j) : reason = j['reason'] as String, back = j['back'] as bool;
  final String reason;
  final bool back;
}

class Order {
  Order(this._j, {String? step, Pickup? pickup, Missed? missed, bool? waitingStore})
    : id = _j['id'] as String,
      step = step ?? _j['step'] as String,
      pickup = pickup ?? (_j['pickup'] == null ? null : Pickup(_j['pickup'] as Json)),
      missed = missed ?? (_j['missed'] == null ? null : Missed.of(_j['missed'] as Json)),
      waitingStore = waitingStore ?? _j['waitingStore'] as bool,
      lines = [for (final l in _list(_j['lines'])) Line(l)];
  final Json _j;
  final String id, step;
  final Pickup? pickup;
  final Missed? missed;
  final bool waitingStore;
  final List<Line> lines;

  String get number => _j['number'] as String;
  String get customerName => _j['customerName'] as String;
  String? get phone => _j['phone'] as String?;

  /// La dirección como se lee. Un día guardado por una versión anterior solo trae `address`.
  String get address => (_j['place'] ?? _j['address']) as String? ?? '';
  String? get mapUrl => _j['mapUrl'] as String?;
  String? get zone => _j['zone'] as String?;
  String get notes => _j['notes'] as String? ?? '';
  bool get byAgency => _j['trip'] == 'agency';
  String? get agency => _j['agency'] as String?;
  String? get tracking => _j['tracking'] as String?;
  String? get slot => _j['slot'] as String?;
  int get doorCents => _j['doorCents'] as int;
  int? get paysWithCents => _j['paysWithCents'] as int?;
  int? get changeCents => _j['changeCents'] as int?;
  int get dueCents => _j['dueCents'] as int;
  int get pendingCents => _j['pendingCents'] as int;
  int get confirmedCents => _j['confirmedCents'] as int;
  String? get link => _j['link'] as String?;
  String? get doneAt => _j['doneAt'] as String?;

  /// Lo que se suma a lo que paga la clienta si no se entrega ahora; null sin regla.
  int? get failedTripCents => (_j['failedTrip'] as Json?)?['cents'] as int?;

  Order copyWith({String? step, Pickup? pickup, Missed? missed, bool? waitingStore}) => Order(
    _j,
    step: step ?? this.step,
    pickup: pickup ?? this.pickup,
    missed: missed ?? this.missed,
    waitingStore: waitingStore ?? this.waitingStore,
  );
}

class Day {
  Day(this.raw, {List<Order>? orders})
    : store = Store(raw['store'] as Json),
      today = raw['today'] as String,
      methods = [for (final m in _list(raw['methods'])) DoorMethod(m)],
      orders = orders ?? [for (final o in _list(raw['orders'])) Order(o)],
      sencilloCents = raw['sencilloCents'] as int? ?? 0,
      tomorrow = raw['tomorrow'] as int? ?? 0;
  final Json raw;
  final Store store;
  final String today;
  final List<DoorMethod> methods;
  final List<Order> orders;
  final int sencilloCents, tomorrow;

  static List<Day> listOf(dynamic value) => [for (final d in _list(value)) Day(d)];
}

class Collection {
  Collection(Json j)
    : number = j['number'] as String,
      customerName = j['customerName'] as String,
      cents = j['cents'] as int,
      at = j['at'] as String,
      received = j['received'] as bool;
  final String number, customerName, at;
  final int cents;
  final bool received;
}

class Handover {
  Handover(Json j)
    : at = j['at'] as String,
      receivedCents = j['receivedCents'] as int,
      differenceCents = j['differenceCents'] as int;
  final String at;
  final int receivedCents, differenceCents;
}

class Cash {
  Cash(Json j)
    : store = Store(j['store'] as Json),
      collected = [for (final c in _list(j['collected'])) Collection(c)],
      toHandOverCents = j['toHandOverCents'] as int,
      earlierCents = j['earlierCents'] as int,
      handovers = [for (final h in _list(j['handovers'])) Handover(h)],
      posCents = j['posCents'] as int,
      walletCents = j['walletCents'] as int;
  final Store store;
  final List<Collection> collected;
  final int toHandOverCents, earlierCents, posCents, walletCents;
  final List<Handover> handovers;
}

typedef Choice = ({String value, String label});

/// Cómo llega lo que recoge, en sus palabras: la tienda lo revisa después.
const pickupConditions = <Choice>[
  (value: 'nuevo', label: 'Sin uso, con su caja'),
  (value: 'con_uso', label: 'Con uso'),
  (value: 'con_falla', label: 'Con falla'),
];

/// Qué pasó en la puerta, con las claves de «No se entregó» de Despachos.
const missedReasons = <Choice>[
  (value: 'no_estaba', label: 'No estaba: nadie abrió'),
  (value: 'no_quiso', label: 'No quiso recibirlo'),
  (value: 'no_pago', label: 'No pagó en la puerta'),
];

const _weekdays = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];

/// «Hoy, jueves 27».
String dayTitle(String day) {
  final date = DateTime.parse('${day}T12:00:00Z');
  return 'Hoy, ${_weekdays[date.weekday - 1]} ${date.day}';
}

List<String> _words(String name) => name.trim().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();

/// «Rocío P.»: el nombre y la inicial del apellido.
String shortName(String name) => switch (_words(name)) {
  [final first, final last, ...] => '$first ${last[0]}.',
  [final first] => first,
  _ => name,
};

String firstName(String name) => _words(name).firstOrNull ?? name;

/// «CR» de «Calzados Rosa».
String initials(String name) {
  final found = _words(name).take(2).map((w) => String.fromCharCode(w.runes.first)).join().toUpperCase();
  return found.isEmpty ? '·' : found;
}
