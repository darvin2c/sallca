import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';

import '../client.dart';
import '../config.dart';
import '../day.dart';
import '../home.dart';
import '../models.dart';
import '../phone.dart';
import '../photos.dart';
import '../trip.dart';
import 'brand.dart';
import 'controls.dart';
import 'icons.dart';
import 'motion.dart';
import 'pictures.dart';
import 'stop.dart' show QrView;
import 'theme.dart';

/// «Yo»: su perfil, «Mi QR», sus tiendas, avisos, ubicación, versión y cerrar sesión.
class MeTab extends StatelessWidget {
  const MeTab(
    this.home, {
    super.key,
    required this.onInstall,
    required this.onSignOut,
    required this.onShowQr,
  });
  final Home home;
  final Future<void> Function() onInstall, onSignOut;
  final VoidCallback onShowQr;

  void _leave(BuildContext context, Store store) => unawaited(
    showSheet<void>(
      context,
      title: '¿Salir de ${store.name}?',
      text: 'Tus pedidos quedarán para que la tienda los reasigne.',
      children: (context, close) => [
        Button(
          'Salir de la tienda',
          kind: Kind.solid,
          onTap: () async {
            await request('/api/courier/stores/${store.id}/leave', method: 'POST');
            home.setMe(Me(await request('/api/courier/me') as Json));
            close();
          },
        ),
        Button('Seguir en la tienda', kind: Kind.link, onTap: close),
      ],
    ),
  );

  @override
  Widget build(BuildContext context) => ListenableBuilder(
    listenable: home,
    builder: (context, _) {
      final p = Palette.of(context), me = home.me, notices = home.notices;
      final name = me.profile?.name ?? me.name;
      final ride = [me.profile?.vehicle, me.profile?.plate].where((s) => s?.isNotEmpty ?? false).join(' · ');
      return BarStyle(
        child: Padding(
          padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
          child: ListView(
            padding: const EdgeInsets.fromLTRB(20, 2, 20, 24),
            children: [
              const SizedBox(
                height: 46,
                child: Align(alignment: Alignment.centerLeft, child: Logo()),
              ),
              Column(
                crossAxisAlignment: CrossAxisAlignment.stretch,
                spacing: 16,
                children: [
                  Row(
                    spacing: 16,
                    children: [
                      _MyFace(name, photo: me.profile?.photo ?? false, size: 60),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            T(name, size: 23, weight: 600, height: 29, spacing: -.5, header: true),
                            if (ride.isNotEmpty) T(ride, size: 15, color: p.muted),
                            T(me.email, size: 15, color: p.muted),
                          ],
                        ),
                      ),
                    ],
                  ),
                  Button('Mostrar mi QR', icon: Glyph.qr, onTap: onShowQr),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    spacing: 10,
                    children: [
                      const Heading('Mis tiendas'),
                      Column(
                        crossAxisAlignment: CrossAxisAlignment.stretch,
                        children: [
                          for (final store in me.stores)
                            ConstrainedBox(
                              constraints: const BoxConstraints(minHeight: 60),
                              child: Row(
                                spacing: 10,
                                children: [
                                  Expanded(
                                    child: Align(
                                      alignment: Alignment.centerLeft,
                                      child: StoreTag(store.name, store.color, size: 17, face: 40),
                                    ),
                                  ),
                                  if (store.team)
                                    const Tag('Eres de su equipo')
                                  else
                                    ConstrainedBox(
                                      // Con letra grande se encoge el botón, no el nombre de la tienda.
                                      constraints: BoxConstraints(
                                        maxWidth: MediaQuery.textScalerOf(context).scale(1) > 1.5 ? 124 : 180,
                                      ),
                                      child: Button(
                                        'Salir de la tienda',
                                        kind: Kind.soft,
                                        small: 44,
                                        hint: 'Dejas de repartir para ${store.name}',
                                        onTap: () => _leave(context, store),
                                      ),
                                    ),
                                ],
                              ),
                            ),
                          if (me.stores.isEmpty)
                            const Padding(
                              padding: EdgeInsets.symmetric(vertical: 16),
                              child: T(
                                'Todavía no tienes tiendas. Muestra tu QR en la tienda para que te agreguen.',
                                size: 15,
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      _Line(
                        Glyph.me,
                        'Editar mi perfil',
                        'Foto, nombre, con qué repartes y placa',
                        onTap: () => Navigator.of(context).push(Push<void>((_) => ProfileEdit(home))),
                      ),
                      if (notices.shown)
                        _Line(
                          Glyph.bell,
                          'Avisos de entregas',
                          notices.active ? 'Activados en este celular' : 'Apagados en este celular',
                          right: Semantics(
                            label: 'Avisos de entregas',
                            child: Switch(
                              value: notices.active,
                              onChanged: (on) => unawaited(on ? notices.enable() : notices.disable()),
                              activeTrackColor: green,
                              activeThumbColor: white,
                              inactiveThumbColor: white,
                              inactiveTrackColor: const Color(0xffa1a1aa),
                              trackOutlineColor: const WidgetStatePropertyAll(Color(0x00000000)),
                            ),
                          ),
                        ),
                      if (notices.problem.isNotEmpty) Problem(notices.problem),
                      const _Line(Glyph.pin, 'Ubicación', 'Solo desde «Salí» hasta tu última entrega'),
                      _version(p),
                    ],
                  ),
                  Row(
                    mainAxisAlignment: MainAxisAlignment.spaceBetween,
                    children: [
                      Flexible(
                        child: Transform.translate(
                          offset: const Offset(-12, 0),
                          child: Button('Cerrar sesión', kind: Kind.link, icon: Glyph.out, onTap: onSignOut),
                        ),
                      ),
                      if (webApp != null)
                        Flexible(
                          child: Transform.translate(
                            offset: const Offset(12, 0),
                            child: Button(
                              'Cerrar mi cuenta',
                              kind: Kind.link,
                              onTap: () => unawaited(phone.openUrl('$webApp/account')),
                            ),
                          ),
                        ),
                    ],
                  ),
                ],
              ),
            ],
          ),
        ),
      );
    },
  );

