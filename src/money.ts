/**
 * Money helpers. All amounts inside the app are integers in minor units
 * (paise, cents, pence) so sums never drift. Only 2-decimal currencies are offered.
 */

export const CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD', 'AUD', 'CAD'] as const;
export type Currency = (typeof CURRENCIES)[number];

const CURRENCY_TOKEN = /(?:₹|rs\.?|inr|usd|eur|gbp|aed|sgd|aud|cad|\$|€|£)/gi;

/** Characters OCR commonly confuses with digits, mapped to the digit. */
const DIGIT_LOOKALIKES: Record<string, string> = { O: '0', o: '0', D: '0', Q: '0', l: '1', I: '1', '|': '1', i: '1', S: '5', s: '5', B: '8', Z: '2', z: '2' };

/**
 * Parse a money string as printed on a receipt, tolerating OCR noise.
 * Returns minor units (e.g. "1,865.00" -> 186500) or null if it is not an amount.
 *
 * Handles: currency symbols/codes, Indian and Western thousands grouping,
 * comma decimals ("12,50"), stray spaces ("120 .00"), O/0 and l/1 confusion,
 * leading/trailing minus and accounting brackets.
 */
export function parseAmount(raw: string): number | null {
  let s = raw.trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) {
    negative = true;
    s = s.slice(1, -1);
  }
  s = s.replace(CURRENCY_TOKEN, '').trim();
  if (/^[-–—~]/.test(s)) {
    negative = true;
    s = s.replace(/^[-–—~]+/, '');
  }
  if (/[-–—]$/.test(s)) {
    negative = true;
    s = s.replace(/[-–—]+$/, '');
  }
  s = s.replace(/\s+/g, '');
  if (!s) return null;
  // Must contain at least one real digit; letters are only allowed as digit lookalikes.
  if (!/\d/.test(s)) return null;
  s = s.replace(/[OoDQlIi|SsBZz]/g, (c) => DIGIT_LOOKALIKES[c] ?? c);
  if (!/^[\d.,']+$/.test(s)) return null;
  s = s.replace(/'/g, ',');
  s = s.replace(/^[.,]+|[.,]+$/g, (m, offset: number) => (offset === 0 && m === '.' ? '0.' : ''));

  const lastDot = s.lastIndexOf('.');
  const lastComma = s.lastIndexOf(',');
  let intPart: string;
  let fracPart = '';
  if (lastDot >= 0 && lastComma >= 0) {
    const dec = Math.max(lastDot, lastComma);
    intPart = s.slice(0, dec).replace(/[.,]/g, '');
    fracPart = s.slice(dec + 1);
  } else if (lastComma >= 0 || lastDot >= 0) {
    const sep = lastComma >= 0 ? ',' : '.';
    const parts = s.split(sep);
    const tail = parts[parts.length - 1];
    if (parts.length > 2) {
      // "1,23,456" grouping, or OCR turning "1,865.00" into "1.865.00"
      if (tail.length === 3) {
        intPart = parts.join('');
      } else {
        intPart = parts.slice(0, -1).join('');
        fracPart = tail;
      }
    } else if (tail.length === 3 && parts[0] !== '0' && parts[0].length <= 3) {
      intPart = parts.join(''); // thousands separator: "1,865" / "1.865"
    } else {
      intPart = parts[0];
      fracPart = tail;
    }
  } else {
    intPart = s;
  }
  if (!/^\d*$/.test(intPart) || !/^\d*$/.test(fracPart)) return null;
  if (fracPart.length > 2) {
    // Round anything finer than minor units.
    const value = Number(`${intPart || '0'}.${fracPart}`);
    const minor = Math.round(value * 100);
    return negative ? -minor : minor;
  }
  const minor = Number(intPart || '0') * 100 + Number((fracPart + '00').slice(0, 2));
  return negative && minor !== 0 ? -minor : minor;
}

/** Convert a user-typed decimal like "12.5" into minor units; empty/invalid -> null. */
export function inputToMinor(value: string): number | null {
  if (!value.trim()) return null;
  return parseAmount(value);
}

export function minorToInput(minor: number): string {
  return (minor / 100).toFixed(2);
}

const formatters = new Map<string, Intl.NumberFormat>();

export function formatMoney(minor: number, currency: Currency, locale = 'en-IN'): string {
  const key = `${locale}|${currency}`;
  let f = formatters.get(key);
  if (!f) {
    f = new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 });
    formatters.set(key, f);
  }
  return f.format(minor / 100);
}

export function localeFor(currency: Currency): string {
  switch (currency) {
    case 'INR':
      return 'en-IN';
    case 'GBP':
      return 'en-GB';
    case 'EUR':
      return 'en-IE';
    case 'AED':
      return 'en-AE';
    case 'SGD':
      return 'en-SG';
    case 'AUD':
      return 'en-AU';
    case 'CAD':
      return 'en-CA';
    default:
      return 'en-US';
  }
}
