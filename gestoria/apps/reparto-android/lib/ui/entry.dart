import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../client.dart';
import '../mail_link.dart';
import '../models.dart' show firstName;
import '../phone.dart';
import '../session.dart';
import 'brand.dart';
import 'controls.dart';
import 'icons.dart';
import 'pictures.dart';
import 'theme.dart';

/// Entrar, registrarse y el correo. No se pega ningún enlace: el botón del correo abre la app (ADR
/// 0252) y ella misma canjea el token en la cuenta. Un enlace que llega de fuera nunca deja al
/// repartidor en una cuenta ajena sin preguntar.
enum _Mode {
  login,
  register,
  recover,
  factor,
  mail,
  password,
  checking,
  expired,
  blocked,
  confirm,
  welcome,
  retry,
}

/// Lo que se espera para volver a pedir el correo.
const _resend = Duration(seconds: 45);
const _terms = '2026-10-26';

class Entry extends StatefulWidget {
  const Entry({
    super.key,
    required this.onEnter,
    required this.onNotMine,
    required this.link,
    required this.confirmAgain,
  });
  final Future<void> Function() onEnter;

  /// «No es mía»: cierra esa sesión con el cierre pendiente, que se reintenta sin señal.
  final Future<void> Function() onNotMine;

  /// El enlace del correo que abrió la app; se toma una vez y queda en null.
  final ValueNotifier<MailLink?> link;

  /// Quedó una sesión de un enlace sin confirmar como suya: se pregunta otra vez.
  final MailKind? confirmAgain;
  @override
  State<Entry> createState() => _EntryState();
}

class _EntryState extends State<Entry> {
  _Mode _mode = _Mode.login;
  String _email = '', _password = '', _name = '', _code = '', _notice = '';
  bool _backup = false, _accepted = false;

  /// Qué se pidió por correo, o qué trae el enlace.
  MailKind _kind = MailKind.verify;

  /// El correo y el nombre de la cuenta que quedó con el enlace.
  String _landed = '', _landedName = '';

  /// El enlace en curso: solo en memoria, para volver a intentarlo sin señal.
  MailLink? _used;

  @override
  void initState() {
    super.initState();
    widget.link.addListener(_take);
    final again = widget.confirmAgain;
    if (again != null) {
      _kind = again;
      _mode = _Mode.checking;
      unawaited(_check(again).catchError((Object e) => _go(_Mode.retry, messageOf(e))));
    }
    WidgetsBinding.instance.addPostFrameCallback((_) => _take());
  }

  @override
  void dispose() {
    widget.link.removeListener(_take);
    super.dispose();
  }

  void _take() {
    final link = widget.link.value;
    if (link == null || !mounted) return;
    widget.link.value = null;
    _used = link;
    unawaited(_redeem(link));
  }

  void _go(_Mode mode, [String notice = '']) {
    if (!mounted) return;
    setState(() {
      _mode = mode;
      _password = _code = '';
      _notice = notice;
    });
  }

  /// Lo que sigue cuando la cuenta ya es la suya: bienvenida o elegir la contraseña.
  Future<void> _proceed(MailKind kind) async {
    await forgetAsked();
    await clearConfirm();
    _go(kind == MailKind.password ? _Mode.password : _Mode.welcome);
  }

  /// Con la sesión del enlace: si la app no pidió ese correo, se pregunta antes de seguir.
  Future<void> _check(MailKind kind) async {
    final person = await getSession();
    _landed = person?.email ?? '';
    _landedName = firstName(person?.name ?? '');
    mustConfirm(await askedMail(), kind, _landed) ? _go(_Mode.confirm) : await _proceed(kind);
  }

