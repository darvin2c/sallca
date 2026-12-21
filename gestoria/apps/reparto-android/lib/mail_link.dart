import 'dart:convert';

/// El correo que abre la app (ADR 0252): `https://gestoria24.com/courier/email#verify=…` o
/// `#password=…`; «Abrir la app» lo pasa con `?`. Aquí se lee el enlace y se entiende lo que respondió
/// la cuenta. El token nunca se guarda ni va a un registro: solo vive mientras se canjea.
enum MailKind { verify, password }

typedef MailLink = ({MailKind kind, String token});

/// La forma de cada token: el de confirmar es un JWT; el de la contraseña, 32 letras y números.
final _shapes = {
  MailKind.verify: RegExp(r'^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$'),
  MailKind.password: RegExp(r'^[A-Za-z0-9]{32}$'),
};

const mailPath = '/courier/email';

/// El enlace, si es de la página de Reparto en el sitio esperado y trae un token entero; null si no.
MailLink? readMailLink(String url, String? site) {
  final parsed = Uri.tryParse(url), expected = site == null ? null : Uri.tryParse(site);
  if (parsed == null || expected == null) return null;
  if (parsed.scheme != 'https' || parsed.host != expected.host || parsed.port != expected.port) return null;
  if (parsed.userInfo.isNotEmpty || parsed.path.replaceFirst(RegExp(r'/$'), '') != mailPath) return null;
  for (final part in [parsed.fragment, parsed.query]) {
    final Map<String, String> params;
    try {
      params = Uri.splitQueryString(part);
    } catch (_) {
      continue;
    }
    final found = [
      for (final kind in MailKind.values)
        if (params[kind.name]?.isNotEmpty ?? false) (kind: kind, token: params[kind.name]!),
    ];
    // Uno solo, y con su forma: un enlace con dos tipos o cortado no se usa.
    if (found case [final one] when one.token.length <= 2048 && _shapes[one.kind]!.hasMatch(one.token)) {
      return one;
    }
  }
  return null;
}

enum MailOutcome {
  /// La cuenta quedó con sesión en este celular.
  signedIn,

  /// La cuenta tiene dos pasos: falta el código.
  factor,

  /// El correo ya estaba confirmado: no abre sesión.
  already,
  expired,
  blocked,

  /// La cuenta no pudo responder: se puede volver a intentar.
  unavailable,
}

/// Demasiados intentos o una falla del servidor: el enlace no se juzgó, sigue sirviendo.
bool _busy(int status) => status == 429 || status >= 500;

/// Lo que respondió `/verify-email` (Better Auth): 200 con la persona al confirmar, 200 sin ella si
/// ya estaba confirmado, 401 si venció o no sirve, 403 si la cuenta está bloqueada.
MailOutcome verifyOutcome(int status, Object? body) {
  final data = body is Map ? body : const {};
  final code = data['code'] ?? (data['error'] is Map ? (data['error'] as Map)['code'] : null);
  if (status == 403 || code == 'ACCOUNT_BLOCKED') return MailOutcome.blocked;
  if (status >= 200 && status < 300) return data['user'] != null ? MailOutcome.signedIn : MailOutcome.already;
  return _busy(status) ? MailOutcome.unavailable : MailOutcome.expired;
}

/// Lo que respondió `/access-link/verify`: siempre lleva a otra página, y esa página dice qué pasó.
/// Si se quedó en la misma ruta con un 429 o un 5xx, la cuenta no lo atendió.
MailOutcome accessOutcome(Uri url, [int status = 200]) {
  if (_busy(status) && url.path.endsWith('/access-link/verify')) return MailOutcome.unavailable;
  if (url.path.endsWith('/two-factor')) return MailOutcome.factor;
  if (url.queryParameters.containsKey('bloqueada')) return MailOutcome.blocked;
  if (url.queryParameters.containsKey('vencido')) return MailOutcome.expired;
  return MailOutcome.signedIn;
}

/// El correo que pidió esta app (se guarda en el celular, sin el token).
typedef AskedMail = ({String email, MailKind kind});

String encodeAsked(AskedMail asked) => jsonEncode({'email': asked.email, 'kind': asked.kind.name});

AskedMail? decodeAsked(String? raw) {
  try {
    final found = jsonDecode(raw!) as Map;
    return (email: found['email'] as String, kind: MailKind.values.byName(found['kind'] as String));
  } catch (_) {
    return null;
  }
}

bool _same(String a, String b) => a.trim().toLowerCase() == b.trim().toLowerCase();

/// Un enlace que llega de fuera no deja al repartidor en una cuenta ajena sin preguntar: si la app no
/// pidió ese correo, o lo pidió para otro correo u otra cosa, se muestra qué cuenta quedó.
bool mustConfirm(AskedMail? asked, MailKind kind, String email) =>
    asked == null || asked.kind != kind || !_same(asked.email, email);

/// Con una sesión abierta nunca se cambia en silencio: solo el enlace de confirmar de la misma
/// cuenta se reconoce, y no hace falta usarlo.
bool sameAccount(MailLink link, String sessionEmail) =>
    link.kind == MailKind.verify && _same(emailInToken(link.token) ?? '', sessionEmail);

/// El correo que dice el token de confirmar (sin comprobar la firma: solo para comparar).
String? emailInToken(String token) {
  try {
    final text = utf8.decode(base64Url.decode(base64Url.normalize(token.split('.')[1])));
    return (jsonDecode(text) as Map)['email'] as String?;
  } catch (_) {
    return null;
  }
}
