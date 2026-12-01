import { big, divRound, num } from './round';
import { BPS, type Money, type UnitAmount } from './money';
import { assertRate, convert, convertUnit, usdEquivalent, type Rate } from './rate';

/**
 * A balance held in a non-USD currency (SYP cash, an SYP payable) together with
 * the USD value it is carried at in the books.
 */
export interface CarriedBalance {
  readonly balance: Money;
  /** USD value the balance is carried at (sum of the USD equivalents posted). */
  readonly carryingUsd: Money;
}

export type BalanceSide = 'asset' | 'liability';

export interface RealisedResult {
  /** USD value of the payment at today's rate. */
  readonly paymentUsd: Money;
  /** USD carrying value released from the balance (proportional to the part settled). */
  readonly releasedUsd: Money;
  /** Realised gain (+) or loss (-) in USD. */
  readonly gainUsd: Money;
  readonly remaining: CarriedBalance;
}

/**
 * Settle part or all of a foreign-currency balance at today's rate.
 *
 * The released carrying value is proportional (average carrying rate), so
 * partial payments never leave the USD side out of step with the SYP side.
 *
 * Example E3 (receivable kept in SYP): sale 1,150.00 SYP at 115 is carried at $10.00;
 * paid 1,150.00 SYP when the rate is 125 -> payment worth $9.20, loss $0.80.
 * (The owner chose to keep CUSTOMER debts in USD, so E3 now applies to SYP-denominated
 * supplier balances and to the case where a shop enables SYP customer debts.)
 */
export function settleCarried(
  carried: CarriedBalance,
  payment: Money,
  rate: Rate,
  side: BalanceSide,
): RealisedResult {
  assertRate(rate);
  if (payment.currency !== carried.balance.currency) throw new TypeError('Payment currency must match balance');
  if (carried.carryingUsd.currency !== 'USD') throw new TypeError('Carrying value must be in USD');
  const bal = big(carried.balance.minor);
  const pay = big(payment.minor);
  if (bal === 0n) throw new RangeError('Nothing to settle');
  const carry = big(carried.carryingUsd.minor);
  const released = pay === bal ? carry : divRound(carry * pay, bal);
  const paymentUsd = usdEquivalent(payment, rate);
  // Asset (receivable, cash): receiving more USD value than carried is a gain.
  // Liability (payable): paying less USD value than carried is a gain.
  const diff = big(paymentUsd.minor) - released;
  const gain = side === 'asset' ? diff : -diff;
  return {
    paymentUsd,
    releasedUsd: { currency: 'USD', minor: num(released) },
    gainUsd: { currency: 'USD', minor: num(gain) },
    remaining: {
      balance: { currency: payment.currency, minor: num(bal - pay) },
      carryingUsd: { currency: 'USD', minor: num(carry - released) },
    },
  };
}

/**
 * Unrealised revaluation of a foreign-currency balance at a new rate.
 * Example E5: 230,000.00 SYP carried at $2,000.00; rate 125 -> $1,840.00; loss $160.00.
 */
export function revalue(
  carried: CarriedBalance,
  newRate: Rate,
  side: BalanceSide,
): { readonly revaluedUsd: Money; readonly gainUsd: Money } {
  const revaluedUsd = usdEquivalent(carried.balance, newRate);
  const diff = big(revaluedUsd.minor) - big(carried.carryingUsd.minor);
  return {
    revaluedUsd,
    gainUsd: { currency: 'USD', minor: num(side === 'asset' ? diff : -diff) },
  };
}

/** SYP needed to settle a USD amount at a rate (example E4: $10.00 at 125 -> 1,250.00 SYP). */
export function sypToSettleUsd(usd: Money, rate: Rate): Money {
  if (usd.currency !== 'USD') throw new TypeError('Expected a USD amount');
  return convert(usd, 'SYP', rate, 'ceil');
}

export interface PriceImpactInput {
  /** Selling price of one base unit, in its own currency. */
  readonly price: UnitAmount;
  /** Average unit cost, USD e4. */
  readonly costUsd: UnitAmount;
  readonly oldRate: Rate;
  readonly newRate: Rate;
  /** Flag when the new USD margin is below this share of cost (basis points). Owner default: 1000 (10%). */
  readonly thresholdBps: number;
}

export interface PriceImpactResult {
  readonly marginOld: UnitAmount;
  readonly marginNew: UnitAmount;
  /** New margin as a share of cost, basis points (null when cost is zero). */
  readonly marginNewBps: number | null;
  readonly flagged: boolean;
}

/**
 * USD margin of an item before and after a rate change.
 * Example E6: cost $2.00, fixed price 288.00 SYP, 115 -> 125:
 * margin $0.5043 -> $0.3040 (shown as $0.50 -> $0.30).
 */
export function priceImpact(input: PriceImpactInput): PriceImpactResult {
  if (input.costUsd.currency !== 'USD') throw new TypeError('Cost must be in USD');
  const priceOld = convertUnit(input.price, 'USD', input.oldRate);
  const priceNew = convertUnit(input.price, 'USD', input.newRate);
  const cost = big(input.costUsd.e4);
  const marginOld = big(priceOld.e4) - cost;
  const marginNew = big(priceNew.e4) - cost;
  const marginNewBps = cost === 0n ? null : num(divRound(marginNew * BPS, cost));
  const flagged = marginNew * BPS < cost * big(input.thresholdBps);
  return {
    marginOld: { currency: 'USD', e4: num(marginOld) },
    marginNew: { currency: 'USD', e4: num(marginNew) },
    marginNewBps,
    flagged,
  };
}

