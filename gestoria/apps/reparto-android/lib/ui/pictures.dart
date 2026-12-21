import 'dart:io';
import 'dart:math';

import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';

import '../client.dart';
import '../models.dart';
import '../phone.dart';
import '../photos.dart';
import 'controls.dart';
import 'icons.dart';
import 'theme.dart';

/* ----------------------------------------------------------------------- Sofi */

/// Sofi en el verde de gestorIA, con los dibujos de siempre: gira 118° el tono y baja un poco la
/// saturación, como `hue-rotate(118deg) saturate(.9)` de CSS (Filter Effects 1).
final _greener = ColorFilter.matrix(() {
  final c = cos(118 * pi / 180), s = sin(118 * pi / 180);
  const r = .213, g = .715, b = .072, k = .9;
  final turn = [
    [r + c * (1 - r) - s * r, g - c * g - s * g, b - c * b + s * (1 - b)],
    [r - c * r + s * .143, g + c * (1 - g) + s * .140, b - c * b - s * .283],
    [r - c * r - s * (1 - r), g - c * g + s * g, b + c * (1 - b) + s * b],
  ];
  final soft = [
    for (var i = 0; i < 3; i++)
      [
        for (final (j, w) in [r, g, b].indexed) w * (1 - k) + (i == j ? k : 0),
      ],
  ];
  return <double>[
    for (var i = 0; i < 3; i++) ...[
      for (var j = 0; j < 3; j++)
        [for (var m = 0; m < 3; m++) soft[i][m] * turn[m][j]].reduce((x, y) => x + y),
      0,
      0,
    ],
    0, 0, 0, 1, 0, //
  ];
}());

/// `atenta` acompaña cuando se espera; `triste` y `moto` se mueven, salvo con «reducir movimiento».
enum Sofi {
  attentive('sofi-atenta'),
  sad('sofi-triste'),
  scooter('sofi-moto');

  const Sofi(this.file);
  final String file;
}

class SofiFace extends StatelessWidget {
  const SofiFace(this.mood, {super.key, this.width, this.height});
  final Sofi mood;
  final double? width, height;
  @override
  Widget build(BuildContext context) => ExcludeSemantics(
    child: ColorFiltered(
      colorFilter: _greener,
      // Con «reducir movimiento», Flutter la deja sola en su primer cuadro.
      child: Image.asset('assets/${mood.file}.webp', width: width, height: height, fit: BoxFit.contain),
    ),
  );
}

/* ------------------------------------------------------------------- productos */

/// Una foto que pide sesión; mientras llega, o si no hay, [empty].
class SignedPhoto extends StatefulWidget {
  const SignedPhoto(this.path, {super.key, required this.size, required this.empty, this.label});
  final String? path;
  final double size;
  final Widget empty;
  final String? label;
  @override
  State<SignedPhoto> createState() => _SignedPhotoState();
}

class _SignedPhotoState extends State<SignedPhoto> {
  late Future<Uint8List?>? _bytes = _ask();
  Future<Uint8List?>? _ask() => widget.path == null ? null : photoOf(widget.path!);

  @override
  void didUpdateWidget(SignedPhoto old) {
    super.didUpdateWidget(old);
    if (old.path != widget.path) _bytes = _ask();
  }

  @override
  Widget build(BuildContext context) => FutureBuilder(
    future: _bytes,
    builder: (context, found) {
      final bytes = found.data;
      if (bytes == null) return widget.empty;
      return Image.memory(
        bytes,
        width: widget.size,
        height: widget.size,
        fit: BoxFit.cover,
        cacheWidth: (widget.size * MediaQuery.devicePixelRatioOf(context) * 1.4).round(),
        gaplessPlayback: true,
        semanticLabel: widget.label,
        excludeFromSemantics: widget.label == null,
        errorBuilder: (_, _, _) => widget.empty,
      );
    },
  );
}

/// La foto de un producto; sin ella, una caja con el color de la tienda.
class ProductPhoto extends StatelessWidget {
  const ProductPhoto(this.store, this.line, {super.key, required this.size, this.round = false});
  final Store store;
  final Line? line;
  final double size;
  final bool round;
  @override
  Widget build(BuildContext context) {
    final photo = line?.photoId;
    return ExcludeSemantics(
      child: ClipRRect(
        borderRadius: BorderRadius.circular(round ? size / 2 : 14),
        child: SignedPhoto(
          photo == null ? null : productPhoto(store.id, photo),
          size: size,
          empty: Container(
            width: size,
            height: size,
            color: storeColor(store.color),
            alignment: Alignment.center,
            child: const Icon24(Glyph.box, color: white),
          ),
        ),
      ),
    );
  }
}