  Widget _version(Palette p) {
    final title = 'Versión ${phone.version}';
    if (fromPlay) return _Line(Glyph.down, title, 'Se actualiza desde Google Play');
    return switch (home.update) {
      UpdateState.none => _Line(
        Glyph.down,
        title,
        home.release == null ? 'Buscando si hay una nueva…' : 'Estás al día',
        right: home.release == null ? null : Tag('Al día', tint: p.ok),
      ),
      final found => _Line(
        Glyph.down,
        title,
        found == UpdateState.required ? 'Tu app es antigua: actualízala' : 'Hay una versión nueva',
        right: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 160),
          child: Button('Actualizar', compact: true, onTap: onInstall),
        ),
      ),
    };
  }
}

class _Line extends StatelessWidget {
  const _Line(this.glyph, this.title, this.sub, {this.right, this.onTap});
  final Glyph glyph;
  final String title, sub;
  final Widget? right;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context);
    final row = Container(
      constraints: const BoxConstraints(minHeight: 56),
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        spacing: 12,
        children: [
          Icon24(glyph, color: p.text),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                T(title, weight: 500),
                T(sub, size: 15, color: p.muted),
              ],
            ),
          ),
          if (right case final right?) right else if (onTap != null) Icon24(Glyph.go, color: p.muted),
        ],
      ),
    );
    return onTap == null ? row : Press(label: '$title, $sub', onTap: onTap, child: row);
  }
}

/// Su foto redonda; sin ella, sus iniciales.
class _MyFace extends StatelessWidget {
  const _MyFace(this.name, {required this.photo, required this.size});
  final String name;
  final bool photo;
  final double size;
  @override
  Widget build(BuildContext context) => ClipOval(
    child: SignedPhoto(
      photo ? profilePhoto : null,
      key: ValueKey(photoTurn),
      size: size,
      label: 'Mi foto',
      empty: Container(
        width: size,
        height: size,
        color: Palette.of(context).track,
        alignment: Alignment.center,
        child: ExcludeSemantics(child: T(initials(name), size: 20, weight: 500, grow: 1)),
      ),
    ),
  );
}

