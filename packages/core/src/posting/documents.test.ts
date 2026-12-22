/**
 * Hand-calculated examples for stock and voucher posting (spec M5/M6 acceptance).
 * Every journal must balance in USD.
 */
import { describe, expect, it } from 'vitest';
import {
  computeInvoice,
  DEFAULT_CASH_ROUNDING,
  EMPTY_COST_STATE,
  isBalanced,
  issueForSale,
  postAdjustment,
  postCashTransfer,
  postCurrencyExchange,
  postExpense,
  postManualJournal,
  postOpeningBalances,
  postPartySettlement,
  postPurchase,
  postReversal,
  postRevaluation,
  postTransfer,
  postYearEndClosing,
  receive,
  receiveForReturn,
  settle,
  stocktakeVariance,
  UnbalancedEntryError,
  type CashRoundingConfig,
  type CostState,
  type JournalLine,
} from '../index';

const R115 = 1_150_000;
const R125 = 1_250_000;
const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });
const boxes = { USD: 'cash-usd', SYP: 'cash-syp' };
const NO_ROUNDING: CashRoundingConfig = { USD: { stepMinor: 1, direction: 'nearest' }, SYP: { stepMinor: 1, direction: 'nearest' } };
const role = (j: JournalLine[], r: string) => j.filter((l) => l.role === r);
const costs = (m: Record<string, CostState>) => (id: string) => m[id] ?? EMPTY_COST_STATE;

describe('purchases (E7)', () => {
  const tenAt2 = receive(EMPTY_COST_STATE, 10_000, 2_000).state;

  it('SYP purchase on credit: stock +10 at $24.00, average $2.20, payable 2,760.00 SYP', () => {
    const totals = computeInvoice({ currency: 'SYP', lines: [{ qtyE3: 10_000, unitPrice: { currency: 'SYP', e4: 2_760_000 } }], cashRounding: NO_ROUNDING });
    const settlement = settle({ total: totals.total, rate: R115, tenders: [], changeCurrency: 'SYP', cashRounding: NO_ROUNDING, creditCurrency: 'SYP' });
    const r = postPurchase({ kind: 'purchase', totals, lines: [{ itemId: 'soap', baseQtyE3: 10_000 }], warehouseId: 'w1', rate: R115, partyId: 'sup1', settlement, cashBoxes: boxes, costs: costs({ soap: tenAt2 }) });
    expect(r.costStates.get('soap')).toMatchObject({ qtyE3: 20_000, valueMinor: 4_400, lastUnitCostE4: 22_000 });
    expect(r.movements).toEqual([{ lineIndex: 0, itemId: 'soap', warehouseId: 'w1', qtyE3: 10_000, costUsd: 2_400 }]);
    expect(role(r.journal, 'inventory')[0]).toMatchObject({ amount: 2_400, usd: 2_400 });
    expect(role(r.journal, 'payable')[0]).toMatchObject({ currency: 'SYP', amount: -276_000, usd: -2_400, partyId: 'sup1' });
    expect(isBalanced(r.journal)).toBe(true);
    expect(role(r.journal, 'rounding_differences')).toHaveLength(0);
  });

  it('cash purchase in USD and a purchase return at average cost', () => {
    const totals = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 5_000, unitPrice: { currency: 'USD', e4: 30_000 } }], cashRounding: NO_ROUNDING });
    const paid = settle({ total: totals.total, rate: R115, tenders: [usd(1_500)], changeCurrency: 'USD', cashRounding: NO_ROUNDING, flow: 'out' });
    const p = postPurchase({ kind: 'purchase', totals, lines: [{ itemId: 'x', baseQtyE3: 5_000 }], warehouseId: 'w1', rate: R115, partyId: null, settlement: paid, cashBoxes: boxes, costs: costs({}) });
    expect(role(p.journal, 'cash')[0]).toMatchObject({ amount: -1_500, cashBoxId: 'cash-usd' });
    expect(isBalanced(p.journal)).toBe(true);

    // Return 2 at $3.50 each to a supplier while the average is $3.00: COGS falls by $1.00.
    const state = p.costStates.get('x')!;
    const rt = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 2_000, unitPrice: { currency: 'USD', e4: 35_000 } }], cashRounding: NO_ROUNDING });
    const credit = settle({ total: rt.total, rate: R115, tenders: [], changeCurrency: 'USD', cashRounding: NO_ROUNDING, creditCurrency: 'USD', flow: 'in' });
    const r = postPurchase({ kind: 'return', totals: rt, lines: [{ itemId: 'x', baseQtyE3: 2_000 }], warehouseId: 'w1', rate: R115, partyId: 's', settlement: credit, cashBoxes: boxes, costs: costs({ x: state }) });
    expect(role(r.journal, 'inventory')[0]).toMatchObject({ amount: -600 });
    expect(role(r.journal, 'cogs')[0]).toMatchObject({ amount: -100 });
    expect(role(r.journal, 'payable')[0]).toMatchObject({ amount: 700 });
    expect(r.movements[0]).toMatchObject({ qtyE3: -2_000, costUsd: -600 });
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('purchase into negative stock trues up COGS', () => {
    const neg = { qtyE3: -2_000, valueMinor: -400, lastUnitCostE4: 20_000 };
    const totals = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 4_000, unitPrice: { currency: 'USD', e4: 25_000 } }], cashRounding: NO_ROUNDING });
    const s = settle({ total: totals.total, rate: R115, tenders: [], changeCurrency: 'USD', cashRounding: NO_ROUNDING, creditCurrency: 'USD' });
    const r = postPurchase({ kind: 'purchase', totals, lines: [{ itemId: 'x', baseQtyE3: 4_000 }], warehouseId: 'w', rate: R115, partyId: 's', settlement: s, cashBoxes: boxes, costs: costs({ x: neg }) });
    expect(role(r.journal, 'cogs')[0]).toMatchObject({ amount: 100 });
    expect(role(r.journal, 'inventory')[0]).toMatchObject({ amount: 900 });
    expect(r.costStates.get('x')).toMatchObject({ qtyE3: 2_000, valueMinor: 500 });
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('rejects a line count mismatch', () => {
    const totals = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1_000, unitPrice: { currency: 'USD', e4: 1 } }], cashRounding: NO_ROUNDING });
    const s = settle({ total: totals.total, rate: R115, tenders: [], changeCurrency: 'USD', cashRounding: NO_ROUNDING, creditCurrency: 'USD' });
    expect(() => postPurchase({ kind: 'purchase', totals, lines: [], warehouseId: 'w', rate: R115, partyId: null, settlement: s, cashBoxes: boxes, costs: costs({}) })).toThrow();
  });
});

