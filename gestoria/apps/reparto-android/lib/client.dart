import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'config.dart';
import 'mail_link.dart';
import 'phone.dart';

class HttpError implements Exception {
  HttpError(this.status, this.message, [this.code]);

  /// 0: no llegó respuesta.
  final int status;
  final String message;
  final String? code;
  @override
  String toString() => message;
}

/// Lo que se le dice a la persona de un error.
String messageOf(Object error) => error is HttpError ? error.message : 'No pudimos completar la operación.';

const noSignal = 'No hay conexión. Vuelve a intentarlo cuando tengas señal.';
const blockedText = 'Tu cuenta está bloqueada. Escribe a soporte@gestoria24.com.';

class Reply {
  Reply(this.status, this.url, this.bytes);
  final int status;

  /// Dónde terminó, después de seguir las redirecciones.
  final Uri url;
  final List<int> bytes;
  bool get ok => status >= 200 && status < 300;
  Object? get json {
    try {
      return jsonDecode(utf8.decode(bytes));
    } catch (_) {
      return null;
    }
  }
}

/// Un formulario con una sola foto (`multipart/form-data`, RFC 7578).
typedef Upload = ({Map<String, String> fields, String field, String path, String filename});

class Call {
  Call(
    this.url, {
    this.method = 'GET',
    this.headers = const {},
    this.body,
    this.upload,
    this.cookies = false,
    this.limit,
  });
  final Uri url;
  final String method;
  final Map<String, String> headers;

  /// Texto (JSON) o los bytes de una foto.
  final Object? body;
  final Upload? upload;

  /// Lleva y guarda las cookies de la cuenta.
  final bool cookies;
  final Duration? limit;
}

/// Sin límite, una consulta sin respuesta dejaba la app esperando. Una foto con poca señal tarda más.
const waitLimit = Duration(seconds: 20), uploadLimit = Duration(seconds: 90);

final _http = HttpClient()
  ..connectionTimeout = waitLimit
  ..autoUncompress = true;
final _pending = <void Function()>{};

/// «Volver a intentar»: corta las consultas que siguen esperando para pedirlas de nuevo.
void cancelPending() {
  for (final abort in _pending.toList()) {
    abort();
  }
}

/// Solo HTTPS; la de prueba puede hablar con el servidor de esta misma máquina.
bool _allowed(Uri url) =>
    url.scheme == 'https' || (preview && url.scheme == 'http' && url.host == '127.0.0.1');

Future<Reply> _exchange(Call call, void Function(HttpClientRequest) started) async {
  var url = call.url;
  var method = call.method;
  for (var hop = 0; hop < 6; hop++) {
    if (!_allowed(url)) throw const HttpException('dirección no permitida');
    final request = await _http.openUrl(method, url);
    started(request);
    request.followRedirects = false;
    // El permiso es del servidor al que se le pidió: a otro no viaja.
    call.headers.forEach((name, value) {
      if (url.origin == call.url.origin || name != 'Authorization') request.headers.set(name, value);
    });
    if (call.cookies) {
      final saved = await phone.cookies('$url');
      if (saved != null && saved.isNotEmpty) request.headers.set('Cookie', saved);
    }
    if (hop == 0) await _writeBody(request, call);
    final response = await request.close();
    if (call.cookies) {
      final given = response.headers['set-cookie'];
      if (given != null) await phone.setCookies('$url', given);
    }
    final next = response.headers.value('location');
    if (response.isRedirect && next != null) {
      await response.drain<void>();
      url = url.resolve(next);
      method = 'GET';
      continue;
    }
    final bytes = BytesBuilder(copy: false);
    await response.forEach(bytes.add);
    return Reply(response.statusCode, url, bytes.takeBytes());
  }
  throw const HttpException('demasiadas redirecciones');
}

