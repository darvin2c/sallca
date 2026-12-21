import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../ask.dart';
import 'brand.dart';
import 'controls.dart';
import 'icons.dart';
import 'motion.dart';
import 'pictures.dart';
import 'theme.dart';

/// Las explicaciones de los permisos, cuando se entienden: la de la ubicación es una pantalla entera
/// con Sofi antes de que Android pregunte; las demás, una hoja con dos caminos. Nada frena el trabajo:
/// «Ahora no» siempre sigue, y «Atrás» es «Ahora no».
class AskHost extends StatefulWidget {
  const AskHost({super.key, required this.child});
  final Widget child;
  @override
  State<AskHost> createState() => _AskHostState();
}

class _AskHostState extends State<AskHost> {
  bool _showing = false;

  @override
  void initState() {
    super.initState();
    asks.addListener(_follow);
    WidgetsBinding.instance.addPostFrameCallback((_) => _follow());
  }

  @override
  void dispose() {
    asks.removeListener(_follow);
    // Al salir de la cuenta, ninguna explicación queda esperando.
    asks.dismissAll();
    super.dispose();
  }

  Future<void> _follow() async {
    final ask = asks.current;
    if (_showing || ask == null || !mounted) return;
    _showing = true;
    final yes = ask.kind == AskKind.location
        ? await Navigator.of(context).push(Push<bool>((_) => _Location(ask.detail)))
        : await _sheet(ask);
    _showing = false;
    if (!mounted) return;
    // Responder avisa a quien escucha: si hay otra esperando, se muestra enseguida.
    asks.answer(yes ?? false);
  }

  Future<bool?> _sheet(Ask ask) {
    const open = 'Abrir ajustes', later = 'Ahora no';
    final (title, text, yes, no) = switch (ask.kind) {
      AskKind.background => (
        'Para seguir con el celular en el bolsillo',
        'En Ajustes puedes permitir la ubicación todo el tiempo durante tu reparto.',
        'Ir a Ajustes',
        later,
      ),
      AskKind.battery => (
        'Batería durante el reparto',
        'Para que Android siga compartiendo con la pantalla apagada, puedes ajustar el ahorro de batería de Reparto.',
        open,
        later,
      ),
      AskKind.interrupted => (
        'Ubicación en tu ${ask.detail}',
        'Si se cortó con la pantalla apagada, abre los ajustes de Reparto y revisa Batería. Según el modelo puede aparecer «Sin restricciones» o «Inicio automático».',
        open,
        'Cerrar',
      ),
      _ => (
        'Ubicación apagada',
        'Puedes activarla en los ajustes de Reparto. Tus entregas siguen disponibles.',
        open,
        later,
      ),
    };
    return showSheet<bool>(
      context,
      title: title,
      text: text,
      children: (_, close) => [
        Button(yes, onTap: () => close(true)),
        Button(no, kind: Kind.link, onTap: () => close(false)),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => widget.child;
}

/// Antes de que Android pregunte por la ubicación: quién la ve y cuándo.
class _Location extends StatelessWidget {
  const _Location(this.whoCan);

  /// «Calzados Rosa puede» (`day.dart`).
  final String whoCan;
  @override
  Widget build(BuildContext context) {
    final muted = Palette.of(context).muted;
    void answer(bool yes) => Navigator.of(context).pop(yes);
    return FullPage(
      side: 22,
      top: 18,
      children: [
        const Align(alignment: Alignment.centerLeft, child: SofiFace(Sofi.attentive, width: 68, height: 68)),
        const BrandTitle('Tu ubicación, solo ', 'durante el reparto'),
        T(
          'Mientras llevas sus pedidos, ${whoCan.isEmpty ? 'la tienda puede' : whoCan} ver tu ubicación. Así no te llama para preguntar por dónde vas.',
          color: muted,
        ),
        const Note('Solo desde «Salí» hasta tu última entrega.', icon: Glyph.ok),
        const Note('Siempre ves arriba que estás compartiendo, y con qué tienda.', icon: Glyph.ok),
        const Note('Puedes pausarla cuando quieras.', icon: Glyph.ok),
        const Spacer(),
        Button('Continuar', onTap: () => answer(true)),
        Button('Ahora no', kind: Kind.link, onTap: () => answer(false)),
        T(
          'Con «Ahora no» sales igual: tus entregas siguen disponibles.',
          size: 15,
          color: muted,
          align: TextAlign.center,
        ),
      ],
    );
  }
}
