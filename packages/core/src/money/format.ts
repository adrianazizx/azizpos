import { big, divRound, num, type RoundingMode } from './round';
import { type Currency, type Money } from './money';

/** How SYP amounts are typed and shown. Storage is the same either way. */
export type SypUnit = 'new' | 'old';
/** Western (0-9) or Arabic-Indic digits. */
export type DigitStyle = 'latn' | 'arab';

const ARABIC_INDIC = '٠١٢٣٤٥٦٧٨٩';
const EXTENDED_ARABIC_INDIC = '۰۱۲۳۴۵۶۷۸۹';
const AR_DECIMAL = '٫';
const AR_GROUP = '٬';

/** Replace Arabic-Indic and Persian digits and separators with ASCII equivalents. */
export function normalizeDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    const a = ARABIC_INDIC.indexOf(ch);
    const e = EXTENDED_ARABIC_INDIC.indexOf(ch);
    if (a >= 0) out += String(a);
    else if (e >= 0) out += String(e);
    else if (ch === AR_DECIMAL) out += '.';
    else if (ch === AR_GROUP || ch === '،') out += ',';
    else out += ch;
  }
  return out;
}

/** Replace ASCII digits and separators with Arabic-Indic ones. */
export function toArabicDigits(text: string): string {
  let out = '';
  for (const ch of text) {
    if (ch >= '0' && ch <= '9') out += ARABIC_INDIC[ch.charCodeAt(0) - 48];
    else if (ch === '.') out += AR_DECIMAL;
    else if (ch === ',') out += AR_GROUP;
    else out += ch;
  }
  return out;
}

/**
 * Parse a decimal string into an integer scaled by 10^scale.
 * Accepts Arabic-Indic digits, thousands separators and a leading sign.
 * Extra decimals beyond `scale` are rounded with `mode`.
 * Returns null for anything that is not a plain number.
 */
export function parseDecimal(text: string, scale: number, mode: RoundingMode = 'half-up'): bigint | null {
  const s = normalizeDigits(text).trim().replace(/[\s,_]/g, '');
  const m = /^([+-]?)(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[2] === '' && (m[3] ?? '') === '')) return null;
  const sign = m[1] === '-' ? -1n : 1n;
  const intPart = m[2] === '' ? '0' : (m[2] as string);
  const frac = m[3] ?? '';
  const digits = BigInt(intPart + frac);
  const value = sign * digits;
  const fracLen = frac.length;
  if (fracLen <= scale) return value * 10n ** BigInt(scale - fracLen);
  return divRound(value, 10n ** BigInt(fracLen - scale), mode);
}

/** Minor units per typed unit: in old-pound mode one typed unit = one minor unit. */
function typedScale(currency: Currency, sypUnit: SypUnit): number {
  return currency === 'SYP' && sypUnit === 'old' ? 0 : 2;
}

/**
 * Parse what a user typed into Money.
 * Example E8: "28,800" in old-pound mode -> 28800 minor (= 288.00 new pounds).
 */
export function parseMoney(text: string, currency: Currency, sypUnit: SypUnit = 'new'): Money | null {
  const v = parseDecimal(text, typedScale(currency, sypUnit));
  if (v === null) return null;
  if (v > BigInt(Number.MAX_SAFE_INTEGER) || v < BigInt(Number.MIN_SAFE_INTEGER)) return null;
  return { currency, minor: num(v) };
}

function group(intDigits: string): string {
  return intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export interface FormatOptions {
  readonly sypUnit?: SypUnit;
  readonly digits?: DigitStyle;
  /** Append the currency label. Default true. */
  readonly withCurrency?: boolean;
  /** Label language. Default 'ar'. */
  readonly lang?: 'ar' | 'en';
}

export const CURRENCY_LABELS: Record<'ar' | 'en', Record<Currency, string>> = {
  ar: { USD: '$', SYP: 'ل.س' },
  en: { USD: '$', SYP: 'SYP' },
};

/** Format an integer scaled by 10^decimals with grouping. */
export function formatScaled(value: bigint, decimals: number): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const s = abs.toString().padStart(decimals + 1, '0');
  const intPart = decimals > 0 ? s.slice(0, -decimals) : s;
  const frac = decimals > 0 ? s.slice(-decimals) : '';
  return (negative ? '-' : '') + group(intPart) + (frac ? '.' + frac : '');
}

/**
 * Format money for display.
 *  USD: 1,234.50 $   SYP new: 288.00 ل.س   SYP old: 28,800 ل.س
 */
export function formatMoney(m: Money, opts: FormatOptions = {}): string {
  const sypUnit = opts.sypUnit ?? 'new';
  const decimals = typedScale(m.currency, sypUnit);
  let text = formatScaled(big(m.minor), decimals);
  if (opts.digits === 'arab') text = toArabicDigits(text);
  if (opts.withCurrency === false) return text;
  const label = CURRENCY_LABELS[opts.lang ?? 'ar'][m.currency];
  return m.currency === 'USD' && (opts.lang ?? 'ar') === 'en' ? `${label}${text}` : `${text} ${label}`;
}

/** Parse a rate typed as "115" or "115.25" (new SYP per USD) into the e4 integer. */
export function parseRate(text: string): number | null {
  const v = parseDecimal(text, 4);
  if (v === null || v <= 0n || v > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return num(v);
}

/** Format a rate e4 integer as "115.0000" (or in old pounds per USD: "11,500.00"). */
export function formatRate(rate: number, sypUnit: SypUnit = 'new', digits: DigitStyle = 'latn'): string {
  // old pounds per USD = new x 100, so the e4 integer read with 2 decimals is the old-pound rate.
  const text = formatScaled(big(rate), sypUnit === 'old' ? 2 : 4);
  return digits === 'arab' ? toArabicDigits(text) : text;
}
