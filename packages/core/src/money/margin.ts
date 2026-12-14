import { big, divRound, num } from './round';
import { BPS, QTY_SCALE, UNIT_EXTRA_SCALE, type UnitAmount } from './money';

/**
 * Cost and margin helpers for pricing (DECISIONS T51). The books stay on weighted-average
 * cost; these only describe a cost: the last purchase cost per base unit, the cost of a
 * larger unit, and the profit a price leaves over a cost.
 */

/**
 * Cost of one base unit (USD e4) from a total cost in cents and a base quantity (e3).
 * 2 pieces for $10.00 -> $5.0000. Returns null for a zero quantity.
 */
export function costPerBaseUnit(totalMinor: number, baseQtyE3: number): UnitAmount | null {
  if (baseQtyE3 === 0) return null;
  return { currency: 'USD', e4: num(divRound(big(totalMinor) * UNIT_EXTRA_SCALE * QTY_SCALE, big(baseQtyE3))) };
}

/** Cost of one unit holding `factorE3` base units (a carton of 12 = 12000). */
export function unitCost(baseCost: UnitAmount, factorE3: number): UnitAmount {
  return { currency: baseCost.currency, e4: num(divRound(big(baseCost.e4) * big(factorE3), QTY_SCALE)) };
}

export interface UnitMargin {
  /** Price minus cost, same currency, e4. Negative = selling below cost. */
  readonly profit: UnitAmount;
  /** Profit as a share of the price (bps), as in the Profit by item report. Null when the price is zero. */
  readonly marginBps: number | null;
  /** Profit as a share of the cost (bps), as in the price-impact threshold (D11). Null when the cost is zero. */
  readonly markupBps: number | null;
}

/** Profit and margin of a price over a cost. Both must be in the same currency. */
export function unitMargin(price: UnitAmount, cost: UnitAmount): UnitMargin {
  if (price.currency !== cost.currency) throw new TypeError('Price and cost must be in the same currency');
  const profit = big(price.e4) - big(cost.e4);
  return {
    profit: { currency: price.currency, e4: num(profit) },
    marginBps: price.e4 === 0 ? null : num(divRound(profit * BPS, big(price.e4))),
    markupBps: cost.e4 === 0 ? null : num(divRound(profit * BPS, big(cost.e4))),
  };
}

/** Relative change from one cost to another in bps of the earlier one. $5 -> $10 = +10000. Null when the earlier cost is zero. */
export function costChangeBps(previousE4: number, lastE4: number): number | null {
  if (previousE4 === 0) return null;
  return num(divRound((big(lastE4) - big(previousE4)) * BPS, big(previousE4)));
}