  Future<void> _redeem(MailLink link) async {
    _kind = link.kind;
    _go(_Mode.checking);
    try {
      // Con una cuenta por confirmar, otro enlace no la reemplaza: primero se responde.
      if (await _left() case final kind?) return await _check(_kind = kind);
      _email = (await askedMail())?.email ?? _email;
      // Antes de canjear: si se cierra la app en «¿Es tu cuenta?», al abrir se pregunta otra vez.
      await expectConfirm(link.kind);
      final outcome = await redeemMailLink(link);
      if (outcome == MailOutcome.signedIn) return await _check(link.kind);
      if (outcome == MailOutcome.factor) {
        return _go(_Mode.factor, 'Tu cuenta tiene verificación en dos pasos.');
      }
      await clearConfirm();
      _used = outcome == MailOutcome.unavailable ? link : null;
      switch (outcome) {
        case MailOutcome.unavailable:
          _go(_Mode.retry, 'La cuenta no respondió. Tu enlace sigue sirviendo: vuelve a intentar.');
        case MailOutcome.already:
          _go(_Mode.login, 'Tu correo ya estaba confirmado. Entra con tu contraseña.');
        case MailOutcome.blocked:
          _go(_Mode.blocked);
        default:
          _go(_Mode.expired);
      }
    } catch (e) {
      // Sin señal o sin respuesta, el enlace no se pierde: se vuelve a intentar con él.
      _go(_Mode.retry, messageOf(e));
    }
  }

  /// La sesión que dejó un canje sin confirmar, si la hay.
  Future<MailKind?> _left() async {
    final kind = await pendingConfirm();
    return kind != null && await getSession() != null ? kind : null;
  }

  /// Volver a intentar: si el canje ya dejó la sesión, solo falta confirmar; si no, se canjea.
  Future<void> _again() async {
    if (await _left() case final kind?) return _check(kind);
    if (_used case final link?) return _redeem(link);
    _go(_Mode.login);
  }

