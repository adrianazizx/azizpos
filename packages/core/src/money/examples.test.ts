/**
 * Worked examples E1–E8 from POS_BUILD_PROMPT.md §5 (single-rate mode, rate 115.0000).
 * Each example is written the way docs/CURRENCY_RULES.md explains it.
 */
import { describe, expect, it } from 'vitest';
import {
  computeInvoice,
  convert,
  DEFAULT_CASH_ROUNDING,
  formatMoney,
  issue,
  parseMoney,
  priceImpact,
  receive,
  revalue,
  sellingUnitPrice,
  settle,
  settleCarried,
  sypToSettleUsd,
  EMPTY_COST_STATE,
  averageUnitCost,
  type CashRoundingConfig,
} from '../index';

const R115 = 1_150_000;
const R125 = 1_250_000;
const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });
/** Spec examples assume no cash rounding beyond 1.00 SYP. */
const STEP_1: CashRoundingConfig = { USD: { stepMinor: 1, direction: 'nearest' }, SYP: { stepMinor: 100, direction: 'nearest' } };

describe('E1 — USD price converted to SYP and rounded to the price step', () => {
  it('$2.50 at 115 = 287.50 -> 288.00 SYP (28,800 in old-pound mode)', () => {
    const p = sellingUnitPrice({ currency: 'USD', e4: 25_000 }, 'SYP', R115, { stepMinor: 100, mode: 'nearest' });
    expect(p).toEqual({ currency: 'SYP', e4: 2_880_000 });
    const asMoney = syp(p.e4 / 100);
    expect(formatMoney(asMoney, { sypUnit: 'new', withCurrency: false })).toBe('288.00');
    expect(formatMoney(asMoney, { sypUnit: 'old', withCurrency: false })).toBe('28,800');
  });
});

describe('E2 — two-currency tenders with change', () => {
  it('1,150.00 SYP paid with $5.00 and 600.00 SYP -> change 25.00 SYP, USD +5.00 +5.22 -0.22', () => {
    const r = settle({ total: syp(115_000), rate: R115, tenders: [usd(500), syp(60_000)], changeCurrency: 'SYP', cashRounding: STEP_1 });
    expect(r.settled).toBe(true);
    expect(r.change?.money).toEqual(syp(2_500));
    expect(r.tenders.map((t) => t.usd.minor)).toEqual([500, 522]);
    expect(r.change?.usd).toEqual(usd(22));
    expect(r.total.usd).toEqual(usd(1_000));
    // 5.00 + 5.22 - 0.22 = 10.00 = invoice; no residue.
    expect(r.roundingUsd).toEqual(usd(0));
    expect(r.rounding).toEqual(syp(0));
  });

  it('with the shop default 10.00 SYP cash step the change rounds to 30.00 (5.00 SYP rounding loss)', () => {
    const r = settle({ total: syp(115_000), rate: R115, tenders: [usd(500), syp(60_000)], changeCurrency: 'SYP', cashRounding: DEFAULT_CASH_ROUNDING });
    expect(r.change?.money).toEqual(syp(3_000));
    expect(r.rounding).toEqual(syp(-500));
  });

  it('same payment against a USD invoice of $10.00 gives the same result', () => {
    const r = settle({ total: usd(1_000), rate: R115, tenders: [usd(500), syp(60_000)], changeCurrency: 'SYP', cashRounding: STEP_1 });
    expect(r.change?.money).toEqual(syp(2_500));
    expect(r.roundingUsd).toEqual(usd(0));
  });
});

describe('E3 — SYP balance settled at a different rate (realised difference)', () => {
  it('1,150.00 SYP carried at $10.00, paid when rate is 125 -> $9.20, loss $0.80', () => {
    const r = settleCarried({ balance: syp(115_000), carryingUsd: usd(1_000) }, syp(115_000), R125, 'asset');
    expect(r.paymentUsd).toEqual(usd(920));
    expect(r.gainUsd).toEqual(usd(-80));
    expect(r.remaining).toEqual({ balance: syp(0), carryingUsd: usd(0) });
  });

  it('owner decision: customer debts are kept in USD, so a SYP credit sale becomes a $10.00 debt', () => {
    const r = settle({ total: syp(115_000), rate: R115, tenders: [], changeCurrency: 'SYP', cashRounding: STEP_1, creditCurrency: 'USD' });
    expect(r.debt?.money).toEqual(usd(1_000));
    // ...which then settles like E4: 1,250.00 SYP at 125, no exchange difference.
    expect(sypToSettleUsd(usd(1_000), R125)).toEqual(syp(125_000));
  });
});

