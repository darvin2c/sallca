import 'dart:math';

import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

import 'icons.dart';
import 'theme.dart';

/// Cómo se mueve la app (lienzo): lo que se abre entra de costado, como un chat; las hojas suben; lo
/// que queda en la lista se acomoda en vez de saltar. Con «reducir movimiento», nada de esto corre.
const brake = Cubic(.05, .7, .1, 1), smooth = Cubic(.2, 0, 0, 1);

/// Llega, se pasa apenas y se asienta.
class Bounce extends Curve {
  const Bounce();
  static const _stops = [
    (0.0, 0.0),
    (.12, .32),
    (.26, .72),
    (.40, .95),
    (.52, 1.03),
    (.66, 1.02),
    (.82, 1.0),
    (1.0, 1.0),
  ];
  @override
  double transformInternal(double t) {
    final at = _stops.indexWhere((s) => s.$1 >= t);
    final (x0, y0) = _stops[max(0, at - 1)];
    final (x1, y1) = _stops[at];
    return x1 == x0 ? y1 : y0 + (y1 - y0) * (t - x0) / (x1 - x0);
  }
}

const bounce = Bounce();

/// Una pantalla sobre el trabajo: entra desde la derecha y lo de atrás se corre un poco.
class Push<T> extends PageRoute<T> {
  Push(this.builder, {super.settings});
  final WidgetBuilder builder;

  @override
  Color? get barrierColor => null;
  @override
  String? get barrierLabel => null;
  @override
  bool get maintainState => true;
  @override
  Duration get transitionDuration => const Duration(milliseconds: 360);
  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 300);
  @override
  bool canTransitionTo(TransitionRoute<dynamic> nextRoute) => nextRoute is Push;

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation) =>
      builder(context);

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) => slideOver(context, animation, secondaryAnimation, child);
}

Widget slideOver(
  BuildContext context,
  Animation<double> animation,
  Animation<double> secondaryAnimation,
  Widget child,
) {
  if (stillOf(context)) return child;
  Animation<Offset> by(Animation<double> on, Offset from, Offset to) => Tween(
    begin: from,
    end: to,
  ).animate(CurvedAnimation(parent: on, curve: brake, reverseCurve: brake.flipped));
  return SlideTransition(
    position: by(secondaryAnimation, Offset.zero, const Offset(-.22, 0)),
    child: SlideTransition(position: by(animation, const Offset(1, 0), Offset.zero), child: child),
  );
}

/// Una hoja que sube desde abajo sobre lo que se ve, a oscuras. «Atrás» y tocar fuera la cierran.
class SheetRoute<T> extends PopupRoute<T> {
  SheetRoute(this.builder);
  final WidgetBuilder builder;

  @override
  Color get barrierColor => const Color(0x990a0a0c);
  @override
  bool get barrierDismissible => true;
  @override
  String get barrierLabel => 'Cerrar';
  @override
  Duration get transitionDuration => const Duration(milliseconds: 460);
  @override
  Duration get reverseTransitionDuration => const Duration(milliseconds: 240);

  @override
  Widget buildPage(BuildContext context, Animation<double> animation, Animation<double> secondaryAnimation) =>
      Align(alignment: Alignment.bottomCenter, child: builder(context));

  @override
  Widget buildTransitions(
    BuildContext context,
    Animation<double> animation,
    Animation<double> secondaryAnimation,
    Widget child,
  ) {
    if (stillOf(context)) return child;
    return SlideTransition(
      position: Tween(
        begin: const Offset(0, 1),
        end: Offset.zero,
      ).animate(CurvedAnimation(parent: animation, curve: bounce, reverseCurve: Curves.easeIn)),
      child: child,
    );
  }
}

/* ------------------------------------------------------------- lo que se acomoda */

/// Donde estaba cada cosa la última vez que se dibujó, para llevarla de ahí a donde queda.
class SettleList extends StatefulWidget {
  const SettleList({super.key, required this.child});
  final Widget child;
  @override
  State<SettleList> createState() => SettleListState();
}

class SettleListState extends State<SettleList> {
  final spots = <String, Offset>{};
  bool drawn = false;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addPostFrameCallback((_) => drawn = true);
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// Una fila o un bloque de la lista: si cambia de lugar, va de donde estaba; si es nueva, aparece.
class Settle extends StatefulWidget {
  Settle(this.id, {this.wait = 0, required this.child}) : super(key: ValueKey('settle-$id'));
  final String id;