  Future<void> _submit() async {
    final address = _email.trim();
    if (const {_Mode.login, _Mode.register, _Mode.recover}.contains(_mode) && !address.contains('@')) {
      throw HttpError(400, 'Escribe tu correo.');
    }
    switch (_mode) {
      case _Mode.password:
        await askAccount('/access-link/set-password', {'newPassword': _password, 'timeZone': phone.zone});
        _password = '';
        await widget.onEnter();
      case _Mode.factor:
        await askAccount(_backup ? '/two-factor/verify-backup-code' : '/two-factor/verify-totp', {
          'code': _code.trim(),
        });
        clearIdentity();
        // Después del enlace de contraseña: primero el código, luego confirmar la cuenta y elegirla.
        if (_kind == MailKind.password && _used != null) return _check(MailKind.password);
        await widget.onEnter();
      case _Mode.recover:
        await requestMail(MailKind.password, address);
        _kind = MailKind.password;
        _go(_Mode.mail);
      case _Mode.register:
        final names = _name.trim().split(RegExp(r'\s+'));
        if (names.first.isEmpty || !_accepted) {
          throw HttpError(400, 'Completa tu nombre y acepta las condiciones.');
        }
        await askAccount('/sign-up/email', {
          'email': address,
          'password': _password,
          'name': _name.trim(),
          'firstName': names.first,
          'lastName': names.skip(1).join(' '),
          'termsVersion': _terms,
        }, true);
        await rememberAsked(address, MailKind.verify);
        _kind = MailKind.verify;
        _go(_Mode.mail);
      default:
        final result = await askAccount('/sign-in/email', {
          'email': address,
          'password': _password,
          'rememberMe': true,
        });
        TextInput.finishAutofillContext();
        _password = '';
        if (result?['twoFactorRedirect'] == true) {
          _used = null;
          _kind = MailKind.verify;
          return _go(_Mode.factor);
        }
        clearIdentity();
        await widget.onEnter();
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), email = _email.trim();
    Button toLogin([String label = 'Volver a entrar']) =>
        Button(label, kind: Kind.link, onTap: () => _go(_Mode.login));
    switch (_mode) {
      case _Mode.checking:
        return _Plain(
          children: [
            const SizedBox(height: 40),
            Center(child: Spinner(color: p.link, size: 36)),
            Semantics(
              liveRegion: true,
              child: const T('Abriendo tu enlace…', size: 17, align: TextAlign.center),
            ),
          ],
        );
      case _Mode.welcome:
        return FullPage(
          side: 18,
          children: [
            const Spacer(),
            const AspectRatio(aspectRatio: 4 / 3, child: SofiFace(Sofi.scooter)),
            BrandTitle(
              _landedName.isEmpty ? 'Listo.\nYa estás ' : 'Listo, $_landedName.\nYa estás ',
              'dentro',
            ),
            T(
              'Tu correo quedó confirmado. Falta un paso para que una tienda te pueda agregar.',
              color: p.muted,
            ),
            const Spacer(),
            Button('Completar mi perfil', onTap: widget.onEnter),
          ],
        );
      case _Mode.mail:
        return _MailWait(
          email: email,
          kind: _kind,
          onWrong: () => _go(_kind == MailKind.verify ? _Mode.register : _Mode.recover),
          onLogin: () => _go(_Mode.login),
        );
      case _Mode.expired:
        final password = _kind == MailKind.password;
        return _Plain(
          children: [
            Align(
              alignment: Alignment.centerLeft,
              child: Tag('Enlace vencido', icon: Glyph.clock, tint: p.amber),
            ),
            const BrandTitle('Ese enlace ya ', 'no sirve'),
            T(
              'Venció o ya se usó.${password ? ' El de contraseña dura 30 minutos y sirve una sola vez.' : ''}',
            ),
            if (email.isNotEmpty) T('Podemos mandarte otro a $email.'),
            const Spacer(),
            Button(
              email.isEmpty ? 'Pedir otro correo' : 'Enviarme otro correo',
              icon: Glyph.mail,
              onTap: () async {
                if (email.isEmpty) {
                  return password
                      ? _go(_Mode.recover)
                      : _go(_Mode.login, 'Entra con tu correo y tu contraseña.');
                }
                await requestMail(_kind, email);
                _go(_Mode.mail);
              },
            ),
            toLogin(),
          ],
        );
      case _Mode.blocked:
        return _Plain(
          children: [
            const BrandTitle('Tu cuenta está ', 'bloqueada'),
            const T(blockedText),
            const Spacer(),
            toLogin(),
          ],
        );
      case _Mode.confirm:
        return _Plain(
          children: [
            const BrandTitle('¿Es tu ', 'cuenta', after: '?'),
            const T('El enlace abrió la cuenta de'),
            T(_landed.isEmpty ? 'otra persona' : _landed, size: 20, weight: 500),
            const Note(
              'Este celular no pidió ese correo. Sigue solo si esa cuenta es tuya: si alguien te mandó su enlace, sal y entra con la tuya.',
              tone: Tone.warnBox,
            ),
            const Spacer(),
            Button('Sí, es mi cuenta', onTap: () => _proceed(_kind)),
            Button(
              'No es mía: salir',
              kind: Kind.outline,
              onTap: () async {
                _used = null;
                await forgetAsked();
                await clearConfirm();
                await widget.onNotMine();
              },
            ),
          ],
        );
      case _Mode.retry:
        return _Plain(
          children: [
            const BrandTitle('No pudimos abrir tu ', 'enlace'),
            Note(
              _notice.isEmpty ? 'Sin señal. Tu enlace sigue sirviendo: vuelve a intentar.' : _notice,
              tone: Tone.warnBox,
              alert: true,
            ),
            const Spacer(),
            Button('Volver a intentar', onTap: _again),
            Button(
              'Volver a entrar',
              kind: Kind.link,
              onTap: () async {
                // Si el canje ya dejó una sesión sin confirmar, no se entra con ella: se pregunta.
                if (await _left() case final kind?) return _check(kind);
                await clearConfirm();
                _used = null;
                _go(_Mode.login);
              },
            ),
          ],
        );
      default:
        // Desde registrarse o recuperar, «Atrás» vuelve a la entrada en vez de cerrar la app.
        return PopScope(
          canPop: _mode == _Mode.login,
          onPopInvokedWithResult: (left, _) {
            if (!left) _go(_Mode.login);
          },
          child: _form(p, toLogin),
        );
    }
  }

