import { describe, expect, it } from 'vitest';
import {
  absBig,
  add,
  allocate,
  big,
  compare,
  convert,
  convertUnit,
  divRound,
  equals,
  fromFine,
  fromFineToStep,
  isCurrency,
  isZero,
  lineTotal,
  money,
  neg,
  num,
  otherCurrency,
  percentOf,
  rateChangeBps,
  roundToMultiple,
  scale,
  sub,
  sum,
  toFine,
  toUnitAmount,
  unitAmount,
  unitFromTotal,
  unitToMoney,
  usdEquivalent,
  zero,
  assertRate,
} from '../index';

const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });

describe('divRound', () => {
  const cases: [bigint, bigint, Parameters<typeof divRound>[2], bigint][] = [
    [25n, 10n, 'half-up', 3n],
    [-25n, 10n, 'half-up', -3n],
    [24n, 10n, 'half-up', 2n],
    [-24n, 10n, 'half-up', -2n],
    [25n, 10n, 'half-even', 2n],
    [35n, 10n, 'half-even', 4n],
    [-25n, 10n, 'half-even', -2n],
    [26n, 10n, 'half-even', 3n],
    [24n, 10n, 'half-even', 2n],
    [21n, 10n, 'up', 3n],
    [-21n, 10n, 'up', -3n],
    [29n, 10n, 'down', 2n],
    [-29n, 10n, 'down', -2n],
    [21n, 10n, 'ceil', 3n],
    [-21n, 10n, 'ceil', -2n],
    [29n, 10n, 'floor', 2n],
    [-21n, 10n, 'floor', -3n],
    [20n, 10n, 'up', 2n],
    [25n, -10n, 'half-up', -3n],
  ];
  it.each(cases)('%s / %s (%s) = %s', (n, d, mode, expected) => {
    expect(divRound(n, d, mode)).toBe(expected);
  });
  it('defaults to half-up and rejects division by zero', () => {
    expect(divRound(15n, 10n)).toBe(2n);
    expect(() => divRound(1n, 0n)).toThrow(RangeError);
  });
  it('roundToMultiple', () => {
    expect(roundToMultiple(28_750n, 100n)).toBe(28_800n);
    expect(roundToMultiple(28_749n, 100n, 'down')).toBe(28_700n);
    expect(() => roundToMultiple(1n, 0n)).toThrow(RangeError);
  });
  it('big/num guard the safe range', () => {
    expect(big(5)).toBe(5n);
    expect(() => big(1.5)).toThrow(RangeError);
    expect(() => num(BigInt(Number.MAX_SAFE_INTEGER) + 1n)).toThrow(RangeError);
    expect(() => num(BigInt(Number.MIN_SAFE_INTEGER) - 1n)).toThrow(RangeError);
    expect(absBig(-3n)).toBe(3n);
    expect(absBig(3n)).toBe(3n);
  });
});

