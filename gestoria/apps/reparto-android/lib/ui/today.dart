import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../client.dart' show messageOf;
import '../day.dart';
import '../home.dart';
import '../models.dart';
import '../money.dart';
import '../phone.dart';
import '../queue.dart';
import '../trip.dart';
import 'controls.dart';
import 'icons.dart';
import 'motion.dart';
import 'pictures.dart';
import 'stop.dart';
import 'theme.dart';
import 'waiting.dart';

/// «Hoy»: cuántas paradas quedan y quién lo ve; la parada de ahora con su acción; debajo, lo demás
/// por tienda y, al final, lo hecho. Cada acción abre su pantalla y deja lo marcado en la cola, que lo
/// envía a la misma operación de Despachos. La app no calcula cobros, pasos ni reglas (ADR 0247).
class TodayTab extends StatefulWidget {
  const TodayTab(this.home, {super.key, required this.onInstall, required this.onShowQr});
  final Home home;
  final Future<void> Function() onInstall;
  final VoidCallback onShowQr;
  @override
  State<TodayTab> createState() => _TodayTabState();
}

/// La fila que sube a «Ahora»: de dónde sale y a dónde llega.
typedef _Rising = ({Stop stop, Offset from, double? to});

class _TodayTabState extends State<TodayTab> {
  final _scroll = ScrollController();
  final _toast = GlobalKey(), _stack = GlobalKey(), _list = GlobalKey<SettleListState>();
  String? _chosen;

  /// La que estaba en «Ahora» antes de lo último marcado: «Deshacer» la devuelve.
  String? _before;
  Done? _done;
  _Rising? _rising;

  /// El pedido con la pantalla de cobro abierta, para mirar si ya se pagó su link.
  String? _charging;

  Home get home => widget.home;

  @override
  void initState() {
    super.initState();
    home.addListener(_changed);
    _changed();
  }

  @override
  void dispose() {
    home.removeListener(_changed);
    home.watching = false;
    _scroll.dispose();
    super.dispose();
  }

  void _changed() {
    final orders = home.shown.expand((d) => d.orders);
    home.watching = orders.any(
      (o) => o.waitingStore || (o.id == _charging && (o.link != null || o.pendingCents > 0)),
    );
  }

  Offset? _spot(String id) {
    final list = _list.currentState, stack = _stack.currentContext?.findRenderObject() as RenderBox?;
    final spot = list?.spots[id], box = list?.context.findRenderObject() as RenderBox?;
    return spot == null || box == null || stack == null ? null : box.localToGlobal(spot, ancestor: stack);
  }

