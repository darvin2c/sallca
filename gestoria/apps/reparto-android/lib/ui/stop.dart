import 'package:material_ui/material_ui.dart';
import 'package:qr/qr.dart';

import '../day.dart';
import '../home.dart';
import '../models.dart';
import '../money.dart';
import 'controls.dart';
import 'icons.dart';
import 'motion.dart';
import 'pictures.dart';
import 'theme.dart';
import 'today.dart';

/// Cada acción en su pantalla: arriba, quién es, con «Llamar» y «Mapa»; en el medio, lo que cobra y
/// entrega; abajo, fijo, lo que falta y el botón que confirma. Lo marcado va a la cola.

/// Lo que vuelve a la lista: el resumen de lo marcado y lo que se puede deshacer. [orderId], el que se
/// acaba de atender; [keep], el que se queda en «Ahora» (una captura que espera a la tienda).
typedef Done = ({String text, List<String> keys, String? orderId, String? keep});

/// Recibe lo marcado y cómo quitar la pantalla.
typedef OnDone = void Function(Done done, VoidCallback close);

Future<void> openStop(
  BuildContext context,
  Home home, {
  required StopAction action,
  required String orderId,
  required OnDone onDone,
}) => Navigator.of(context).push(Push((_) => _StopScreen(home, action, orderId, onDone)));

Future<void> openLeave(BuildContext context, Home home, {required String storeId, required OnDone onDone}) =>
    Navigator.of(context).push(Push((_) => _LeaveScreen(home, storeId, onDone)));

/// Marca una vez y avisa a la lista. Un segundo toque mientras se cierra no marca otra vez.
mixin _Marks<W extends StatefulWidget> on State<W> {
  bool _sent = false;
  OnDone get onDone;

  Future<void> mark(Future<Done> Function() work) async {
    if (_sent) return;
    _sent = true;
    final navigator = Navigator.of(context), route = ModalRoute.of(context)!;
    try {
      final done = await work();
      onDone(done, () {
        if (route.isActive) navigator.removeRoute(route);
      });
    } catch (_) {
      _sent = false;
      rethrow;
    }
  }

  /// El pedido ya no está en su lista: no hay nada que hacer aquí.
  Widget gone() {
    final route = ModalRoute.of(context);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (mounted && !_sent && (route?.isActive ?? false)) Navigator.of(context).removeRoute(route!);
    });
    return ColoredBox(color: Palette.of(context).bg);
  }
}

/// Lo que cada pantalla necesita para marcar: su pedido y la cola.
typedef _Mark = Future<void> Function(
  String kind, {
  Json data,
  String? photo,
  required String label,
  required String text,
  bool keep,
});

class _StopScreen extends StatefulWidget {
  const _StopScreen(this.home, this.action, this.orderId, this.onDone);
  final Home home;

  /// null: «No se entregó».
  final StopAction? action;
  final String orderId;
  final OnDone onDone;
  @override
  State<_StopScreen> createState() => _StopScreenState();
}

class _StopScreenState extends State<_StopScreen> with _Marks {
  @override
  OnDone get onDone => widget.onDone;

  void _missed() =>
      Navigator.of(context)
          .pushReplacement(Push<void>((_) => _StopScreen(widget.home, null, widget.orderId, widget.onDone)));

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.home,
    builder: (context, _) {
      final home = widget.home, id = widget.orderId;
      Stop? find(List<Day> days) => [
        for (final day in days)
          for (final order in day.orders)
            if (order.id == id) (order: order, day: day),
      ].firstOrNull;
      final stop = find(home.shown);
      if (stop == null) return gone();
      Future<void> send(
        String kind, {
        Json data = const {},
        String? photo,
        required String label,
        required String text,
        bool keep = false,
      }) => mark(() async {
        final item = await home.queue.enqueue(
          kind,
          storeId: stop.day.store.id,
          orderId: id,
          label: label,
          data: data,
          photo: photo,
        );
        return (text: text, keys: [item.key], orderId: keep ? null : id, keep: keep ? id : null);
      });
      return switch (widget.action) {
        StopAction.deliver => _Deliver(
          stop,
          send,
          onMissed: _missed,
          served: find(home.days)?.order,
          proofQueued: home.waiting.any((i) => i.orderId == id && i.kind == 'proof'),
        ),
        StopAction.pickup => _PickUp(stop, send, onMissed: _missed),
        StopAction.agency => _Agency(stop, send),
        null => _NotDelivered(stop, send),
      };
    },
  );
}

/* --------------------------------------------------------------------- el marco */

