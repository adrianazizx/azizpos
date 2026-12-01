import { describe, expect, it } from 'vitest';
import {
  averageUnitCost,
  cashRound,
  cashRoundingMode,
  computeInvoice,
  DEFAULT_CASH_ROUNDING,
  EMPTY_COST_STATE,
  formatMoney,
  formatRate,
  formatScaled,
  issue,
  maxRoundingFine,
  normalizeDigits,
  parseDecimal,
  parseMoney,
  parseRate,
  priceImpact,
  receive,
  revalue,
  roundingFineOf,
  sellingUnitPrice,
  settle,
  settleCarried,
  sypToSettleUsd,
  toArabicDigits,
  type CashRoundingConfig,
} from '../index';

const R = 1_150_000;
const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });

describe('pricing and cash rounding', () => {
  it('maps directions to rounding modes for both flows', () => {
    expect(cashRoundingMode('nearest', 'in')).toBe('half-up');
    expect(cashRoundingMode('customer', 'in')).toBe('floor');
    expect(cashRoundingMode('shop', 'in')).toBe('ceil');
    expect(cashRoundingMode('customer', 'out')).toBe('ceil');
    expect(cashRoundingMode('shop', 'out')).toBe('floor');
  });
  it('cash-rounds by currency rule', () => {
    expect(cashRound(syp(115_345), DEFAULT_CASH_ROUNDING, 'in')).toEqual(syp(115_000));
    expect(cashRound(syp(115_500), DEFAULT_CASH_ROUNDING, 'in')).toEqual(syp(116_000));
    expect(cashRound(usd(1_003), DEFAULT_CASH_ROUNDING, 'in')).toEqual(usd(1_003));
    const bad: CashRoundingConfig = { USD: { stepMinor: 0, direction: 'nearest' }, SYP: DEFAULT_CASH_ROUNDING.SYP };
    expect(() => cashRound(usd(1), bad, 'in')).toThrow(RangeError);
  });
  it('selling prices across currencies', () => {
    const usdPrice = { currency: 'USD' as const, e4: 25_000 };
    expect(sellingUnitPrice(usdPrice, 'USD', R)).toBe(usdPrice);
    expect(sellingUnitPrice(usdPrice, 'SYP', R)).toEqual({ currency: 'SYP', e4: 2_880_000 });
    // 'up' mode: 287.50 -> 288; 287.01 -> 288
    expect(sellingUnitPrice({ currency: 'USD', e4: 24_958 }, 'SYP', R, { stepMinor: 100, mode: 'up' })).toEqual({
      currency: 'SYP',
      e4: 2_880_000,
    });
    expect(sellingUnitPrice({ currency: 'SYP', e4: 2_880_000 }, 'USD', R)).toEqual({ currency: 'USD', e4: 25_043 });
    expect(() => sellingUnitPrice(usdPrice, 'SYP', R, { stepMinor: 0, mode: 'nearest' })).toThrow(RangeError);
  });
});