Future<void> _writeBody(HttpClientRequest request, Call call) async {
  final upload = call.upload;
  if (upload == null) {
    final body = call.body;
    if (body == null) return;
    final bytes = body is List<int> ? body : utf8.encode(body as String);
    request.contentLength = bytes.length;
    request.add(bytes);
    return;
  }
  final mark = 'reparto-${DateTime.now().microsecondsSinceEpoch}';
  final head = StringBuffer();
  upload.fields.forEach((name, value) {
    head.write('--$mark\r\nContent-Disposition: form-data; name="$name"\r\n\r\n$value\r\n');
  });
  head.write(
    '--$mark\r\nContent-Disposition: form-data; name="${upload.field}"; filename="${upload.filename}"\r\n'
    'Content-Type: image/jpeg\r\n\r\n',
  );
  final start = utf8.encode('$head'), end = utf8.encode('\r\n--$mark--\r\n'), file = File(upload.path);
  request.headers.set('Content-Type', 'multipart/form-data; boundary=$mark');
  request.contentLength = start.length + await file.length() + end.length;
  request.add(start);
  await request.addStream(file.openRead());
  request.add(end);
}

/// Cómo sale una llamada a la red; las pruebas ponen la suya.
Future<Reply> Function(Call) transport = _send;

Future<Reply> _send(Call call) async {
  HttpClientRequest? open;
  final cut = Completer<Reply>();
  void abort() {
    if (!cut.isCompleted) cut.completeError(HttpError(0, noSignal));
    open?.abort();
  }

  // Lo que trae su propio límite es la cola subiendo una foto: reintentar la lista no la corta.
  if (call.limit == null) _pending.add(abort);
  final timer = Timer(call.limit ?? (call.upload == null ? waitLimit : uploadLimit), abort);
  try {
    return await Future.any([
      _exchange(call, (request) {
        open = request;
        if (cut.isCompleted) request.abort();
      }),
      cut.future,
    ]);
  } catch (_) {
    throw HttpError(0, noSignal);
  } finally {
    timer.cancel();
    _pending.remove(abort);
  }
}

String? _codeOf(Object? data) {
  if (data is! Map) return null;
  final nested = data['error'];
  return (data['code'] ?? (nested is Map ? nested['code'] : null)) as String?;
}

const _messages = {
  'INVALID_EMAIL_OR_PASSWORD': 'El correo o la contraseña no coinciden.',
  'EMAIL_NOT_VERIFIED': 'Confirma tu correo antes de entrar.',
  'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL':
      'Ya tienes cuenta con este correo. Entra o recupera tu contraseña.',
  'PASSWORD_TOO_SHORT': 'Elige una contraseña más larga.',
  'INVALID_TWO_FACTOR_CODE': 'El código no coincide.',
  'PASSWORD_COMPROMISED': 'Elige otra contraseña.',
  'ACCOUNT_BLOCKED': blockedText,
  'ACCESS_LINK_TOO_MANY': 'Ya te enviamos varios enlaces. Espera unos minutos.',
  'ACCESS_LINK_REQUIRED': 'Pide otro correo para elegir tu contraseña.',
};

Object? _read(Reply reply) {
  if (reply.status == 204) return null;
  final data = reply.json;
  if (reply.ok) return data;
  final code = _codeOf(data);
  final nested = data is Map ? data['error'] : null;
  throw HttpError(
    reply.status,
    _messages[code] ??
        (reply.status == 429 ? 'Ya lo pediste varias veces. Espera unos minutos.' : null) ??
        (nested is Map ? nested['message'] as String? : null) ??
        'No pudimos completar la operación. Revisa los datos e inténtalo otra vez.',
    code,
  );
}

({String token, DateTime until})? _cached;
int _generation = 0;

void clearIdentity() {
  _generation++;
  _cached = null;
}

/// La app abre con la cuenta de la última vez y la comprueba por detrás: hasta que la cuenta
/// responda, no se pide ningún permiso de gestorIA. Si no responde, se comprueba con el siguiente
/// pedido.
Future<void> Function()? _check;
Future<void>? _checking;

void requireCheck(Future<void> Function()? next) {
  _check = next;
  _checking = null;
}

Future<void> _checked() async {
  final pending = _check;
  if (pending == null) return;
  final mine = _checking ??= pending().then((_) {
    if (_check == pending) _check = null;
  });
  try {
    await mine;
  } finally {
    if (_checking == mine) _checking = null;
  }
}