class _Frame extends StatelessWidget {
  const _Frame({required this.bar, required this.footer, required this.children});
  final Widget bar;
  final List<Widget> footer, children;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), insets = MediaQuery.paddingOf(context);
    final keyboard = MediaQuery.viewInsetsOf(context).bottom;
    return BarStyle(
      child: ColoredBox(
        color: p.bg,
        child: Padding(
          padding: EdgeInsets.only(top: insets.top, bottom: keyboard),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              DecoratedBox(
                decoration: BoxDecoration(
                  border: Border(bottom: BorderSide(color: p.line)),
                ),
                child: bar,
              ),
              Expanded(
                child: SingleChildScrollView(
                  padding: const EdgeInsets.fromLTRB(20, 12, 20, 24),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 22,
                    children: children,
                  ),
                ),
              ),
              Container(
                padding: EdgeInsets.fromLTRB(20, 12, 20, (keyboard > 0 ? 0 : insets.bottom) + 10),
                decoration: BoxDecoration(
                  color: p.bg,
                  border: Border(top: BorderSide(color: p.line)),
                ),
                child: AnimatedSize(
                  duration: Duration(milliseconds: stillOf(context) ? 1 : 320),
                  curve: brake,
                  alignment: Alignment.topCenter,
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 12,
                    children: footer,
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

/// La cabecera, como la de un chat: volver, quién es, y llamar o ver el mapa.
class _ChatBar extends StatelessWidget {
  const _ChatBar(this.day, {this.order, this.sub = ''});
  final Day day;
  final Order? order;
  final String sub;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), o = order;
    Widget round(Glyph glyph, String label, VoidCallback onTap) => Press(
      label: label,
      onTap: onTap,
      child: SizedBox.square(
        dimension: 48,
        child: Center(child: Icon24(glyph, color: p.text, size: 23)),
      ),
    );
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 62),
      child: Padding(
        padding: const EdgeInsets.only(left: 2, right: 6),
        child: Row(
          children: [
            Press(
              label: 'Volver a Hoy',
              onTap: () => Navigator.of(context).pop(),
              child: SizedBox(
                width: 48,
                height: 48,
                child: Center(child: Icon24(Glyph.back, color: p.text, size: 25)),
              ),
            ),
            if (o == null)
              Expanded(child: StoreTag(day.store.name, day.store.color, size: 17, face: 42))
            else ...[
              OrderFace(day.store, o, size: 42),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    T(o.customerName, weight: 500, lines: 1, grow: 1.3),
                    if (sub.isNotEmpty) T(sub, size: 15, color: p.muted, lines: 1, grow: 1.3),
                  ],
                ),
              ),
              if (!o.byAgency && o.address.isNotEmpty) round(Glyph.map, 'Abrir el mapa', () => showMap(o)),
              if (o.phone != null) round(Glyph.tel, 'Llamar a ${firstName(o.customerName)}', () => call(o)),
            ],
          ],
        ),
      ),
    );
  }
}

/// La tienda y el número; a la derecha, la salida: no se entregó, no se pudo recoger.
class _ShopLine extends StatelessWidget {
  const _ShopLine(this.stop, {this.out});
  final Stop stop;
  final (String, VoidCallback)? out;
  @override
  Widget build(BuildContext context) => ConstrainedBox(
    constraints: BoxConstraints(minHeight: out == null ? 22 : 44),
    child: Row(
      spacing: 8,
      children: [
        Expanded(
          child: T(
            '${stop.day.store.name} · ${stop.order.number}',
            size: 15,
            grow: 1.3,
            color: Palette.of(context).muted,
          ),
        ),
        if (out case (final label, final onTap))
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 200),
            child: Button(label, kind: Kind.soft, small: 44, onTap: onTap),
          ),
      ],
    ),
  );
}

/// El título de la acción: qué se hace, con qué tienda y qué pedido.
class _Head extends StatelessWidget {
  const _Head(this.title, {this.stop, this.text, this.out});
  final String title;
  final Stop? stop;
  final String? text;
  final (String, VoidCallback)? out;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: out == null ? 8 : 4,
    children: [
      if (stop case final stop?) _ShopLine(stop, out: out),
      T(title, size: 23, weight: 600, height: 29, spacing: -.5, header: true),
      if (text case final text?) T(text, size: 15, color: Palette.of(context).muted),
    ],
  );
}

/// A dónde va, completo: en la cabecera puede salir cortado.
class _Place extends StatelessWidget {
  const _Place(this.order);
  final Order order;
  @override
  Widget build(BuildContext context) => T(
    [order.address, ?order.zone, order.notes].where((s) => s.isNotEmpty).join(' · '),
    size: 15,
    height: 21,
    color: Palette.of(context).muted,
  );
}