/// La foto redonda de una parada: lo que entrega.
class OrderFace extends StatelessWidget {
  const OrderFace(this.store, this.order, {super.key, this.size = 46});
  final Store store;
  final Order order;
  final double size;
  @override
  Widget build(BuildContext context) => DecoratedBox(
    position: DecorationPosition.foreground,
    decoration: BoxDecoration(
      shape: BoxShape.circle,
      border: Border.all(color: Palette.of(context).line),
    ),
    child: ProductPhoto(store, order.lines.firstOrNull, size: size, round: true),
  );
}

/* --------------------------------------------------------------------- la cámara */

/// El lado más largo de lo que se manda: se lee bien un voucher o un número de envío. Pesa menos de
/// lo que acepta el servidor, y sale sin los datos de la cámara.
Future<String> shrinkProof(String path) async {
  try {
    return await phone.shrink(path, side: 1600, maxBytes: 1300000, qualities: const [82, 70, 55, 40]);
  } on PlatformException {
    throw HttpError(400, 'La foto pesa demasiado. Tómala otra vez, un poco más lejos.');
  }
}

/// Abre la cámara o la galería. Lanza [PlatformException] si no pudo.
Future<String?> pickPhoto({required bool camera}) async =>
    (await ImagePicker().pickImage(source: camera ? ImageSource.camera : ImageSource.gallery))?.path;

/// La foto que hay que tomar: con la cámara o de la galería, y «Volver a tomar».
class PhotoTaker extends StatefulWidget {
  const PhotoTaker(
    this.what, {
    super.key,
    required this.photo,
    required this.onPhoto,
    required this.ready,
    this.sub = '',
  });

  /// «de su captura», «del voucher».
  final String what;
  final String? photo;
  final ValueChanged<String> onPhoto;

  /// Lo que dice la foto lista.
  final String ready;

  /// Lo de abajo, antes de tomarla («La tienda lo revisa después»).
  final String sub;
  @override
  State<PhotoTaker> createState() => _PhotoTakerState();
}

class _PhotoTakerState extends State<PhotoTaker> {
  bool _busy = false;
  String _problem = '';

  Future<void> _take({required bool camera}) async {
    if (_busy) return;
    _busy = true;
    setState(() => _problem = '');
    try {
      final path = await pickPhoto(camera: camera);
      if (path == null) return;
      final ready = await shrinkProof(path);
      dropFile(path);
      if (mounted) widget.onPhoto(ready);
    } on HttpError catch (e) {
      if (mounted) setState(() => _problem = e.message);
    } catch (_) {
      if (mounted) {
        setState(
          () => _problem = camera
              ? 'No pudimos abrir la cámara. Puedes elegir una foto de tu galería.'
              : 'No pudimos abrir la foto. Tómala otra vez.',
        );
      }
    } finally {
      _busy = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), photo = widget.photo;
    final label = photo == null ? 'Tomar la foto ${widget.what}' : widget.ready;
    final sub = photo == null ? widget.sub : 'Volver a tomar';
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 8,
      children: [
        Press(
          label: photo == null ? label : '${widget.ready}. Volver a tomar la foto',
          onTap: () => _take(camera: true),
          child: Container(
            constraints: const BoxConstraints(minHeight: 64),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: photo == null ? p.soft : p.ok.bg,
              borderRadius: BorderRadius.circular(16),
            ),
            child: Row(
              spacing: 10,
              children: [
                if (photo == null)
                  SizedBox.square(
                    dimension: 40,
                    child: Center(child: Icon24(Glyph.cam, color: p.text, size: 24)),
                  )
                else
                  ClipRRect(
                    borderRadius: BorderRadius.circular(10),
                    child: Image.file(File(photo), width: 50, height: 50, cacheWidth: 200, fit: BoxFit.cover),
                  ),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      T(label, weight: 500, color: photo == null ? p.text : p.ok.fg),
                      if (sub.isNotEmpty) T(sub, size: 15, color: photo == null ? p.muted : p.ok.fg),
                    ],
                  ),
                ),
              ],
            ),
          ),
        ),
        Button('Elegir de la galería', kind: Kind.link, onTap: () => _take(camera: false)),
        if (_problem.isNotEmpty) Note(_problem, tone: Tone.bad, alert: true),
      ],
    );
  }
}