  Widget _form(Palette p, Button Function([String]) toLogin) {
    final mode = _mode;
    final (before, word, action) = switch (mode) {
      _Mode.register => ('Regístrate como ', 'repartidor', 'Crear mi cuenta'),
      _Mode.recover => ('Recupera tu ', 'contraseña', 'Enviar correo'),
      _Mode.factor => ('Confirma tu ', 'identidad', 'Confirmar código'),
      _Mode.password => ('Elige tu nueva ', 'contraseña', 'Guardar mi contraseña'),
      _ => ('Entra a ', 'repartir', 'Entrar'),
    };
    final factor = mode == _Mode.factor, fresh = mode == _Mode.register || mode == _Mode.password;
    void next() => FocusManager.instance.primaryFocus?.unfocus();
    return _Hero(
      before: before,
      word: word,
      children: [
        if (_notice.isNotEmpty) Note(_notice, alert: true),
        if (mode == _Mode.recover)
          const T(
            'Te mandamos un correo con un botón. Lo tocas en este celular y eliges tu contraseña nueva aquí mismo.',
          ),
        if (mode == _Mode.password && _landed.isNotEmpty) T('Entraste con el correo de $_landed.'),
        if (mode == _Mode.register)
          Field(
            'Tu nombre',
            value: _name,
            onChanged: (text) => _name = text,
            capitals: TextCapitalization.words,
            fill: const [AutofillHints.name],
          ),
        if (!factor && mode != _Mode.password)
          Field(
            'Correo',
            value: _email,
            onChanged: (text) => _email = text,
            keyboard: TextInputType.emailAddress,
            plain: true,
            fill: const [AutofillHints.email],
            done: mode == _Mode.recover ? next : null,
          ),
        if (!factor && mode != _Mode.recover)
          Field(
            mode == _Mode.password ? 'Nueva contraseña' : 'Contraseña',
            key: ValueKey(mode),
            value: _password,
            onChanged: (text) => _password = text,
            secret: true,
            fill: [fresh ? AutofillHints.newPassword : AutofillHints.password],
            done: next,
          ),
        if (mode == _Mode.password)
          T('Al guardarla se cierran tus otras sesiones y te avisamos por correo.', size: 15, color: p.muted),
        if (mode == _Mode.register)
          _Terms(accepted: _accepted, onChanged: (on) => setState(() => _accepted = on)),
        if (factor) ...[
          T(
            _backup ? 'Escribe uno de tus códigos de respaldo.' : 'Tu cuenta tiene verificación en dos pasos. Escribe el código de 6 dígitos de tu aplicación de códigos.',
          ),
          if (_backup)
            Field(
              'Código de respaldo',
              value: _code,
              onChanged: (text) => setState(() => _code = text),
              plain: true,
              big: true,
              done: next,
            )
          else
            _Boxes(
              'Código de la aplicación',
              value: _code,
              onChanged: (text) => setState(() => _code = text),
            ),
        ],
        const SizedBox(height: 8),
        const Spacer(),
        Button(
          action,
          key: ValueKey('go-$mode'),
          // Los seis dígitos completos, o el de respaldo escrito.
          disabled: factor && (_backup ? _code.trim().isEmpty : _code.length < 6),
          onTap: _submit,
        ),
        if (mode == _Mode.login) ...[
          Button(
            'Registrarme como repartidor',
            kind: Kind.outline,
            compact: true,
            onTap: () => _go(_Mode.register),
          ),
          Button('¿Olvidaste tu contraseña?', kind: Kind.link, onTap: () => _go(_Mode.recover)),
        ] else if (factor)
          Button(
            _backup ? 'Usar mi aplicación' : 'Usar código de respaldo',
            kind: Kind.link,
            onTap: () => setState(() {
              _backup = !_backup;
              _code = '';
            }),
          )
        else
          toLogin(mode == _Mode.register ? 'Ya tengo cuenta: entrar' : 'Volver a entrar'),
      ],
    );
  }
}