/// Lo que entrega, recoge o deja: todos, con su foto, su talla y cuántos.
class _Products extends StatelessWidget {
  const _Products(this.store, this.lines, {this.title, this.verb});
  final Store store;
  final List<Line> lines;
  final String? title;

  /// «Recoges» o «Dejas», en la misma fila que el producto.
  final String? verb;
  @override
  Widget build(BuildContext context) {
    final muted = Palette.of(context).muted;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 8,
      children: [
        if (title case final title?) Heading(title),
        for (final line in lines)
          Row(
            spacing: 11,
            children: [
              ProductPhoto(store, line, size: 48),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    T(verb == null ? line.name : '$verb: ${line.name}', weight: 500),
                    if (variantOf(line).isNotEmpty) T(variantOf(line), size: 15, color: muted),
                  ],
                ),
              ),
              T('×${line.quantity}', size: 15, color: muted),
            ],
          ),
      ],
    );
  }
}

/* ------------------------------------------------------------------------ Salir */

class _LeaveScreen extends StatefulWidget {
  const _LeaveScreen(this.home, this.storeId, this.onDone);
  final Home home;
  final String storeId;
  final OnDone onDone;
  @override
  State<_LeaveScreen> createState() => _LeaveScreenState();
}

class _LeaveScreenState extends State<_LeaveScreen> with _Marks {
  /// Marcar es opcional: solo ayuda a revisar. El botón nunca se apaga por eso.
  final _held = <String>{};

  /// Lo que se está marcando: la lista ya cambió, la pantalla no.
  Day? _leaving;

  @override
  OnDone get onDone => widget.onDone;

