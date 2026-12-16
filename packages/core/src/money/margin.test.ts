import { describe, expect, it } from 'vitest';
import { DEFAULT_CASH_ROUNDING, computeInvoice, costChangeBps, costPerBaseUnit, lineAfterDiscount, netUnitPrice, priceVsCost, unitCost, unitMargin } from '../index';

const usd = (e4: number) => ({ currency: 'USD' as const, e4 });

describe('cost and margin helpers (T51)', () => {
  it('cost per base unit from a total and a quantity', () => {
    expect(costPerBaseUnit(1_000, 2_000)).toEqual(usd(50_000)); // 2 for $10.00 -> $5.0000
    expect(costPerBaseUnit(1_000, 12_000)).toEqual(usd(8_333)); // 10 @ $1 + 2 free -> $0.8333
    expect(costPerBaseUnit(500, 0)).toBeNull();
  });

  it('cost of a larger unit', () => {
    expect(unitCost(usd(50_000), 1_000)).toEqual(usd(50_000));
    expect(unitCost(usd(8_333), 12_000)).toEqual(usd(99_996)); // a carton of 12
    expect(unitCost({ currency: 'SYP', e4: 10_000 }, 500)).toEqual({ currency: 'SYP', e4: 5_000 });
  });

  it("the owner's example: $17.50 over the last cost $10 and over the average $7.50", () => {
    expect(unitMargin(usd(175_000), usd(100_000))).toEqual({ profit: usd(75_000), marginBps: 4_286, markupBps: 7_500 });
    expect(unitMargin(usd(175_000), usd(75_000))).toEqual({ profit: usd(100_000), marginBps: 5_714, markupBps: 13_333 });
    expect(unitMargin(usd(175_000), usd(50_000)).marginBps).toBe(7_143); // the first two, bought at $5
  });

  it('below cost, zero price and zero cost', () => {
    expect(unitMargin(usd(40_000), usd(50_000))).toEqual({ profit: usd(-10_000), marginBps: -2_500, markupBps: -2_000 });
    expect(unitMargin(usd(0), usd(50_000))).toEqual({ profit: usd(-50_000), marginBps: null, markupBps: -10_000 });
    expect(unitMargin(usd(10_000), usd(0))).toEqual({ profit: usd(10_000), marginBps: 10_000, markupBps: null });
  });

  it('refuses mixed currencies', () => {
    expect(() => unitMargin({ currency: 'SYP', e4: 1 }, usd(1))).toThrow(TypeError);
  });

  it('change between two costs', () => {
    expect(costChangeBps(50_000, 100_000)).toBe(10_000); // $5 -> $10 = +100%
    expect(costChangeBps(100_000, 75_000)).toBe(-2_500);
    expect(costChangeBps(30_000, 40_000)).toBe(3_333);
    expect(costChangeBps(0, 10_000)).toBeNull();
  });
});

describe('a sale price against the last and average cost (T62)', () => {
  const RATE = 1_150_000; // 115.0000 SYP per USD

  it('net per unit after the line discount', () => {
    expect(netUnitPrice({ qtyE3: 2_000, unitPrice: usd(100_000) })).toEqual(usd(100_000));
    expect(netUnitPrice({ qtyE3: 2_000, unitPrice: usd(100_000), discount: { kind: 'percent', bps: 1_000 } })).toEqual(usd(90_000));
    expect(netUnitPrice({ qtyE3: 3_000, unitPrice: usd(100_000), discount: { kind: 'amount', minor: 100 } })).toEqual(usd(96_667)); // $30 - $1 over 3
    expect(netUnitPrice({ qtyE3: 1_000, unitPrice: { currency: 'SYP', e4: 1_150_000 } })).toEqual({ currency: 'SYP', e4: 1_150_000 });
  });

  it('the invoice totals use the same line formula', () => {
    const line = { qtyE3: 3_000, unitPrice: usd(100_000), discount: { kind: 'amount' as const, minor: 100 } };
    const inv = computeInvoice({ currency: 'USD', lines: [line], cashRounding: DEFAULT_CASH_ROUNDING });
    expect(inv.lines[0]!.lineDiscount).toEqual(lineAfterDiscount(line).lineDiscount);
    expect(inv.lines[0]!.net).toEqual(lineAfterDiscount(line).net);
  });

  it('bought at $5 then $10 (last $10, average $7.50): $7 is below both, $8 below the last only', () => {
    const at = (e4: number) => priceVsCost({ price: usd(e4), rateE4: RATE, factorE3: 1_000, lastBaseE4: 100_000, avgBaseE4: 75_000 });
    expect(at(70_000).below).toBe('both');
    expect(at(80_000)).toEqual({
      last: { unitCostE4: 100_000, profitE4: -20_000, marginBps: -2_500, markupBps: -2_000 },
      average: { unitCostE4: 75_000, profitE4: 5_000, marginBps: 625, markupBps: 667 },
      below: 'last',
    });
    expect(at(100_000).below).toBeNull(); // equal to cost is not below
    expect(at(175_000).below).toBeNull();
  });

  it('prices fell: below the average only', () => {
    const r = priceVsCost({ price: usd(70_000), rateE4: RATE, factorE3: 1_000, lastBaseE4: 60_000, avgBaseE4: 75_000 });
    expect(r.below).toBe('average');
  });

  it('a carton of 12 is compared with 12 times the cost', () => {
    const r = priceVsCost({ price: usd(1_100_000), rateE4: RATE, factorE3: 12_000, lastBaseE4: 100_000, avgBaseE4: 90_000 });
    expect(r.last?.unitCostE4).toBe(1_200_000);
    expect(r.average?.unitCostE4).toBe(1_080_000);
    expect(r.below).toBe('last');
  });

  it('a pound price is compared in dollars at the rate', () => {
    // 1,000.00 SYP at 115 = $8.6957
    const r = priceVsCost({ price: { currency: 'SYP', e4: 10_000_000 }, rateE4: RATE, factorE3: 1_000, lastBaseE4: 100_000, avgBaseE4: 80_000 });
    expect(r.last?.profitE4).toBe(86_957 - 100_000);
    expect(r.below).toBe('last');
  });

  it('an unknown cost never warns', () => {
    expect(priceVsCost({ price: usd(1), rateE4: RATE, factorE3: 1_000, lastBaseE4: null, avgBaseE4: 0 })).toEqual({ last: null, average: null, below: null });
    expect(priceVsCost({ price: usd(0), rateE4: RATE, factorE3: 1_000, lastBaseE4: null, avgBaseE4: 50_000 }).below).toBe('average');
  });
});