describe('settlement', () => {
  const base = { rate: R, changeCurrency: 'SYP' as const, cashRounding: DEFAULT_CASH_ROUNDING };
  it('reports what is still due in each currency', () => {
    const r = settle({ ...base, total: usd(1_003), tenders: [usd(500)] });
    expect(r.settled).toBe(false);
    expect(r.due.USD).toEqual(usd(503));
    expect(r.due.SYP).toEqual(syp(58_000)); // 578.45 -> 580.00
    expect(r.change).toBeNull();
    expect(r.debt).toBeNull();
  });
  it('gives change in USD when asked', () => {
    const r = settle({ ...base, changeCurrency: 'USD', total: usd(1_003), tenders: [usd(2_000)] });
    expect(r.change?.money).toEqual(usd(997));
    expect(r.roundingUsd).toEqual(usd(0));
  });
  it('drops change that rounds to nothing (rounding gain)', () => {
    const r = settle({ ...base, total: usd(1_000), tenders: [usd(1_003)] });
    expect(r.change).toBeNull();
    expect(r.rounding).toEqual(usd(3));
  });
  it('outgoing flow (refund) rounds in the configured direction', () => {
    const cfg: CashRoundingConfig = { USD: { stepMinor: 1, direction: 'nearest' }, SYP: { stepMinor: 1000, direction: 'customer' } };
    const r = settle({ ...base, cashRounding: cfg, flow: 'out', total: syp(115_100), tenders: [syp(110_000)] });
    expect(r.due.SYP).toEqual(syp(6_000)); // 51.00 still to pay out; customer favour rounds up to 60.00
    const c = settle({ ...base, cashRounding: cfg, flow: 'out', total: syp(115_100), tenders: [syp(120_000)] });
    expect(c.change?.money).toEqual(syp(4_000)); // customer hands back 49.00 -> 40.00 (customer favour)
  });
  it('rejects negative amounts', () => {
    expect(() => settle({ ...base, total: usd(-1), tenders: [] })).toThrow(RangeError);
    expect(() => settle({ ...base, total: usd(1), tenders: [usd(-1)] })).toThrow(RangeError);
  });
  it('zero total with no tenders is settled', () => {
    const r = settle({ ...base, total: usd(0), tenders: [] });
    expect(r.settled).toBe(true);
  });
  it('bounds and rounding helpers', () => {
    expect(maxRoundingFine(R, DEFAULT_CASH_ROUNDING)).toBe(10_000_000n + 1_150_000n);
    const usdHeavy: CashRoundingConfig = { USD: { stepMinor: 100, direction: 'nearest' }, SYP: { stepMinor: 100, direction: 'nearest' } };
    expect(maxRoundingFine(R, usdHeavy)).toBe(115_000_000n + 1_150_000n);
    const r = settle({ ...base, total: usd(1_003), tenders: [syp(115_000)] });
    expect(roundingFineOf(r)).toBe(3_450_000n);
  });
});

describe('costing', () => {
  it('average of an empty item is the last known cost', () => {
    expect(averageUnitCost(EMPTY_COST_STATE)).toEqual({ currency: 'USD', e4: 0 });
  });
  it('issues proportionally and empties exactly', () => {
    let s = receive(EMPTY_COST_STATE, 3_000, 700).state; // 3 for $7.00
    const a = issue(s, 1_000);
    expect(a.cost).toEqual(usd(233));
    s = a.state;
    const b = issue(s, 2_000);
    expect(b.cost).toEqual(usd(467));
    expect(b.state).toMatchObject({ qtyE3: 0, valueMinor: 0 });
  });
  it('overselling goes negative at the last average, and a later purchase trues up COGS', () => {
    const s0 = receive(EMPTY_COST_STATE, 5_000, 1_000).state; // 5 @ $2.00
    const sold = issue(s0, 10_000); // 5 covered + 5 uncovered at $2.00
    expect(sold.cost).toEqual(usd(2_000));
    expect(sold.state).toMatchObject({ qtyE3: -5_000, valueMinor: -1_000 });
    expect(averageUnitCost(sold.state)).toEqual({ currency: 'USD', e4: 20_000 });
    const sold2 = issue(sold.state, 1_000); // already negative: at last cost
    expect(sold2.cost).toEqual(usd(200));
    const r = receive(sold2.state, 10_000, 2_400); // 10 @ $2.40 fills 6, keeps 4
    expect(r.cogsAdjustment).toEqual(usd(240)); // 6 x $0.40
    expect(r.state).toMatchObject({ qtyE3: 4_000, valueMinor: 960 });
  });
  it('a receipt that exactly fills the hole leaves zero value', () => {
    const neg = issue(receive(EMPTY_COST_STATE, 1_000, 200).state, 3_000).state; // -2 @ $2
    const r = receive(neg, 2_000, 500); // 2 @ $2.50
    expect(r.state).toMatchObject({ qtyE3: 0, valueMinor: 0, lastUnitCostE4: 25_000 });
    expect(r.cogsAdjustment).toEqual(usd(100));
  });
  it('a receipt smaller than the hole', () => {
    const neg = issue(receive(EMPTY_COST_STATE, 1_000, 200).state, 11_000).state; // -10 @ $2
    const r = receive(neg, 4_000, 960);
    expect(r.state).toMatchObject({ qtyE3: -6_000, valueMinor: -1_200, lastUnitCostE4: 24_000 });
    expect(r.cogsAdjustment).toEqual(usd(160));
  });
  it('rejects non-positive quantities', () => {
    expect(() => receive(EMPTY_COST_STATE, 0, 1)).toThrow(RangeError);
    expect(() => issue(EMPTY_COST_STATE, 0)).toThrow(RangeError);
  });
});

