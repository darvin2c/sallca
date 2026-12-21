import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/client.dart';

/// «Reintentar» pide otra vez la lista, pero no corta la foto que la cola está subiendo.
void main() {
  test('reintentar corta la consulta y deja la subida de la cola', () async {
    // Un servidor que acepta y nunca responde.
    final server = await ServerSocket.bind('127.0.0.1', 0), arrived = <Socket>[];
    server.listen(arrived.add);
    addTearDown(server.close);
    final url = Uri.parse('https://127.0.0.1:${server.port}/');
    final ended = <String>[];
    Future<void> ask(String name, Call call) async {
      await expectLater(transport(call), throwsA(isA<HttpError>()));
      ended.add(name);
    }

    final both = [ask('lista', Call(url)), ask('foto', Call(url, limit: const Duration(milliseconds: 600)))];
    while (arrived.length < 2) {
      await Future<void>.delayed(const Duration(milliseconds: 5));
    }
    cancelPending();
    await Future<void>.delayed(const Duration(milliseconds: 50));
    expect(ended, ['lista']);
    await Future.wait(both);
    expect(ended, ['lista', 'foto']);
  });
}
