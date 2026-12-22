import 'dart:async';

import 'package:flutter/foundation.dart';

import 'client.dart';
import 'day.dart';
import 'models.dart';
import 'phone.dart';
import 'queue.dart';
import 'trip.dart';
import 'vault.dart';

/// La jornada de quien entró: su lista, la cola de lo marcado, la ubicación, los avisos y la versión.
/// Vive mientras la cuenta está abierta, se vea la pantalla que se vea.
class Home extends ChangeNotifier {
  Home(Opening opening, {required this.onSignedOut})
    : who = opening.id,
      me = opening.me,
      days = opening.saved?.days ?? const [],
      savedAt = opening.saved?.savedAt,
      ready = opening.saved != null,
      _stores = {for (final s in opening.me.stores) s.id} {
    openDevice();
    queue = Queue(who, refresh)..addListener(notifyListeners);
    trip.addListener(notifyListeners);
    notices.addListener(notifyListeners);
    life.addListener(_back);
    _tick();
    unawaited(refresh());
    unawaited(_look());
  }

  final String who;

  /// La cuenta ya no tiene sesión en el servidor.
  final VoidCallback onSignedOut;
  late final Queue queue;
  final trip = Trip();
  final notices = Notices();

  Me me;
  List<Day> days;

  /// De cuándo es la lista guardada que se ve; null si es la del servidor.
  DateTime? savedAt;

  /// Hay una lista que mostrar.
  bool ready;
  String error = '';

  /// El error es la falta de señal, y no otro.
  bool offline = false;
  Release? release;

  /// Las tiendas que lo acaban de agregar, hasta que lo ve.
  List<Store> joined = const [];

  Set<String> _stores;
  bool _alive = true, _loading = false;
  int _asked = 0;
  Timer? _timer;

  /// Lo marcado y todavía en el celular, sin lo que el servidor rechazó.
  List<Pending> get waiting => [...queue.pending.where((i) => i.rejected == null)];
  List<Pending> get rejected => [...queue.pending.where((i) => i.rejected != null)];

  /// La lista como se ve: con lo marcado ya hecho.
  List<Day> get shown => withPending(days, waiting.map((i) => (orderId: i.orderId, kind: i.kind)));

  UpdateState get update => updateState(release);

  /// Mira más seguido mientras espera a la tienda o a que se pague un link.
  bool _watching = false;
  set watching(bool on) {
    if (on == _watching) return;
    _watching = on;
    _tick();
  }

  void _tick() {
    _timer?.cancel();
    _timer = Timer.periodic(Duration(seconds: _watching ? 4 : 10), (_) {
      if (life.active) unawaited(refresh());
    });
  }

  void _back() {
    unawaited(refresh());
    unawaited(_look());
  }

  Future<void> _look() async {
    try {
      final found = await getRelease();
      if (!_alive) return;
      release = found;
      notices.available = found.notices;
      notifyListeners();
    } catch (_) {
      // Sin señal no se ofrece nada.
    }
  }

  Future<void> refresh() async {
    if (_loading || !_alive) return;
    _loading = true;
    final turn = ++_asked;
    // Lo de un intento que ya se dejó de esperar no cambia la pantalla.
    bool gone() => !_alive || turn != _asked;
    try {
      final next = Me(await request('/api/courier/me') as Json);
      if (gone()) return;
      final added = [...next.stores.where((s) => !_stores.contains(s.id))];
      if (added.isNotEmpty) joined = added;
      final allowed = {for (final s in next.stores) s.id};
      // Dejó de repartir para una tienda: lo guardado de ella se va ya.
      if (_stores.any((id) => !allowed.contains(id))) forgetDays();
      _stores = allowed;
      setMe(next);
      days = [...days.where((d) => allowed.contains(d.store.id))];
      notifyListeners();
      final today = Day.listOf((await request('/api/courier/today') as Json)['days']);
      if (gone()) return;
      days = today;
      savedAt = null;
      ready = true;
      error = '';
      offline = false;
      unawaited(rememberDays(who, today));
      // La ubicación se decide solo con la lista del servidor, nunca con la guardada.
      trip.update(today);
    } on HttpError catch (e) {
      if (gone()) return;
      if (e.status == 401) return onSignedOut();
      error = e.message;
      offline = e.status == 0;
    } catch (e) {
      if (gone()) return;
      error = messageOf(e);
      offline = false;
    } finally {
      if (turn == _asked) _loading = false;
      if (_alive) notifyListeners();
    }
  }

  /// «Volver a intentar»: corta lo que seguía esperando y lo pide de nuevo.
  Future<void> retry() {
    cancelPending();
    _loading = false;
    return refresh();
  }

  void setMe(Me next) {
    me = next;
    unawaited(rememberIdentity(who, next));
    notifyListeners();
  }

  void sawJoined() {
    joined = const [];
    notifyListeners();
  }

  @override
  void dispose() {
    _alive = false;
    _timer?.cancel();
    life.removeListener(_back);
    queue.dispose();
    trip.dispose();
    notices.dispose();
    super.dispose();
  }
}
