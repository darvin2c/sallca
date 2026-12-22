import 'dart:async';

import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../client.dart' show messageOf;
import '../models.dart' show initials;
import 'icons.dart';
import 'motion.dart';
import 'theme.dart';

/// Las piezas de Reparto: en la calle todo se toca con el pulgar (48 o más), el texto empieza en 15
/// y respeta el tamaño de letra del celular hasta donde la pantalla aguanta.

/// Hasta cuánto crece la letra con el ajuste del celular sin romper la pantalla.
const maxGrow = 2.0;

TextStyle letter({
  double size = 16,
  int weight = 400,
  Color? color,
  double? height,
  double spacing = 0,
  String family = 'Geist',
  bool underline = false,
}) => TextStyle(
  fontFamily: family,
  fontSize: size,
  fontWeight: FontWeight.values[weight ~/ 100 - 1],
  fontStyle: family == 'InstrumentSerif' ? FontStyle.italic : null,
  height: (height ?? (size * 1.35).roundToDouble()) / size,
  leadingDistribution: TextLeadingDistribution.even,
  letterSpacing: spacing,
  color: color,
  decoration: underline ? TextDecoration.underline : TextDecoration.none,
);

/// Todo el texto de la app. [header] lo anuncia como título.
class T extends StatelessWidget {
  const T(
    this.text, {
    super.key,
    this.size = 16,
    this.weight = 400,
    this.color,
    this.height,
    this.spacing = 0,
    this.align,
    this.lines,
    this.grow = maxGrow,
    this.header = false,
    this.family = 'Geist',
    this.spans,
    this.say,
  });

  final String text;
  final double size, spacing, grow;
  final int weight;
  final Color? color;
  final double? height;
  final TextAlign? align;
  final int? lines;
  final bool header;
  final String family;
  final List<InlineSpan>? spans;

  /// Lo que se anuncia, si no es lo que se lee.
  final String? say;

  @override
  Widget build(BuildContext context) {
    final style = letter(
      size: size,
      weight: weight,
      color: color ?? Palette.of(context).text,
      height: height,
      spacing: spacing,
      family: family,
    );
    final child = Text.rich(
      TextSpan(text: text, children: spans),
      style: style,
      textAlign: align,
      maxLines: lines,
      overflow: lines == null ? null : TextOverflow.ellipsis,
      semanticsLabel: say,
      textScaler: MediaQuery.textScalerOf(context).clamp(maxScaleFactor: grow),
    );
    return header ? Semantics(header: true, child: child) : child;
  }
}

/// Algo que se toca: se hunde un poco, se puede enfocar con teclado y dice qué es.
class Press extends StatefulWidget {
  const Press({
    super.key,
    required this.label,
    required this.onTap,
    required this.child,
    this.hint,
    this.role = PressRole.button,
    this.on,
    this.slop = 0,
  });
  final String label;
  final VoidCallback? onTap;
  final Widget child;
  final String? hint;
  final PressRole role;

  /// Marcado o elegido (una opción, una pestaña).
  final bool? on;

  /// Lo que el toque pasa de alto del dibujo, arriba y abajo: el botón de 44 se toca en 48.
  final double slop;
  @override
  State<Press> createState() => _PressState();
}

enum PressRole { button, radio, checkbox, tab, link }

class _PressState extends State<Press> {
  bool _down = false, _focused = false;

  void _set(bool down) {
    if (mounted && _down != down) setState(() => _down = down);
  }

