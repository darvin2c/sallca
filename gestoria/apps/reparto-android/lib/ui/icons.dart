import 'package:flutter/widgets.dart';

/// Los íconos de línea del lienzo, en una caja de 24 (los trazos, en la notación de SVG 1.1).
enum Glyph {
  tel(['M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z']),
  map(['M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z', 'M9 4v14M15 6v14']),
  cam(['M4 7h3l2-3h6l2 3h3v12H4z'], circles: [(12, 13, 3.5)]),
  ok(['m5 12.5 4.5 4.5L19 7.5']),
  x(['M6 6l12 12M18 6 6 18']),
  back(['M15 5l-7 7 7 7']),
  go(['M9 5l7 7-7 7']),
  today(['M4 7h16M4 12h16M4 17h10']),
  me(['M4 21c1-4 4.5-6 8-6s7 2 8 6'], circles: [(12, 8, 4)]),
  qr(['M14 14h2v2M20 14v6h-4'], boxes: [(4, 4, 6, 6, 0), (14, 4, 6, 6, 0), (4, 14, 6, 6, 0)]),
  box(['M12 3 3 7.5v9L12 21l9-4.5v-9z', 'M3 7.5 12 12l9-4.5M12 12v9']),
  noSignal(['M2 20h2M7 20v-4M12 20v-8M17 20V8M3 3l18 18']),
  info(['M12 11v6M12 7.5v.5'], circles: [(12, 12, 9)]),
  clock(['M12 7v5l3 2'], circles: [(12, 12, 9)]),
  mail(['m3 7 9 6 9-6'], boxes: [(3, 5, 18, 14, 2)]),
  down(['M12 3v12M7 10l5 5 5-5M5 21h14']),
  money([], circles: [(12, 12, 2.5)], boxes: [(3, 6, 18, 12, 2)]),
  cash(['M7 10v4M17 10v4'], circles: [(12, 12, 2)], boxes: [(3, 6, 18, 12, 2)]),
  pos(['M9 7h6M9 12h1M14 12h1M9 16h1M14 16h1'], boxes: [(6, 3, 12, 18, 2)]),
  wallet(['M11 18h2'], boxes: [(7, 3, 10, 18, 2)]),
  bell(['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0']),
  pin(['M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z'], circles: [(12, 10, 2.5)]),
  out(['M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10']),
  warn(['M12 4 2.5 20h19z', 'M12 10v5M12 17.5v.5']);

  const Glyph(this.strokes, {this.circles = const [], this.boxes = const []});
  final List<String> strokes;
  final List<(double, double, double)> circles;
  final List<(double, double, double, double, double)> boxes;
}

final _step = RegExp(r'([MmLlHhVvCcSsAaZz])|(-?(?:\d+\.?\d*|\.\d+))');

/// Los trazos de los íconos: solo las órdenes que usan (sin curvas cuadráticas).
Path strokePath(String data) {
  final path = Path();
  final parts = [for (final m in _step.allMatches(data)) m[0]!];
  var i = 0, order = '';
  var at = Offset.zero, start = Offset.zero, handle = Offset.zero;
  double n() => double.parse(parts[i++]);
  while (i < parts.length) {
    if (RegExp('[A-Za-z]').hasMatch(parts[i])) order = parts[i++];
    final base = order == order.toLowerCase() ? at : Offset.zero;
    Offset p() => Offset(n(), n()) + base;
    var next = at, control = Offset.zero;
    switch (order.toLowerCase()) {
      case 'm':
        start = next = p();
        path.moveTo(next.dx, next.dy);
        // Lo que sigue a un «mover» sin otra orden son líneas.
        order = order == 'm' ? 'l' : 'L';
      case 'l':
        next = p();
        path.lineTo(next.dx, next.dy);
      case 'h':
        next = Offset(n() + base.dx, at.dy);
        path.lineTo(next.dx, next.dy);
      case 'v':
        next = Offset(at.dx, n() + base.dy);
        path.lineTo(next.dx, next.dy);
      case 'c' || 's':
        final first = order.toLowerCase() == 'c' ? p() : at * 2 - handle;
        control = p();
        next = p();
        path.cubicTo(first.dx, first.dy, control.dx, control.dy, next.dx, next.dy);
      case 'a':
        final radius = Radius.elliptical(n(), n()), turn = n(), large = n() == 1, sweep = n() == 1;
        next = p();
        path.arcToPoint(next, radius: radius, rotation: turn, largeArc: large, clockwise: sweep);
      case 'z':
        path.close();
        next = start;
    }
    at = next;
    handle = control == Offset.zero ? next : control;
  }
  return path;
}

class Icon24 extends StatelessWidget {
  const Icon24(this.glyph, {super.key, required this.color, this.size = 22});
  final Glyph glyph;
  final Color color;
  final double size;

  @override
  Widget build(BuildContext context) => CustomPaint(size: Size.square(size), painter: _Strokes(glyph, color));
}

class _Strokes extends CustomPainter {
  _Strokes(this.glyph, this.color);
  final Glyph glyph;
  final Color color;
  static final _paths = <Glyph, Path>{};

  static Path _of(Glyph glyph) => _paths[glyph] ??= () {
    final path = Path();
    for (final one in glyph.strokes) {
      path.addPath(strokePath(one), Offset.zero);
    }
    for (final (x, y, r) in glyph.circles) {
      path.addOval(Rect.fromCircle(center: Offset(x, y), radius: r));
    }
    for (final (x, y, w, h, r) in glyph.boxes) {
      path.addRRect(RRect.fromRectAndRadius(Rect.fromLTWH(x, y, w, h), Radius.circular(r)));
    }
    return path;
  }();

  @override
  void paint(Canvas canvas, Size size) {
    canvas.scale(size.width / 24);
    canvas.drawPath(
      _of(glyph),
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeCap = StrokeCap.round
        ..strokeJoin = StrokeJoin.round,
    );
  }

  @override
  bool shouldRepaint(_Strokes old) => old.glyph != glyph || old.color != color;
}