  Future<void> _leave(Day day, List<Order> orders) {
    _leaving = day;
    return mark(() async {
      final keys = <String>[];
      for (final order in orders) {
        final item = await widget.home.queue.enqueue(
          'shipped',
          storeId: day.store.id,
          orderId: order.id,
          label: 'Salió con el pedido de ${firstName(order.customerName)}',
        );
        keys.add(item.key);
      }
      final n = orders.length;
      return (
        text: 'Listo: saliste con ${n == 1 ? 'el pedido' : 'los $n'}.',
        keys: keys,
        orderId: null,
        keep: null,
      );
    });
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: widget.home,
    builder: (context, _) {
      final day = _leaving ?? widget.home.shown.where((d) => d.store.id == widget.storeId).firstOrNull;
      final orders = day == null ? const <Order>[] : groupsOf(day).toLeave, n = orders.length;
      if (n == 0) return gone();
      final p = Palette.of(context), store = day!.store;
      final foot = unmarkedText(orders, _held, store.name);
      return _Frame(
        bar: _ChatBar(day),
        footer: [
          Missing(foot.text, ready: foot.ready),
          Button(
            n == 1 ? 'Salí con el pedido' : 'Salí con los $n',
            icon: foot.ready ? Glyph.ok : null,
            onTap: () => _leave(day, orders),
          ),
        ],
        children: [
          _Head(
            n == 1 ? 'Revisa que llevas este paquete' : 'Revisa que llevas estos $n paquetes',
            text: 'Márcalos al tenerlos en la mano, si te ayuda. Van en el orden de la ruta.',
          ),
          if (day.sencilloCents > 0)
            Note(
              '',
              tone: Tone.warn,
              icon: Glyph.cash,
              spans: [
                TextSpan(
                  text: 'Sal con ${money(day.sencilloCents, store.currency)} de sencillo.',
                  style: const TextStyle(fontWeight: FontWeight.w500),
                ),
                for (final o in orders)
                  if ((o.changeCents ?? 0) > 0)
                    TextSpan(
                      text:
                          ' ${firstName(o.customerName)} paga con ${money(o.paysWithCents ?? 0, store.currency)}'
                          ' · vuelto ${money(o.changeCents!, store.currency)}.',
                    ),
              ],
            ),
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              for (final (at, o) in orders.indexed)
                Press(
                  label: '${o.number} · ${shortName(o.customerName)} · ${o.lines.map(lineText).join(', ')}',
                  hint: leaveNote(o, store.currency),
                  role: PressRole.checkbox,
                  on: _held.contains(o.id),
                  onTap: () => setState(() => _held.remove(o.id) || _held.add(o.id)),
                  child: Container(
                    padding: const EdgeInsets.symmetric(vertical: 13),
                    decoration: BoxDecoration(
                      border: at == 0 ? null : Border(top: BorderSide(color: p.line)),
                    ),
                    child: Row(
                      spacing: 14,
                      children: [
                        ProductPhoto(store, o.lines.firstOrNull, size: 64),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            spacing: 1,
                            children: [
                              T(
                                shortName(o.customerName),
                                weight: 500,
                                spans: [
                                  TextSpan(
                                    text: ' ${o.number}',
                                    style: TextStyle(
                                      fontSize: 15,
                                      fontWeight: FontWeight.w400,
                                      color: p.muted,
                                    ),
                                  ),
                                ],
                              ),
                              // Todos sus productos: es lo que tiene que tener en la mano.
                              for (final line in o.lines) T(lineText(line), size: 15, color: p.muted),
                              if (o.zone != null || o.slot != null)
                                T([?o.zone, ?o.slot].join(' · '), size: 15, color: p.muted),
                              T(
                                leaveNote(o, store.currency),
                                size: 15,
                                color: o.isWaiting ? p.amber.fg : (o.isPaid && !o.toPick ? p.ok.fg : p.text),
                              ),
                            ],
                          ),
                        ),
                        Tick(_held.contains(o.id), border: 1.5),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ],
      );
    },
  );
}

/* ------------------------------------------------------------- «Cobrar y entregar» */

/// «yapea», «plinea» o «paga por Nequi».
String _pays(String wallet) => switch (wallet.trim().toLowerCase()) {
  'yape' => 'yapea',
  'plin' => 'plinea',
  _ => 'paga por $wallet',
};

class _Deliver extends StatefulWidget {
  const _Deliver(
    this.stop,
    this.send, {
    required this.onMissed,
    required this.served,
    required this.proofQueued,
  });
  final Stop stop;
  final _Mark send;
  final VoidCallback onMissed;

  /// El pedido como lo dijo el servidor, sin la cola: decide si la captura no se confirmó.
  final Order? served;
  final bool proofQueued;
  @override
  State<_Deliver> createState() => _DeliverState();
}

class _DeliverState extends State<_Deliver> {
  late final String _currency = widget.stop.day.store.currency;
  String? _way, _pick, _photo, _lastWallet;
  String _typed = '';
  bool _refused = false;
  Order? _before;

  Order get _order => widget.stop.order;
  List<Way> get _ways => waysOf(_order, widget.stop.day.methods);

  // Lo que cobra en la puerta lo dice el servidor, no esta pantalla.
  int get _due => chargeCents(_order);
  List<Quick> get _quick =>
      quickWithSaid(quickAmounts(_due, _currency), _order.paysWithCents, _due, _currency);

  @override
  void initState() {
    super.initState();
    final ways = _ways, said = _order.paysWithCents;
    // Si Sofi ya supo con cuánto paga en efectivo, parte de ahí: lo cambia si en la puerta es otro.
    final cash = ways.any((w) => w.value == 'cash') && (said != null || ways.length == 1);
    _way = cash ? 'cash' : (ways.firstOrNull?.value == 'link' ? 'link' : null);
    if (said != null) {
      _pick = _quick.where((q) => q.cents == said).firstOrNull?.key ?? 'other';
      if (_pick == 'other') _typed = amountText(said, _currency);
    }
    _follow();
  }

  @override
  void didUpdateWidget(_Deliver old) {
    super.didUpdateWidget(old);
    _follow();
  }

  /// La captura que la tienda no confirmó: solo con respuestas del servidor, una que esperaba y otra
  /// posterior que ya no espera.
  void _follow() {
    final served = widget.served;
    if (served == null) return;
    if (proofNotConfirmed(_before, served, queued: widget.proofQueued)) {
      _refused = true;
      // La billetera que usó; si no se sabe, la primera.
      _way = _lastWallet ?? _ways.where((w) => isWalletWay(w.value)).firstOrNull?.value;
      _photo = null;
    }
    // Mientras hay una captura en la cola, lo de antes no sirve para comparar.
    _before = widget.proofQueued ? null : served;
  }

  Future<void> _deliver(List<Json> payments, String how, [String? voucher]) {
    final name = firstName(_order.customerName);
    return widget.send(
      'delivered',
      data: {'payments': payments},
      photo: voucher,
      label: 'Entregó el pedido de $name',
      text: 'Listo: entregaste a $name${how.isEmpty ? '' : ' · $how'}.',
    );
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), o = _order, day = widget.stop.day, store = day.store.name;
    final name = firstName(o.customerName), due = _due, ways = _ways, said = o.paysWithCents;
    // Hay una captura suya en la cola o esperando a la tienda.
    final waiting = o.isWaiting, paid = o.isPaid && !waiting;
    final method = ways.where((w) => w.value == _way).firstOrNull?.method;
    final quick = _quick;
    final given = _pick == 'other'
        ? parseMoney(_typed, _currency)
        : quick.where((q) => q.key == _pick).firstOrNull?.cents;
    final change = _way == 'cash' ? changeText(given, due, _currency) : null;
    String cash(int cents) => money(cents, _currency);
    final payment = method == null
        ? const <Json>[]
        : [
            <String, Object>{'methodId': method.id, 'amountCents': due},
          ];
    void none() {}

    final List<Widget> footer;
    if (paid) {
      footer = [
        const Missing('Pago confirmado.', ready: true),
        Button(
          'Entregado',
          icon: Glyph.ok,
          onTap: () => _deliver(const [], o.confirmedCents > 0 ? '${cash(o.confirmedCents)} pagado' : ''),
        ),
      ];
    } else if (waiting) {
      footer = [
        const Missing('Falta que la tienda confirme la captura.'),
        Button('Volver a Hoy', kind: Kind.outline, compact: true, onTap: () => Navigator.of(context).pop()),
        Button('Entregado', disabled: true, onTap: none),
      ];
    } else if (_way == 'cash' && method != null) {
      final ok = change?.ok ?? false;
      footer = [
        if (!ok) Missing(change?.text ?? 'Elige con cuánto te pagó: al menos ${cash(due)}.'),
        Button(
          'Recibí ${cash(due)} · Entregado',
          icon: ok ? Glyph.ok : null,
          disabled: !ok,
          onTap: () => _deliver(payment, '${cash(due)} en efectivo'),
        ),
      ];
    } else if (_way == 'pos' && method != null) {
      footer = [
        Missing(
          _photo != null ? 'Voucher con foto. Al confirmar queda entregado.' : 'Toma primero la foto del voucher aprobado. Si no puedes, entrega sin foto y Caja lo revisa con el POS.',
          ready: _photo != null,
        ),
        Button(
          'Voucher aprobado · Entregado',
          icon: _photo != null ? Glyph.ok : null,
          disabled: _photo == null,
          onTap: () => _deliver(payment, '${cash(due)} con el POS', _photo),
        ),
        if (_photo == null)
          Button(
            'Entregar sin foto del voucher',
            kind: Kind.outline,
            compact: true,
            onTap: () => _deliver(payment, '${cash(due)} con el POS · Sin foto del voucher'),
          ),
      ];
    } else if (isWalletWay(_way) && method != null) {
      footer = [
        Missing(
          _photo != null
              ? 'Captura lista. La tienda la confirma en su app.'
              : _refused
              ? 'Falta una captura nueva u otra forma de pago.'
              : 'Toma la foto de su captura.',
          ready: _photo != null,
        ),
        Button(
          'Mandar la captura a la tienda',
          disabled: _photo == null,
          onTap: () {
            _lastWallet = _way;
            return widget.send(
              'proof',
              data: payment.first,
              photo: _photo,
              label: 'Mandó la captura de $name',
              text: 'Listo: mandaste la captura de $name. Cuando $store la confirme, se activa «Entregado».',
              keep: true,
            );
          },
        ),
      ];
    } else {
      footer = [
        Missing(_way == 'link' ? 'Espera que pague con el código.' : 'Elige cómo pagó.'),
        Button('Entregado', disabled: true, onTap: none),
      ];
    }

    return _Frame(
      bar: _ChatBar(day, order: o, sub: o.address),
      footer: footer,
      children: [
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 2,
          children: [
            _ShopLine(widget.stop, out: ('No se entregó', widget.onMissed)),
            if (paid) ...[
              // Pagado: lo grande es que no cobra. El monto, chico, para que nadie lo cobre otra vez.
              const SizedBox(height: 2),
              const T('No cobras nada', size: 28, weight: 600, height: 34, spacing: -.7, header: true),
              T(
                o.confirmedCents > 0
                    ? 'Ya está pagado. Pagó ${cash(o.confirmedCents)} antes.'
                    : 'Ya está pagado.',
                size: 15,
                color: p.muted,
              ),
            ] else ...[
              T(waiting ? 'Por confirmar' : 'Cobra', size: 15, color: p.muted),
              Amount(cash(due > 0 ? due : o.pendingCents)),
              if (o.confirmedCents > 0)
                T('Ya pagó ${cash(o.confirmedCents)} antes.', size: 15, color: p.muted),
            ],
          ],
        ),
        if (waiting)
          Semantics(
            liveRegion: true,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 4,
              children: [
                T('Esperando a $store', size: 17, weight: 500, color: p.amber.fg),
                T(
                  'Cuando confirme la captura, aquí se activa «Entregado». Puedes volver a Hoy mientras tanto.',
                  size: 15,
                  color: p.muted,
                ),
              ],
            ),
          )
        else if (!paid) ...[
          if (_refused)
            const Note(
              'No se confirmó la captura. Toma otra foto o cobra de otra forma.',
              tone: Tone.bad,
              alert: true,
            ),
          if (ways.isEmpty)
            const Note(
              'La tienda no tiene una forma de cobrar en la puerta. Avísale antes de entregar.',
              tone: Tone.warn,
            )
          else
            Segments(
              '¿Cómo pagó?',
              value: _way,
              options: [for (final w in ways) (value: w.value, label: w.label, small: null)],
              onChanged: (value) => setState(() {
                _way = value;
                _photo = null;
              }),
            ),
          if (_way == 'cash' && method != null)
            Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 14,
              children: [
                Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 2,
                  children: [
                    const T('¿Cuánto te dio?', weight: 500, header: true),
                    if (said != null) T('$name dijo que paga con ${cash(said)}.', size: 15, color: p.muted),
                  ],
                ),
                Segments(
                  '¿Cuánto te dio?',
                  value: _pick,
                  height: 52,
                  options: [for (final q in quick) (value: q.key, label: q.label, small: q.small)],
                  onChanged: (value) => setState(() => _pick = value),
                ),
                if (_pick == 'other')
                  Field(
                    '¿Cuánto te dio? (${currencySymbol(_currency)})',
                    bare: true,
                    prefix: currencySymbol(_currency),
                    big: true,
                    plain: true,
                    keyboard: const TextInputType.numberWithOptions(decimal: true),
                    focus: _typed.isEmpty,
                    value: _typed,
                    onChanged: (text) => setState(() => _typed = text),
                    hint: amountText(due, _currency),
                    invalid: _typed.isNotEmpty && change?.ok != true,
                    done: () => FocusManager.instance.primaryFocus?.unfocus(),
                  ),
                if (change != null && change.ok)
                  Semantics(liveRegion: true, child: T(change.text, size: 18, weight: 500, spacing: -.2)),
              ],
            ),
          if (_way == 'link' && o.link != null)
            Column(
              spacing: 14,
              children: [
                QrView(qrOf(o.link!), side: 200, label: 'El código del link de pago de $name'),
                T(
                  'El código del mismo link de $name. Cuando pague, se confirma solo y se activa «Entregado».',
                  size: 15,
                  align: TextAlign.center,
                ),
              ],
            ),
          if (_way == 'pos') ...[
            Note('Pasa la tarjeta por ${cash(due)} en el POS de la tienda.', icon: Glyph.pos),
            PhotoTaker(
              'del voucher',
              ready: 'Foto del voucher lista',
              photo: _photo,
              onPhoto: (path) => setState(() => _photo = path),
            ),
          ],
          if (isWalletWay(_way) && method != null) ...[
            if (walletTarget(method) case final target?)
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 2,
                children: [
                  T('${method.name} de $store', size: 15, color: p.muted),
                  T(target, size: 22, weight: 500, height: 28),
                  if (method.holder case final holder?) T('A nombre de $holder', size: 15, color: p.muted),
                ],
              ),
            Note(
              '$name ${_pays(method.name)} al número de $store. Tú no recibes esa plata: solo tomas la foto de su captura.',
              icon: Glyph.wallet,
            ),
            PhotoTaker(
              _refused ? 'nueva de su captura' : 'de su captura',
              ready: 'Foto de su captura lista',
              photo: _photo,
              onPhoto: (path) => setState(() => _photo = path),
            ),
          ],
        ],
        // Lo que entrega y a dónde.
        Container(
          padding: const EdgeInsets.only(top: 18),
          decoration: BoxDecoration(
            border: Border(top: BorderSide(color: p.line)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 12,
            children: [
              if (o.lines.isNotEmpty)
                _Products(day.store, o.lines, title: o.lines.length > 1 ? 'Entregas' : null),
              _Place(o),
            ],
          ),
        ),
      ],
    );
  }
}