  /// Cuánto espera para aparecer, en milisegundos.
  final int wait;
  final Widget child;
  @override
  State<Settle> createState() => _SettleState();
}

class _SettleState extends State<Settle> with TickerProviderStateMixin {
  late final _move = AnimationController(vsync: this, duration: const Duration(milliseconds: 460), value: 1);
  late final _enter = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: 340 + widget.wait),
    value: 1,
  );
  SettleListState? _list;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final list = context.findAncestorStateOfType<SettleListState>();
    if (_list == null &&
        list != null &&
        list.drawn &&
        !list.spots.containsKey(widget.id) &&
        !stillOf(context)) {
      _enter.forward(from: 0);
    }
    _list = list;
  }

  @override
  void dispose() {
    _list?.spots.remove(widget.id);
    _move.dispose();
    _enter.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final list = _list;
    if (list == null) return widget.child;
    final wait = widget.wait / (340 + widget.wait);
    final enter = CurvedAnimation(
      parent: _enter,
      curve: Interval(wait, 1, curve: brake),
    );
    return _SettleBox(
      id: widget.id,
      list: list,
      move: _move,
      still: stillOf(context),
      child: FadeTransition(
        opacity: enter,
        child: AnimatedBuilder(
          animation: enter,
          builder: (_, child) => Transform.translate(offset: Offset(0, 14 * (1 - enter.value)), child: child),
          child: widget.child,
        ),
      ),
    );
  }
}

class _SettleBox extends SingleChildRenderObjectWidget {
  const _SettleBox({
    required this.id,
    required this.list,
    required this.move,
    required this.still,
    super.child,
  });
  final String id;
  final SettleListState list;
  final AnimationController move;
  final bool still;

  @override
  RenderObject createRenderObject(BuildContext context) => _RenderSettle(id, list, move, still);
  @override
  void updateRenderObject(BuildContext context, _RenderSettle box) => box.still = still;
}

class _RenderSettle extends RenderProxyBox {
  _RenderSettle(this.id, this.list, this.move, this.still);
  final String id;
  final SettleListState list;
  final AnimationController move;
  bool still;
  double _from = 0;

  /// Se dibuja donde estaba hasta el cuadro siguiente: al pintar no se puede mover la animación.
  bool _held = false;

  double get _left => _held ? _from : _from * (1 - bounce.transform(move.value));

  @override
  void attach(PipelineOwner owner) {
    super.attach(owner);
    move.addListener(markNeedsPaint);
  }

  @override
  void detach() {
    move.removeListener(markNeedsPaint);
    super.detach();
  }

  @override
  void paint(PaintingContext context, Offset offset) {
    final base = list.context.findRenderObject();
    if (base != null) {
      final now = localToGlobal(Offset.zero, ancestor: base), before = list.spots[id];
      if (before != null && !still && (before.dy - now.dy).abs() > 1) {
        _from = before.dy - now.dy + _left;
        _held = true;
        WidgetsBinding.instance.addPostFrameCallback((_) {
          _held = false;
          if (attached) move.forward(from: 0);
        });
      }
      list.spots[id] = now;
    }
    super.paint(context, offset + Offset(0, _left));
  }
}

/// Entra subiendo un poco: lo nuevo de «Ahora» y el cuerpo de la pestaña.
class RiseIn extends StatelessWidget {
  const RiseIn({super.key, this.wait = 0, this.from = const Offset(0, 22), required this.child});
  final int wait;
  final Offset from;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    if (stillOf(context)) return child;
    final whole = 380 + wait;
    return TweenAnimationBuilder(
      tween: Tween<double>(begin: 0, end: 1),
      duration: Duration(milliseconds: whole),
      curve: Interval(wait / whole, 1, curve: brake),
      builder: (_, t, child) => Opacity(
        opacity: t,
        child: Transform.translate(offset: from * (1 - t), child: child),
      ),
      child: child,
    );
  }
}

/* ------------------------------------------------------------- lo confirmado */

/// El último toque: de ahí sale el verde de «Entregado».
Offset lastTouch = Offset.zero;

