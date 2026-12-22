import 'package:flutter/widgets.dart';

/// Los colores y la letra de Reparto, del lienzo aprobado: blanco, una sola letra (Geist) y el verde
/// de gestorIA solo para lo que se hace. De noche sigue al celular.
const ink = Color(0xff111113), green = Color(0xff0f8546), white = Color(0xffffffff);

/// El color de una tienda sin «Tu marca»: el de gestorIA.
const brand = Color(0xff167c3c);

typedef Tint = ({Color fg, Color bg});

class Palette {
  const Palette._({
    required this.dark,
    required this.bg,
    required this.text,
    required this.muted,
    required this.line,
    required this.chosen,
    required this.chosenLine,
    required this.chosenText,
    required this.link,
    required this.ok,
    required this.amber,
    required this.bad,
    required this.off,
    required this.solid,
    required this.soft,
    required this.track,
    required this.edge,
    required this.live,
    required this.toast,
  });

  final bool dark;
  final Color bg, text, muted, line;

  /// Lo elegido: forma de pago, monto, motivo.
  final Color chosen, chosenLine, chosenText;
  final Color link;
  final Tint ok, amber, bad;

  /// El botón apagado (lo que falta se dice encima) y el de tinta, que de noche es claro.
  final Tint off, solid;

  /// El relleno de lo secundario y el borde de lo que no está elegido.
  final Color soft, track;

  /// El borde de lo que se marca o se escribe: 3 a 1 contra el fondo, para verlo al sol.
  final Color edge;

  /// En camino: la ubicación.
  final Color live;
  final Color toast;

  static const light = Palette._(
    dark: false,
    bg: white,
    text: ink,
    muted: Color(0xff5b6468),
    line: Color(0x17111113),
    chosen: Color(0xffeaf6ee),
    chosenLine: green,
    chosenText: Color(0xff0b5a34),
    link: Color(0xff0f7a41),
    ok: (fg: Color(0xff0b6b3d), bg: Color(0xffe6f4ea)),
    amber: (fg: Color(0xff8a3d0c), bg: Color(0xfffdf0d5)),
    bad: (fg: Color(0xffb3261e), bg: Color(0xfffde8e6)),
    off: (fg: Color(0xff5f686c), bg: Color(0xfff0f2f1)),
    solid: (fg: white, bg: ink),
    soft: Color(0xfff3f5f4),
    track: Color(0xffe3e7e5),
    edge: Color(0xff848d8a),
    live: Color(0xff2563eb),
    toast: ink,
  );

  static const night = Palette._(
    dark: true,
    bg: Color(0xff0b1014),
    text: Color(0xfff3f6f7),
    muted: Color(0xffa5b0b5),
    line: Color(0x1affffff),
    chosen: Color(0xff10281d),
    chosenLine: Color(0xff2fae68),
    chosenText: Color(0xffa6f3c0),
    link: Color(0xff4ade80),
    ok: (fg: Color(0xff4ade80), bg: Color(0xff12301f)),
    amber: (fg: Color(0xfffbbf24), bg: Color(0xff33250a)),
    bad: (fg: Color(0xffff8a80), bg: Color(0xff3a1512)),
    off: (fg: Color(0xff97a3a8), bg: Color(0xff1b2327)),
    solid: (fg: ink, bg: Color(0xfff6f6f7)),
    soft: Color(0xff182024),
    track: Color(0xff2c373d),
    edge: Color(0xff6f7b81),
    live: Color(0xff60a5fa),
    toast: Color(0xff303036),
  );

  static Palette of(BuildContext context) =>
      MediaQuery.platformBrightnessOf(context) == Brightness.dark ? night : light;
}

/// El color de una tienda, como lo guarda la API («#be185d»).
Color storeColor(String? hex) {
  final value = hex == null ? null : int.tryParse(hex.replaceFirst('#', ''), radix: 16);
  return value == null || hex!.length != 7 ? brand : Color(0xff000000 | value);
}

/// Con «reducir movimiento» en el celular, nada late ni se mueve solo.
bool stillOf(BuildContext context) => MediaQuery.disableAnimationsOf(context);