/// Un código QR (ISO/IEC 18004), siempre negro sobre blanco y con su borde para que se lea.
class QrView extends StatelessWidget {
  const QrView(this.code, {super.key, required this.side, required this.label});
  final QrImage code;
  final double side;
  final String label;
  @override
  Widget build(BuildContext context) => Semantics(
    image: true,
    label: label,
    child: Container(
      padding: const EdgeInsets.all(30),
      decoration: BoxDecoration(color: white, borderRadius: BorderRadius.circular(18)),
      child: CustomPaint(size: Size.square(side), painter: _QrPaint(code)),
    ),
  );
}

class _QrPaint extends CustomPainter {
  _QrPaint(this.code);
  final QrImage code;
  @override
  void paint(Canvas canvas, Size size) {
    final n = code.moduleCount, cell = size.width / n;
    // Sin suavizar los bordes: entre dos cuadros negros no queda una raya clara.
    final paint = Paint()
      ..color = const Color(0xff000000)
      ..isAntiAlias = false;
    for (var y = 0; y < n; y++) {
      for (var x = 0; x < n; x++) {
        if (code.isDark(y, x)) canvas.drawRect(Rect.fromLTWH(x * cell, y * cell, cell, cell), paint);
      }
    }
  }

  @override
  bool shouldRepaint(_QrPaint old) => old.code != code;
}