describe('sales stock side', () => {
  it('issues at average and returns at the original cost', () => {
    const s = receive(EMPTY_COST_STATE, 3_000, 700).state;
    const out = issueForSale([{ itemId: 'a', baseQtyE3: 1_000 }], 'w', costs({ a: s }));
    expect(out.lineCosts).toEqual([usd(233)]);
    expect(out.movements[0]).toMatchObject({ qtyE3: -1_000, costUsd: -233 });
    const back = receiveForReturn([{ itemId: 'a', baseQtyE3: 1_000, costUsd: 233 }], 'w', costs({ a: out.costStates.get('a')! }));
    expect(back.costStates.get('a')).toMatchObject({ qtyE3: 3_000, valueMinor: 700 });
    expect(back.cogsAdjustment).toBe(0);
    expect(back.lineCosts).toEqual([usd(233)]);
  });
});

describe('transfers, adjustments, stocktake, opening stock', () => {
  const s = receive(EMPTY_COST_STATE, 10_000, 2_000).state; // 10 @ $2.00

  it('transfer moves value between warehouses without changing cost', () => {
    const r = postTransfer({ lines: [{ itemId: 'a', baseQtyE3: 4_000 }], fromWarehouseId: 'w1', toWarehouseId: 'w2', costs: costs({ a: s }) });
    expect(r.movements).toEqual([
      { lineIndex: 0, itemId: 'a', warehouseId: 'w1', qtyE3: -4_000, costUsd: -800 },
      { lineIndex: 0, itemId: 'a', warehouseId: 'w2', qtyE3: 4_000, costUsd: 800 },
    ]);
    expect(r.journal).toEqual([]);
    expect(r.costStates.size).toBe(0);
  });

  it('stocktake: 10 on the system, 7 counted -> write off 3 at $2.00', () => {
    const lines = stocktakeVariance([
      { itemId: 'a', systemQtyE3: 10_000, countedQtyE3: 7_000 },
      { itemId: 'b', systemQtyE3: 5_000, countedQtyE3: 5_000 },
    ]);
    const r = postAdjustment({ kind: 'adjustment', lines, warehouseId: 'w', rate: R115, costs: costs({ a: s }) });
    expect(r.movements).toEqual([{ lineIndex: 0, itemId: 'a', warehouseId: 'w', qtyE3: -3_000, costUsd: -600 }]);
    expect(role(r.journal, 'stock_adjustment')[0]).toMatchObject({ amount: 600 });
    expect(role(r.journal, 'inventory')[0]).toMatchObject({ amount: -600 });
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('found stock is added at the current average, or at the last cost when none is on hand', () => {
    const r = postAdjustment({ kind: 'adjustment', lines: [{ itemId: 'a', deltaQtyE3: 1_000 }], warehouseId: 'w', rate: R115, costs: costs({ a: s }) });
    expect(r.movements[0]).toMatchObject({ qtyE3: 1_000, costUsd: 200 });
    const empty = { qtyE3: 0, valueMinor: 0, lastUnitCostE4: 30_000 };
    const r2 = postAdjustment({ kind: 'adjustment', lines: [{ itemId: 'a', deltaQtyE3: 2_000 }], warehouseId: 'w', rate: R115, costs: costs({ a: empty }) });
    expect(r2.movements[0]).toMatchObject({ costUsd: 600 });
  });

  it('opening stock credits Opening Balances', () => {
    const r = postAdjustment({ kind: 'opening', lines: [{ itemId: 'n', deltaQtyE3: 12_000, costUsd: 3_000 }], warehouseId: 'w', rate: R115, costs: costs({}) });
    expect(role(r.journal, 'opening_balance')[0]).toMatchObject({ amount: -3_000 });
    expect(r.costStates.get('n')).toMatchObject({ qtyE3: 12_000, valueMinor: 3_000, lastUnitCostE4: 25_000 });
  });
});

describe('party settlements (E3, E4)', () => {
  it('E4: a USD customer debt paid with 1,250.00 SYP at 125 clears $10.00 with no exchange difference', () => {
    const r = postPartySettlement({ kind: 'receipt', partyId: 'c1', role: 'receivable', balanceCurrency: 'USD', tenders: [syp(125_000)], cashBoxes: boxes, rate: R125 });
    expect(r.settled).toEqual(usd(1_000));
    expect(role(r.journal, 'receivable')[0]).toMatchObject({ currency: 'USD', amount: -1_000, usd: -1_000 });
    expect(role(r.journal, 'exchange_differences')).toHaveLength(0);
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('E3: an SYP supplier balance of 1,150.00 carried at $10.00, paid at 125 -> $0.80 gain for the shop', () => {
    const r = postPartySettlement({
      kind: 'payment',
      partyId: 's1',
      role: 'payable',
      balanceCurrency: 'SYP',
      carried: { balance: syp(115_000), carryingUsd: usd(1_000) },
      tenders: [syp(115_000)],
      cashBoxes: boxes,
      rate: R125,
    });
    expect(r.exchangeGainUsd).toEqual(usd(80));
    expect(role(r.journal, 'payable')[0]).toMatchObject({ amount: 115_000, usd: 1_000 });
    expect(role(r.journal, 'cash')[0]).toMatchObject({ amount: -115_000, usd: -920 });
    expect(role(r.journal, 'exchange_differences')[0]).toMatchObject({ usd: -80 });
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('a SYP customer balance (if ever used) settled in USD; missing carried balance is an error', () => {
    const r = postPartySettlement({
      kind: 'receipt',
      partyId: 'c',
      role: 'receivable',
      balanceCurrency: 'SYP',
      carried: { balance: syp(115_000), carryingUsd: usd(1_000) },
      tenders: [usd(920), usd(0)],
      cashBoxes: boxes,
      rate: R125,
    });
    expect(r.settled).toEqual(syp(115_000));
    expect(r.exchangeGainUsd).toEqual(usd(-80));
    expect(() => postPartySettlement({ kind: 'receipt', partyId: 'c', role: 'receivable', balanceCurrency: 'SYP', tenders: [syp(1)], cashBoxes: boxes, rate: R125 })).toThrow();
  });
});

describe('other vouchers', () => {
  it('expense, cash transfer, currency exchange', () => {
    const e = postExpense({ lines: [{ accountId: 'rent', amount: syp(500_000), memo: 'rent' }], tenders: [syp(500_000)], cashBoxes: boxes, rate: R125 });
    expect(isBalanced(e)).toBe(true);
    expect(e[0]).toMatchObject({ role: 'expense', accountId: 'rent', usd: 4_000 });

    const t = postCashTransfer({ fromBoxId: 'till', toBoxId: 'safe', amount: usd(10_000), rate: R125 });
    expect(t.map((l) => [l.cashBoxId, l.amount])).toEqual([
      ['safe', 10_000],
      ['till', -10_000],
    ]);

    // Sell $100 for 12,800.00 SYP while the shop rate is 125: worth $102.40 -> $2.40 gain.
    const x = postCurrencyExchange({ fromBoxId: 'till-usd', out: usd(10_000), toBoxId: 'till-syp', in: syp(1_280_000), rate: R125 });
    expect(role(x, 'exchange_differences')[0]).toMatchObject({ usd: -240 });
    expect(isBalanced(x)).toBe(true);
    expect(() => postCurrencyExchange({ fromBoxId: 'a', out: usd(1), toBoxId: 'b', in: usd(1), rate: R125 })).toThrow();
  });

  it('manual journal must balance (cent-level conversion leftovers allowed)', () => {
    const ok = postManualJournal(
      [
        { accountId: 'a1', amount: syp(60_000) },
        { accountId: 'a2', amount: usd(-522), partyId: 'p', cashBoxId: null, memo: 'x', role: 'capital' },
      ],
      R115,
    );
    expect(isBalanced(ok)).toBe(true);
    expect(() => postManualJournal([{ accountId: 'a1', amount: usd(100) }, { accountId: 'a2', amount: usd(-50) }], R115)).toThrow(UnbalancedEntryError);
  });

  it('opening balances', () => {
    const j = postOpeningBalances(
      [
        { kind: 'receivable', partyId: 'c', amount: usd(5_000) },
        { kind: 'payable', partyId: 's', amount: syp(115_000) },
        { kind: 'cash', cashBoxId: 'b', amount: usd(-100) },
        { kind: 'cash', cashBoxId: 'b', amount: usd(0) },
      ],
      R115,
    );
    expect(isBalanced(j)).toBe(true);
    expect(role(j, 'receivable')[0]).toMatchObject({ amount: 5_000 });
    expect(role(j, 'payable')[0]).toMatchObject({ amount: -115_000, usd: -1_000 });
    expect(role(j, 'cash')[0]).toMatchObject({ amount: -100 });
  });

  it('E5 revaluation: 230,000.00 SYP cash at 125 -> $160.00 loss; payable -> gain', () => {
    const r = postRevaluation(
      [
        { role: 'cash', cashBoxId: 'syp', carried: { balance: syp(23_000_000), carryingUsd: usd(200_000) } },
        { role: 'payable', partyId: 's', carried: { balance: syp(115_000), carryingUsd: usd(1_000) } },
        { role: 'cash', cashBoxId: 'usd', carried: { balance: usd(5), carryingUsd: usd(5) } },
        { role: 'receivable', partyId: 'c', carried: { balance: syp(125_000), carryingUsd: usd(1_000) } },
      ],
      R125,
    );
    expect(r.totalGainUsd).toEqual(usd(-16_000 + 80));
    expect(role(r.journal, 'cash')[0]).toMatchObject({ amount: 0, usd: -16_000 });
    expect(role(r.journal, 'payable')[0]).toMatchObject({ amount: 0, usd: 80 });
    expect(isBalanced(r.journal)).toBe(true);
  });

  it('year-end closing zeroes income and expense into retained earnings', () => {
    const j = postYearEndClosing(
      [
        { accountId: 'sales', role: 'sales', usd: -100_000 },
        { accountId: 'cogs', role: 'cogs', usd: 60_000 },
        { accountId: 'rent', role: 'expense', usd: 10_000 },
        { accountId: 'zero', role: 'expense', usd: 0 },
      ],
      R125,
    );
    expect(j).toHaveLength(4);
    expect(role(j, 'retained_earnings')[0]).toMatchObject({ usd: -30_000 });
    expect(isBalanced(j)).toBe(true);
  });
});

describe('sale with stock and default rounding stays balanced', () => {
  it('posts', () => {
    const totals = computeInvoice({ currency: 'USD', lines: [{ qtyE3: 1_000, unitPrice: { currency: 'USD', e4: 100_300 } }], cashRounding: DEFAULT_CASH_ROUNDING });
    const s = settle({ total: totals.total, rate: R115, tenders: [syp(115_000)], changeCurrency: 'SYP', cashRounding: DEFAULT_CASH_ROUNDING });
    expect(s.roundingUsd).toEqual(usd(-3));
  });
});

describe('undoing a voucher', () => {
  it('cancels every line to the cent at the rate it was posted with, exchange difference included', () => {
    // A SYP balance carried at 115 and settled at 125: the entry has a realised difference in it.
    const carried = { balance: syp(1_150_000), carryingUsd: usd(10_000) };
    const r = postPartySettlement({ kind: 'receipt', partyId: 'c1', role: 'receivable', balanceCurrency: 'SYP', carried, tenders: [syp(1_150_000)], cashBoxes: { USD: 'u', SYP: 's' }, rate: R125 });
    expect(role(r.journal, 'exchange_differences')).toHaveLength(1);
    const back = postReversal(r.journal);
    expect(back).toHaveLength(r.journal.length);
    expect(isBalanced(back)).toBe(true);
    r.journal.forEach((l, i) => {
      expect(back[i]!.amount + l.amount).toBe(0);
      expect(back[i]!.usd + l.usd).toBe(0);
      expect(back[i]).toMatchObject({ role: l.role, partyId: l.partyId, cashBoxId: l.cashBoxId, currency: l.currency, rate: l.rate });
    });
    expect(postReversal([{ ...r.journal[0]!, amount: 0, usd: 5 }])[0]).toMatchObject({ amount: 0, usd: -5 });
  });
});