  /// Pone [id] en «Ahora». Su fila sube y se vuelve la tarjeta; la lista vuelve arriba.
  void _choose(String? id) {
    final from = id == null ? null : _spot('row:$id');
    final stop = id == null ? null : todayPlan(home.shown, id).now;
    final rises = from != null && stop?.order.id == id && !stillOf(context);
    setState(() {
      _chosen = id;
      _rising = rises ? (stop: stop!, from: from, to: null) : null;
    });
    if (_scroll.hasClients) _scroll.jumpTo(0);
    if (!rises) return;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      final to = _spot('now');
      setState(() => _rising = to == null ? null : (stop: stop!, from: from, to: to.dy));
    });
  }

  Future<void> _open(StopAction action, String orderId) async {
    _charging = action == StopAction.deliver ? orderId : null;
    _changed();
    await openStop(context, home, action: action, orderId: orderId, onDone: _finish);
    if (!mounted) return;
    _charging = null;
    _changed();
  }

  void _finish(Done marked, VoidCallback close) {
    unawaited(HapticFeedback.mediumImpact());
    celebrate(
      context,
      target: _toast,
      covered: () {
        close();
        if (!mounted) return;
        // «Ahora» queda fijo: la que sigue en la ruta tras la marcada, o la misma si espera a la tienda.
        setState(() => _done = marked);
        _before = _chosen;
        final next =
            marked.keep ?? (marked.orderId == null ? _chosen : nextAfter(home.shown, marked.orderId));
        _choose(next);
      },
    );
  }

  void _pause() {
    final trip = home.trip;
    unawaited(
      showSheet<void>(
        context,
        title: '¿Pausar tu ubicación?',
        text: 'La tienda verá tu último punto y la hora.',
        children: (context, close) => [
          ListenableBuilder(
            listenable: trip,
            builder: (_, _) => Choices(
              'Motivo',
              value: trip.reason,
              options: const [
                (value: 'none', label: 'Prefiero no decir'),
                (value: 'lunch', label: 'Almuerzo'),
                (value: 'personal', label: 'Algo personal'),
              ],
              onChanged: trip.setReason,
            ),
          ),
          Button(
            'Confirmar pausa',
            kind: Kind.solid,
            onTap: () async {
              await trip.pause();
              close();
            },
          ),
          Button('Seguir compartiendo', kind: Kind.link, onTap: close),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: home,
    builder: (context, _) => BarStyle(
      child: Padding(
        // Lo que sube al deslizar no pasa por detrás de la hora y la batería.
        padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
        child: _body(context),
      ),
    ),
  );

  Widget _body(BuildContext context) {
    final p = Palette.of(context), days = home.shown;
    final title = days.isEmpty ? 'Hoy' : dayTitle(days.first.today);
    if (home.me.stores.isEmpty) {
      return FullPageBody(
        top: Top('Todavía no repartes para ninguna tienda', title),
        children: [
          const T(
            'Muestra tu código de «Mi QR» a quien administra la tienda. Te agrega en el momento y sus entregas aparecen aquí.',
            size: 17,
          ),
          const Spacer(),
          Button('Mostrar mi QR', icon: Glyph.qr, onTap: widget.onShowQr),
        ],
      );
    }
    // Sin nada guardado que mostrar: Sofi en su moto mientras llega, y triste si no hay conexión.
    if (!home.ready) {
      return FullPageBody(
        center: true,
        children: [
          if (home.error.isEmpty)
            Waiting(onRetry: () => unawaited(home.retry()))
          else
            NoSignal(
              title: home.offline ? 'No hay conexión' : 'No pudimos traer tu lista',
              text: home.offline ? 'Lo que ya marcaste no se pierde: se envía solo.' : home.error,
              onRetry: home.retry,
              onAuto: home.refresh,
            ),
        ],
      );
    }

    final plan = todayPlan(days, _chosen);
    final toLeave = plan.sections.fold(0, (sum, s) => sum + s.toLeave.length);
    final band = _TripBand(home, toLeave: toLeave, onPause: _pause, onInstall: widget.onInstall);
    final rejected = home.rejected;
    if (plan.total == 0 && rejected.isEmpty) {
      return RefreshIndicator(
        onRefresh: home.refresh,
        color: green,
        child: FullPageBody(
          center: true,
          top: Top('Hoy no tienes entregas', title, children: [band]),
          children: [
            ?_state(context),
            const Center(child: SofiFace(Sofi.attentive, width: 112, height: 112)),
            const T(
              'Cuando una tienda te asigne una entrega, aparece aquí y te avisamos.',
              size: 18,
              weight: 500,
              align: TextAlign.center,
            ),
            for (final day in days)
              if (day.tomorrow > 0) T(_tomorrow(day), color: p.muted, align: TextAlign.center),
          ],
        ),
      );
    }

    // Lo que falta y lo que ya hizo, en el orden de la ruta: el título y el avance de arriba.
    final finished = plan.sections.fold(0, (sum, s) => sum + s.done.length);
    final left =
        (plan.now == null ? 0 : 1) +
        plan.sections.fold(0, (sum, s) => sum + s.street.length + s.agency.length);
    final waiting = home.waiting, done = _done;
    final undoable = done == null ? const <Pending>[] : [...waiting.where((i) => done.keys.contains(i.key))];
    return Stack(
      key: _stack,
      children: [
        RefreshIndicator(
          onRefresh: home.refresh,
          color: green,
          child: SingleChildScrollView(
            controller: _scroll,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: EdgeInsets.fromLTRB(20, 0, 20, done == null ? 20 : 92),
            child: SettleList(
              key: _list,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Top(
                    left > 0
                        ? (left == 1 ? 'Te queda 1 parada' : 'Te quedan $left paradas')
                        : toLeave > 0
                        ? '$toLeave por salir'
                        : 'Sin paradas por hacer',
                    left + finished > 0 ? '$finished de ${left + finished} hechas' : title,
                    side: 0,
                    children: [if (left + finished > 0) _Progress(finished / (left + finished)), band],
                  ),
                  const SizedBox(height: 14),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 26,
                    children: [
                      ?_state(context),
                      if (waiting.any((i) => i.tries > 0))
                        const Note(
                          'Todavía no se envía: lo que marcaste sale en cuanto haya señal.',
                          tone: Tone.ink,
                          icon: Glyph.noSignal,
                          alert: true,
                        ),
                      for (final item in rejected) _Rejected(home, item),
                      if (plan.now case final now?)
                        Settle(
                          'now',
                          child: _NowCard(
                            now,
                            key: ValueKey(now.order.id),
                            wait: _rising == null ? 60 : 130,
                            first: _chosen == null && _done == null,
                            onOpen: (action) => _open(action, now.order.id),
                          ),
                        ),
                      ..._todo(plan, context),
                      ..._closed(plan, context),
                    ],
                  ),
                ],
              ),
            ),
          ),
        ),
        if (_rising case final rising?) _ghost(rising),
        if (done != null)
          Positioned(
            left: 12,
            right: 12,
            bottom: 12,
            child: DoneToast(
              key: _toast,
              done: done,
              until: undoable.map((i) => i.at + undoWindow.inMilliseconds).fold(0, (a, b) => a > b ? a : b),
              onUndo: () async {
                await home.queue.undo(done.keys);
                if (!mounted) return;
                setState(() => _done = null);
                _choose(_before);
              },
              onGone: () {
                if (mounted && _done == done) setState(() => _done = null);
              },
            ),
          ),
      ],
    );
  }

  Widget _ghost(_Rising rising) {
    final p = Palette.of(context), to = rising.to;
    Widget row(double y, double opacity) => Positioned(
      left: 0,
      right: 0,
      top: y,
      child: IgnorePointer(
        child: ExcludeSemantics(
          child: Opacity(
            opacity: opacity,
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 20),
              decoration: BoxDecoration(
                color: p.bg,
                boxShadow: const [BoxShadow(color: Color(0x1a111113), blurRadius: 24, offset: Offset(0, 8))],
              ),
              child: StopRow.street(rising.stop, onTap: () {}),
            ),
          ),
        ),
      ),
    );
    if (to == null) return row(rising.from.dy, 1);
    return TweenAnimationBuilder(
      key: ValueKey('rise-${rising.stop.order.id}'),
      tween: Tween<double>(begin: 0, end: 1),
      duration: const Duration(milliseconds: 420),
      onEnd: () => setState(() => _rising = null),
      builder: (_, t, _) => Positioned.fill(
        child: Stack(
          children: [
            row(
              rising.from.dy + (to - rising.from.dy) * smooth.transform((t / .62).clamp(0, 1)),
              t <= .62 ? 1 : 1 - (t - .62) / .38,
            ),
          ],
        ),
      ),
    );
  }

  /// Cómo está la lista que se ve: sin señal, con error, o la guardada mientras llega la nueva.
  Widget? _state(BuildContext context) {
    final p = Palette.of(context), saved = home.savedAt, at = saved == null ? null : clockText('$saved');
    // «p. m.» ya termina en punto: no se dobla.
    if (home.error.isNotEmpty && home.offline) {
      return Semantics(
        liveRegion: true,
        child: Container(
          padding: const EdgeInsets.all(10),
          decoration: BoxDecoration(color: p.amber.bg, borderRadius: BorderRadius.circular(14)),
          child: Row(
            spacing: 10,
            children: [
              const SofiFace(Sofi.sad, width: 46, height: 46),
              Expanded(
                child: T(
                  at == null
                      ? 'Sin señal: la lista puede estar atrasada.'
                      : 'Sin señal. Ves la lista de las $at',
                  size: 15,
                  weight: 500,
                  color: p.amber.fg,
                ),
              ),
              Button('Reintentar', kind: Kind.outline, small: 44, onTap: home.retry),
            ],
          ),
        ),
      );
    }
    if (home.error.isNotEmpty) {
      return Note('${home.error} La lista puede estar atrasada.', tone: Tone.warn, icon: Glyph.warn);
    }
    return at == null ? null : Note('Actualizando… Ves la lista de las $at', icon: Glyph.clock);
  }

  static String _tomorrow(Day day) =>
      'Mañana: ${day.tomorrow == 1 ? '1 entrega' : '${day.tomorrow} entregas'} de ${day.store.name}.';

  /// Lo que falta hacer, tienda por tienda, y lo de la agencia.
  List<Widget> _todo(TodayPlan plan, BuildContext context) {
    final onStreet = plan.stops > 0;
    final many = plan.sections.where((s) => s.street.isNotEmpty).length > 1;
    final firstLeave = plan.sections.indexWhere((s) => s.toLeave.isNotEmpty);
    final agency = [
      for (final s in plan.sections)
        for (final order in s.agency) (order: order, day: s.day),
    ];
    return [
      for (final (n, s) in plan.sections.indexed) ...[
        if (s.street.isNotEmpty)
          _Block(
            'street-${s.day.store.id}',
            title: streetLabel(s.street.length, s.day.store.name, manyStores: many),
            children: [
              for (final order in s.street)
                StopRow.street((order: order, day: s.day), onTap: () => _choose(order.id)),
            ],
          ),
        if (s.toLeave.isNotEmpty)
          _LeaveBlock(
            s,
            title: onStreet || n == firstLeave ? leaveLabel(s.toLeave.length, onStreet: onStreet) : null,
            lead: plan.now == null && n == firstLeave,
            onReview: () => openLeave(context, home, storeId: s.day.store.id, onDone: _finish),
          ),
      ],
      if (agency.isNotEmpty)
        _Block(
          'agency',
          title: 'Agencia · ${agency.length}',
          children: [for (final stop in agency) StopRow.agency(stop, onTap: () => _choose(stop.order.id))],
        ),
    ];
  }

  /// Lo hecho y lo de mañana, al final: primero lo que falta.
  List<Widget> _closed(TodayPlan plan, BuildContext context) {
    final muted = Palette.of(context).muted;
    Widget lines(Day day, String id, String title, List<Order> orders) => _Block(
      '$id-${day.store.id}',
      title: '$title · ${orders.length}',
      children: [for (final order in orders) StopRow.done((order: order, day: day))],
    );
    return [
      for (final s in plan.sections) ...[
        if ([...s.done.where((o) => o.isSaved)] case final saved when saved.isNotEmpty)
          lines(s.day, 'saved', 'Guardado', saved),
        if ([...s.done.where((o) => !o.isSaved)] case final done when done.isNotEmpty)
          lines(s.day, 'done', 'Listo', done),
        if (s.packing > 0 || s.day.tomorrow > 0)
          Settle(
            'next-${s.day.store.id}',
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 4,
              children: [
                if (s.packing > 0)
                  T(
                    '${s.packing == 1 ? '1 más se está empacando' : '${s.packing} más se están empacando'} en ${s.day.store.name}.',
                    size: 15,
                    color: muted,
                  ),
                if (s.day.tomorrow > 0) T(_tomorrow(s.day), size: 15, color: muted),
              ],
            ),
          ),
      ],
    ];
  }
}