/* ------------------------------------------------------------- «Dejar en la agencia» */

class _Agency extends StatefulWidget {
  const _Agency(this.stop, this.send);
  final Stop stop;
  final _Mark send;
  @override
  State<_Agency> createState() => _AgencyState();
}

class _AgencyState extends State<_Agency> {
  String _number = '';
  String? _photo;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), stop = widget.stop, o = stop.order;
    final agency = o.agency ?? 'la agencia', name = firstName(o.customerName);
    final clean = _number.replaceAll(RegExp(r'\s+'), ''), to = o.zone ?? o.address;
    final missing = agencyMissing(clean, _photo);
    return _Frame(
      bar: _ChatBar(stop.day, order: o, sub: to.isEmpty ? '' : 'Va a $to'),
      footer: [
        Missing(missing ?? 'N.º de envío y foto listos.', ready: missing == null),
        Button(
          'Lo dejé en $agency',
          icon: missing == null ? Glyph.ok : null,
          disabled: missing != null,
          onTap: () => widget.send(
            'agency',
            data: {'tracking': clean},
            photo: _photo,
            label: 'Dejó en $agency el pedido de $name',
            text: 'Listo: dejaste el pedido de $name en $agency, N.º $clean.',
          ),
        ),
      ],
      children: [
        _Head('Dejar en $agency', stop: stop, text: '$name lo recoge en $agency.'),
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 14,
          children: [
            Row(
              spacing: 8,
              children: [
                Icon24(Glyph.ok, color: p.ok.fg, size: 20),
                Expanded(
                  child: T(
                    o.isPaid ? 'No cobras nada: ya está pagado' : 'No cobras nada',
                    size: 15,
                    weight: 500,
                    color: p.ok.fg,
                  ),
                ),
              ],
            ),
            _Products(stop.day.store, o.lines),
          ],
        ),
        Field(
          'N.º de envío de $agency',
          // Hay agencias con letras: el teclado no las quita.
          capitals: TextCapitalization.characters,
          plain: true,
          value: _number,
          onChanged: (text) => setState(() => _number = text),
          done: () => FocusManager.instance.primaryFocus?.unfocus(),
        ),
        T('Está en el comprobante que te dan.', size: 15, color: p.muted),
        PhotoTaker(
          'del comprobante',
          ready: 'Foto del comprobante lista',
          photo: _photo,
          onPhoto: (path) => setState(() => _photo = path),
        ),
      ],
    );
  }
}

