import 'dart:async';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import 'client.dart';
import 'config.dart';
import 'home.dart';
import 'mail_link.dart';
import 'models.dart';
import 'phone.dart';
import 'session.dart';
import 'trip.dart';
import 'ui/asks.dart';
import 'ui/brand.dart';
import 'ui/cash.dart';
import 'ui/controls.dart';
import 'ui/entry.dart';
import 'ui/icons.dart';
import 'ui/me.dart';
import 'ui/motion.dart';
import 'ui/theme.dart';
import 'ui/today.dart';
import 'ui/waiting.dart';
import 'update.dart';
import 'vault.dart';

/// El enlace del correo con que llegó la persona, mientras se decide qué hacer con él.
final _link = ValueNotifier<MailLink?>(null);

void _arrive(String? url) {
  final found = url == null ? null : readMailLink(url, site);
  if (found != null) _link.value = found;
}

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  await SystemChrome.setEnabledSystemUIMode(SystemUiMode.edgeToEdge);
  await SystemChrome.setPreferredOrientations([DeviceOrientation.portraitUp]);
  _arrive(await phone.open(onLink: _arrive));
  AppLifecycleListener(onStateChange: (state) => life.change(state == AppLifecycleState.resumed));
  runApp(RepartoApp(link: _link));
}

class RepartoApp extends StatelessWidget {
  const RepartoApp({super.key, required this.link});
  final ValueNotifier<MailLink?> link;

  static ThemeData _theme(Palette p) => ThemeData(
    brightness: p.dark ? Brightness.dark : Brightness.light,
    fontFamily: 'Geist',
    scaffoldBackgroundColor: p.bg,
    colorScheme: ColorScheme.fromSeed(
      seedColor: green,
      brightness: p.dark ? Brightness.dark : Brightness.light,
    ),
    textSelectionTheme: TextSelectionThemeData(
      cursorColor: p.link,
      selectionHandleColor: green,
      selectionColor: p.chosenLine.withValues(alpha: .3),
    ),
  );

  @override
  Widget build(BuildContext context) => MaterialApp(
    title: 'gestorIA Reparto',
    debugShowCheckedModeBanner: false,
    theme: _theme(Palette.light),
    darkTheme: _theme(Palette.night),
    builder: (context, child) => Material(color: Palette.of(context).bg, child: child),
    onGenerateRoute: (settings) => Push<void>((_) => Root(link: link), settings: settings),
  );
}

enum _Stage { loading, entry, home, retry, logout }

/// Decide qué se ve al abrir: el trabajo, la entrada, un cierre a medias o que no hay conexión.
class Root extends StatefulWidget {
  const Root({super.key, required this.link});
  final ValueNotifier<MailLink?> link;
  @override
  State<Root> createState() => _RootState();
}

class _RootState extends State<Root> {
  _Stage _stage = _Stage.loading;
  Opening? _who;
  String _message = '';

  /// No abrió porque no hay conexión.
  bool _unreachable = false;
  MailKind? _confirmAgain;
  int _attempt = 0;
  bool _opening = false, _leaving = false, _asking = false;
  Timer? _again;

  @override
  void initState() {
    super.initState();
    widget.link.addListener(_ask);
    unawaited(_load());
  }

  @override
  void dispose() {
    widget.link.removeListener(_ask);
    _again?.cancel();
    super.dispose();
  }

  void _show(_Stage stage, {Opening? who, MailKind? confirmAgain}) {
    if (!mounted) return;
    // Lo que estaba abierto encima era de la cuenta anterior.
    if (stage != _Stage.home) Navigator.of(context).popUntil((route) => route.isFirst);
    setState(() {
      _stage = stage;
      _who = who;
      _confirmAgain = confirmAgain;
      _message = '';
    });
    if (stage == _Stage.logout) unawaited(_finish());
    if (stage == _Stage.home) _ask();
  }

