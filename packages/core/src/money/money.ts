import { big, divRound, num, type RoundingMode } from './round';

/**
 * Currencies the shop trades in.
 *  - USD: reporting currency. Minor unit = 1 cent.
 *  - SYP: new Syrian pound. Minor unit = 1/100 new pound = exactly 1 OLD pound.
 */
export const CURRENCIES = ['USD', 'SYP'] as const;
export type Currency = (typeof CURRENCIES)[number];

export function isCurrency(value: unknown): value is Currency {
  return value === 'USD' || value === 'SYP';
}

export function otherCurrency(c: Currency): Currency {
  return c === 'USD' ? 'SYP' : 'USD';
}

/** Minor units per major unit. Both currencies use hundredths. */
export const MINOR_PER_MAJOR = 100n;

/** An amount of money: an integer count of minor units in one currency. */
export interface Money {
  readonly currency: Currency;
  /** Integer minor units: cents for USD, hundredths of a new pound (= old pounds) for SYP. */
  readonly minor: number;
}

/**
 * A unit price or unit cost. Carries two decimal places more than Money,
 * i.e. an integer count of 1/10,000 of the major unit ("e4").
 * $0.125 -> e4 = 1250; $2.3333 -> e4 = 23333.
 */
export interface UnitAmount {
  readonly currency: Currency;
  readonly e4: number;
}

/** Scale between UnitAmount.e4 and Money.minor. */
export const UNIT_EXTRA_SCALE = 100n;
/** 1 major unit = 10,000 e4. */
export const E4 = 10_000n;

/**
 * Quantities are integers in thousandths of the item's base unit ("e3").
 * 1 piece = 1000; 0.250 kg = 250; one dozen of a piece-based item = 12000.
 */
export const QTY_SCALE = 1000n;

/** Percentages are integers in basis points: 1% = 100, 12.5% = 1250, 100% = 10000. */
export const BPS = 10_000n;

export function money(currency: Currency, minor: number): Money {
  big(minor); // validates safe integer
  return { currency, minor };
}

export function unitAmount(currency: Currency, e4: number): UnitAmount {
  big(e4);
  return { currency, e4 };
}

export const zero = (currency: Currency): Money => ({ currency, minor: 0 });

function sameCurrency(a: Money, b: Money): void {
  if (a.currency !== b.currency) {
    throw new TypeError(`Currency mismatch: ${a.currency} vs ${b.currency}`);
  }
}

export function add(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return { currency: a.currency, minor: num(big(a.minor) + big(b.minor)) };
}

export function sub(a: Money, b: Money): Money {
  sameCurrency(a, b);
  return { currency: a.currency, minor: num(big(a.minor) - big(b.minor)) };
}

export function neg(a: Money): Money {
  return { currency: a.currency, minor: a.minor === 0 ? 0 : -a.minor };
}

export function sum(currency: Currency, items: readonly Money[]): Money {
  let total = 0n;
  for (const m of items) {
    if (m.currency !== currency) throw new TypeError(`Currency mismatch: ${m.currency} vs ${currency}`);
    total += big(m.minor);
  }
  return { currency, minor: num(total) };
}

export function compare(a: Money, b: Money): -1 | 0 | 1 {
  sameCurrency(a, b);
  return a.minor < b.minor ? -1 : a.minor > b.minor ? 1 : 0;
}

export function equals(a: Money, b: Money): boolean {
  return a.currency === b.currency && a.minor === b.minor;
}

export function isZero(a: Money): boolean {
  return a.minor === 0;
}

/** Multiply an amount by a ratio numerator/denominator and round to the minor unit. */
export function scale(a: Money, numerator: bigint, denominator: bigint, mode: RoundingMode = 'half-up'): Money {
  return { currency: a.currency, minor: num(divRound(big(a.minor) * numerator, denominator, mode)) };
}

/** A percentage (basis points) of an amount, rounded to the minor unit. */
export function percentOf(a: Money, bps: number, mode: RoundingMode = 'half-up'): Money {
  return scale(a, big(bps), BPS, mode);
}

/** Line total = quantity (e3) x unit price (e4), rounded to the minor unit. */
export function lineTotal(qtyE3: number, price: UnitAmount, mode: RoundingMode = 'half-up'): Money {
  // qty/1000 * e4/10000 major = qty*e4 / 10^7 major = qty*e4 / 10^5 minor
  return {
    currency: price.currency,
    minor: num(divRound(big(qtyE3) * big(price.e4), QTY_SCALE * UNIT_EXTRA_SCALE, mode)),
  };
}

/** Express a Money amount as a UnitAmount (exact: adds two zero decimals). */
export function toUnitAmount(m: Money): UnitAmount {
  return { currency: m.currency, e4: num(big(m.minor) * UNIT_EXTRA_SCALE) };
}

/** Round a UnitAmount to the minor unit. */
export function unitToMoney(u: UnitAmount, mode: RoundingMode = 'half-up'): Money {
  return { currency: u.currency, minor: num(divRound(big(u.e4), UNIT_EXTRA_SCALE, mode)) };
}

/** Unit amount = total / quantity, kept at e4 precision. Quantity must be non-zero. */
export function unitFromTotal(total: Money, qtyE3: number, mode: RoundingMode = 'half-up'): UnitAmount {
  if (qtyE3 === 0) throw new RangeError('Quantity must be non-zero');
  // total.minor/100 major / (qty/1000) => e4 = minor * 100 * 1000 / qty
  return {
    currency: total.currency,
    e4: num(divRound(big(total.minor) * UNIT_EXTRA_SCALE * QTY_SCALE, big(qtyE3), mode)),
  };
}