/* ------------------------------------------------------------------------ «Recoger» */

class _PickUp extends StatefulWidget {
  const _PickUp(this.stop, this.send, {required this.onMissed});
  final Stop stop;
  final _Mark send;
  final VoidCallback onMissed;
  @override
  State<_PickUp> createState() => _PickUpState();
}

class _PickUpState extends State<_PickUp> {
  String? _photo, _condition;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), stop = widget.stop, o = stop.order, pickup = o.pickup;
    if (pickup == null) return ColoredBox(color: p.bg);
    final name = firstName(o.customerName), store = stop.day.store;
    final missing = switch ((_photo, _condition)) {
      (null, null) => 'Toma la foto y elige cómo está.',
      (null, _) => 'Toma la foto de cómo está.',
      (_, null) => 'Elige cómo está.',
      _ => null,
    };
    return _Frame(
      bar: _ChatBar(stop.day, order: o, sub: o.address),
      footer: [
        Missing(missing ?? 'Foto y estado listos. La tienda lo revisa después.', ready: missing == null),
        Button(
          'Recogí',
          icon: missing == null ? Glyph.ok : null,
          disabled: missing != null,
          onTap: () => widget.send(
            'picked_up',
            data: {'condition': _condition},
            photo: _photo,
            label: 'Recogió lo de $name',
            text: 'Listo: recogiste lo de $name. La tienda lo revisa.',
          ),
        ),
      ],
      children: [
        _Head(
          pickup.kind == 'return' ? 'Recoge la devolución de $name' : 'Recoge el cambio de $name',
          stop: stop,
          text: 'No cobras nada',
          out: ('No se pudo recoger', widget.onMissed),
        ),
        // Lo que escribió la clienta, en su burbuja.
        if (pickup.said case final said? when said.isNotEmpty)
          Align(
            alignment: Alignment.centerLeft,
            child: CustomPaint(
              painter: _Bubble(p.soft),
              child: Container(
                margin: const EdgeInsets.only(left: 10),
                padding: const EdgeInsets.symmetric(horizontal: 13, vertical: 9),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    T('Lo que dijo $name', size: 15, color: p.muted),
                    T(said),
                  ],
                ),
              ),
            ),
          ),
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 10,
          children: [
            _Products(store, pickup.back, verb: 'Recoges'),
            if (pickup.kind == 'exchange') _Products(store, o.lines, verb: 'Dejas'),
          ],
        ),
        PhotoTaker(
          'de cómo está',
          ready: 'Foto de cómo está lista',
          sub: 'La tienda lo revisa después',
          photo: _photo,
          onPhoto: (path) => setState(() => _photo = path),
        ),
        const Heading('¿Cómo está?'),
        Segments(
          '¿Cómo está?',
          value: _condition,
          options: [for (final c in pickupConditions) (value: c.value, label: c.label, small: null)],
          onChanged: (value) => setState(() => _condition = value),
        ),
        _Place(o),
      ],
    );
  }
}