/* ------------------------------------------------------------------------ Mi QR */

/// «Mi QR»: el código que la tienda escanea para agregarlo. Vence a los 5 minutos y sirve una vez.
class MyCode extends StatefulWidget {
  const MyCode(this.home, {super.key});
  final Home home;
  @override
  State<MyCode> createState() => _MyCodeState();
}

class _MyCodeState extends State<MyCode> {
  static const _lasts = Duration(minutes: 5);
  String? _code;
  DateTime _expires = DateTime.now();
  String _error = '';
  late final Timer _clock;

  @override
  void initState() {
    super.initState();
    unawaited(_generate());
    _clock = Timer.periodic(const Duration(seconds: 1), (_) => setState(() {}));
    widget.home.addListener(_added);
  }

  @override
  void dispose() {
    _clock.cancel();
    widget.home.removeListener(_added);
    super.dispose();
  }

  /// La tienda ya lo agregó: «Te agregó…» se ve enseguida.
  void _added() {
    final route = ModalRoute.of(context);
    if (widget.home.joined.isNotEmpty && (route?.isCurrent ?? false)) Navigator.of(context).pop();
  }

  Future<void> _generate() async {
    setState(() {
      _code = null;
      _error = '';
    });
    try {
      final found = await request('/api/courier/pairing', method: 'POST') as Json;
      if (!mounted) return;
      setState(() {
        _code = found['code'] as String;
        _expires = DateTime.parse(found['expiresAt'] as String);
      });
    } catch (e) {
      if (mounted) setState(() => _error = messageOf(e));
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), code = _code;
    final wait = _expires.difference(DateTime.now()), left = wait.isNegative ? Duration.zero : wait;
    return FullPage(
      side: 18,
      children: [
        const Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [BackTo('Yo'), Logo()]),
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 6,
          children: [
            const T('Mi QR', size: 22, weight: 500, height: 28, spacing: -.4, header: true),
            T(
              'Muéstraselo a la persona que administra la tienda. Te agrega en el momento, sin enlaces.',
              color: p.muted,
            ),
          ],
        ),
        if (code != null && left > Duration.zero)
          Padding(
            padding: const EdgeInsets.symmetric(horizontal: 22, vertical: 16),
            child: Column(
              spacing: 16,
              children: [
                QrView(qrOf(code), side: 208, label: 'Código QR presencial'),
                // En dos grupos, para leerlo en voz alta.
                SelectionArea(
                  child: T(
                    code.length > 4 ? '${code.substring(0, 4)} ${code.substring(4)}' : code,
                    size: 34,
                    weight: 600,
                    family: 'GeistMono',
                    spacing: 4.8,
                    grow: 1.2,
                    say: code.split('').join(' '),
                  ),
                ),
                Column(
                  spacing: 8,
                  children: [
                    ExcludeSemantics(
                      child: ClipRRect(
                        borderRadius: BorderRadius.circular(3),
                        child: Container(
                          height: 6,
                          color: p.track,
                          alignment: Alignment.centerLeft,
                          child: FractionallySizedBox(
                            widthFactor: (left.inMilliseconds / _lasts.inMilliseconds).clamp(0, 1),
                            child: const ColoredBox(color: green, child: SizedBox.expand()),
                          ),
                        ),
                      ),
                    ),
                    T(
                      'Sirve una vez. Vence en ${(left.inSeconds / 60).ceil().clamp(1, 5)} min.',
                      size: 15,
                      color: p.muted,
                    ),
                  ],
                ),
              ],
            ),
          )
        else if (code != null)
          const T('El código venció.')
        else if (_error.isEmpty)
          Padding(
            padding: const EdgeInsets.all(60),
            child: Center(child: Spinner(color: p.link, size: 32)),
          ),
        if (_error.isNotEmpty) Problem(_error),
        const Spacer(),
        Button('Generar otro código', kind: Kind.outline, onTap: _generate),
      ],
    );
  }
}