  Future<void> _boot() async {
    requireCheck(null);
    if (await closing()) return _show(_Stage.logout);
    final person = await getSession(), previous = await sessionOwner();
    // La sesión venció o cambió con la app cerrada: se retiran los avisos y la ubicación antes de
    // mostrar otra cuenta en este celular.
    if (previous != null && previous != person?.id) return _signOut();
    // Un enlace canjeado y todavía sin confirmar como suyo: no se entra con esa sesión.
    final unconfirmed = await pendingConfirm();
    if (person == null) {
      if (unconfirmed != null) await clearConfirm();
      clearIdentity();
      return _show(_Stage.entry);
    }
    if (unconfirmed != null) {
      clearIdentity();
      return _show(_Stage.entry, confirmAgain: unconfirmed);
    }
    final me = Me(await request('/api/courier/me') as Json);
    await keepOwner(person.id);
    unawaited(rememberIdentity(person.id, me));
    _show(_Stage.home, who: (id: person.id, me: me, saved: null));
  }

  /// Abre al instante con la cuenta y la lista de la última vez, y comprueba por detrás que la sesión
  /// sigue siendo de esa cuenta antes de pedir nada.
  Future<bool> _openRemembered() async {
    if (await closing()) return false;
    final owner = await sessionOwner();
    if (owner == null || await pendingConfirm() != null) return false;
    final found = await remembered(owner);
    if (found == null) return false;
    requireCheck(() async {
      var same = false;
      try {
        same = (await getSession())?.id == owner;
      } on HttpError catch (e) {
        // Sin señal o con el servidor caído se comprueba después; lo guardado sigue a la vista.
        if (e.status != 401 && e.status != 403) rethrow;
      }
      if (!same) await _signOut();
    });
    _show(_Stage.home, who: found);
    return true;
  }

  /// Con [again] corta lo que seguía esperando; sin él, no se pisa un intento en camino.
  Future<void> _load({bool again = false}) async {
    if (_opening && !again) return;
    if (again) cancelPending();
    final turn = ++_attempt;
    _opening = true;
    try {
      if (!await _openRemembered()) await _boot();
    } catch (e) {
      if (turn != _attempt || !mounted) return;
      setState(() {
        _stage = _Stage.retry;
        _message = messageOf(e);
        _unreachable = e is HttpError && e.status == 0;
      });
    } finally {
      if (turn == _attempt) _opening = false;
    }
  }

  Future<void> _signOut({bool foreign = false}) async {
    await startLogout(foreign: foreign);
    _show(_Stage.logout);
  }

  /// Sin señal, el cierre se repite hasta que el servidor lo confirme.
  Future<void> _finish() async {
    if (_leaving) return;
    _leaving = true;
    try {
      await finishLogout();
      _show(_Stage.entry);
    } catch (e) {
      if (mounted) setState(() => _message = messageOf(e));
      _again?.cancel();
      _again = Timer(const Duration(seconds: 10), () {
        if (mounted && _stage == _Stage.logout) unawaited(_finish());
      });
    } finally {
      _leaving = false;
    }
  }

  /// Con una sesión abierta nunca se cambia de cuenta en silencio.
  Future<void> _ask() async {
    final link = widget.link.value, who = _who;
    if (_stage != _Stage.home || link == null || who == null || _asking) return;
    _asking = true;
    widget.link.value = null;
    final email = who.me.email, same = sameAccount(link, email);
    await WidgetsBinding.instance.endOfFrame;
    if (!mounted) return;
    final leave = await showSheet<bool>(
      context,
      title: same ? 'Tu correo ya está confirmado' : 'Ya estás dentro',
      text: same
          ? 'No hace falta usar ese enlace: ya entraste con esta cuenta.'
          : 'Entraste como $email. Ese enlace es de otra cuenta o para elegir otra contraseña: no cambiamos de cuenta sin preguntarte.',
      children: (_, close) => same
          ? [Button('Entendido', onTap: close)]
          : [
              Button('Seguir como $email', onTap: close),
              Button('Cerrar sesión y usar el enlace', kind: Kind.outline, onTap: () => close(true)),
            ],
    );
    _asking = false;
    if (leave != true) return;
    // Primero sale; después queda el enlace para la entrada.
    await _signOut();
    widget.link.value = link;
  }