/// Lo de arriba en cada pestaña: el título, una línea y lo que le toca.
class Top extends StatelessWidget {
  const Top(this.title, this.line, {super.key, this.children = const [], this.side = 20, this.soft = false});
  final String title;
  final String line;
  final List<Widget> children;
  final double side;

  /// «Mi plata hoy»: lo grande es la cifra, no el título.
  final bool soft;
  @override
  Widget build(BuildContext context) => Padding(
    padding: EdgeInsets.fromLTRB(side, 14, side, side == 0 ? 0 : 14),
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 2,
      children: [
        T(
          title,
          size: soft ? 22 : 26,
          weight: soft ? 500 : 600,
          height: 32,
          spacing: -.6,
          grow: 1.3,
          header: true,
        ),
        T(line, size: 15, color: Palette.of(context).muted),
        ...children,
      ],
    ),
  );
}

/// El cuerpo de una pestaña sin lista: se desliza si no cabe y, si sobra, manda el botón al fondo.
class FullPageBody extends StatelessWidget {
  const FullPageBody({super.key, this.top, this.center = false, required this.children});
  final Widget? top;
  final bool center;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) => CustomScrollView(
    physics: const AlwaysScrollableScrollPhysics(),
    slivers: [
      if (top case final top?) SliverToBoxAdapter(child: top),
      SliverFillRemaining(
        hasScrollBody: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(22, 18, 22, 14),
          child: Column(
            mainAxisAlignment: center ? MainAxisAlignment.center : MainAxisAlignment.start,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 14,
            children: children,
          ),
        ),
      ),
    ],
  );
}