describe('exchange differences', () => {
  it('partial settlement releases carrying value proportionally', () => {
    const r = settleCarried({ balance: syp(115_000), carryingUsd: usd(1_000) }, syp(57_500), 1_250_000, 'asset');
    expect(r.releasedUsd).toEqual(usd(500));
    expect(r.paymentUsd).toEqual(usd(460));
    expect(r.gainUsd).toEqual(usd(-40));
    expect(r.remaining).toEqual({ balance: syp(57_500), carryingUsd: usd(500) });
  });
  it('a payable settled after devaluation is a gain', () => {
    const r = settleCarried({ balance: syp(115_000), carryingUsd: usd(1_000) }, syp(115_000), 1_250_000, 'liability');
    expect(r.gainUsd).toEqual(usd(80));
    expect(revalue({ balance: syp(115_000), carryingUsd: usd(1_000) }, 1_250_000, 'liability').gainUsd).toEqual(usd(80));
  });
  it('validates inputs', () => {
    const c = { balance: syp(100), carryingUsd: usd(1) };
    expect(() => settleCarried(c, usd(1), R, 'asset')).toThrow(TypeError);
    expect(() => settleCarried({ balance: syp(100), carryingUsd: syp(1) }, syp(1), R, 'asset')).toThrow(TypeError);
    expect(() => settleCarried({ balance: syp(0), carryingUsd: usd(0) }, syp(1), R, 'asset')).toThrow(RangeError);
    expect(() => sypToSettleUsd(syp(1), R)).toThrow(TypeError);
    expect(sypToSettleUsd(usd(1), 1_150_001)).toEqual(syp(116)); // rounds up so the debt is covered
  });
  it('price impact with zero cost and validation', () => {
    const r = priceImpact({
      price: { currency: 'USD', e4: 10_000 },
      costUsd: { currency: 'USD', e4: 0 },
      oldRate: R,
      newRate: 1_250_000,
      thresholdBps: 1000,
    });
    expect(r.marginNewBps).toBeNull();
    expect(r.flagged).toBe(false);
    expect(() =>
      priceImpact({ price: { currency: 'USD', e4: 1 }, costUsd: { currency: 'SYP', e4: 1 }, oldRate: R, newRate: R, thresholdBps: 0 }),
    ).toThrow(TypeError);
  });
});

describe('parsing and formatting', () => {
  it('normalises digits both ways', () => {
    expect(normalizeDigits('١٢٣٫٤٥')).toBe('123.45');
    expect(normalizeDigits('۱۲۳')).toBe('123');
    expect(normalizeDigits('1،000')).toBe('1,000');
    expect(toArabicDigits('1,234.50')).toBe('١٬٢٣٤٫٥٠');
    expect(toArabicDigits('-5 $')).toBe('-٥ $');
  });
  it('parses decimals', () => {
    expect(parseDecimal('2.5', 2)).toBe(250n);
    expect(parseDecimal('-2.505', 2)).toBe(-251n);
    expect(parseDecimal('.5', 2)).toBe(50n);
    expect(parseDecimal('7.', 2)).toBe(700n);
    expect(parseDecimal('+3', 0)).toBe(3n);
    expect(parseDecimal('abc', 2)).toBeNull();
    expect(parseDecimal('', 2)).toBeNull();
    expect(parseDecimal('.', 2)).toBeNull();
  });
  it('parses money and rates', () => {
    expect(parseMoney('12.34', 'USD')).toEqual(usd(1_234));
    expect(parseMoney('x', 'USD')).toBeNull();
    expect(parseMoney('99999999999999999', 'USD')).toBeNull();
    expect(parseMoney('-99999999999999999', 'USD')).toBeNull();
    expect(parseRate('115')).toBe(1_150_000);
    expect(parseRate('115.25')).toBe(1_152_500);
    expect(parseRate('0')).toBeNull();
    expect(parseRate('no')).toBeNull();
    expect(parseRate('99999999999999')).toBeNull();
  });
  it('formats money in every mode', () => {
    expect(formatMoney(syp(28_800))).toBe('288.00 ل.س');
    expect(formatMoney(syp(28_800), { sypUnit: 'old' })).toBe('28,800 ل.س');
    expect(formatMoney(syp(28_800), { sypUnit: 'old', digits: 'arab' })).toBe('٢٨٬٨٠٠ ل.س');
    expect(formatMoney(usd(123_450), { lang: 'en' })).toBe('$1,234.50');
    expect(formatMoney(usd(-5), { lang: 'en' })).toBe('$-0.05');
    expect(formatMoney(syp(100), { lang: 'en' })).toBe('1.00 SYP');
    expect(formatMoney(usd(100))).toBe('1.00 $');
    expect(formatScaled(5n, 0)).toBe('5');
  });
  it('formats rates', () => {
    expect(formatRate(1_150_000)).toBe('115.0000');
    expect(formatRate(1_150_000, 'old')).toBe('11,500.00');
    expect(formatRate(1_150_000, 'new', 'arab')).toBe('١١٥٫٠٠٠٠');
  });
});

