import { big, divRound, num, type RoundingMode } from './round';
import { UNIT_EXTRA_SCALE, type Currency, type Money, type UnitAmount } from './money';
import { assertRate, convertUnit, RATE_SCALE, type Rate } from './rate';

/** How a converted SYP price is rounded: to the nearest step, or always up. */
export type PriceRoundingMode = 'nearest' | 'up';

export interface PriceRounding {
  /** Step in SYP minor units (old pounds). 1.00 new pound = 100. */
  readonly stepMinor: number;
  readonly mode: PriceRoundingMode;
}

/** Who benefits when a cash amount is rounded. */
export type CashRoundingDirection = 'nearest' | 'customer' | 'shop';

export interface CashRounding {
  /** Step in minor units of the currency. 1 = no rounding. */
  readonly stepMinor: number;
  readonly direction: CashRoundingDirection;
}

export interface CashRoundingConfig {
  readonly USD: CashRounding;
  readonly SYP: CashRounding;
}

/** Defaults agreed with the owner (docs/DECISIONS.md, 2026-11-30). */
export const DEFAULT_PRICE_ROUNDING: PriceRounding = { stepMinor: 100, mode: 'nearest' };
export const DEFAULT_CASH_ROUNDING: CashRoundingConfig = {
  USD: { stepMinor: 1, direction: 'nearest' },
  SYP: { stepMinor: 1000, direction: 'nearest' },
};

/**
 * Money flows either INTO the shop (customer pays: sale, receipt) or OUT of it
 * (shop pays: change, refund). "In the customer's favour" means rounding down
 * what the customer pays, but rounding up what the shop pays out.
 */
export type Flow = 'in' | 'out';

export function cashRoundingMode(direction: CashRoundingDirection, flow: Flow): RoundingMode {
  if (direction === 'nearest') return 'half-up';
  const customerFavour = direction === 'customer';
  // flow 'in': customer pays -> customer favour = smaller (floor)
  // flow 'out': shop pays -> customer favour = larger (ceil)
  if (flow === 'in') return customerFavour ? 'floor' : 'ceil';
  return customerFavour ? 'ceil' : 'floor';
}

/** Round a cash amount to the currency's cash step. */
export function cashRound(m: Money, config: CashRoundingConfig, flow: Flow): Money {
  const rule = config[m.currency];
  const step = big(rule.stepMinor);
  if (step <= 0n) throw new RangeError('Cash rounding step must be positive');
  const mode = cashRoundingMode(rule.direction, flow);
  return { currency: m.currency, minor: num(divRound(big(m.minor), step, mode) * step) };
}

/**
 * The unit price to charge on a document in `docCurrency`.
 *  - Same currency: the price as stored.
 *  - USD price on an SYP document: converted at the rate and rounded to the
 *    SYP price step (example E1: $2.50 at 115 -> 287.50 -> 288.00 SYP).
 *  - SYP price on a USD document: converted at the rate, kept at e4 precision.
 */
export function sellingUnitPrice(
  price: UnitAmount,
  docCurrency: Currency,
  rate: Rate,
  rounding: PriceRounding = DEFAULT_PRICE_ROUNDING,
): UnitAmount {
  assertRate(rate);
  if (price.currency === docCurrency) return price;
  if (docCurrency === 'USD') return convertUnit(price, 'USD', rate);
  const step = big(rounding.stepMinor);
  if (step <= 0n) throw new RangeError('Price rounding step must be positive');
  // SYP minor (exact) = usd_e4 * rate / (10^4 * 10^2)
  const mode: RoundingMode = rounding.mode === 'up' ? 'ceil' : 'half-up';
  const sypMinor = divRound(big(price.e4) * big(rate), RATE_SCALE * UNIT_EXTRA_SCALE * step, mode) * step;
  return { currency: 'SYP', e4: num(sypMinor * UNIT_EXTRA_SCALE) };
}