/// El avance del día.
class _Progress extends StatelessWidget {
  const _Progress(this.part);
  final double part;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      height: 5,
      margin: const EdgeInsets.only(top: 9, bottom: 2),
      alignment: Alignment.centerLeft,
      decoration: BoxDecoration(color: Palette.of(context).track, borderRadius: BorderRadius.circular(3)),
      child: AnimatedFractionallySizedBox(
        duration: Duration(milliseconds: stillOf(context) ? 0 : 750),
        curve: const Interval(.33, 1, curve: Curves.ease),
        widthFactor: part,
        heightFactor: 1,
        child: DecoratedBox(
          decoration: BoxDecoration(color: green, borderRadius: BorderRadius.circular(3)),
        ),
      ),
    ),
  );
}

/// Quién lo ve ahora y «Pausar», o lo que toque.
class _TripBand extends StatefulWidget {
  const _TripBand(this.home, {required this.toLeave, required this.onPause, required this.onInstall});
  final Home home;
  final int toLeave;
  final VoidCallback onPause;
  final Future<void> Function() onInstall;
  @override
  State<_TripBand> createState() => _TripBandState();
}

class _TripBandState extends State<_TripBand> {
  /// Lo que salió mal al tocar «Actualizar» o «Activar»: se dice, no se traga.
  String _failed = '';