/// «‹ Yo»: la única flecha de una pantalla que se abrió desde una pestaña.
class BackTo extends StatelessWidget {
  const BackTo(this.where, {super.key});
  final String where;
  @override
  Widget build(BuildContext context) => Press(
    label: 'Volver a $where',
    onTap: () => Navigator.of(context).pop(),
    child: Container(
      constraints: const BoxConstraints(minHeight: 56, minWidth: 76),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        spacing: 6,
        children: [
          Icon24(Glyph.back, color: Palette.of(context).text, size: 24),
          T(where, size: 17, weight: 500),
        ],
      ),
    ),
  );
}

/* --------------------------------------------------------------------- Mi perfil */

/// Completar el perfil la primera vez, o cambiarlo desde «Yo». [onSignOut]: la primera vez no hay
/// «Yo», y se puede salir desde aquí (celular compartido, otra cuenta).
class ProfileEdit extends StatefulWidget {
  const ProfileEdit(this.home, {super.key, this.onSignOut});
  final Home home;
  final Future<void> Function()? onSignOut;
  @override
  State<ProfileEdit> createState() => _ProfileEditState();
}

class _ProfileEditState extends State<ProfileEdit> {
  late final Me _me = widget.home.me;
  late String _name = _me.profile?.name ?? _me.name;
  late String _vehicle = _me.profile?.vehicle ?? '', _plate = _me.profile?.plate ?? '';
  late bool _photo = _me.profile?.photo ?? false;

  /// La foto elegida la primera vez: el servidor pide primero el nombre, así que sube al guardar.
  String? _draft;
  String _problem = '';

  bool get _first => _me.profile == null;

  Future<Me> _send(String path) async {
    final bytes = await File(path).readAsBytes();
    return Me(await request(profilePhoto, method: 'POST', data: bytes) as Json);
  }

  Future<void> _choose({required bool camera}) async {
    setState(() => _problem = '');
    try {
      final picked = await pickPhoto(camera: camera);
      if (picked == null) return;
      final small = await phone.shrink(picked, side: 720, maxBytes: 1300000, qualities: const [78, 60]);
      dropFile(picked);
      if (_first) return setState(() => _draft = small);
      final me = await _send(small);
      dropFile(small);
      forgetPhotos();
      widget.home.setMe(me);
      if (mounted) setState(() => _photo = true);
    } on PlatformException {
      if (mounted) setState(() => _problem = 'No pudimos abrir la foto. Prueba con otra o usa la cámara.');
    } catch (e) {
      if (mounted) setState(() => _problem = messageOf(e));
    }
  }

  void _ask() => unawaited(
    showSheet<void>(
      context,
      title: 'Tu foto',
      children: (context, close) => [
        Button(
          'Tomar una foto',
          icon: Glyph.cam,
          onTap: () {
            close();
            unawaited(_choose(camera: true));
          },
        ),
        Button(
          'Elegir de la galería',
          kind: Kind.outline,
          compact: true,
          onTap: () {
            close();
            unawaited(_choose(camera: false));
          },
        ),
      ],
    ),
  );