  @override
  Widget build(BuildContext context) => switch (_stage) {
    _Stage.home => Work(key: ValueKey(_who!.id), opening: _who!, onSignOut: _signOut),
    _Stage.entry => Entry(
      key: ValueKey(_confirmAgain),
      onEnter: _boot,
      onNotMine: () => _signOut(foreign: true),
      link: widget.link,
      confirmAgain: _confirmAgain,
    ),
    _Stage.retry => FullPage(
      side: 18,
      center: true,
      children: [
        NoSignal(
          title: _unreachable ? 'No hay conexión' : 'No pudimos abrir Reparto',
          text: _unreachable ? 'Revisa tus datos o el wifi. Vuelvo a probar sola.' : _message,
          onRetry: () => _load(again: true),
          onAuto: _load,
        ),
        const VersionLine(),
      ],
    ),
    _Stage.logout => FullPage(
      side: 22,
      center: true,
      children: [
        const BrandTitle('Cerrando ', 'sesión'),
        const T(
          'Si estás sin señal, se completará al reconectar. Tu ubicación y tus avisos ya se apagaron en este celular.',
        ),
        if (_message.isNotEmpty) T(_message, size: 15, color: Palette.of(context).muted),
        const VersionLine(),
      ],
    ),
    _Stage.loading => FullPage(
      side: 18,
      center: true,
      children: [
        Waiting(onRetry: () => unawaited(_load(again: true))),
        const VersionLine(),
      ],
    ),
  };
}

/// El trabajo: las tres pestañas y lo que se abre encima.
class Work extends StatefulWidget {
  const Work({super.key, required this.opening, required this.onSignOut});
  final Opening opening;
  final Future<void> Function() onSignOut;
  @override
  State<Work> createState() => _WorkState();
}

class _WorkState extends State<Work> {
  late final _home = Home(widget.opening, onSignedOut: () => unawaited(widget.onSignOut()));
  int _tab = 0, _from = 0;
  bool _joining = false, _offered = false;

  @override
  void initState() {
    super.initState();
    _home.addListener(_follow);
  }

  @override
  void dispose() {
    _home.dispose();
    super.dispose();
  }

  void _go(int tab) => setState(() {
    _from = _tab;
    _tab = tab;
  });

