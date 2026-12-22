import { formatMoney, formatRate, formatScaled, type Money } from '@azizpos/core';
import { SHOP_TZ } from './sqlparts';

type Lang = 'ar' | 'en';
type SypUnit = 'new' | 'old';

export const money = (m: Money, sypUnit: SypUnit, lang: Lang) => formatMoney(m, { sypUnit, lang });
export const usd = (minor: number, sypUnit: SypUnit, lang: Lang) => money({ currency: 'USD', minor }, sypUnit, lang);
/** The rate as the till shows it: trailing zeros trimmed (118, 118.25). */
export const rate = (e4: number, sypUnit: SypUnit) => formatRate(e4, sypUnit).replace(/\.?0+$/, '');

/** A unit price or cost (4 decimals) shown as money: rounded half away from zero to cents (the till's `unitPrice`). */
export const unitPrice = (currency: 'USD' | 'SYP', e4: number, sypUnit: SypUnit, lang: Lang) =>
  money({ currency, minor: Number((BigInt(e4) + (e4 >= 0 ? 50n : -50n)) / 100n) }, sypUnit, lang);

/** Quantities are e3; whole numbers show no decimals. */
export const qty = (e3: number) => {
  const s = formatScaled(BigInt(e3), 3);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};

/** Basis points as a percentage with one decimal. */
export const pct = (bps: number) => `${formatScaled(BigInt(bps) / 10n, 1)}%`;

const locale = (lang: Lang) => (lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB');

export const dateTime = (t: number, lang: Lang) => new Date(t).toLocaleString(locale(lang), { timeZone: SHOP_TZ, dateStyle: 'short', timeStyle: 'short' });
export const time = (t: number, lang: Lang) => new Date(t).toLocaleTimeString(locale(lang), { timeZone: SHOP_TZ, timeStyle: 'short' });
/** The shop's calendar day of a moment, "YYYY-MM-DD". */
export const dayKey = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: SHOP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t));
export const date = (t: number, lang: Lang) => new Date(t).toLocaleDateString(locale(lang), { timeZone: SHOP_TZ, day: 'numeric', month: 'short', year: 'numeric' });

/** "YYYY-MM-DD" from the database as a short and a long label. */
export function dayLabels(day: string, lang: Lang): { short: string; long: string } {
  const d = new Date(`${day}T12:00:00Z`);
  return {
    short: String(d.getUTCDate()),
    long: d.toLocaleDateString(locale(lang), { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }),
  };
}