  Future<void> _run(FutureOr<void> Function() work) async {
    setState(() => _failed = '');
    try {
      await work();
    } catch (e) {
      if (mounted) setState(() => _failed = messageOf(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), trip = widget.home.trip, names = trip.names;
    final (String text, (String, FutureOr<void> Function())? button, Color tone) = switch (trip.mode) {
      _ when widget.home.update == UpdateState.required => (
        'Tu app es antigua y ya no comparte tu ubicación.',
        ('Actualizar', widget.onInstall),
        p.amber.fg,
      ),
      _ when names.isEmpty => (
        // Cuántos hay por salir ya lo dice el título.
        idleBandText(
          widget.toLeave,
          saved: widget.home.savedAt != null,
        ).replaceFirst(RegExp(r'^\d+ por salir\. '), ''),
        null,
        p.muted,
      ),
      // Sin señal no se ve si llega: sin botón.
      TripMode.on when trip.offline => ('Sin señal. La tienda ve tu último punto.', null, p.muted),
      TripMode.on => (
        sharingText(trip.stores, lowBattery: trip.lowBattery),
        ('Pausar', widget.onPause),
        p.muted,
      ),
      TripMode.paused => (pausedText(trip.pausedSince), ('Reanudar', trip.activate), p.amber.fg),
      TripMode.other => ('Compartes desde otro celular.', null, p.muted),
      TripMode.off => (
        'No compartes tu ubicación. Tus entregas siguen disponibles.',
        ('Activar', trip.activate),
        p.muted,
      ),
      _ => (
        'Mientras llevas sus pedidos, ${whoCan(trip.stores)} ver tu ubicación.',
        ('Activar', trip.activate),
        p.muted,
      ),
    };
    final sharing = button?.$1 == 'Pausar', problem = _failed.isEmpty ? trip.problem : _failed;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 6,
      children: [
        ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 44),
          child: Row(
            children: [
              if (button == null)
                Icon24(Glyph.pin, color: tone, size: 18)
              else
                _Dot(color: sharing ? p.live : tone, beating: sharing),
              const SizedBox(width: 8),
              Expanded(
                child: Semantics(liveRegion: true, child: T(text, size: 15, height: 20, color: tone)),
              ),
              if (button case (final label, final work))
                Press(
                  label: label,
                  onTap: () => _run(work),
                  child: Container(
                    constraints: const BoxConstraints(minHeight: 48),
                    padding: const EdgeInsets.only(left: 14),
                    alignment: Alignment.center,
                    child: T(label, size: 15, weight: 500, color: p.link),
                  ),
                ),
            ],
          ),
        ),
        if (problem.isNotEmpty) Problem(problem),
      ],
    );
  }
}

/// El punto de la ubicación: compartiendo, late; quieto con «reducir movimiento».
class _Dot extends StatefulWidget {
  const _Dot({required this.color, required this.beating});
  final Color color;
  final bool beating;
  @override
  State<_Dot> createState() => _DotState();
}

class _DotState extends State<_Dot> with SingleTickerProviderStateMixin {
  late final _beat = AnimationController(vsync: this, duration: const Duration(milliseconds: 1600));

  void _follow() {
    final moving = widget.beating && !stillOf(context);
    if (moving == _beat.isAnimating) return;
    moving ? unawaited(_beat.repeat()) : _beat.reset();
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    _follow();
  }

  @override
  void didUpdateWidget(_Dot old) {
    super.didUpdateWidget(old);
    _follow();
  }

  @override
  void dispose() {
    _beat.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: 18,
    child: AnimatedBuilder(
      animation: _beat,
      builder: (_, _) {
        final t = Curves.easeOutQuad.transform(_beat.value), moving = _beat.isAnimating;
        return Stack(
          alignment: Alignment.center,
          children: [
            if (widget.beating)
              Transform.scale(
                scale: moving ? .6 + .65 * t : 1,
                child: Container(
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: widget.color.withValues(alpha: moving ? .45 * (1 - t) : .25),
                  ),
                ),
              ),
            Container(
              width: 10,
              height: 10,
              decoration: BoxDecoration(shape: BoxShape.circle, color: widget.color),
            ),
          ],
        );
      },
    ),
  );
}

/// Un grupo de filas con su título, sin una caja para cada una. Cada fila se acomoda sola.
class _Block extends StatelessWidget {
  const _Block(this.id, {required this.title, required this.children});
  final String id, title;
  final List<StopRow> children;
  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: [
      Settle('title-$id', child: Heading(title)),
      const SizedBox(height: 4),
      for (final (n, row) in children.indexed)
        Settle('row:${row.stop.order.id}', wait: 80 + (n < 8 ? n : 8) * 35, child: row),
    ],
  );
}