  @override
  Widget build(BuildContext context) {
    final tap = widget.onTap, role = widget.role;
    final still = stillOf(context);
    return Semantics(
      container: true,
      label: widget.label,
      hint: widget.hint,
      button: role == PressRole.button,
      link: role == PressRole.link,
      enabled: tap != null,
      checked: role == PressRole.radio || role == PressRole.checkbox ? widget.on ?? false : null,
      inMutuallyExclusiveGroup: role == PressRole.radio,
      selected: role == PressRole.tab ? widget.on ?? false : null,
      onTap: tap,
      excludeSemantics: true,
      child: FocusableActionDetector(
        enabled: tap != null,
        onShowFocusHighlight: (on) => setState(() => _focused = on),
        actions: {ActivateIntent: CallbackAction<ActivateIntent>(onInvoke: (_) => tap?.call())},
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapDown: tap == null
              ? null
              : (at) {
                  lastTouch = at.globalPosition;
                  _set(true);
                },
          onTapUp: (_) => _set(false),
          onTapCancel: () => _set(false),
          onTap: tap,
          child: Padding(
            padding: EdgeInsets.symmetric(vertical: widget.slop),
            child: DecoratedBox(
              position: DecorationPosition.foreground,
              decoration: _focused
                  ? BoxDecoration(
                      border: Border.all(color: Palette.of(context).live, width: 3),
                      borderRadius: BorderRadius.circular(14),
                    )
                  : const BoxDecoration(),
              child: AnimatedScale(
                scale: _down ? .965 : 1,
                duration: Duration(milliseconds: still ? 0 : 180),
                curve: smooth,
                child: widget.child,
              ),
            ),
          ),
        ),
      ),
    );
  }
}

/// [soft], el de borde fino dentro de una fila; [toast], la palabra verde del aviso negro.
enum Kind { primary, outline, solid, link, soft, toast }

/// Un botón: no repite el toque mientras trabaja y, si falla, dice por qué debajo.
class Button extends StatefulWidget {
  const Button(
    this.label, {
    super.key,
    required this.onTap,
    this.kind = Kind.primary,
    this.disabled = false,
    this.icon,
    this.compact = false,
    this.small,
    this.hint,
  });
  final String label;
  final FutureOr<void> Function() onTap;
  final Kind kind;
  final bool disabled;
  final Glyph? icon;
  final bool compact;

  /// El botón chico, con su alto: va en una línea y, si no cabe, se achica.
  final double? small;
  final String? hint;
  @override
  State<Button> createState() => _ButtonState();
}

class _ButtonState extends State<Button> {
  bool _busy = false;
  String _error = '';

  Future<void> _run() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = '';
    });
    try {
      await widget.onTap();
    } catch (e) {
      if (mounted) setState(() => _error = messageOf(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), w = widget, small = w.small;
    final off = w.disabled && w.kind != Kind.outline && w.kind != Kind.link;
    final Tint look = off
        ? (w.kind == Kind.solid ? (fg: p.muted, bg: p.track) : p.off)
        : switch (w.kind) {
            Kind.primary => (fg: white, bg: green),
            Kind.solid => p.solid,
            Kind.outline => (fg: p.text, bg: p.soft),
            Kind.soft => (fg: p.text, bg: const Color(0x00000000)),
            Kind.toast => (fg: const Color(0xff5fe08f), bg: const Color(0x00000000)),
            Kind.link => (fg: p.muted, bg: const Color(0x00000000)),
          };
    final text = T(
      w.label,
      size: small != null ? 15 : (w.kind == Kind.link || w.compact ? 16 : 17),
      weight: 500,
      color: look.fg,
      align: TextAlign.center,
      lines: small != null ? 1 : null,
    );
    final button = Press(
      label: w.label,
      hint: w.hint,
      onTap: w.disabled || _busy ? null : _run,
      slop: small == null || small >= 48 ? 0 : (48 - small) / 2,
      child: Opacity(
        opacity: w.disabled && w.kind == Kind.outline ? .55 : 1,
        child: Container(
          constraints: BoxConstraints(minHeight: small ?? (w.kind == Kind.link ? 48 : (w.compact ? 50 : 54))),
          padding: EdgeInsets.symmetric(horizontal: small != null ? 14 : 16, vertical: small != null ? 0 : 6),
          decoration: BoxDecoration(
            color: look.bg,
            borderRadius: BorderRadius.circular(small == null ? 30 : small / 2),
            border: w.kind == Kind.soft ? Border.all(color: p.track) : null,
          ),
          child: Row(
            mainAxisSize: MainAxisSize.min,
            mainAxisAlignment: MainAxisAlignment.center,
            children: [
              if (_busy)
                Spinner(color: look.fg)
              else ...[
                if (w.icon case final icon?) ...[
                  Icon24(icon, color: look.fg, size: small == null ? 22 : 18),
                  const SizedBox(width: 8),
                ],
                Flexible(
                  child: small == null ? text : FittedBox(fit: BoxFit.scaleDown, child: text),
                ),
              ],
            ],
          ),
        ),
      ),
    );
    if (_error.isEmpty) return button;
    return Column(
      mainAxisSize: MainAxisSize.min,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [button, const SizedBox(height: 6), Problem(_error)],
    );
  }
}

