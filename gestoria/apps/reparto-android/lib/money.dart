/// Los importes de una tienda: en la unidad menor de su moneda, como enteros. Son las cuentas de
/// `apps/api/src/money.ts`; `courier-contract.test.ts` comprueba que las dos digan lo mismo.
library;

/// Las monedas que no llevan dos decimales, como las cuenta el servidor (`Intl` de Node).
const _digits = {
  'AFN': 0,
  'ALL': 0,
  'BHD': 3,
  'BIF': 0,
  'CLP': 0,
  'COP': 0,
  'DJF': 0,
  'GNF': 0,
  'HUF': 0,
  'IDR': 0,
  'IQD': 0,
  'IRR': 0,
  'ISK': 0,
  'JOD': 3,
  'JPY': 0,
  'KMF': 0,
  'KPW': 0,
  'KRW': 0,
  'KWD': 3,
  'LAK': 0,
  'LBP': 0,
  'LYD': 3,
  'MGA': 0,
  'MMK': 0,
  'OMR': 3,
  'PKR': 0,
  'PYG': 0,
  'RWF': 0,
  'SLL': 0,
  'SOS': 0,
  'SYP': 0,
  'TND': 3,
  'UGX': 0,
  'VND': 0,
  'VUV': 0,
  'XAF': 0,
  'XOF': 0,
  'XPF': 0,
  'YER': 0,
};

int fractionDigits(String currency) => _digits[currency] ?? 2;

int _pow10(int digits) => [1, 10, 100, 1000][digits];

/// «S/»: el símbolo como lo escribe es-PE; las demás monedas van con su código.
String currencySymbol(String currency) => currency == 'PEN' ? 'S/' : currency;

/// «1,299.50»: la cifra sin su símbolo; sin decimales si son cero.
String amountText(int cents, String currency) {
  final digits = fractionDigits(currency), unit = _pow10(digits), abs = cents.abs();
  final whole = '${abs ~/ unit}'.replaceAllMapped(RegExp(r'\B(?=(\d{3})+$)'), (_) => ',');
  final rest = abs % unit;
  return rest == 0 ? whole : '$whole.${'$rest'.padLeft(digits, '0')}';
}

/// «S/ 152», con el espacio que no se parte.
String money(int cents, String currency) =>
    '${cents < 0 ? '-' : ''}${currencySymbol(currency)}\u00a0${amountText(cents, currency)}';

/// Lo que escribe una persona («129.90», «129,90»), en la unidad menor; null si no se lee.
int? parseMoney(String text, String currency) {
  final clean = text.trim().replaceFirst(RegExp(r'^[^\d-]+'), '').replaceAll(RegExp(r'\s+'), '');
  final digits = fractionDigits(currency);
  final match = RegExp(r'^(\d{1,9})(?:[.,](\d+))?$').firstMatch(clean);
  if (match == null) return null;
  final decimals = match[2] ?? '';
  if (decimals.length > digits) return null;
  return int.parse(match[1]!) * _pow10(digits) + (int.tryParse(decimals.padRight(digits, '0')) ?? 0);
}