/// La burbuja de un chat, con su pico arriba a la izquierda.
class _Bubble extends CustomPainter {
  _Bubble(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) => canvas.drawPath(
    Path()
      ..addRRect(
        RRect.fromLTRBAndCorners(
          10,
          0,
          size.width,
          size.height,
          topRight: const Radius.circular(16),
          bottomLeft: const Radius.circular(16),
          bottomRight: const Radius.circular(16),
        ),
      )
      ..addPolygon(const [Offset.zero, Offset(11, 0), Offset(11, 15)], true),
    Paint()..color = color,
  );
  @override
  bool shouldRepaint(_Bubble old) => old.color != color;
}

/* ------------------------------------------------------------------ «No se entregó» */

class _NotDelivered extends StatefulWidget {
  const _NotDelivered(this.stop, this.send);
  final Stop stop;
  final _Mark send;
  @override
  State<_NotDelivered> createState() => _NotDeliveredState();
}

class _NotDeliveredState extends State<_NotDelivered> {
  String? _motive;
  String _note = '';

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), stop = widget.stop, o = stop.order;
    final name = firstName(o.customerName), pickup = o.toPick, away = _motive == 'no_estaba';
    final choices = missedChoices(o), chosen = choices.where((c) => c.value == _motive).firstOrNull;
    final trip = o.failedTripCents;
    return _Frame(
      bar: _ChatBar(stop.day, order: o, sub: o.address),
      footer: [
        Missing(
          chosen == null
              ? 'Elige qué pasó.'
              : 'Elegiste «${chosen.label.split(':').first}». ${missedNext(o, away: away).short}',
          ready: chosen != null,
        ),
        Button(
          pickup ? 'Confirmar: no se pudo recoger' : 'Confirmar: no se entregó',
          kind: Kind.solid,
          disabled: chosen == null,
          onTap: () => widget.send(
            'not_delivered',
            data: {'motive': _motive, if (_note.trim().isNotEmpty) 'note': _note.trim()},
            label: pickup ? 'No recogió lo de $name' : 'No entregó el pedido de $name',
            text: away
                ? 'Listo: $name no estaba. ${missedNext(o, away: true).short}'
                : pickup
                ? 'Listo: no se recogió lo de $name.'
                : 'Listo: el pedido de $name vuelve a la tienda contigo.',
          ),
        ),
      ],
      children: [
        _Head(
          pickup ? '¿Por qué no se pudo recoger lo de $name?' : '¿Qué pasó con el pedido de $name?',
          stop: stop,
        ),
        Choices(
          '¿Qué pasó?',
          value: _motive,
          options: choices,
          onChanged: (value) => setState(() => _motive = value),
        ),
        if (_motive != null)
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 6,
            children: [
              const Heading('Qué pasa'),
              T(missedNext(o, away: away).long, size: 15),
              if (trip != null)
                T(
                  trip > 0
                      ? 'El viaje (${money(trip, stop.day.store.currency)}) se suma a lo que $name paga, como dice la regla de la tienda.'
                      : 'El viaje lo asume la tienda.',
                  size: 15,
                  color: p.muted,
                ),
            ],
          ),
        Field(
          away || _motive == null ? 'Nota (opcional)' : 'Lo que dijo $name (opcional)',
          hint: 'Queda en la historia del pedido',
          capitals: TextCapitalization.sentences,
          max: 300,
          value: _note,
          onChanged: (text) => _note = text,
          done: () => FocusManager.instance.primaryFocus?.unfocus(),
        ),
      ],
    );
  }
}