class Spinner extends StatelessWidget {
  const Spinner({super.key, required this.color, this.size = 20});
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) => SizedBox.square(
    dimension: size,
    child: CircularProgressIndicator(color: color, strokeWidth: size / 8, semanticsLabel: 'Un momento'),
  );
}

/// Un error en rojo, que se anuncia.
class Problem extends StatelessWidget {
  const Problem(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) =>
      Semantics(liveRegion: true, child: T(text, size: 15, color: Palette.of(context).bad.fg));
}

class Field extends StatefulWidget {
  const Field(
    this.label, {
    super.key,
    required this.value,
    required this.onChanged,
    this.hint,
    this.keyboard,
    this.fill,
    this.capitals = TextCapitalization.none,
    this.secret = false,
    this.big = false,
    this.bare = false,
    this.invalid = false,
    this.focus = false,
    this.prefix,
    this.max,
    this.plain = false,
    this.done,
  });
  final String label, value;
  final ValueChanged<String> onChanged;
  final String? hint, prefix;
  final TextInputType? keyboard;
  final List<String>? fill;
  final TextCapitalization capitals;
  final bool secret, big;

  /// Sin la etiqueta a la vista (la pregunta ya va encima); se sigue anunciando.
  final bool bare;

  /// Lo escrito no alcanza: el borde en rojo, sin repetir el motivo (lo dice el pie).
  final bool invalid;
  final bool focus;
  final int? max;

  /// Sin correcciones ni sugerencias: un código o un correo.
  final bool plain;
  final VoidCallback? done;
  @override
  State<Field> createState() => _FieldState();
}

class _FieldState extends State<Field> {
  late final _text = TextEditingController(text: widget.value);
  final _node = FocusNode();

  @override
  void initState() {
    super.initState();
    _node.addListener(() => setState(() {}));
  }

  @override
  void didUpdateWidget(Field old) {
    super.didUpdateWidget(old);
    if (widget.value != _text.text) _text.text = widget.value;
  }

  @override
  void dispose() {
    _text.dispose();
    _node.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), w = widget;
    final double size = w.big ? 26 : 17;
    final style = letter(size: size, weight: w.big ? 600 : 400, color: p.text);
    final box = Container(
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(horizontal: 14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: w.invalid ? p.bad.fg : (_node.hasFocus ? p.text : p.edge),
          width: _node.hasFocus || w.invalid ? 2 : 1,
        ),
      ),
      child: Row(
        children: [
          if (w.prefix case final prefix?) ...[
            ExcludeSemantics(
              child: T(prefix, size: size, weight: w.big ? 600 : 400, grow: 1.2),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: Semantics(
              label: w.label,
              child: TextField(
                controller: _text,
                focusNode: _node,
                autofocus: w.focus,
                onChanged: w.onChanged,
                onSubmitted: (_) => w.done?.call(),
                style: style,
                cursorColor: p.link,
                obscureText: w.secret,
                autocorrect: !(w.plain || w.secret),
                enableSuggestions: !(w.plain || w.secret),
                textCapitalization: w.capitals,
                keyboardType: w.keyboard,
                textInputAction: w.done == null ? TextInputAction.next : TextInputAction.done,
                autofillHints: w.fill,
                maxLength: w.max,
                scrollPadding: const EdgeInsets.fromLTRB(20, 20, 20, 72),
                decoration: InputDecoration(
                  isDense: true,
                  border: InputBorder.none,
                  contentPadding: const EdgeInsets.symmetric(vertical: 14),
                  counterText: '',
                  hintText: w.hint,
                  hintStyle: style.copyWith(color: p.muted),
                ),
              ),
            ),
          ),
        ],
      ),
    );
    if (w.bare) return box;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        GestureDetector(
          onTap: _node.requestFocus,
          child: ExcludeSemantics(child: T(w.label, size: 15, weight: 500)),
        ),
        const SizedBox(height: 6),
        box,
      ],
    );
  }
}

