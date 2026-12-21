import 'package:material_ui/material_ui.dart';

import '../phone.dart';
import 'controls.dart';
import 'theme.dart';

/// «gestorIA[24]», como en la app y la web.
class Logo extends StatelessWidget {
  const Logo({super.key, this.onInk = false});
  final bool onInk;
  @override
  Widget build(BuildContext context) {
    final light = onInk || Palette.of(context).dark;
    final bracket = TextStyle(color: light ? const Color(0xff25d366) : const Color(0xff1daa61));
    return T(
      'gestorIA',
      size: 15,
      weight: 600,
      family: 'GeistMono',
      color: light ? white : ink,
      grow: 1.2,
      say: 'gestorIA 24',
      spans: [
        TextSpan(text: '[', style: bracket),
        const TextSpan(text: '24'),
        TextSpan(text: ']', style: bracket),
      ],
    );
  }
}

/// Un título con su palabra en la cursiva de la marca: solo al entrar y en la bienvenida.
class BrandTitle extends StatelessWidget {
  const BrandTitle(this.before, this.word, {super.key, this.after = '', this.onInk = false, this.size = 31});
  final String before, word, after;
  final bool onInk;
  final double size;
  @override
  Widget build(BuildContext context) => T(
    before,
    size: size,
    weight: 500,
    height: (size * 1.12).roundToDouble(),
    spacing: -size * .035,
    color: onInk ? white : null,
    grow: 1.3,
    header: true,
    spans: [
      TextSpan(
        text: word,
        style: TextStyle(
          fontFamily: 'InstrumentSerif',
          fontStyle: FontStyle.italic,
          fontWeight: FontWeight.w400,
          fontSize: size * 1.2,
          height: .94,
          letterSpacing: 0,
          color: onInk ? const Color(0xff25d366) : Palette.of(context).link,
        ),
      ),
      if (after.isNotEmpty) TextSpan(text: after),
    ],
  );
}

class VersionLine extends StatelessWidget {
  const VersionLine({super.key});
  @override
  Widget build(BuildContext context) => T(
    'Versión ${phone.version}',
    size: 15,
    color: Palette.of(context).muted,
    align: TextAlign.center,
  );
}
