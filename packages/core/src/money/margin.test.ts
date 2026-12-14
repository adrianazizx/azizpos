import { describe, expect, it } from 'vitest';
import { costChangeBps, costPerBaseUnit, unitCost, unitMargin } from '../index';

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
