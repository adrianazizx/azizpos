import type { TFunction } from 'i18next';
import { formatMoney, formatRate, formatScaled, normalizeDigits, parseDecimal, parseMoney, toArabicDigits, type Money, type SypUnit, type DigitStyle } from '@azizpos/core';

export interface Fmt {
  sypUnit: SypUnit;
  digits: DigitStyle;
  lang: 'ar' | 'en';
}

export const money = (m: Money | null | undefined, f: Fmt) => (m ? formatMoney(m, { sypUnit: f.sypUnit, digits: f.digits, lang: f.lang }) : '');
export const moneyPlain = (m: Money, f: Fmt) => formatMoney(m, { sypUnit: f.sypUnit, digits: f.digits, withCurrency: false });
export const unitPrice = (currency: 'USD' | 'SYP', e4: number, f: Fmt) => money({ currency, minor: Number((BigInt(e4) + (e4 >= 0 ? 50n : -50n)) / 100n) }, f);
export const rate = (e4: number, f: Fmt) => {
  const t = formatRate(e4, f.sypUnit, 'latn').replace(/\.?0+$/, '');
  return f.digits === 'arab' ? toArabicDigits(t) : t;
};
export const qty = (e3: number, f?: Fmt) => {
  const t = formatScaled(BigInt(e3), 3).replace(/\.?0+$/, '');
  return f?.digits === 'arab' ? toArabicDigits(t) : t;
};
export const bps = (b: number) => `${formatScaled(BigInt(b), 2)}%`;
export const dateTime = (t: number | null | undefined, lang: 'ar' | 'en') => (t ? new Date(t).toLocaleString(lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) : '');
export const date = (t: number | null | undefined, lang: 'ar' | 'en') => (t ? new Date(t).toLocaleDateString(lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB') : '');
/** A calendar day written "YYYY-MM-DD" (report days, expiry dates) in the screen's date style. */
export const dayText = (day: string, lang: 'ar' | 'en') => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB') : day;
};

/** Parse what the cashier typed (honours old/new pounds and Arabic-Indic digits). */
export const parseAmount = (text: string, currency: 'USD' | 'SYP', f: Fmt): Money | null => {
  if (text.trim() === '') return { currency, minor: 0 };
  try {
    return parseMoney(text, currency, f.sypUnit);
  } catch {
    return null; // more digits than an amount can hold (a code typed into a money box)
  }
};
export const parseQty = (text: string): number | null => {
  const v = parseDecimal(text, 3);
  return v === null || v <= 0n ? null : Number(v);
};
export const parseE4 = (text: string): number | null => {
  const v = parseDecimal(text, 4);
  return v === null || v < 0n ? null : Number(v);
};
/** A unit price typed in the currency's normal unit (USD dollars, SYP in the chosen pound unit). */
export const parseUnitPrice = (text: string, currency: 'USD' | 'SYP', f: Fmt): number | null => {
  const v = parseDecimal(text, 4);
  if (v === null || v < 0n) return null;
  return currency === 'SYP' && f.sypUnit === 'old' ? Number((v + 50n) / 100n) : Number(v);
};
export const unitPriceInput = (currency: 'USD' | 'SYP', e4: number, f: Fmt) => {
  const v = currency === 'SYP' && f.sypUnit === 'old' ? BigInt(e4) * 100n : BigInt(e4);
  return formatScaled(v, 4).replace(/\.?0+$/, '').replace(/,/g, '');
};
export const moneyInput = (m: Money, f: Fmt) => formatMoney(m, { sypUnit: f.sypUnit, withCurrency: false }).replace(/,/g, '');

/** Expiry dates are stored as UTC midnight of the day. */
export const expiryText = (ms: number | null | undefined) => (ms === null || ms === undefined ? '' : new Date(ms).toISOString().slice(0, 10));
export const expiryMs = (text: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim());
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
/** Whole days from today (local calendar) to an expiry date; negative once expired. */
export const daysToExpiry = (ms: number, now = Date.now()) => {
  const d = new Date(now);
  return Math.floor((ms - Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())) / 86_400_000);
};
/** Serial numbers as the main process compares them: Latin digits, no spaces, upper case. */
export const normalizeSerial = (s: string) => normalizeDigits(s).replace(/\s+/g, '').toUpperCase();
export const serialList = (text: string) => text.split(/[\n,]+/).map(normalizeSerial).filter(Boolean);

/** How long ago, in minutes, hours or days ("5 د", "3 h", "2 يوم"). */
export function ageText(ms: number, t: TFunction): string {
  const m = Math.floor(ms / 60_000);
  if (m < 60) return t('age.minutes', { n: m });
  if (m < 48 * 60) return t('age.hours', { n: Math.floor(m / 60) });
  return t('age.days', { n: Math.floor(m / 1440) });
}