/// La cuenta. Android conserva su cookie HttpOnly; a gestorIA solo viaja el token firmado. Con
/// [courier], el correo que se pide trae el botón que abre la app (ADR 0252).
Future<Map<String, dynamic>?> askAccount(String path, [Object? data, bool courier = false]) async => _read(
  await transport(
    Call(
      Uri.parse('$account/api/auth$path'),
      method: data == null ? 'GET' : 'POST',
      cookies: true,
      headers: {
        'Origin': account,
        if (data != null) 'Content-Type': 'application/json',
        if (courier) 'x-courier-app': '1',
      },
      body: data == null ? null : jsonEncode(data),
    ),
  ),
) as Map<String, dynamic>?;

typedef Person = ({String id, String email, String name});

Future<Person?> getSession() async {
  final user = (await askAccount('/get-session'))?['user'] as Map?;
  if (user == null) return null;
  return (
    id: user['id'] as String,
    email: user['email'] as String? ?? '',
    name: user['name'] as String? ?? '',
  );
}

/// Canjea el enlace del correo en la cuenta que configura la app, y nunca en otra.
Future<MailOutcome> redeemMailLink(MailLink link) async {
  final verify = link.kind == MailKind.verify;
  final path = verify ? 'verify-email' : 'access-link/verify';
  final reply = await transport(
    Call(
      Uri.parse('$account/api/auth/$path?token=${Uri.encodeQueryComponent(link.token)}'),
      cookies: true,
      headers: {'Origin': account},
    ),
  );
  final outcome = verify ? verifyOutcome(reply.status, reply.json) : accessOutcome(reply.url, reply.status);
  if (outcome == MailOutcome.factor) clearIdentity();
  if (outcome != MailOutcome.signedIn) return outcome;
  clearIdentity();
  if (await getSession() == null) return MailOutcome.expired;
  if (!verify && (await askAccount('/access-link/status'))?['pending'] != true) return MailOutcome.expired;
  return outcome;
}

Future<Map<String, String>> authHeaders([bool refresh = false]) async {
  final asked = _generation;
  await _checked();
  // La comprobación encontró otra cuenta (o ninguna): lo pedido antes no sale.
  if (asked != _generation) throw HttpError(401, 'La cuenta ha cambiado.');
  var held = _cached;
  if (held == null || refresh || held.until.isBefore(DateTime.now())) {
    final token = (await askAccount('/token'))?['token'] as String?;
    if (asked != _generation || token == null) throw HttpError(401, 'Entra con tu cuenta.');
    held = _cached = (token: token, until: DateTime.now().add(const Duration(minutes: 1)));
  }
  return {'Authorization': 'Bearer ${held.token}'};
}

/// La respuesta cruda de gestorIA con el permiso de la cuenta (las fotos la usan así). [data] va como
/// JSON o, si son bytes, como una foto.
Future<Reply> requestRaw(
  String path, {
  String method = 'GET',
  Object? data,
  Upload? upload,
  Duration? limit,
}) async {
  if (!path.startsWith('/api/courier/')) throw ArgumentError('La ruta no pertenece a Reparto.');
  final owner = _generation;
  for (final refresh in [false, true]) {
    if (owner != _generation) throw HttpError(401, 'La cuenta ha cambiado.');
    final headers = await authHeaders(refresh);
    final reply = await transport(
      Call(
        Uri.parse('$api$path'),
        method: method,
        headers: {
          ...headers,
          if (data != null) 'Content-Type': data is Uint8List ? 'image/jpeg' : 'application/json',
        },
        body: data == null || data is Uint8List ? data : jsonEncode(data),
        upload: upload,
        limit: limit,
      ),
    );
    if (owner != _generation) throw HttpError(401, 'La cuenta ha cambiado.');
    if (reply.status != 401 || refresh) return reply;
  }
  throw HttpError(401, 'Entra de nuevo.');
}

typedef Request = Future<Object?> Function(
  String path, {
  String method,
  Object? data,
  Upload? upload,
  Duration? limit,
});

/// Una operación de gestorIA; las pruebas ponen la suya.
Request request = sendRequest;

Future<Object?> sendRequest(
  String path, {
  String method = 'GET',
  Object? data,
  Upload? upload,
  Duration? limit,
}) async => _read(await requestRaw(path, method: method, data: data, upload: upload, limit: limit));
