import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { accountBalanceUsd, baseUnitOf, makeCustomer, makeItem, makeSupplier, stockQty, unbalancedEntries } from './fixtures';
import { openShift, closeShift, shiftReport } from '../src/main/services/shifts';
import { postSaleDocument } from '../src/main/services/sales';
import { postPurchaseDocument, postTransferDocument, previewStocktake, postStocktake, saveWarehouse, warehouseQty } from '../src/main/services/inventory';
import { expenseAccounts, listCashBoxes, postCashTransferVoucher, postCurrencyExchangeVoucher, postExpenseVoucher, postJournalVoucher, postRevaluationDocument, postSettlementVoucher, postYearEnd, setLockDate, unrealisedDifferences } from '../src/main/services/vouchers';
import { setRate } from '../src/main/services/rates';
import { runReport, REPORT_IDS } from '../src/main/services/reports';
import { balancesFor, partyStatement } from '../src/main/services/parties';
import { listAccounts } from '../src/main/services/accounts';
import { WAREHOUSE_MAIN_ID } from '../src/main/services/setup';

const DAY = 86_400_000;

describe('a scripted month of activity', () => {
  it('keeps the books balanced; statements match per currency; exchange differences are right', async () => {
    const { ctx, clock } = await newShop();
    const soap = makeItem(ctx, { code: 'S', nameAr: 'صابون', priceUsdE4: 25_000 });
    const oil = makeItem(ctx, { code: 'O', nameAr: 'زيت', priceUsdE4: 60_000 });
    const sup = makeSupplier(ctx, 'SUP');
    const cust = makeCustomer(ctx, 'CUS');
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });

    // Day 1: buy 100 soap for 17,250.00 SYP on credit at 115 ($150.00 -> $1.50 each), 50 oil for $200 cash.
    const supplierCash = { USD: 50_000, SYP: 0 };
    expect(() => postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'SYP', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 100_000, unitCostE4: 1_725_000 }], payment: { tenders: [], changeCurrency: 'SYP', credit: true } })).not.toThrow();
    // Put some cash in the USD till first via an opening-balance journal from capital.
    const tillUsd = listCashBoxes(ctx).find((b) => b.kind === 'till' && b.currency === 'USD')!;
    const capital = listAccounts(ctx).find((a) => a.role === 'capital')!;
    postJournalVoucher(ctx, { lines: [ { accountId: tillUsd.accountId, cashBoxId: tillUsd.id, currency: 'USD', amount: supplierCash.USD }, { accountId: capital.id, currency: 'USD', amount: -supplierCash.USD } ] });
    postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 50_000, unitCostE4: 40_000 }], payment: { tenders: [{ currency: 'USD', minor: 20_000 }], changeCurrency: 'USD' } });
    expect(stockQty(ctx, soap)).toBe(100_000);
    expect(accountBalanceUsd(ctx, 'inventory')).toBe(15_000 + 20_000);

    // Days 2-20: sales every day, half USD half SYP, one credit sale per 5 days.
    for (let d = 2; d <= 20; d++) {
      clock.advance(DAY);
      postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 3_000 }] }, { tenders: [{ currency: 'USD', minor: 750 }], changeCurrency: 'USD' });
      postSaleDocument(ctx, { currency: 'SYP', lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 2_000 }] }, { tenders: [{ currency: 'SYP', minor: 140_000 }], changeCurrency: 'SYP' });
      if (d % 5 === 0) postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 2_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    }
    // Rate moves to 125 on day 21.
    clock.advance(DAY);
    setRate(ctx, { rateE4: 1_250_000 });

    // Customer pays $15 of debt in SYP (E4 style): 1,875.00 SYP.
    postSettlementVoucher(ctx, { kind: 'receipt', partyId: cust, ledger: 'receivable', balanceCurrency: 'USD', tenders: [{ currency: 'SYP', minor: 187_500 }] });
    expect(balancesFor(ctx, [cust]).get(cust)!.find((b) => b.currency === 'USD')!.amount).toBe(4 * 1_200 - 1_500);

    // Pay the supplier's SYP balance in full at 125: carried $150.00, costs $138.00 -> $12.00 gain.
    const tillSyp = listCashBoxes(ctx).find((b) => b.kind === 'till' && b.currency === 'SYP')!;
    expect(tillSyp.balance.amount).toBeGreaterThan(1_725_000 - 1);
    const pay = postSettlementVoucher(ctx, { kind: 'payment', partyId: sup, ledger: 'payable', balanceCurrency: 'SYP', tenders: [{ currency: 'SYP', minor: 1_725_000 }] });
    expect(pay.exchangeGainUsd).toEqual({ currency: 'USD', minor: 1_200 });
    expect(balancesFor(ctx, [sup]).get(sup)!.find((b) => b.currency === 'SYP')!.amount).toBe(0);

    // Expenses, transfer to safe, exchange SYP for USD.
    const rent = expenseAccounts(ctx).find((a) => a.code === '5402')!;
    postExpenseVoucher(ctx, { lines: [{ accountId: rent.id, amount: { currency: 'SYP', minor: 125_000 } }], tenders: [{ currency: 'SYP', minor: 125_000 }] });
    const safeUsd = listCashBoxes(ctx).find((b) => b.kind === 'safe' && b.currency === 'USD')!;
    postCashTransferVoucher(ctx, { fromBoxId: tillUsd.id, toBoxId: safeUsd.id, amount: { currency: 'USD', minor: 10_000 } });
    postCurrencyExchangeVoucher(ctx, { fromBoxId: tillSyp.id, out: { currency: 'SYP', minor: 125_000 }, toBoxId: tillUsd.id, in: { currency: 'USD', minor: 1_000 } });

    // Transfer stock and a stocktake with one missing soap.
    const w2 = saveWarehouse(ctx, { code: 'W2', nameAr: 'مستودع ٢', nameEn: 'Store 2' });
    postTransferDocument(ctx, { fromWarehouseId: WAREHOUSE_MAIN_ID, toWarehouseId: w2, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 10_000 }] });
    expect(warehouseQty(ctx, w2).get(soap)).toBe(10_000);
    const mainSoap = warehouseQty(ctx, WAREHOUSE_MAIN_ID).get(soap)!;
    const preview = previewStocktake(ctx, { counts: [{ itemId: soap, countedQtyE3: mainSoap - 1_000 }] });
    expect(preview.lines[0]!.deltaQtyE3).toBe(-1_000);
    postStocktake(ctx, { counts: [{ itemId: soap, countedQtyE3: mainSoap - 1_000 }] });

    // Unrealised differences on SYP cash, then post them.
    const u = unrealisedDifferences(ctx);
    expect(u.targets.length).toBeGreaterThan(0);
    postRevaluationDocument(ctx);
    expect(unrealisedDifferences(ctx).totalGainUsd).toBe(0);

    const x = shiftReport(ctx);
    closeShift(ctx, { counts: { USD: x.cash.USD.expected, SYP: x.cash.SYP.expected } });

    // ---- Checks ----
    expect(unbalancedEntries(ctx)).toBe(0);
    const tb = runReport(ctx, { id: 'trial_balance' });
    expect(tb.totals!.debit).toBe(tb.totals!.credit);
    expect(tb.totals!.balance).toBe(0);
    const stockValue = (ctx.sqlite.prepare('SELECT SUM(cost_usd) v FROM stock_movements').get() as { v: number }).v;
    expect(accountBalanceUsd(ctx, 'inventory')).toBe(stockValue);
    // Statement closing equals the balance, per currency.
    const st = partyStatement(ctx, { partyId: cust, currency: 'USD' });
    expect(st.closing).toBe(3_300);
    expect(partyStatement(ctx, { partyId: sup, currency: 'SYP' }).closing).toBe(0);
    // Balance sheet balances: assets = liabilities + equity (+ current earnings), all USD.
    const bs = runReport(ctx, { id: 'balance_sheet' });
    expect(bs.totals!.balance).toBe(0);
    // Every report runs.
    for (const id of REPORT_IDS) {
      const params: Record<string, unknown> = { id };
      if (id === 'item_movement') params.itemId = soap;
      if (id === 'party_statement') Object.assign(params, { partyId: cust, currency: 'USD' });
      expect(() => runReport(ctx, params)).not.toThrow();
    }
    const syp = runReport(ctx, { id: 'sales_by_day', view: 'syp_at', viewRateE4: 1_250_000 });
    expect(syp.columns.find((c) => c.key === 'sales')!.currency).toBe('SYP');

    // Year end closes income/expense into retained earnings and locks the period.
    postYearEnd(ctx, { yearEndDate: clock.now() });
    const pl = runReport(ctx, { id: 'trial_balance' }).rows.filter((r) => ['4', '5'].includes(String(r.code)[0]!));
    expect(pl.every((r) => r.balance === 0)).toBe(true);
    expect(() => postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] }, { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD' })).toThrow();
    setLockDate(ctx, null);
  });
});
