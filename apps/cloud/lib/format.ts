import { formatMoney, formatRate, type Money } from '@azizpos/core';

export const money = (m: Money, sypUnit: 'new' | 'old', lang: 'ar' | 'en') => formatMoney(m, { sypUnit, lang });
export const rate = (e4: number, sypUnit: 'new' | 'old') => formatRate(e4, sypUnit);
export const qty = (e3: number) => (e3 / 1000).toLocaleString('en-US', { maximumFractionDigits: 3 });
export const dateTime = (t: number, lang: 'ar' | 'en') => new Date(t).toLocaleString(lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB', { timeZone: 'Asia/Damascus', dateStyle: 'short', timeStyle: 'short' });