/// Los paquetes por recoger en una tienda y «Revisar y salir».
class _LeaveBlock extends StatelessWidget {
  const _LeaveBlock(this.section, {required this.title, required this.lead, required this.onReview});
  final StoreSection section;
  final String? title;

  /// No hay otra cosa que hacer: se ve grande, con sus fotos.
  final bool lead;
  final VoidCallback onReview;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), store = section.day.store, orders = section.toLeave;
    final change = section.day.sencilloCents;
    return Settle(
      'leave-${store.id}',
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 10,
        children: [
          if (title case final title?) Heading(title),
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: lead ? 14 : 4,
            children: [
              ConstrainedBox(
                constraints: const BoxConstraints(minHeight: 60),
                child: Row(
                  spacing: 14,
                  children: [
                    StoreFace(store.name, store.color),
                    Expanded(
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          T(store.name, weight: 500),
                          T(
                            orders.map((o) => shortName(o.customerName)).join(' · '),
                            size: 15,
                            color: p.muted,
                          ),
                        ],
                      ),
                    ),
                    if (!lead)
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 170),
                        child: Button('Revisar y salir', kind: Kind.soft, small: 44, onTap: onReview),
                      ),
                  ],
                ),
              ),
              if (lead)
                Row(
                  spacing: 8,
                  children: [
                    for (final o in orders.take(4)) ProductPhoto(store, o.lines.firstOrNull, size: 72),
                  ],
                ),
              if (change > 0)
                T('Sal con ${money(change, store.currency)} de sencillo', size: 15, color: p.amber.fg),
              if (lead) Button('Revisar y salir', onTap: onReview),
            ],
          ),
        ],
      ),
    );
  }
}

/// Una parada en la lista, como un chat: foto, dónde, quién, la hora y lo que se cobra.
class StopRow extends StatelessWidget {
  const StopRow._(
    this.stop, {
    required this.title,
    required this.sub,
    this.right,
    this.when,
    this.paid = false,
    this.mark,
    this.onTap,
  });

  factory StopRow.street(Stop stop, {required VoidCallback onTap}) {
    final o = stop.order;
    return StopRow._(
      stop,
      title: o.address,
      sub: [?o.zone, '${shortName(o.customerName)}${o.toPick ? ' · recoger' : ''}'].join(' · '),
      right: chargeText(o, stop.day.store.currency),
      paid: o.isPaid,
      when: o.slot,
      onTap: onTap,
    );
  }

  factory StopRow.agency(Stop stop, {required VoidCallback onTap}) {
    final o = stop.order;
    return StopRow._(
      stop,
      title: 'Dejar en ${o.agency ?? 'la agencia'}',
      sub: '${shortName(o.customerName)}${o.zone == null ? '' : ' · va a ${o.zone}'}',
      right: 'No cobra',
      onTap: onTap,
    );
  }

  /// «✓✓» cuando la tienda ya lo recibió, el reloj mientras se guarda en el celular.
  factory StopRow.done(Stop stop) {
    final o = stop.order;
    return StopRow._(
      stop,
      title: doneTitle(o),
      sub: doneText(o),
      mark: o.isDone ? (o.isSaved ? Glyph.clock : Glyph.ok) : Glyph.x,
    );
  }

  final Stop stop;
  final String title, sub;
  final String? right, when;
  final bool paid;
  final Glyph? mark;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    final row = Container(
      constraints: const BoxConstraints(minHeight: 66),
      padding: const EdgeInsets.symmetric(vertical: 9),
      child: Row(
        spacing: 14,
        children: [
          OrderFace(stop.day.store, stop.order),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              spacing: 1,
              children: [
                T(title, weight: 500, color: onTap == null ? p.muted : p.text),
                Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    if (mark == Glyph.ok)
                      SizedBox(
                        width: 28,
                        height: 17,
                        child: Stack(
                          children: [
                            Icon24(Glyph.ok, color: p.ok.fg, size: 17),
                            Positioned(left: 6, child: Icon24(Glyph.ok, color: p.ok.fg, size: 17)),
                          ],
                        ),
                      )
                    else if (mark case final mark?) ...[
                      Icon24(mark, color: mark == Glyph.clock ? p.amber.fg : p.bad.fg, size: 17),
                      const SizedBox(width: 5),
                    ],
                    Flexible(child: T(sub, size: 15, color: p.muted)),
                  ],
                ),
              ],
            ),
          ),
          if (right case final right?)
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * .34),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                spacing: 2,
                children: [
                  if (when case final hour?) T(hour, size: 15, color: p.muted, align: TextAlign.end),
                  T(
                    right,
                    size: 15,
                    weight: paid ? 400 : 500,
                    color: paid ? p.ok.fg : p.text,
                    align: TextAlign.end,
                  ),
                ],
              ),
            ),
        ],
      ),
    );
    final label = [title, sub, ?right, ?when].join(', ');
    if (onTap == null) return Semantics(container: true, label: label, excludeSemantics: true, child: row);
    return Press(label: label, hint: 'La pone arriba, en «Ahora»', onTap: onTap, child: row);
  }
}