  /// Lo que se dice sin que lo pidan: «Te agregó…» y la versión nueva, de a una.
  Future<void> _follow() async {
    if (_joining || !mounted) return;
    if (_home.joined.isNotEmpty) {
      _joining = true;
      final stores = _home.joined;
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return;
      final seen = await showSheet<bool>(
        context,
        title: 'Te agregó ${stores.map((s) => s.name).join(' y ')}',
        text: 'Ya puedes recibir sus entregas. Si no vas a repartir para esta tienda, sal de ella en «Yo».',
        top: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          spacing: 6,
          children: [for (final s in stores) StoreTag(s.name, s.color)],
        ),
        children: (_, close) => [Button('Ver mis entregas', onTap: () => close(true))],
      );
      _joining = false;
      if (!mounted) return;
      if (seen ?? false) _go(0);
      _home.sawJoined();
    } else if (_home.update == UpdateState.available && !_offered && !fromPlay && _home.me.profile != null) {
      _joining = _offered = true;
      final notes = _home.release?.notes ?? '';
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted) return;
      await showSheet<void>(
        context,
        title: 'Hay una versión nueva de Reparto',
        text: '${notes.isEmpty ? '' : '$notes '}Se descarga, se comprueba y Android te pide instalarla.',
        children: (_, close) => [
          Button('Actualizar', icon: Glyph.down, onTap: _install),
          Button('Ahora no', kind: Kind.link, onTap: close),
        ],
      );
      _joining = false;
    }
  }

  Future<void> _install() async {
    final latest = await getRelease();
    if (latest.latest > phone.build) await installUpdate(latest);
  }

  void _showQr() => unawaited(Navigator.of(context).push(Push<void>((_) => MyCode(_home))));

  @override
  Widget build(BuildContext context) => PopScope(
    // «Atrás» en «Mi plata» o «Yo» vuelve a Hoy; en Hoy, la app queda al fondo.
    canPop: _tab == 0,
    onPopInvokedWithResult: (popped, _) {
      if (!popped) _go(0);
    },
    child: AskHost(
      child: ListenableBuilder(
        listenable: _home,
        builder: (context, _) {
          if (_home.me.profile == null) return ProfileEdit(_home, onSignOut: widget.onSignOut);
          final tab = switch (_tab) {
            0 => TodayTab(_home, onInstall: _install, onShowQr: _showQr),
            1 => CashTab(_home),
            _ => MeTab(_home, onInstall: _install, onSignOut: widget.onSignOut, onShowQr: _showQr),
          };
          return ColoredBox(
            color: Palette.of(context).bg,
            child: Column(
              children: [
                Expanded(
                  child: MediaQuery.removePadding(
                    context: context,
                    removeBottom: true,
                    child: _tab == _from
                        ? KeyedSubtree(key: ValueKey(_tab), child: tab)
                        : RiseIn(key: ValueKey(_tab), from: Offset(_tab > _from ? 40 : -40, 0), child: tab),
                  ),
                ),
                _Tabs(_tab, onTap: _go),
              ],
            ),
          );
        },
      ),
    ),
  );
}

/// Tres pestañas abajo: Hoy, Mi plata y Yo. La marca verde se desliza de una a otra.
class _Tabs extends StatelessWidget {
  const _Tabs(this.tab, {required this.onTap});
  final int tab;
  final ValueChanged<int> onTap;
  static const _all = [(Glyph.today, 'Hoy'), (Glyph.money, 'Mi plata'), (Glyph.me, 'Yo')];

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    return Container(
      padding: EdgeInsets.fromLTRB(10, 0, 10, MediaQuery.paddingOf(context).bottom),
      decoration: BoxDecoration(
        color: p.bg,
        border: Border(top: BorderSide(color: p.line)),
      ),
      child: Stack(
        children: [
          Positioned.fill(
            child: AnimatedAlign(
              duration: Duration(milliseconds: stillOf(context) ? 0 : 380),
              curve: bounce,
              alignment: Alignment(tab - 1.0, -1),
              child: FractionallySizedBox(
                widthFactor: 1 / 3,
                child: Container(
                  height: 37,
                  padding: const EdgeInsets.only(top: 7),
                  alignment: Alignment.center,
                  child: Container(
                    width: 56,
                    decoration: BoxDecoration(color: p.ok.bg, borderRadius: BorderRadius.circular(15)),
                  ),
                ),
              ),
            ),
          ),
          Row(
            children: [
              for (final (at, (glyph, label)) in _all.indexed)
                Expanded(
                  child: Press(
                    label: label,
                    role: PressRole.tab,
                    on: at == tab,
                    onTap: () => onTap(at),
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 66),
                      child: Column(
                        mainAxisAlignment: MainAxisAlignment.center,
                        spacing: 4,
                        children: [
                          SizedBox(
                            height: 26,
                            child: Center(
                              child: Icon24(glyph, color: at == tab ? p.link : p.muted, size: 23),
                            ),
                          ),
                          T(
                            label,
                            size: 15,
                            weight: at == tab ? 500 : 400,
                            color: at == tab ? p.link : p.muted,
                            grow: 1.3,
                          ),
                        ],
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ],
      ),
    );
  }
}
