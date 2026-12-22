import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/mail_link.dart';

import 'shop.dart';

/// Cada pantalla del lienzo, recorrida con la app entera: se llega, dice lo suyo y nada se desborda.
/// `SHOTS=<carpeta> flutter test test/ui` además las guarda.
void main() {
  final charge = RegExp('^Cobrar');
  void says(Pattern text) => expect(find.textContaining(text, findRichText: true), findsWidgets);

  ride('entrar', 'entrar', (r) async => says('Entra a '));
  ride('hoy', '', (r) async {
    await r.until(charge);
    await r.until('Pausar');
  });
  ride('hoy-abajo', '', (r) async {
    await r.until('Pausar');
    await r.tester.drag(find.byType(Scrollable).first, const Offset(0, -900));
    await r.settle();
  });
  ride('salir', '', (r) async {
    await r.tap('Revisar y salir');
    says('Revisa que llevas');
    await r.tap(RegExp('^0042'));
  });
  ride('cobrar', '', (r) async {
    await r.tap(charge);
    says('Recibí S/');
  });
  ride('plata', '', (r) async {
    await r.tap('Mi plata');
    says('Entrega a Calzados Rosa');
  });
  ride('plata-sin-senal', '', (r) async {
    await r.tap('Mi plata');
    says('Entrega a Calzados Rosa');
    await r.tap('Hoy');
    r.shop.down = true;
    await r.tap('Mi plata');
    // Lo último que dijo el servidor sigue a la vista, con su hora.
    says('Entrega a Calzados Rosa');
    says('estas cifras son de la');
  });
  ride('atras', '', (r) async {
    await r.tap('Yo');
    says('Editar mi perfil');
    await r.tester.binding.handlePopRoute();
    await r.settle();
    // Vuelve a Hoy, sin salir de la app.
    await r.until(charge);
  });
  ride('yo', '', (r) async {
    await r.tap('Yo');
    says('Editar mi perfil');
  });
  ride('pagado', '', (r) async {
    await r.tap(RegExp('Carla M'));
    await r.tap('Entregar');
    says('No cobras nada');
  });
  ride('yape', '', (r) async {
    await r.tap(charge);
    await r.tap('Yape');
    says('yapea');
    says('900 000 001');
    says('A nombre de Rosa Paredes');
  });
  ride('tarjeta', '', (r) async {
    await r.tap(charge);
    await r.tap(RegExp('^Tarjeta'));
    says('Pasa la tarjeta');
  });
  ride('espera', 'espera', (r) async {
    await r.tap('Ver si ya confirmó');
    says('Esperando a');
  });
  ride('varios', 'varios', (r) async {
    await r.tap(charge);
    says('Entregas');
  });
  ride('no-entrego', '', (r) async {
    await r.tap(charge);
    await r.tap('No se entregó');
    await r.tap(RegExp('^No estaba'));
    says('sale mañana');
  });
  ride('listo', '', (r) async {
    await r.tap(charge);
    await r.tap(RegExp('^Recibí'));
    await r.settle(6);
    await r.shot('celebra');
    says('Listo: entregaste');
    // Lo marcado espera a «Deshacer» antes de salir; cuándo sale lo prueba `queue_test.dart`.
    await r.until('Deshacer');
    expect(r.shop.asked.where((a) => a.contains('0163')), isEmpty);
  });
  ride('deshacer', '', (r) async {
    await r.tap(charge);
    await r.tap('No se entregó');
    await r.tap(RegExp('^No estaba'));
    await r.tap(RegExp('^Confirmar'));
    await r.settle(6);
    says('Calle Los Cedros 45');
    await r.tap('Deshacer');
    // Vuelve a «Ahora», no a «Después»: si no, saldría hacia otra casa.
    await r.until(charge);
    await r.until(RegExp('^Llamar a Rocío'));
  });
  ride('pausar', '', (r) async {
    await r.tap('Pausar');
    says('¿Pausar tu ubicación?');
  });
  ride('pausa', 'pausa', (r) => r.until('Reanudar'));
  ride('solo-salir', 'salir', (r) => r.until('Revisar y salir'));
  ride('vacio', 'vacio', (r) async => says('Hoy no tienes entregas'));
  ride('senal', 'senal', (r) async => says('No hay conexión'));
  ride('agencia', 'agencia', (r) => r.until('Dejar en Shalom'));
  ride('agencia-dejar', 'agencia', (r) async {
    await r.tap(find.bySemanticsLabel('Dejar en Shalom').last);
    says('Lo dejé en Shalom');
  });
  ride('recoger', 'recoger', (r) => r.until('Recoger el cambio'));
  ride('recoger-cambio', 'recoger', (r) async {
    await r.tap('Recoger el cambio');
    says('Me quedó grande');
  });
  ride('no-recogio', 'recoger', (r) async {
    await r.tap('Recoger el cambio');
    await r.tap('No se pudo recoger');
    await r.tap('No quiso hacer el cambio');
    says('Lo que le llevabas vuelve contigo');
  });
  ride('registro', 'entrar', (r) async {
    await r.tap('Registrarme como repartidor');
    final read = await r.until('Leer términos');
    expect(r.tester.getSize(read.first).height, greaterThanOrEqualTo(48));
    await r.tap('Leer privacidad');
    expect(r.phone_.opened, ['https://gestoria24.com/privacidad']);
  });
  ride('qr', '', (r) async {
    await r.tap('Yo');
    await r.tap('Mostrar mi QR');
    says('Vence en');
  });
  ride('perfil', '', (r) async {
    await r.tap('Yo');
    await r.tap(RegExp('^Editar mi perfil'));
    says('Con qué repartes');
  });
  ride('cuenta-ajena', '', saved: {'courier.mail-confirm': 'verify'}, (r) async {
    await r.until(RegExp('^¿Es tu'));
    // Otro enlace no la da por buena ni se canjea: la pregunta sigue.
    r.link.value = (kind: MailKind.verify, token: 'a.b.c');
    await r.settle();
    says('Sí, es mi cuenta');
    expect(r.shop.asked.where((a) => a.contains('verify-email')), isEmpty);
    expect(r.phone_.saved['courier.mail-confirm'], 'verify');
  });
}
