import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:reparto/client.dart';
import 'package:reparto/mail_link.dart';
import 'package:reparto/models.dart';
import 'package:reparto/phone.dart';
import 'package:reparto/vault.dart';

import '../fakes.dart';

/// La cuenta: el correo que abre la app (ADR 0252), quién recibe qué, y lo que se guarda cifrado.
const site = 'https://gestoria24.com', page = '$site/courier/email';
String part(Object data) => base64Url.encode(utf8.encode(jsonEncode(data))).replaceAll('=', '');
final jwt = 'eyJhbGciOiJIUzI1NiJ9.${part({'email': 'kevin@reparto.test'})}.firma_abc-1';
final secret = '${'A' * 16}${'b1' * 8}';

void main() {
  group('el enlace del correo', () {
    test('lee el token tras # y también tras ? (el de «Abrir la app»)', () {
      expect(readMailLink('$page#verify=$jwt', site), (kind: MailKind.verify, token: jwt));
      expect(readMailLink('$page?password=$secret', site), (kind: MailKind.password, token: secret));
    });

    test('solo del sitio esperado, por https y en su página, con un token entero', () {
      for (final url in [
        'https://otro.test/courier/email#verify=$jwt',
        'http://gestoria24.com/courier/email#verify=$jwt',
        'https://gestoria24.com:444/courier/email#verify=$jwt',
        'https://x@gestoria24.com/courier/email#verify=$jwt',
        '$site/otra#verify=$jwt',
        '$page#verify=solo-una-parte',
        '$page#password=corto',
        '$page#verify=$jwt&password=$secret',
        page,
      ]) {
        expect(readMailLink(url, site), isNull, reason: url);
      }
      // La de prueba sin sitio de ensayo no abre ninguno.
      expect(readMailLink('$page#verify=$jwt', null), isNull);
    });

    test('confirmar: entra, ya estaba, venció, está bloqueada o no se pudo juzgar', () {
      expect(
        verifyOutcome(200, {
          'user': {'id': 'k'},
        }),
        MailOutcome.signedIn,
      );
      expect(verifyOutcome(200, {'user': null}), MailOutcome.already);
      expect(verifyOutcome(401, {'code': 'TOKEN_EXPIRED'}), MailOutcome.expired);
      expect(verifyOutcome(403, {'code': 'ACCOUNT_BLOCKED'}), MailOutcome.blocked);
      expect([verifyOutcome(429, {}), verifyOutcome(503, null)], everyElement(MailOutcome.unavailable));
    });

    test('contraseña: la página a la que lleva dice qué pasó', () {
      MailOutcome at(String url, [int status = 200]) => accessOutcome(Uri.parse(url), status);
      expect(at('https://app.test/'), MailOutcome.signedIn);
      expect(at('https://app.test/two-factor?enlace=1'), MailOutcome.factor);
      expect(at('https://app.test/login?bloqueada=1'), MailOutcome.blocked);
      expect(at('https://app.test/forgot-password?vencido=1'), MailOutcome.expired);
      expect(at('https://cuenta.test/api/auth/access-link/verify?token=x', 503), MailOutcome.unavailable);
      expect(at('https://cuenta.test/api/auth/access-link/verify?token=x', 429), MailOutcome.unavailable);
    });

    test('nunca una cuenta ajena sin preguntar', () {
      const mail = 'kevin@reparto.test';
      bool confirm(AskedMail? asked) => mustConfirm(asked, MailKind.verify, mail);
      expect(confirm(null), isTrue);
      expect(confirm((email: 'Kevin@Reparto.test', kind: MailKind.verify)), isFalse);
      expect(confirm((email: mail, kind: MailKind.password)), isTrue);
      expect(confirm((email: 'otra@x.test', kind: MailKind.verify)), isTrue);
      expect(decodeAsked(encodeAsked((email: mail, kind: MailKind.verify))), (
        email: mail,
        kind: MailKind.verify,
      ));
      expect(sameAccount((kind: MailKind.verify, token: jwt), mail), isTrue);
      expect(sameAccount((kind: MailKind.verify, token: jwt), 'otra@x.test'), isFalse);
      expect(sameAccount((kind: MailKind.password, token: secret), mail), isFalse);
    });
  });

  group('la cuenta', () {
    final calls = <Call>[];
    final replies = <Reply>[];
    setUp(() {
      phone = FakePhone();
      clearIdentity();
      calls.clear();
      replies.clear();
      transport = (call) async {
        calls.add(call);
        return replies.removeAt(0);
      };
    });

    test('canjea el enlace solo en la cuenta configurada', () async {
      final user = {
        'user': {'id': 'k', 'email': 'k@x.test'},
      };
      replies.addAll([replyOf(user), replyOf(user)]);
      expect(await redeemMailLink((kind: MailKind.verify, token: 'a.b.c')), MailOutcome.signedIn);
      expect('${calls.first.url}', 'https://account.gestoria24.com/api/auth/verify-email?token=a.b.c');
    });

    test('elegir contraseña, solo con la sesión de recuperación marcada por la cuenta', () async {
      for (final pending in [false, true]) {
        replies.addAll([
          replyOf(null, url: 'https://app.test/'),
          replyOf({
            'user': {'id': 'k'},
          }),
          replyOf({'pending': pending}),
        ]);
        expect(
          await redeemMailLink((kind: MailKind.password, token: secret)),
          pending ? MailOutcome.signedIn : MailOutcome.expired,
        );
      }
    });

    test('pide el correo que abre la app con su encabezado', () async {
      replies.add(replyOf({'status': true}));
      await askAccount('/access-link/request', {'email': 'k@x.test'}, true);
      expect(calls.single.headers['x-courier-app'], '1');
    });

    test('a gestorIA solo viaja el token firmado; la cookie se queda en la cuenta', () async {
      replies.addAll([
        replyOf({'token': 'autorizado'}),
        replyOf({'stores': <Object>[]}),
      ]);
      await sendRequest('/api/courier/me');
      final [auth, asked] = calls;
      expect(('${auth.url}', auth.cookies), ('https://account.gestoria24.com/api/auth/token', true));
      expect(('${asked.url}', asked.cookies), ('https://api.gestoria24.com/api/courier/me', false));
      expect(asked.headers['Authorization'], 'Bearer autorizado');
    });

    test('un 401 pide otro permiso una vez; el motivo del servidor se dice', () async {
      replies.addAll([
        replyOf({'token': 'viejo'}),
        replyOf({}, status: 401),
        replyOf({'token': 'nuevo'}),
        replyOf({
          'error': {'code': 'X', 'message': 'Ese pedido ya no está.'},
        }, status: 404),
      ]);
      await expectLater(
        sendRequest('/api/courier/me'),
        throwsA(
          isA<HttpError>().having((e) => (e.status, e.message), 'motivo', (404, 'Ese pedido ya no está.')),
        ),
      );
      expect(calls.last.headers['Authorization'], 'Bearer nuevo');
    });

    test('hasta comprobar la cuenta no se pide ningún permiso, y si es otra no sale lo pedido', () async {
      final answer = Completer<void>();
      requireCheck(() => answer.future);
      addTearDown(() => requireCheck(null));
      final asked = sendRequest('/api/courier/me');
      await pumpEventQueue();
      expect(calls, isEmpty);
      clearIdentity();
      answer.complete();
      await expectLater(asked, throwsA(isA<HttpError>().having((e) => e.status, 'status', 401)));
      expect(calls, isEmpty);
    });
  });

  group('lo que se guarda para abrir al instante (ADR 0253)', () {
    final me = Me({
      'person': {'name': 'Kevin', 'email': 'k@x.test'},
      'profile': null,
      'stores': <Object>[],
    });
    final days = [
      day([
        orderJson('1', {'customerName': 'María Fernanda'}),
      ]),
    ];
    final noon = DateTime(2026, 11, 30, 12);
    late FakePhone fake;
    setUp(() async {
      phone = fake = FakePhone();
      await wipeVault();
    });
    List<String> files() => [for (final f in Directory(fake.filesDir).listSync()) f.uri.pathSegments.last];

    test('lo abre solo su cuenta', () async {
      await rememberIdentity('kevin', me);
      await rememberDays('kevin', days, noon);
      final found = await remembered('kevin', noon);
      expect(
        (found?.me.name, found?.saved?.days.single.orders.single.customerName),
        ('Kevin', 'María Fernanda'),
      );
      expect(await remembered('otra', noon), isNull);
    });

    test('un archivo cambiado no abre', () async {
      await rememberIdentity('kevin', me);
      final file = File('${fake.filesDir}/reparto-identity.bin'), bytes = file.readAsBytesSync();
      file.writeAsBytesSync([...bytes]..last ^= 1);
      expect(await remembered('kevin', noon), isNull);
    });

    test('la lista de otro día no sirve y se borra', () async {
      await rememberIdentity('kevin', me);
      await rememberDays('kevin', days, noon);
      final found = await remembered('kevin', noon.add(const Duration(days: 1)));
      expect((found?.id, found?.saved), ('kevin', null));
      expect(files(), ['reparto-identity.bin']);
      expect(stillToday(noon.add(const Duration(minutes: 1)), noon), isFalse);
    });

    test('al cerrar sesión no queda nada y lo que llegue tarde no se escribe', () async {
      await rememberIdentity('kevin', me);
      await rememberMoney('kevin', const [], noon);
      await wipeVault();
      await rememberDays('kevin', days, noon);
      await rememberMoney('kevin', const [], noon);
      expect((files().length, fake.saved.length), (0, 0));
    });
  });
}