/// La entrada: arriba, sobre tinta, el título y Sofi; abajo, los campos y la versión.
class _Hero extends StatelessWidget {
  const _Hero({required this.before, required this.word, required this.children});
  final String before, word;
  final List<Widget> children;
  @override
  Widget build(BuildContext context) {
    final insets = MediaQuery.paddingOf(context);
    return BarStyle(
      onInk: true,
      child: Container(
        color: Palette.of(context).bg,
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: CustomScrollView(
          physics: const ClampingScrollPhysics(),
          slivers: [
            SliverToBoxAdapter(
              child: Container(
                padding: EdgeInsets.fromLTRB(20, insets.top + 8, 20, 26),
                decoration: const BoxDecoration(
                  color: ink,
                  borderRadius: BorderRadius.vertical(bottom: Radius.circular(30)),
                ),
                child: Column(
                  spacing: 18,
                  children: [
                    const Row(
                      mainAxisAlignment: MainAxisAlignment.spaceBetween,
                      children: [
                        Logo(onInk: true),
                        T(
                          'REPARTO',
                          size: 13,
                          weight: 500,
                          spacing: .6,
                          color: Color(0xffa9a9b2),
                          say: 'Reparto',
                        ),
                      ],
                    ),
                    Row(
                      crossAxisAlignment: CrossAxisAlignment.end,
                      spacing: 10,
                      children: [
                        Expanded(child: BrandTitle(before, word, onInk: true, size: 38)),
                        const SofiFace(Sofi.attentive, width: 68, height: 68),
                      ],
                    ),
                  ],
                ),
              ),
            ),
            SliverFillRemaining(
              hasScrollBody: false,
              child: Padding(
                padding: EdgeInsets.fromLTRB(22, 20, 22, insets.bottom + 12),
                child: AutofillGroup(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 14,
                    children: [...children, const SizedBox(height: 8), const VersionLine()],
                  ),
                ),
              ),
            ),
          ],
        ),
      ),
    );
  }
}

/// Una pantalla clara, sin cabecera: el correo, el enlace vencido, confirmar la cuenta.
class _Plain extends StatelessWidget {
  const _Plain({required this.children});
  final List<Widget> children;
  @override
  Widget build(BuildContext context) =>
      FullPage(side: 22, top: 24, children: [...children, const VersionLine()]);
}

class _Terms extends StatelessWidget {
  const _Terms({required this.accepted, required this.onChanged});
  final bool accepted;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), on = accepted;
    const said = 'Acepto los términos de uso y la política de privacidad';
    // Leerlos va aparte, a un dedo: tocar la frase la marca.
    Widget read(String text, String page) => Press(
      label: 'Leer $text',
      role: PressRole.link,
      onTap: () => unawaited(phone.openUrl('https://gestoria24.com/$page')),
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 48),
        child: Align(
          widthFactor: 1,
          alignment: Alignment.centerLeft,
          child: T(
            '',
            spans: [
              TextSpan(
                text: 'Leer $text',
                style: const TextStyle(decoration: TextDecoration.underline),
              ),
            ],
            size: 15,
          ),
        ),
      ),
    );
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Press(
          label: said,
          role: PressRole.checkbox,
          on: on,
          onTap: () => onChanged(!on),
          child: Row(
            spacing: 12,
            children: [
              SizedBox.square(
                dimension: 48,
                child: Center(
                  child: Container(
                    width: 40,
                    height: 40,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: on ? p.chosen : null,
                      border: Border.all(color: on ? p.chosenLine : p.muted, width: on ? 3 : 2),
                      borderRadius: BorderRadius.circular(13),
                    ),
                    child: on ? Icon24(Glyph.ok, color: p.chosenLine) : null,
                  ),
                ),
              ),
              const Expanded(child: T('$said.', size: 15, height: 22)),
            ],
          ),
        ),
        Padding(
          padding: const EdgeInsets.only(left: 60),
          child: Wrap(
            spacing: 20,
            children: [read('términos', 'terminos'), read('privacidad', 'privacidad')],
          ),
        ),
      ],
    );
  }
}

/// El código de 6 dígitos en seis casillas, escrito en un solo campo que no se ve: el teclado
/// numérico y el autocompletar del celular siguen funcionando.
class _Boxes extends StatefulWidget {
  const _Boxes(this.label, {required this.value, required this.onChanged});
  final String label, value;
  final ValueChanged<String> onChanged;
  @override
  State<_Boxes> createState() => _BoxesState();
}