describe('invoice totals', () => {
  const p = (e4: number, currency: 'USD' | 'SYP' = 'USD') => ({ currency, e4 });
  it('applies line and invoice discounts and allocates the invoice discount', () => {
    const t = computeInvoice({
      currency: 'USD',
      lines: [
        { qtyE3: 2_000, unitPrice: p(25_000), discount: { kind: 'percent', bps: 1000 } }, // 5.00 - 0.50
        { qtyE3: 1_000, unitPrice: p(10_000), discount: { kind: 'amount', minor: 100 } }, // 1.00 - 1.00
        { qtyE3: 1_000, unitPrice: p(5_500), taxBps: 1000 }, // 0.55, tax-inclusive
      ],
      discount: { kind: 'amount', minor: 50 },
      cashRounding: DEFAULT_CASH_ROUNDING,
    });
    expect(t.gross).toEqual(usd(655));
    expect(t.lineDiscounts).toEqual(usd(150));
    expect(t.invoiceDiscount).toEqual(usd(50));
    expect(t.lines.map((l) => l.invoiceDiscountShare.minor)).toEqual([45, 0, 5]);
    expect(t.net).toEqual(usd(455));
    expect(t.lines[2]?.tax).toEqual(usd(5)); // 0.50 x 10/110 = 0.0455 -> 0.05
    expect(t.total).toEqual(usd(455));
    expect(t.roundingAdjustment).toEqual(usd(0));
  });
  it('cash-rounds SYP documents', () => {
    const t = computeInvoice({ currency: 'SYP', lines: [{ qtyE3: 1_000, unitPrice: p(11_534_500, 'SYP') }], cashRounding: DEFAULT_CASH_ROUNDING });
    expect(t.total).toEqual(syp(115_000));
    expect(t.roundingAdjustment).toEqual(syp(-345));
  });
  it('validates input', () => {
    const cfg = DEFAULT_CASH_ROUNDING;
    expect(() => computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1, unitPrice: p(1, 'SYP') }], cashRounding: cfg })).toThrow(TypeError);
    expect(() => computeInvoice({ currency: 'USD', lines: [{ qtyE3: 0, unitPrice: p(1) }], cashRounding: cfg })).toThrow(RangeError);
    expect(() =>
      computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: p(1), discount: { kind: 'percent', bps: 10_001 } }], cashRounding: cfg }),
    ).toThrow(RangeError);
    expect(() =>
      computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: p(1), discount: { kind: 'percent', bps: -1 } }], cashRounding: cfg }),
    ).toThrow(RangeError);
    expect(() =>
      computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: p(100), discount: { kind: 'amount', minor: -1 } }], cashRounding: cfg }),
    ).toThrow(RangeError);
    expect(() =>
      computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: p(100), discount: { kind: 'amount', minor: 2 } }], cashRounding: cfg }),
    ).toThrow(RangeError);
    expect(() => computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1000, unitPrice: p(100), taxBps: -1 }], cashRounding: cfg })).toThrow(
      RangeError,
    );
  });
});