/// El título de una sección: «Después · 2».
class Heading extends StatelessWidget {
  const Heading(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => T(text, weight: 500, spacing: -.2, header: true);
}

enum Tone { plain, warn, warnBox, bad, ok, ink }

/// Un aviso con su ícono; [Tone.plain] y [Tone.warn] van sin caja.
class Note extends StatelessWidget {
  const Note(
    this.text, {
    super.key,
    this.tone = Tone.plain,
    this.icon,
    this.alert = false,
    this.children,
    this.spans,
  });
  final String text;
  final Tone tone;
  final Glyph? icon;
  final bool alert;
  final List<InlineSpan>? spans;

  /// Lo que va debajo del texto.
  final List<Widget>? children;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    final (fg, bg) = switch (tone) {
      Tone.plain => (p.muted, null),
      Tone.warn => (p.amber.fg, null),
      Tone.warnBox => (p.amber.fg, p.amber.bg),
      Tone.bad => (p.bad.fg, p.bad.bg),
      Tone.ok => (p.ok.fg, p.ok.bg),
      Tone.ink => (white, p.toast),
    };
    final glyph = icon ?? (tone == Tone.ok ? Glyph.ok : (tone == Tone.bad ? Glyph.x : Glyph.info));
    return Semantics(
      liveRegion: alert,
      container: true,
      child: Container(
        padding: bg == null ? null : const EdgeInsets.symmetric(horizontal: 15, vertical: 13),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(16)),
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Icon24(glyph, color: fg),
            const SizedBox(width: 9),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 8,
                children: [
                  if (text.isNotEmpty || spans != null) T(text, size: 15, color: fg, spans: spans),
                  ...?children,
                ],
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Lo que falta (o lo que está listo) justo encima del botón que confirma.
class Missing extends StatelessWidget {
  const Missing(this.text, {super.key, this.ready = false});
  final String text;
  final bool ready;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), color = ready ? p.ok.fg : p.muted;
    return Semantics(
      liveRegion: true,
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon24(ready ? Glyph.ok : Glyph.info, color: color, size: 18),
          const SizedBox(width: 7),
          Expanded(child: T(text, size: 15, color: color, grow: 1.5)),
        ],
      ),
    );
  }
}

/// Una etiqueta corta: «Eres de su equipo», «Al día».
class Tag extends StatelessWidget {
  const Tag(this.text, {super.key, this.tint, this.icon});
  final String text;
  final Tint? tint;
  final Glyph? icon;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), look = tint ?? (fg: p.text, bg: p.soft);
    return Container(
      constraints: const BoxConstraints(minHeight: 28),
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(color: look.bg, borderRadius: BorderRadius.circular(8)),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 5,
        children: [
          if (icon case final icon?) Icon24(icon, color: look.fg, size: 16),
          Flexible(child: T(text, size: 15, weight: 500, color: look.fg)),
        ],
      ),
    );
  }
}

/// El círculo de una tienda, con su color y sus iniciales: como la foto de un chat.
class StoreFace extends StatelessWidget {
  const StoreFace(this.name, this.color, {super.key, this.size = 46});
  final String name;
  final String? color;
  final double size;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: storeColor(color), shape: BoxShape.circle),
      child: T(
        initials(name),
        size: (size * .37).roundToDouble(),
        weight: size == 46 ? 500 : 800,
        color: white,
        grow: 1,
      ),
    ),
  );
}