class _BoxesState extends State<_Boxes> {
  late final _text = TextEditingController(text: widget.value);
  late final _node = FocusNode()..addListener(() => setState(() {}));

  @override
  void didUpdateWidget(_Boxes old) {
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
    final p = Palette.of(context), digits = widget.value;
    return Stack(
      children: [
        ExcludeSemantics(
          child: Row(
            spacing: 8,
            children: [
              for (var n = 0; n < 6; n++)
                Expanded(
                  child: Container(
                    height: 62,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(
                        color: _node.hasFocus && n == digits.length.clamp(0, 5) ? p.chosenLine : p.edge,
                        width: 2,
                      ),
                    ),
                    child: T(
                      n < digits.length ? digits[n] : '',
                      size: 26,
                      weight: 600,
                      family: 'GeistMono',
                      grow: 1.2,
                    ),
                  ),
                ),
            ],
          ),
        ),
        Positioned.fill(
          child: Semantics(
            label: widget.label,
            child: Opacity(
              opacity: 0,
              alwaysIncludeSemantics: true,
              child: TextField(
                controller: _text,
                focusNode: _node,
                onChanged: widget.onChanged,
                keyboardType: TextInputType.number,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                  LengthLimitingTextInputFormatter(6),
                ],
                autofillHints: const [AutofillHints.oneTimeCode],
                showCursor: false,
                enableInteractiveSelection: false,
                decoration: const InputDecoration(border: InputBorder.none),
              ),
            ),
          ),
        ),
      ],
    );
  }
}

/// «Revisa tu correo»: abrirlo, reenviarlo con espera o corregir la dirección.
class _MailWait extends StatefulWidget {
  const _MailWait({required this.email, required this.kind, required this.onWrong, required this.onLogin});
  final String email;
  final MailKind kind;
  final VoidCallback onWrong, onLogin;
  @override
  State<_MailWait> createState() => _MailWaitState();
}

class _MailWaitState extends State<_MailWait> {
  DateTime _until = DateTime.now().add(_resend);
  bool _sent = false;
  late final Timer _clock;

  @override
  void initState() {
    super.initState();
    _clock = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
  }

  @override
  void dispose() {
    _clock.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final left = (_until.difference(DateTime.now()).inMilliseconds / 1000).ceil();
    const strong = TextStyle(fontWeight: FontWeight.w500);
    return _Plain(
      children: [
        const Align(
          alignment: Alignment.centerLeft,
          child: SofiFace(Sofi.attentive, width: 112, height: 112),
        ),
        const BrandTitle('Revisa tu ', 'correo'),
        T(
          'Te escribimos a ',
          spans: [
            TextSpan(text: widget.email, style: strong),
            TextSpan(
              text:
                  ' para ${widget.kind == MailKind.verify ? 'confirmar tu cuenta' : 'elegir tu contraseña'}.',
            ),
          ],
        ),
        const Note(
          'Toca el botón del correo en este celular. La app se abre sola: no hay nada que copiar.',
          icon: Glyph.mail,
        ),
        if (_sent) const Note('Te mandamos otro. Usa el último que llegó.', tone: Tone.ok, alert: true),
        const Spacer(),
        Button(
          'Abrir mi correo',
          icon: Glyph.mail,
          onTap: () async {
            if (!await phone.openMail()) {
              throw HttpError(404, 'No encontramos una app de correo en este celular. Ábrela tú.');
            }
          },
        ),
        Button(
          left > 0 ? 'Reenviar el correo · en 0:${'$left'.padLeft(2, '0')}' : 'Reenviar el correo',
          kind: Kind.outline,
          compact: true,
          disabled: left > 0,
          onTap: () async {
            setState(() => _sent = false);
            await requestMail(widget.kind, widget.email);
            if (!mounted) return;
            setState(() {
              _sent = true;
              _until = DateTime.now().add(_resend);
            });
          },
        ),
        Button('Me equivoqué de correo', kind: Kind.link, onTap: widget.onWrong),
        Button('Volver a entrar', kind: Kind.link, onTap: widget.onLogin),
      ],
    );
  }
}
