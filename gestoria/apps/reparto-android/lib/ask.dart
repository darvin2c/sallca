import 'dart:async';

import 'package:flutter/foundation.dart';

/// Las explicaciones de los permisos (tablero 05) son hojas de la app, no avisos del sistema: la
/// lógica pide una con [Asks.ask] y espera la respuesta; `ui/asks.dart` la dibuja. De a una: la
/// siguiente espera a que se responda la anterior.
enum AskKind {
  /// Antes de que Android pregunte por la ubicación: quién la ve y cuándo.
  location,

  /// La ubicación «todo el tiempo», una vez, después de permitirla.
  background,

  /// El ahorro de batería de Android, una vez.
  battery,

  /// La ubicación quedó negada para siempre: solo se activa en los ajustes.
  settings,

  /// El celular cortó la ubicación con la pantalla apagada.
  interrupted,
}

/// [detail]: las tiendas que la ven, o la marca del celular.
typedef Ask = ({AskKind kind, String detail});

class Asks extends ChangeNotifier {
  final _line = <(Ask, Completer<bool>)>[];

  Ask? get current => _line.firstOrNull?.$1;

  /// Muestra la explicación y dice si la persona siguió («Continuar», «Abrir ajustes»…).
  Future<bool> ask(AskKind kind, [String detail = '']) {
    final answer = Completer<bool>();
    _line.add(((kind: kind, detail: detail), answer));
    notifyListeners();
    return answer.future;
  }

  void answer(bool yes) {
    if (_line.isEmpty) return;
    _line.removeAt(0).$2.complete(yes);
    notifyListeners();
  }

  /// Al salir de la cuenta, lo que esperaba responde «Ahora no».
  void dismissAll() {
    while (_line.isNotEmpty) {
      _line.removeAt(0).$2.complete(false);
    }
    notifyListeners();
  }
}

final asks = Asks();