/// La parada de ahora: a dónde, con quién y una sola acción. Sin caja: el espacio la separa.
class _NowCard extends StatelessWidget {
  const _NowCard(this.stop, {super.key, required this.wait, required this.first, required this.onOpen});
  final Stop stop;
  final int wait;

  /// La que se ve al abrir: esa no entra con movimiento.
  final bool first;
  final ValueChanged<StopAction> onOpen;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), o = stop.order, store = stop.day.store;
    final (:action, :label) = actionOf(o, store.currency);
    final charge = !o.isPaid && !o.isWaiting && !o.byAgency && !o.toPick;
    final about = [
      if (o.zone case final zone?) o.byAgency ? 'Va a $zone' : zone,
      if (o.notes.isNotEmpty) o.notes,
    ];
    final line = o.lines.firstOrNull, more = o.lines.length - 1;
    final change = o.changeCents ?? 0, pays = o.paysWithCents ?? 0;
    final pay = o.isWaiting
        ? 'Espera que la tienda confirme el pago'
        : charge
        ? (change == 0
              ? ''
              : '${pays > 0 ? 'Paga con ${money(pays, store.currency)}, l' : 'L'}leva ${money(change, store.currency)} de vuelto')
        : o.toPick || o.byAgency || o.confirmedCents == 0
        ? 'No cobras nada'
        : 'Ya está pagado: no cobras nada';
    final parts = [
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 3,
        children: [
          T([store.name, ?o.slot].join(' · '), size: 15, color: p.muted),
          T(
            o.byAgency ? 'Dejar en ${o.agency ?? 'la agencia'}' : o.address,
            size: 22,
            weight: 500,
            height: 28,
            spacing: -.4,
            header: true,
          ),
          if (about.isNotEmpty) T(about.join(' · '), size: 15, height: 21, color: p.muted),
        ],
      ),
      Row(
        spacing: 12,
        children: [
          OrderFace(store, o),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                T(o.customerName, weight: 500),
                if (line != null)
                  T(
                    '${[line.name, if (variantOf(line).isNotEmpty) variantOf(line)].join(' · ')}${more > 0 ? ' y $more más' : ''}',
                    size: 15,
                    color: p.muted,
                  ),
              ],
            ),
          ),
          if (!o.byAgency && o.phone != null)
            Pill(Glyph.tel, 'Llamar', say: 'Llamar a ${firstName(o.customerName)}', onTap: () => call(o)),
        ],
      ),
      Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 10,
        children: [
          if (pay.isNotEmpty) T(pay, size: 15, color: o.isWaiting ? p.amber.fg : p.muted),
          Row(
            spacing: 10,
            children: [
              if (!o.byAgency && o.address.isNotEmpty)
                Pill(Glyph.map, 'Mapa', say: 'Abrir el mapa', tall: true, onTap: () => showMap(o)),
              // El monto va en el botón: se sabe cuánto cobrar antes de tocarlo.
              Expanded(child: Button(label, onTap: () => onOpen(action))),
            ],
          ),
        ],
      ),
    ];
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        spacing: 16,
        children: [
          for (final (n, part) in parts.indexed) first ? part : RiseIn(wait: wait + n * 40, child: part),
        ],
      ),
    );
  }
}

/// Lo que se hace con un dato, a su lado: «Mapa» junto al botón, «Llamar» junto a la persona.
class Pill extends StatelessWidget {
  const Pill(this.glyph, this.label, {super.key, required this.say, required this.onTap, this.tall = false});
  final Glyph glyph;
  final String label, say;
  final VoidCallback onTap;

  /// Al lado del principal, con su mismo alto.
  final bool tall;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    return Press(
      label: say,
      onTap: onTap,
      slop: tall ? 0 : 2,
      child: Container(
        constraints: BoxConstraints(minHeight: tall ? 54 : 44),
        padding: EdgeInsets.symmetric(horizontal: tall ? 18 : 13),
        decoration: BoxDecoration(
          color: tall ? p.soft : null,
          border: tall ? null : Border.all(color: p.track),
          borderRadius: BorderRadius.circular(27),
        ),
        child: Row(
          mainAxisSize: MainAxisSize.min,
          spacing: 7,
          children: [
            Icon24(glyph, color: p.text, size: tall ? 20 : 18),
            T(label, size: tall ? 16 : 15, weight: 500, grow: 1.2),
          ],
        ),
      ),
    );
  }
}

