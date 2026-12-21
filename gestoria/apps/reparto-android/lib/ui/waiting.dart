import 'dart:async';

import 'package:flutter/widgets.dart';

import 'controls.dart';
import 'pictures.dart';
import 'theme.dart';

/// Desde aquí se dice que está tardando; y cada cuánto vuelve a probar sola la pantalla sin conexión.
const _slow = Duration(seconds: 8), _retry = Duration(seconds: 8);

/// Mientras llega lo del servidor y no hay nada guardado que mostrar.
class Waiting extends StatefulWidget {
  const Waiting({super.key, required this.onRetry});
  final VoidCallback onRetry;
  @override
  State<Waiting> createState() => _WaitingState();
}

class _WaitingState extends State<Waiting> {
  bool _late = false;
  Timer? _timer;

  void _start() {
    _timer?.cancel();
    _timer = Timer(_slow, () => setState(() => _late = true));
  }

  @override
  void initState() {
    super.initState();
    _start();
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: 14,
    children: [
      const AspectRatio(aspectRatio: 4 / 3, child: SofiFace(Sofi.scooter)),
      Semantics(
        liveRegion: true,
        child: Column(
          spacing: 6,
          children: [
            const T('Trayendo tus entregas…', size: 22, weight: 500, align: TextAlign.center),
            if (_late)
              T(
                'Está tardando. Revisa tu señal.',
                color: Palette.of(context).amber.fg,
                align: TextAlign.center,
              ),
          ],
        ),
      ),
      if (_late)
        Button(
          'Volver a intentar',
          onTap: () {
            setState(() => _late = false);
            _start();
            widget.onRetry();
          },
        ),
    ],
  );
}

/// No se pudo traer nada: Sofi lo dice, hay un botón y además se vuelve a probar sola ([onAuto] no
/// corta lo que ya está en camino).
class NoSignal extends StatefulWidget {
  const NoSignal({
    super.key,
    required this.title,
    required this.text,
    required this.onRetry,
    required this.onAuto,
  });
  final String title, text;
  final FutureOr<void> Function() onRetry, onAuto;
  @override
  State<NoSignal> createState() => _NoSignalState();
}

class _NoSignalState extends State<NoSignal> {
  late final _every = Timer.periodic(_retry, (_) => widget.onAuto());

  @override
  void initState() {
    super.initState();
    _every;
  }

  @override
  void dispose() {
    _every.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => Column(
    mainAxisSize: MainAxisSize.min,
    crossAxisAlignment: CrossAxisAlignment.stretch,
    spacing: 14,
    children: [
      const Center(child: SofiFace(Sofi.sad, width: 150, height: 150)),
      Semantics(
        liveRegion: true,
        child: Column(
          spacing: 6,
          children: [
            T(widget.title, size: 24, weight: 600, align: TextAlign.center, header: true),
            T(widget.text, color: Palette.of(context).muted, align: TextAlign.center),
          ],
        ),
      ),
      Button('Volver a intentar', onTap: widget.onRetry),
    ],
  );
}