class StoreTag extends StatelessWidget {
  const StoreTag(this.name, this.color, {super.key, this.size = 15, this.face = 24});
  final String name;
  final String? color;
  final double size, face;
  @override
  Widget build(BuildContext context) => Row(
    mainAxisSize: MainAxisSize.min,
    children: [
      StoreFace(name, color, size: face),
      SizedBox(width: face > 30 ? 12 : 7),
      Flexible(child: T(name, size: size, weight: 500, lines: 2, grow: 1.3)),
    ],
  );
}

/// La cifra que se cobra: lo más grande de la pantalla.
class Amount extends StatelessWidget {
  const Amount(this.text, {super.key});
  final String text;
  @override
  Widget build(BuildContext context) => T(text, size: 46, weight: 600, height: 49, spacing: -1.38, grow: 1.2);
}

/// El círculo de una opción, con su ✓ si está elegida.
class Tick extends StatelessWidget {
  const Tick(this.on, {super.key, this.border = 2});
  final bool on;
  final double border;
  @override
  Widget build(BuildContext context) => AnimatedContainer(
    duration: Duration(milliseconds: stillOf(context) ? 0 : 180),
    width: 28,
    height: 28,
    alignment: Alignment.center,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      color: on ? green : const Color(0x000f8546),
      border: on ? null : Border.all(color: Palette.of(context).edge, width: border),
    ),
    child: on ? const Icon24(Glyph.ok, color: white, size: 18) : null,
  );
}

typedef Option = ({String value, String label, String? small});

/// Una de pocas opciones, a un dedo: una fila con su círculo.
class Choices extends StatelessWidget {
  const Choices(this.label, {super.key, required this.value, required this.options, required this.onChanged});
  final String label;
  final String? value;
  final List<({String value, String label})> options;
  final ValueChanged<String> onChanged;
  @override
  Widget build(BuildContext context) => Semantics(
    container: true,
    explicitChildNodes: true,
    label: label,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (final (at, one) in options.indexed)
          Press(
            label: one.label,
            role: PressRole.radio,
            on: one.value == value,
            onTap: () => onChanged(one.value),
            child: Container(
              constraints: const BoxConstraints(minHeight: 58),
              padding: const EdgeInsets.symmetric(vertical: 8),
              decoration: BoxDecoration(
                border: at == 0 ? null : Border(top: BorderSide(color: Palette.of(context).line)),
              ),
              child: Row(
                spacing: 12,
                children: [
                  Expanded(child: T(one.label, weight: one.value == value ? 500 : 400)),
                  Tick(one.value == value),
                ],
              ),
            ),
          ),
      ],
    ),
  );
}

/// Botones de igual ancho para elegir uno: formas de pago, montos, cómo está.
class Segments extends StatelessWidget {
  const Segments(
    this.label, {
    super.key,
    required this.value,
    required this.options,
    required this.onChanged,
    this.height = 48,
  });
  final String label;
  final String? value;
  final List<Option> options;
  final ValueChanged<String> onChanged;
  final double height;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    Widget cell(Option one) {
      final on = one.value == value, color = on ? p.chosenText : p.text;
      return Press(
        label: [?one.small, one.label].join(' '),
        role: PressRole.radio,
        on: on,
        onTap: () => onChanged(one.value),
        child: AnimatedContainer(
          duration: Duration(milliseconds: stillOf(context) ? 0 : 180),
          constraints: BoxConstraints(minHeight: height),
          padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 4),
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: on ? p.chosen : p.soft,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: on ? p.chosenLine : p.chosenLine.withValues(alpha: 0), width: 1.5),
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            spacing: 2,
            children: [
              if (one.small case final small?)
                T(small, size: 13, height: 15, color: on ? color : p.muted, grow: 1.3),
              // Un monto o una sola palabra no se parten: con letra grande se encogen.
              if (one.label.contains(' '))
                T(
                  one.label,
                  size: 15,
                  weight: 500,
                  color: color,
                  align: TextAlign.center,
                  lines: 2,
                  grow: 1.3,
                )
              else
                FittedBox(
                  fit: BoxFit.scaleDown,
                  child: T(one.label, size: 15, weight: 500, color: color, grow: 1.3),
                ),
            ],
          ),
        ),
      );
    }

    // Hasta cuatro en una fila; con más (una tienda con muchas billeteras), de a tres.
    final per = options.length <= 4 ? options.length : 3;
    return Semantics(
      container: true,
      explicitChildNodes: true,
      label: label,
      child: Column(
        spacing: 8,
        children: [
          for (var i = 0; i < options.length; i += per)
            IntrinsicHeight(
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 8,
                children: [
                  for (final one in options.skip(i).take(per)) Expanded(child: cell(one)),
                  for (var gap = options.length; gap < i + per; gap++) const Spacer(),
                ],
              ),
            ),
        ],
      ),
    );
  }
}