/// Lo que el servidor rechazó: el monto y el pedido, y qué hacer con la plata cobrada.
class _Rejected extends StatelessWidget {
  const _Rejected(this.home, this.item);
  final Home home;
  final Pending item;
  @override
  Widget build(BuildContext context) {
    final bad = Palette.of(context).bad.fg;
    final day = home.days.where((d) => d.store.id == item.storeId).firstOrNull;
    final payments = item.data['payments'] as List? ?? const [];
    final cents = payments.fold(0, (sum, p) => sum + ((p as Map)['amountCents'] as int));
    final amount = cents > 0 && day != null ? ', ${money(cents, day.store.currency)}' : '';
    // Solo el efectivo lo tiene él en la mano: POS y Yape ya están en la cuenta de la tienda.
    final keep = day != null && cashInHand(item.data, day.methods) > 0
        ? ' Guarda la plata y avisa a ${day.store.name}.'
        : '';
    return Note(
      '',
      tone: Tone.bad,
      alert: true,
      children: [
        T('No se envió: ${item.label}$amount.', size: 15, weight: 500, color: bad),
        T('${item.rejected}$keep', size: 15, color: bad),
        Button('Entendido', kind: Kind.solid, compact: true, onTap: () => home.queue.undo([item.key])),
      ],
    );
  }
}

/// El resumen de lo marcado, con «Deshacer» mientras no se envió: la raya se acaba en 5 segundos.
class DoneToast extends StatefulWidget {
  const DoneToast({
    super.key,
    required this.done,
    required this.until,
    required this.onUndo,
    required this.onGone,
  });
  final Done done;

  /// Hasta cuándo se puede deshacer, en milisegundos; 0 si ya no.
  final int until;
  final Future<void> Function() onUndo;
  final VoidCallback onGone;
  @override
  State<DoneToast> createState() => _DoneToastState();
}

class _DoneToastState extends State<DoneToast> with SingleTickerProviderStateMixin {
  late final _left = AnimationController(vsync: this, duration: undoWindow);
  Timer? _gone;

  int get _wait => widget.until - DateTime.now().millisecondsSinceEpoch;

  void _start() {
    _gone?.cancel();
    final wait = _wait > 0 ? _wait : 0;
    _left.value = wait / undoWindow.inMilliseconds;
    unawaited(_left.animateTo(0, duration: Duration(milliseconds: wait)).whenComplete(_ended));
  }

  /// Ya no se puede deshacer: el resumen se queda un momento más.
  void _ended() {
    if (!mounted) return;
    setState(() {});
    _gone?.cancel();
    _gone = Timer(const Duration(seconds: 4), widget.onGone);
  }

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void didUpdateWidget(DoneToast old) {
    super.didUpdateWidget(old);
    // Lo que sale de la cola deja de poder deshacerse; otro resumen empieza de nuevo.
    if (old.done != widget.done || old.until != widget.until) _start();
  }

  @override
  void dispose() {
    _gone?.cancel();
    _left.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Semantics(
    liveRegion: true,
    container: true,
    child: ClipRRect(
      borderRadius: BorderRadius.circular(16),
      child: ColoredBox(
        color: Palette.of(context).toast,
        child: Stack(
          children: [
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 60),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(18, 0, 10, 0),
                child: Row(
                  spacing: 10,
                  children: [
                    Expanded(
                      child: Padding(
                        padding: const EdgeInsets.symmetric(vertical: 8),
                        child: T(widget.done.text, size: 15, height: 20, color: white),
                      ),
                    ),
                    if (_wait > 0)
                      ConstrainedBox(
                        constraints: const BoxConstraints(maxWidth: 140),
                        child: Button('Deshacer', kind: Kind.toast, small: 44, onTap: widget.onUndo),
                      ),
                  ],
                ),
              ),
            ),
            Positioned(
              left: 0,
              right: 0,
              bottom: 0,
              height: 3,
              child: AnimatedBuilder(
                animation: _left,
                builder: (_, _) => FractionallySizedBox(
                  alignment: Alignment.centerLeft,
                  widthFactor: _left.value,
                  child: const ColoredBox(color: Color(0xff5fe08f)),
                ),
              ),
            ),
          ],
        ),
      ),
    ),
  );
}

void call(Order order) => unawaited(phone.openUrl(telUrl(order.phone ?? '')));
void showMap(Order order) => unawaited(phone.openUrl(mapUrl(order)));

/// «Negra · 37», sin que se parta; vacío si el producto no tiene variantes.
String variantOf(Line line) => line.variant == 'Única' ? '' : line.variant.replaceAll(' ', '\u00a0');