/// El verde sale del botón, aparece el ✓ y todo se recoge en el aviso con «Deshacer». [covered] corre
/// cuando el verde tapa la pantalla: ahí se quita la que se confirmó.
void celebrate(BuildContext context, {required GlobalKey target, required VoidCallback covered}) {
  if (stillOf(context)) return covered();
  final overlay = Overlay.of(context, rootOverlay: true);
  late final OverlayEntry entry;
  entry = OverlayEntry(
    builder: (_) =>
        _Celebration(from: lastTouch, target: target, covered: covered, done: () => entry.remove()),
  );
  overlay.insert(entry);
}

class _Celebration extends StatefulWidget {
  const _Celebration({required this.from, required this.target, required this.covered, required this.done});
  final Offset from;
  final GlobalKey target;
  final VoidCallback covered, done;
  @override
  State<_Celebration> createState() => _CelebrationState();
}

class _CelebrationState extends State<_Celebration> with SingleTickerProviderStateMixin {
  // 300 el círculo, 210 más el ✓, 440 en recogerse.
  static const _whole = 950.0;
  late final _time = AnimationController(
    vsync: this,
    duration: Duration(milliseconds: _whole.round()),
  );
  bool _covered = false;

  @override
  void initState() {
    super.initState();
    _time.addListener(() {
      if (!_covered && _time.value * _whole >= 300) {
        _covered = true;
        widget.covered();
      }
    });
    _time.forward().whenComplete(widget.done);
  }

  @override
  void dispose() {
    _time.dispose();
    // Si la pantalla se fue antes de tiempo, lo confirmado igual se cierra.
    if (!_covered) widget.covered();
    super.dispose();
  }

  Rect? _toast() {
    final box = widget.target.currentContext?.findRenderObject();
    return box is RenderBox && box.hasSize ? box.localToGlobal(Offset.zero) & box.size : null;
  }

  double _part(double from, double to, Curve curve) =>
      curve.transform(((_time.value * _whole - from) / (to - from)).clamp(0, 1).toDouble());

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: IgnorePointer(
      child: AnimatedBuilder(
        animation: _time,
        builder: (context, _) => CustomPaint(
          size: Size.infinite,
          painter: _CelebrationPaint(
            from: widget.from,
            grow: _part(0, 300, smooth),
            tick: _part(190, 420, Curves.easeOut),
            pop: _part(150, 570, bounce),
            fold: _part(510, 950 - 88, smooth),
            leave: _part(950 - 88, 950, Curves.linear),
            toast: _toast(),
            toastColor: Palette.of(context).toast,
          ),
        ),
      ),
    ),
  );
}

class _CelebrationPaint extends CustomPainter {
  _CelebrationPaint({
    required this.from,
    required this.grow,
    required this.tick,
    required this.pop,
    required this.fold,
    required this.leave,
    required this.toast,
    required this.toastColor,
  });
  final Offset from;
  final double grow, tick, pop, fold, leave;
  final Rect? toast;
  final Color toastColor;
  static final _check = strokePath(Glyph.ok.strokes.first);

  @override
  void paint(Canvas canvas, Size size) {
    final screen = Offset.zero & size;
    if (fold == 0) {
      final far = max(from.dx, size.width - from.dx), tall = max(from.dy, size.height - from.dy);
      canvas.drawCircle(from, 20 + (sqrt(far * far + tall * tall) - 20) * grow, Paint()..color = green);
    } else {
      final to = toast ?? Rect.fromCenter(center: screen.center, width: 0, height: 0);
      canvas.drawRRect(
        RRect.fromRectAndRadius(Rect.lerp(screen, to, fold)!, Radius.circular(16 * fold)),
        Paint()..color = Color.lerp(green, toastColor, fold)!.withValues(alpha: 1 - leave),
      );
    }
    if (tick == 0 || fold > .6) return;
    final metric = _check.computeMetrics().first, gone = (fold / .6).clamp(0.0, 1.0);
    canvas
      ..translate(size.width / 2, size.height / 2)
      ..scale((.6 + .4 * pop) * (1 - .5 * gone) * 132 / 24)
      ..translate(-12, -12)
      ..drawPath(
        metric.extractPath(0, metric.length * tick),
        Paint()
          ..color = white.withValues(alpha: 1 - gone)
          ..style = PaintingStyle.stroke
          ..strokeWidth = 2.6
          ..strokeCap = StrokeCap.round
          ..strokeJoin = StrokeJoin.round,
      );
  }

  @override
  bool shouldRepaint(_CelebrationPaint old) => true;
}