/// Abre una hoja (pausa, versión nueva, «Te agregó…»). [children] recibe cómo cerrarla.
Future<R?> showSheet<R>(
  BuildContext context, {
  required String title,
  String? text,
  Widget? top,
  required List<Widget> Function(BuildContext context, void Function([R?]) close) children,
}) => Navigator.of(context, rootNavigator: true).push(
  SheetRoute<R>((context) {
    final p = Palette.of(context), insets = MediaQuery.paddingOf(context);
    return ConstrainedBox(
      constraints: BoxConstraints(maxHeight: MediaQuery.sizeOf(context).height * .92),
      child: Container(
        width: double.infinity,
        decoration: BoxDecoration(
          color: p.bg,
          borderRadius: const BorderRadius.vertical(top: Radius.circular(28)),
        ),
        child: SingleChildScrollView(
          padding: EdgeInsets.fromLTRB(20, 10, 20, math.max(26, insets.bottom + 10)),
          child: StatefulBuilder(
            builder: (context, _) => Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              spacing: 14,
              children: [
                Center(
                  child: Container(
                    width: 44,
                    height: 5,
                    decoration: BoxDecoration(color: p.track, borderRadius: BorderRadius.circular(3)),
                  ),
                ),
                ?top,
                T(title, size: 26, weight: 600, height: 30, spacing: -.8, header: true),
                if (text != null) T(text, color: p.muted),
                ...children(context, ([value]) => Navigator.of(context).pop(value)),
              ],
            ),
          ),
        ),
      ),
    );
  }),
);

/// La hora y la batería, claras u oscuras según lo que llevan detrás.
class BarStyle extends StatelessWidget {
  const BarStyle({super.key, this.onInk = false, required this.child});
  final bool onInk;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final light = onInk || Palette.of(context).dark;
    return AnnotatedRegion(
      value: (light ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark).copyWith(
        statusBarColor: const Color(0x00000000),
        systemNavigationBarColor: const Color(0x00000000),
        systemNavigationBarContrastEnforced: false,
        systemNavigationBarIconBrightness: Palette.of(context).dark ? Brightness.light : Brightness.dark,
      ),
      child: child,
    );
  }
}

/// Una pantalla que se desliza si no cabe y, si sobra, manda sus botones al fondo ([Spacer]).
class FullPage extends StatelessWidget {
  const FullPage({
    super.key,
    required this.children,
    this.side = 20,
    this.top = 0,
    this.center = false,
    this.gap = 14,
  });
  final List<Widget> children;
  final double side, top, gap;
  final bool center;
  @override
  Widget build(BuildContext context) {
    final insets = MediaQuery.paddingOf(context);
    return BarStyle(
      child: ColoredBox(
        color: Palette.of(context).bg,
        child: CustomScrollView(
          slivers: [
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: EdgeInsets.fromLTRB(side, insets.top + top, side, insets.bottom + 16),
                child: Column(
                  mainAxisAlignment: center ? MainAxisAlignment.center : MainAxisAlignment.start,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: gap,
                  children: children,
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}