describe('money basics', () => {
  it('constructors and guards', () => {
    expect(money('USD', 5)).toEqual(usd(5));
    expect(() => money('USD', 0.5)).toThrow();
    expect(unitAmount('SYP', 7)).toEqual({ currency: 'SYP', e4: 7 });
    expect(zero('SYP')).toEqual(syp(0));
    expect(isCurrency('USD')).toBe(true);
    expect(isCurrency('SYP')).toBe(true);
    expect(isCurrency('EUR')).toBe(false);
    expect(otherCurrency('USD')).toBe('SYP');
    expect(otherCurrency('SYP')).toBe('USD');
  });
  it('arithmetic', () => {
    expect(add(usd(1), usd(2))).toEqual(usd(3));
    expect(sub(usd(1), usd(2))).toEqual(usd(-1));
    expect(neg(usd(4))).toEqual(usd(-4));
    expect(neg(usd(0))).toEqual(usd(0));
    expect(sum('USD', [usd(1), usd(2)])).toEqual(usd(3));
    expect(() => sum('USD', [syp(1)])).toThrow(TypeError);
    expect(() => add(usd(1), syp(1))).toThrow(TypeError);
    expect(compare(usd(1), usd(2))).toBe(-1);
    expect(compare(usd(2), usd(1))).toBe(1);
    expect(compare(usd(2), usd(2))).toBe(0);
    expect(equals(usd(2), usd(2))).toBe(true);
    expect(equals(usd(2), syp(2))).toBe(false);
    expect(isZero(usd(0))).toBe(true);
    expect(isZero(usd(1))).toBe(false);
    expect(scale(usd(100), 1n, 3n)).toEqual(usd(33));
    expect(percentOf(usd(1000), 1250)).toEqual(usd(125));
  });
  it('line totals and unit conversions', () => {
    // 3 x $0.125 = $0.375 -> $0.38
    expect(lineTotal(3_000, { currency: 'USD', e4: 1_250 })).toEqual(usd(38));
    // 0.250 kg x $4.00 = $1.00
    expect(lineTotal(250, { currency: 'USD', e4: 40_000 })).toEqual(usd(100));
    expect(toUnitAmount(usd(250))).toEqual({ currency: 'USD', e4: 25_000 });
    expect(unitToMoney({ currency: 'USD', e4: 23_333 })).toEqual(usd(233));
    expect(unitFromTotal(usd(700), 3_000)).toEqual({ currency: 'USD', e4: 23_333 });
    expect(() => unitFromTotal(usd(700), 0)).toThrow(RangeError);
  });
});

describe('rates and conversion', () => {
  const R = 1_150_000;
  it('converts both ways and returns same-currency input unchanged', () => {
    expect(convert(usd(250), 'SYP', R)).toEqual(syp(28_750));
    expect(convert(syp(60_000), 'USD', R)).toEqual(usd(522));
    const m = usd(5);
    expect(convert(m, 'USD', R)).toBe(m);
    expect(usdEquivalent(syp(2_500), R)).toEqual(usd(22));
  });
  it('converts unit amounts', () => {
    expect(convertUnit({ currency: 'USD', e4: 25_000 }, 'SYP', R)).toEqual({ currency: 'SYP', e4: 2_875_000 });
    expect(convertUnit({ currency: 'SYP', e4: 2_880_000 }, 'USD', R)).toEqual({ currency: 'USD', e4: 25_043 });
    const u = { currency: 'USD' as const, e4: 1 };
    expect(convertUnit(u, 'USD', R)).toBe(u);
  });
  it('fine units are exact', () => {
    expect(toFine(usd(1), R)).toBe(1_150_000n);
    expect(toFine(syp(1), R)).toBe(10_000n);
    expect(fromFine(1_150_000n, 'USD', R)).toEqual(usd(1));
    expect(fromFine(10_000n, 'SYP', R)).toEqual(syp(1));
    expect(fromFineToStep(25_000_000n, 'SYP', R, 1000, 'half-up')).toEqual(syp(3_000));
    expect(fromFineToStep(1_150_000n * 7n, 'USD', R, 5, 'down')).toEqual(usd(5));
    expect(() => fromFineToStep(1n, 'SYP', R, 0, 'half-up')).toThrow(RangeError);
  });
  it('validates rates and computes change in bps', () => {
    expect(() => assertRate(0)).toThrow(RangeError);
    expect(() => assertRate(1.5)).toThrow(RangeError);
    expect(rateChangeBps(1_150_000, 1_250_000)).toBe(870);
    expect(rateChangeBps(1_250_000, 1_150_000)).toBe(-800);
  });
});

describe('allocate', () => {
  it('splits exactly with largest remainder', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
    expect(allocate(10, [0, 0])).toEqual([10, 0]);
    expect(allocate(0, [])).toEqual([]);
    expect(allocate(5, [3, 1])).toEqual([4, 1]);
    expect(() => allocate(1, [])).toThrow(RangeError);
    expect(() => allocate(1, [-1])).toThrow(RangeError);
  });
});
