import { big, divRound, num } from './round';
import { QTY_SCALE, UNIT_EXTRA_SCALE, type Money, type UnitAmount } from './money';

/**
 * Weighted-average cost, kept in USD.
 *
 * We keep the TOTAL inventory value (USD cents) and the quantity (e3) per item,
 * not a rounded average. The average is derived (value / qty) when needed, so the
 * stock valuation always equals the Inventory account to the cent.
 *
 * Negative stock is allowed (offline tills may oversell). Rules:
 *  - Issuing more than is on hand: the uncovered part is costed at the last known
 *    average unit cost, and the value goes negative with the quantity.
 *  - Receiving into negative stock: the part that fills the hole is costed at the
 *    incoming cost; the difference against what the oversold units were costed at
 *    is returned as `cogsAdjustment` (posted to Cost of Goods Sold), so the stock
 *    value returns to exactly zero when the quantity does.
 */
export interface CostState {
  /** Quantity on hand, thousandths of the base unit. May be negative. */
  readonly qtyE3: number;
  /** Total inventory value in USD cents. Same sign as qty (or zero). */
  readonly valueMinor: number;
  /** Last known average unit cost (USD e4); used when qty <= 0. */
  readonly lastUnitCostE4: number;
}

export const EMPTY_COST_STATE: CostState = { qtyE3: 0, valueMinor: 0, lastUnitCostE4: 0 };

/** Average unit cost in USD e4 (ten-thousandths of a dollar). */
export function averageUnitCost(state: CostState): UnitAmount {
  if (state.qtyE3 > 0) {
    return {
      currency: 'USD',
      e4: num(divRound(big(state.valueMinor) * UNIT_EXTRA_SCALE * QTY_SCALE, big(state.qtyE3))),
    };
  }
  return { currency: 'USD', e4: state.lastUnitCostE4 };
}

/** Value (USD cents) of `qtyE3` units at a unit cost (USD e4). */
function valueAt(qtyE3: bigint, unitCostE4: bigint): bigint {
  return divRound(qtyE3 * unitCostE4, QTY_SCALE * UNIT_EXTRA_SCALE);
}

export interface ReceiptResult {
  readonly state: CostState;
  /** USD cents to post to COGS (+ = extra cost, - = cost reduction). Zero unless stock was negative. */
  readonly cogsAdjustment: Money;
}

/**
 * Receive stock at a total cost (USD cents), e.g. a purchase line converted at the
 * purchase document's rate. Example E7: 10 @ $2.00 + 10 for $24.00 -> avg $2.20.
 */
export function receive(state: CostState, qtyE3: number, costMinor: number): ReceiptResult {
  const q = big(state.qtyE3);
  const v = big(state.valueMinor);
  const inQty = big(qtyE3);
  const inCost = big(costMinor);
  if (inQty <= 0n) throw new RangeError('Received quantity must be positive');

  let cogsAdj = 0n;
  let newQty = q + inQty;
  let newValue = v + inCost;

  if (q < 0n) {
    const fill = -q < inQty ? -q : inQty; // units that fill the negative hole
    const incomingForFill = divRound(inCost * fill, inQty); // cost of those units at the incoming price
    const carriedForFill = divRound(v * fill, q); // value the oversold units were carried at (positive)
    cogsAdj = incomingForFill - carriedForFill;
    // The filled units leave at their incoming cost; the hole's carried value is cleared.
    newValue = v + carriedForFill + (inCost - incomingForFill);
    newQty = q + inQty;
    // When the hole is exactly filled, value must be exactly zero.
    if (newQty === 0n) newValue = 0n;
  }

  const lastUnitCostE4 =
    newQty > 0n
      ? divRound(newValue * UNIT_EXTRA_SCALE * QTY_SCALE, newQty)
      : divRound(inCost * UNIT_EXTRA_SCALE * QTY_SCALE, inQty);

  return {
    state: { qtyE3: num(newQty), valueMinor: num(newValue), lastUnitCostE4: num(lastUnitCostE4) },
    cogsAdjustment: { currency: 'USD', minor: num(cogsAdj) },
  };
}

export interface IssueResult {
  readonly state: CostState;
  /** Cost of the units issued, USD cents (to COGS or the destination). */
  readonly cost: Money;
}

/** Issue (sell, transfer out, write off) stock at weighted-average cost. */
export function issue(state: CostState, qtyE3: number): IssueResult {
  const q = big(state.qtyE3);
  const v = big(state.valueMinor);
  const outQty = big(qtyE3);
  if (outQty <= 0n) throw new RangeError('Issued quantity must be positive');

  let cost: bigint;
  if (q <= 0n) {
    cost = valueAt(outQty, big(state.lastUnitCostE4));
  } else if (outQty <= q) {
    // Proportional share of the value; the last unit takes the remainder exactly.
    cost = outQty === q ? v : divRound(v * outQty, q);
  } else {
    const uncovered = outQty - q;
    const lastCost = divRound(v * UNIT_EXTRA_SCALE * QTY_SCALE, q);
    cost = v + valueAt(uncovered, lastCost);
  }
  const newQty = q - outQty;
  const newValue = v - cost;
  const lastUnitCostE4 = q > 0n ? divRound(v * UNIT_EXTRA_SCALE * QTY_SCALE, q) : big(state.lastUnitCostE4);
  return {
    state: { qtyE3: num(newQty), valueMinor: num(newValue), lastUnitCostE4: num(lastUnitCostE4) },
    cost: { currency: 'USD', minor: num(cost) },
  };
}

/**
 * Return stock at a known cost (e.g. a sales return goes back at the cost it left with).
 * Same as a receipt.
 */
export const returnIn = receive;