  Future<void> _save() async {
    final navigator = Navigator.of(context), first = _first;
    var me = Me(
      await request(
        '/api/courier/profile',
        method: 'PATCH',
        data: {'name': _name.trim(), 'vehicle': _vehicle.trim(), 'plate': _plate.toUpperCase().trim()},
      ) as Json,
    );
    // Con el nombre ya guardado, la foto elegida. Si no sube, el perfil queda y se dice.
    var lost = false;
    if (_draft case final draft?) {
      try {
        me = await _send(draft);
        forgetPhotos();
        dropFile(draft);
      } catch (_) {
        lost = true;
      }
    }
    widget.home.setMe(me);
    if (lost) {
      unawaited(
        showSheet<void>(
          // ignore: use_build_context_synchronously, el navegador sigue aunque esta pantalla se vaya
          navigator.context,
          title: 'Tu foto no subió',
          text: 'Tu perfil quedó guardado. Vuelve a poner tu foto en «Yo».',
          children: (_, close) => [Button('Entendido', onTap: close)],
        ),
      );
    } else if (!first && mounted) {
      navigator.pop();
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), draft = _draft;
    return AnimatedPadding(
      duration: Duration.zero,
      padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
      child: FullPage(
        side: 22,
        top: 8,
        children: [
          if (!_first) const Align(alignment: Alignment.centerLeft, child: BackTo('Yo')),
          if (_first)
            const BrandTitle('Completa tu perfil de ', 'repartidor')
          else
            const T('Mi perfil', size: 31, weight: 500, spacing: -1, header: true),
          T(
            'Lo llenas una vez y vale para todas tus tiendas. Cada tienda ve tu nombre y tu foto antes de agregarte.',
            color: p.muted,
          ),
          Press(
            label: draft != null || _photo
                ? 'Cambiar tu foto'
                : 'Tu foto: tomar una foto o elegir de la galería',
            onTap: _ask,
            child: Row(
              spacing: 14,
              children: [
                if (draft != null)
                  ClipOval(
                    child: Image.file(File(draft), width: 84, height: 84, cacheWidth: 300, fit: BoxFit.cover),
                  )
                else if (_photo)
                  _MyFace(_name, photo: true, size: 84)
                else
                  CustomPaint(
                    painter: _Dashed(p.muted),
                    child: SizedBox.square(
                      dimension: 84,
                      child: Center(child: Icon24(Glyph.cam, color: p.text, size: 30)),
                    ),
                  ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      const T('Tu foto', weight: 500),
                      T(
                        draft != null
                            ? 'Se sube al guardar. Tócala para cambiarla.'
                            : _photo
                            ? 'Tócala para cambiarla'
                            : 'Tomar una foto o elegir de la galería',
                        size: 15,
                        color: p.muted,
                      ),
                    ],
                  ),
                ),
              ],
            ),
          ),
          if (_problem.isNotEmpty) Problem(_problem),
          Field(
            'Tu nombre',
            value: _name,
            onChanged: (text) => setState(() => _name = text),
            max: 80,
            capitals: TextCapitalization.words,
            fill: const [AutofillHints.name],
          ),
          Field(
            'Con qué repartes',
            value: _vehicle,
            onChanged: (text) => _vehicle = text,
            max: 60,
            capitals: TextCapitalization.sentences,
            hint: 'Moto Honda Wave',
          ),
          Field(
            'Placa, si corresponde',
            value: _plate,
            onChanged: (text) => _plate = text,
            max: 10,
            plain: true,
            capitals: TextCapitalization.characters,
            done: () => FocusManager.instance.primaryFocus?.unfocus(),
          ),
          const Spacer(),
          Button('Guardar perfil', disabled: _name.trim().isEmpty, onTap: _save),
          if (widget.onSignOut case final out?)
            Button('Cerrar sesión', kind: Kind.link, icon: Glyph.out, onTap: out),
        ],
      ),
    );
  }
}

/// El borde a trazos de la foto que falta.
class _Dashed extends CustomPainter {
  _Dashed(this.color);
  final Color color;
  @override
  void paint(Canvas canvas, Size size) {
    final ring = Path()..addOval((Offset.zero & size).deflate(1));
    final metric = ring.computeMetrics().first, step = metric.length / 40;
    final paint = Paint()
      ..color = color
      ..style = PaintingStyle.stroke
      ..strokeWidth = 2;
    for (var i = 0; i < 40; i++) {
      canvas.drawPath(metric.extractPath(i * step, (i + .6) * step), paint);
    }
  }

  @override
  bool shouldRepaint(_Dashed old) => old.color != color;
}
