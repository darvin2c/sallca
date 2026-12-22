import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../client.dart';
import '../day.dart';
import '../home.dart';
import '../models.dart';
import '../money.dart';
import '../phone.dart';
import '../vault.dart';
import 'controls.dart';
import 'icons.dart';
import 'theme.dart';
import 'today.dart';

/// «Mi plata»: por tienda, lo que le entrega y de qué cobros sale. Las cifras las cuenta el servidor
/// (las mismas de Caja): la app solo las dice.
class CashTab extends StatefulWidget {
  const CashTab(this.home, {super.key});
  final Home home;
  @override
  State<CashTab> createState() => _CashTabState();
}

class _CashTabState extends State<CashTab> {
  List<Cash>? _cash;
  bool _failed = false;

  /// De cuándo son las cifras guardadas que se ven; null si son las del servidor.
  DateTime? _savedAt;
  int _asked = 0;
  late int _queued = widget.home.queue.pending.length;
  late final Timer _every;

  @override
  void initState() {
    super.initState();
    unawaited(_recall());
    unawaited(_load());
    _every = Timer.periodic(const Duration(seconds: 10), (_) {
      if (life.active) unawaited(_load());
    });
    widget.home.queue.addListener(_moved);
  }

  @override
  void dispose() {
    _every.cancel();
    widget.home.queue.removeListener(_moved);
    super.dispose();
  }

  /// Algo se marcó o se envió: las cifras cambian.
  void _moved() {
    final now = widget.home.queue.pending.length;
    if (now == _queued) return;
    _queued = now;
    unawaited(_load());
  }

  /// Las últimas de hoy, mientras llegan las nuevas o si no hay señal.
  Future<void> _recall() async {
    final saved = await rememberedMoney(widget.home.who);
    if (!mounted || saved == null || _cash != null) return;
    setState(() {
      _cash = saved.stores;
      _savedAt = saved.savedAt;
    });
  }

  Future<void> _load() async {
    final turn = ++_asked;
    try {
      final found = (await request('/api/courier/money') as Json)['stores'] as List;
      if (!mounted || turn != _asked) return;
      setState(() {
        _cash = [for (final one in found) Cash(one as Json)];
        _savedAt = null;
        _failed = false;
      });
      unawaited(rememberMoney(widget.home.who, found));
    } catch (_) {
      if (mounted && turn == _asked) setState(() => _failed = true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final p = Palette.of(context), cash = _cash, days = widget.home.days;
    final views = [
      for (final one in cash ?? const <Cash>[])
        if (cashView(one) case final view?) (one, view),
    ];
    return BarStyle(
      child: Padding(
        padding: EdgeInsets.only(top: MediaQuery.paddingOf(context).top),
        child: RefreshIndicator(
          onRefresh: _load,
          color: green,
          child: ListView(
            padding: const EdgeInsets.only(bottom: 24),
            children: [
              Top('Mi plata hoy', days.isEmpty ? 'Hoy' : dayTitle(days.first.today), soft: true),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  spacing: 24,
                  children: [
                    if (cash == null && !_failed) const T('Contando tu plata…'),
                    if (_failed)
                      Note(
                        cash == null
                            ? 'No pudimos contar tu plata. Revisa tu conexión.'
                            : _savedAt == null
                            ? 'Sin conexión: estas cifras pueden estar atrasadas.'
                            : 'Sin conexión: estas cifras son de ${atClock('$_savedAt').substring(2)}',
                        tone: Tone.warnBox,
                        alert: true,
                        children: [
                          Button('Volver a intentar', kind: Kind.solid, compact: true, onTap: _load),
                        ],
                      ),
                    if (cash != null && widget.home.me.stores.isEmpty)
                      const T('Todavía no repartes para ninguna tienda.')
                    else if (cash != null && views.isEmpty)
                      const T('Hoy todavía no cobraste nada.'),
                    for (final (one, view) in views) _store(context, one, view),
                    T(
                      'La tienda te recibe la plata en Caja. Aquí solo ves lo que dice su cuenta.',
                      size: 15,
                      color: p.muted,
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _store(BuildContext context, Cash one, CashView view) {
    final p = Palette.of(context), currency = one.store.currency;
    final today = [...one.collected.where((c) => !c.received)];
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      spacing: 22,
      children: [
        // La cifra que viene a ver, primero y sola.
        Column(
          crossAxisAlignment: CrossAxisAlignment.stretch,
          spacing: 2,
          children: [
            if (view.amount case final amount?) ...[
              T(view.title, size: 15, color: p.muted),
              Amount(money(amount, currency)),
            ] else ...[
              StoreTag(one.store.name, one.store.color),
              T(view.title, size: 20, weight: 600),
            ],
            for (final line in view.received) T(line, size: 15, color: p.muted),
          ],
        ),
        if (view.amount != null && (today.isNotEmpty || one.earlierCents > 0))
          Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            spacing: 10,
            children: [
              Heading(today.isEmpty ? 'Por entregar' : 'Cobrado hoy'),
              Column(
                children: [
                  for (final c in today)
                    _line(
                      p,
                      shortName(c.customerName),
                      '${c.number} · ${clockText(c.at)}',
                      money(c.cents, currency),
                    ),
                  if (one.earlierCents > 0) _line(p, 'De otros días', '', money(one.earlierCents, currency)),
                ],
              ),
            ],
          ),
        if (view.direct case final direct?) Note(direct, icon: Glyph.wallet),
      ],
    );
  }

  /// Un cobro: quién, cuándo y cuánto.
  Widget _line(Palette p, String title, String sub, String right) => MergeSemantics(
    child: Container(
      constraints: const BoxConstraints(minHeight: 60),
      padding: const EdgeInsets.symmetric(vertical: 6),
      child: Row(
        spacing: 14,
        children: [
          SizedBox(
            width: 28,
            child: Center(child: Icon24(Glyph.cash, color: p.muted, size: 22)),
          ),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                T(title, weight: 500),
                if (sub.isNotEmpty) T(sub, size: 15, color: p.muted),
              ],
            ),
          ),
          T(right, size: 15, weight: 500),
        ],
      ),
    ),
  );
}
