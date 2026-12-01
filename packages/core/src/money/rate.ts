import { big, divRound, num, type RoundingMode } from './round';
import { E4, type Currency, type Money, type UnitAmount } from './money';

/**
 * An exchange rate: NEW Syrian pounds per 1 US dollar, as an integer scaled by 10,000.
 * 115.0000 SYP/USD -> 1_150_000.
 */
export type Rate = number;

export const RATE_SCALE = E4;

export function assertRate(rate: Rate): void {
  if (!Number.isSafeInteger(rate) || rate <= 0) throw new RangeError(`Invalid rate: ${rate}`);
}

/**
 * Convert money between currencies at a rate, rounding once to the target minor unit.
 * USD minor (cents) x rate / 10^4 = SYP minor; SYP minor x 10^4 / rate = USD minor.
 */
export function convert(m: Money, to: Currency, rate: Rate, mode: RoundingMode = 'half-up'): Money {
  assertRate(rate);
  if (m.currency === to) return m;
  const minor =
    to === 'SYP'
      ? divRound(big(m.minor) * big(rate), RATE_SCALE, mode)
      : divRound(big(m.minor) * RATE_SCALE, big(rate), mode);
  return { currency: to, minor: num(minor) };
}

/** USD equivalent of an amount at a rate (half-up to the cent unless told otherwise). */
export function usdEquivalent(m: Money, rate: Rate, mode: RoundingMode = 'half-up'): Money {
  return convert(m, 'USD', rate, mode);
}

/** Convert a unit price/cost between currencies, kept at e4 precision. */
export function convertUnit(u: UnitAmount, to: Currency, rate: Rate, mode: RoundingMode = 'half-up'): UnitAmount {
  assertRate(rate);
  if (u.currency === to) return u;
  const e4 =
    to === 'SYP'
      ? divRound(big(u.e4) * big(rate), RATE_SCALE, mode)
      : divRound(big(u.e4) * RATE_SCALE, big(rate), mode);
  return { currency: to, e4: num(e4) };
}

/**
 * "Fine" units: an exact common denominator for both currencies at one rate.
 * 1 fine unit = 1/10,000 of an SYP minor unit.
 *   SYP minor -> fine: x 10^4            (exact)
 *   USD minor -> fine: x rate            (exact, because rate is SYP per USD x 10^4)
 * Settlement arithmetic is done in fine units so nothing is rounded until the end.
 */
export function toFine(m: Money, rate: Rate): bigint {
  assertRate(rate);
  return m.currency === 'SYP' ? big(m.minor) * RATE_SCALE : big(m.minor) * big(rate);
}

/** Convert fine units back to a currency, rounding to the minor unit. */
export function fromFine(fine: bigint, currency: Currency, rate: Rate, mode: RoundingMode = 'half-up'): Money {
  assertRate(rate);
  const divisor = currency === 'SYP' ? RATE_SCALE : big(rate);
  return { currency, minor: num(divRound(fine, divisor, mode)) };
}

/** Convert fine units to a currency, rounded to a multiple of `stepMinor`. */
export function fromFineToStep(
  fine: bigint,
  currency: Currency,
  rate: Rate,
  stepMinor: number,
  mode: RoundingMode,
): Money {
  assertRate(rate);
  const step = big(stepMinor);
  if (step <= 0n) throw new RangeError('Rounding step must be positive');
  const divisor = (currency === 'SYP' ? RATE_SCALE : big(rate)) * step;
  return { currency, minor: num(divRound(fine, divisor, mode) * step) };
}

/**
 * Relative change between two rates in basis points of the old rate (half-up).
 * 115 -> 125 = +8.6957% -> 870 bps (8.70%).
 */
export function rateChangeBps(oldRate: Rate, newRate: Rate): number {
  assertRate(oldRate);
  assertRate(newRate);
  return num(divRound((big(newRate) - big(oldRate)) * 10_000n, big(oldRate)));
}