describe('E4 — USD debt paid in SYP', () => {
  it('$10.00 at 125 needs 1,250.00 SYP and leaves no exchange difference', () => {
    const needed = sypToSettleUsd(usd(1_000), R125);
    expect(needed).toEqual(syp(125_000));
    expect(convert(needed, 'USD', R125)).toEqual(usd(1_000));
  });
});

describe('E5 — unrealised revaluation of SYP cash', () => {
  it('230,000.00 SYP: $2,000.00 at 115 becomes $1,840.00 at 125, loss $160.00', () => {
    const carried = { balance: syp(23_000_000), carryingUsd: convert(syp(23_000_000), 'USD', R115) };
    expect(carried.carryingUsd).toEqual(usd(200_000));
    const r = revalue(carried, R125, 'asset');
    expect(r.revaluedUsd).toEqual(usd(184_000));
    expect(r.gainUsd).toEqual(usd(-16_000));
  });
});

describe('E6 — price impact of a rate change on a fixed SYP price', () => {
  const input = {
    price: { currency: 'SYP' as const, e4: 2_880_000 }, // 288.00 SYP
    costUsd: { currency: 'USD' as const, e4: 20_000 }, // $2.00
    oldRate: R115,
    newRate: R125,
  };
  it('margin falls from $0.50 to $0.30', () => {
    const r = priceImpact({ ...input, thresholdBps: 1000 });
    expect(r.marginOld.e4).toBe(5_043); // $0.5043 -> $0.50
    expect(r.marginNew.e4).toBe(3_040); // $0.3040 -> $0.30
    expect(r.marginNewBps).toBe(1_520); // 15.2% of cost
  });
  it('is flagged with a 20% threshold, but NOT with the owner default of 10% (15.2% margin)', () => {
    expect(priceImpact({ ...input, thresholdBps: 2000 }).flagged).toBe(true);
    expect(priceImpact({ ...input, thresholdBps: 1000 }).flagged).toBe(false);
  });
});

describe('E7 — weighted average cost with an SYP purchase', () => {
  it('10 @ $2.00 + 10 bought for 2,760.00 SYP at 115 ($24.00) -> average $2.20', () => {
    const start = receive(EMPTY_COST_STATE, 10_000, 2_000).state;
    const purchaseUsd = convert(syp(276_000), 'USD', R115);
    expect(purchaseUsd).toEqual(usd(2_400));
    const after = receive(start, 10_000, purchaseUsd.minor).state;
    expect(after).toMatchObject({ qtyE3: 20_000, valueMinor: 4_400 });
    expect(averageUnitCost(after)).toEqual({ currency: 'USD', e4: 22_000 });
    // Selling all 20 releases exactly $44.00.
    expect(issue(after, 20_000).cost).toEqual(usd(4_400));
  });
});

describe('E8 — typing in old-pound mode', () => {
  it('28,800 typed in old-pound mode is stored as 28800 minor units = 288.00 new pounds', () => {
    const m = parseMoney('28,800', 'SYP', 'old');
    expect(m).toEqual(syp(28_800));
    expect(parseMoney('288', 'SYP', 'new')).toEqual(m);
    expect(parseMoney('٢٨٬٨٠٠', 'SYP', 'old')).toEqual(m);
  });
});

describe('USD invoice paid in SYP uses the cash step (owner default 10.00 SYP, nearest)', () => {
  it('$10.03 at 115 = 1,153.45 SYP -> 1,150.00 accepted; 3.45 SYP / $0.03 rounding loss', () => {
    const totals = computeInvoice({
      currency: 'USD',
      lines: [{ qtyE3: 1000, unitPrice: { currency: 'USD', e4: 100_300 } }],
      cashRounding: DEFAULT_CASH_ROUNDING,
    });
    const r = settle({ total: totals.total, rate: R115, tenders: [syp(115_000)], changeCurrency: 'SYP', cashRounding: DEFAULT_CASH_ROUNDING });
    expect(r.settled).toBe(true);
    expect(r.change).toBeNull();
    expect(r.rounding).toEqual(usd(-3));
    expect(r.roundingUsd).toEqual(usd(-3));
  });
});
