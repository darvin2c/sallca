import 'client.dart';
import 'mail_link.dart';
import 'phone.dart';
import 'photos.dart';
import 'trip.dart';
import 'vault.dart';

/// De quién es este celular: qué cuenta entró, qué cierre quedó a medias y qué enlace del correo
/// falta confirmar. Los nombres son los de la app anterior.
const _owner = 'courier.session-owner', _logout = 'courier.pending-logout';
const _asked = 'courier.mail-asked', _confirm = 'courier.mail-confirm';

Future<String?> sessionOwner() => phone.read(_owner);
Future<void> keepOwner(String id) => phone.write(_owner, id);
Future<bool> closing() async => await phone.read(_logout) != null;

/// Deja anotado el cierre y borra lo del celular ya; [finishLogout] lo termina con el servidor.
/// [foreign]: la cuenta de un enlace ajeno, que nunca entró a trabajar aquí: no hay ubicación ni
/// avisos que retirar.
Future<void> startLogout({bool foreign = false}) async {
  await phone.write(_logout, foreign ? 'account' : '1');
  requireCheck(null);
  clearIdentity();
  forgetPhotos();
  await wipeVault();
}

Future<void> finishLogout() async {
  if (await phone.read(_logout) != 'account') await disableDevice();
  try {
    await askAccount('/sign-out', const <String, Object>{});
  } on HttpError catch (e) {
    if (e.status != 401) rethrow;
  }
  clearIdentity();
  await wipeVault();
  await phone.delete(_owner);
  await phone.delete(_logout);
}

/// El correo que pidió esta app, para reconocer su enlace.
Future<AskedMail?> askedMail() async {
  try {
    return decodeAsked(await phone.read(_asked));
  } catch (_) {
    return null;
  }
}

Future<void> forgetAsked() => phone.delete(_asked).catchError((_) {});

/// Pide el correo que abre la app: confirmar la cuenta o elegir la contraseña.
Future<void> requestMail(MailKind kind, String email) async {
  if (kind == MailKind.verify) {
    await askAccount('/send-verification-email', {'email': email}, true);
  } else {
    await askAccount('/access-link/request', {'email': email, 'timeZone': phone.zone}, true);
  }
  await rememberAsked(email, kind);
}

Future<void> rememberAsked(String email, MailKind kind) =>
    phone.write(_asked, encodeAsked((email: email, kind: kind))).catchError((_) {});

/// Un enlace canjeado que todavía no se confirmó como suyo: se anota antes de canjear, porque el
/// canje deja la sesión. Si la app se cierra en «¿Es tu cuenta?», al abrir se vuelve a preguntar.
Future<MailKind?> pendingConfirm() async {
  final saved = await phone.read(_confirm).catchError((_) => null);
  return MailKind.values.asNameMap()[saved];
}

Future<void> expectConfirm(MailKind kind) => phone.write(_confirm, kind.name);
Future<void> clearConfirm() => phone.delete(_confirm).catchError((_) {});
