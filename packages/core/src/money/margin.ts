import { big, divRound, num } from './round';
import { BPS, QTY_SCALE, UNIT_EXTRA_SCALE, type UnitAmount } from './money';
import { convertUnit } from './rate';
import { lineAfterDiscount, type InvoiceLineInput } from './invoice';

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

/** What one unit of a sale line brings in after the line's own discount (before any invoice discount), e4 in the line's currency. */
export function netUnitPrice(line: InvoiceLineInput): UnitAmount {
  const { net } = lineAfterDiscount(line);
  return { currency: net.currency, e4: num(divRound(big(net.minor) * UNIT_EXTRA_SCALE * QTY_SCALE, big(line.qtyE3))) };
}

/** A price against one cost, per selling unit, USD e4. */
export interface CostComparison {
  readonly unitCostE4: number;
  /** Negative = below this cost. */
  readonly profitE4: number;
  readonly marginBps: number | null;
  readonly markupBps: number | null;
}

/** Which cost a price falls below (DECISIONS T62). */
export type BelowCost = 'last' | 'average' | 'both' | null;

export interface PriceVsCost {
  readonly last: CostComparison | null;
  readonly average: CostComparison | null;
  readonly below: BelowCost;
}

/**
 * A selling price (any currency, per unit of `factorE3` base units) against the item's LAST and
 * AVERAGE cost per base unit (USD e4), compared in USD at `rateE4` (DECISIONS T62). A cost that is
 * null or zero is unknown: no comparison, no warning. Below = profit under zero.
 */
export function priceVsCost(input: { price: UnitAmount; rateE4: number; factorE3: number; lastBaseE4: number | null; avgBaseE4: number | null }): PriceVsCost {
  const priceUsd = input.price.currency === 'USD' ? input.price : convertUnit(input.price, 'USD', input.rateE4);
  const against = (baseE4: number | null): CostComparison | null => {
    if (baseE4 === null || baseE4 <= 0) return null;
    const cost = unitCost({ currency: 'USD', e4: baseE4 }, input.factorE3);
    const m = unitMargin(priceUsd, cost);
    return { unitCostE4: cost.e4, profitE4: m.profit.e4, marginBps: m.marginBps, markupBps: m.markupBps };
  };
  const last = against(input.lastBaseE4);
  const average = against(input.avgBaseE4);
  const underLast = !!last && last.profitE4 < 0;
  const underAverage = !!average && average.profitE4 < 0;
  return { last, average, below: underLast && underAverage ? 'both' : underLast ? 'last' : underAverage ? 'average' : null };
}
