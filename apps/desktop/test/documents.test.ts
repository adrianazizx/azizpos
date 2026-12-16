import { describe, expect, it } from 'vitest';
import { newShop, OWNER } from './helpers';
import { baseUnitOf, makeCustomer, makeItem, makeSupplier, unitByName } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument, postPurchaseDocument } from '../src/main/services/inventory';
import { itemCostDetail } from '../src/main/services/costs';
import { partyStatement, saveParty } from '../src/main/services/parties';
import { documentDetail, listDocuments } from '../src/main/services/documents';
import { login, logout, saveRole, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';
import { REPORT_IDS, runReport, type ReportResult } from '../src/main/services/reports';

describe('opening a document from a statement', () => {
  it('shows a credit invoice with its lines, debt and returns, and the return links back', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 100_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 50_000, costUsd: 7_500 }, { itemId: tea, deltaQtyE3: 20_000, costUsd: 14_000 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const cust = makeCustomer(ctx, 'C1', 10_000);

    const sale = postSaleDocument(
      ctx,
      { currency: 'USD', partyId: cust, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 3000, discount: { kind: 'amount', minor: 50 } }, { itemId: tea, unitId: baseUnitOf(ctx, tea), qtyE3: 1000 }] },
      { tenders: [], changeCurrency: 'USD', credit: true },
    );

    // The statement line carries the document id the screen opens.
    const st = partyStatement(ctx, { partyId: cust, currency: 'USD' });
    expect(st.lines.map((l) => l.documentId)).toEqual([sale.id]);

    const inv = documentDetail(ctx, sale.id);
    expect(inv).toMatchObject({ type: 'sales_invoice', number: sale.number, currency: 'USD', party: { code: 'C1', nameAr: 'زبون C1' }, userName: 'Owner' });
    expect(inv.itemLines.map((l) => [l.code, l.qtyE3, l.unitPriceE4, l.lineDiscount, l.net])).toEqual([
      ['S1', 3000, 25_000, 50, 700], // 3 x $2.50 - $0.50
      ['T1', 1000, 100_000, 0, 1_000],
    ]);
    expect(inv.total).toBe(1_700);
    expect(inv.debt).toEqual({ currency: 'USD', minor: 1_700 });
    expect(inv.payments).toEqual([]);
    expect(inv.otherTotal.currency).toBe('SYP'); // $17.00 at 115, cash-rounded
    expect(inv.returns).toEqual([]);
    expect(inv.original).toBeNull();

    // Return one soap to the customer's account: the invoice lists it, the return points back.
    const ret = postReturnDocument(ctx, { originalId: sale.id, lines: [{ originalLineId: inv.itemLines[0]!.id, qtyE3: 1000 }], refund: { tenders: [], changeCurrency: 'USD', toAccount: true } });
    const after = documentDetail(ctx, sale.id);
    expect(after.returns.map((r) => [r.id, r.type])).toEqual([[ret.id, 'sales_return']]);
    expect(after.itemLines.map((l) => l.returnedQtyE3)).toEqual([1000, 0]);
    const back = documentDetail(ctx, ret.id);
    expect(back.type).toBe('sales_return');
    expect(back.original).toMatchObject({ id: sale.id, number: sale.number, type: 'sales_invoice' });
  });

  it('shows how a cash sale was paid, including change', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 10_000, costUsd: 1_500 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const sale = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] }, { tenders: [{ currency: 'USD', minor: 500 }], changeCurrency: 'USD' });
    const d = documentDetail(ctx, sale.id);
    expect(d.party).toBeNull();
    expect(d.debt).toBeNull();
    expect(d.payments.map((p) => [p.kind, p.money.currency, Math.abs(p.money.minor)])).toEqual([
      ['tender', 'USD', 500],
      ['change', 'USD', 250],
    ]);
  });

  it('reports give every document number the id that opens it', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 10_000, costUsd: 1_500 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const cust = makeCustomer(ctx, 'C1', 10_000);
    const cash = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] }, { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD' });
    const credit = postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });

    const ids = (r: ReportResult) => {
      const col = r.columns.find((c) => c.key === 'number');
      expect(col?.documentIdField).toBeTruthy();
      return r.rows.filter((row) => row.number).map((row) => row[col!.documentIdField!] as string);
    };
    expect(ids(runReport(ctx, { id: 'documents' }))).toEqual(expect.arrayContaining([cash.id, credit.id]));
    expect(ids(runReport(ctx, { id: 'item_movement', itemId: soap }))).toEqual(expect.arrayContaining([cash.id, credit.id]));
    expect(ids(runReport(ctx, { id: 'cash_box_movement' }))).toContain(cash.id);
    expect(ids(runReport(ctx, { id: 'party_statement', partyId: cust, currency: 'USD' }))).toEqual([credit.id]);
    for (const id of ids(runReport(ctx, { id: 'documents' }))) expect(() => documentDetail(ctx, id)).not.toThrow();

    // No report shows a document number without a way to open it.
    for (const id of REPORT_IDS) {
      let r: ReportResult;
      try {
        r = runReport(ctx, { id, itemId: soap, partyId: cust, currency: 'USD', query: 'X' });
      } catch {
        continue; // reports that need other parameters
      }
      const col = r.columns.find((c) => c.key === 'number');
      if (col) expect(col.documentIdField, id).toBeTruthy();
    }
  });

  it('needs a signed-in user and a posted document', async () => {
    const { ctx } = await newShop();
    expect(() => documentDetail(ctx, 'no-such-id')).toThrow(/not_found/);
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
    const opening = postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 1_000, costUsd: 150 }] });
    logout(ctx);
    expect(() => documentDetail(ctx, opening.id)).toThrow();
    await login(ctx, { username: OWNER.username, secret: OWNER.pin, kind: 'pin' });
    expect(documentDetail(ctx, opening.id).itemLines).toHaveLength(1);
  });
});

describe('opening a purchase from an item\'s cost history (DECISIONS T68)', () => {
  it('shows the supplier\'s invoice number and what each line cost in dollars, only with cost.view', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 60_000 });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 15_000, cartonFactor: 12, cartonPriceE4: 150_000 });
    const sup = makeSupplier(ctx, 'S1');
    // In pounds at 100: 10 soap at 500.00 + 2 free, 1 carton of tea at 1,200.00, less 10% on the invoice.
    const inv = postPurchaseDocument(ctx, {
      kind: 'purchase',
      partyId: sup,
      currency: 'SYP',
      rateE4: 1_000_000,
      supplierInvoiceNo: 'A0222-1',
      lines: [
        { itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 10_000, unitCostE4: 5_000_000 },
        { itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2_000, unitCostE4: 0 },
        { itemId: tea, unitId: unitByName(ctx, tea, 'كرتونة'), qtyE3: 1_000, unitCostE4: 12_000_000 },
      ],
      discount: { kind: 'percent', bps: 1_000 },
      payment: { tenders: [], changeCurrency: 'SYP', credit: true },
    });

    const d = documentDetail(ctx, inv.id);
    expect(d).toMatchObject({ type: 'purchase_invoice', currency: 'SYP', supplierInvoiceNo: 'A0222-1', party: { code: 'S1' }, discounts: 62_000 });
    expect(d.itemLines.map((l) => [l.itemId, l.qtyE3, l.unitPriceE4, l.cost])).toEqual([
      [soap, 10_000, 5_000_000, { usd: 4_500, unitE4: 45_000 }], // 4,500.00 SYP after 10% = $45.00, $4.50 a piece
      [soap, 2_000, 0, { usd: 0, unitE4: 0 }],
      [tea, 1_000, 12_000_000, { usd: 1_080, unitE4: 108_000 }], // a carton: $10.80
    ]);
    // The item's history row opens this document; its cost per piece counts the free ones: $45 / 12.
    expect(itemCostDetail(ctx, soap).purchases[0]).toMatchObject({ documentId: inv.id, supplierInvoiceNo: 'A0222-1', costE4: 37_500 });

    // Opening stock shows its cost per line; a sale shows none.
    const opening = postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: tea, deltaQtyE3: 5_000, costUsd: 1_500 }] });
    expect(documentDetail(ctx, opening.id)).toMatchObject({ type: 'opening_stock', supplierInvoiceNo: null, itemLines: [{ itemId: tea, qtyE3: 5_000, cost: { usd: 1_500, unitE4: 30_000 } }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const sale = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1_000 }] }, { tenders: [{ currency: 'USD', minor: 600 }], changeCurrency: 'USD' });
    expect(documentDetail(ctx, sale.id).itemLines.map((l) => l.cost)).toEqual([null]);

    // Without cost.view the invoice still opens, without the dollar costs.
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    const seen = documentDetail(ctx, inv.id);
    expect(seen.supplierInvoiceNo).toBe('A0222-1');
    expect(seen.itemLines.map((l) => l.cost)).toEqual([null, null, null]);
    expect(documentDetail(ctx, opening.id).itemLines[0]!.cost).toBeNull();
  });
});

describe('the Invoices list (DECISIONS T65)', () => {
  const DAY = 86_400_000;
  async function shop() {
    const { ctx, clock } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 100_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 50_000, costUsd: 7_500 }, { itemId: tea, deltaQtyE3: 20_000, costUsd: 14_000 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const ahmad = saveParty(ctx, { code: 'C1', nameAr: 'أحمد الحلبي', kind: 'customer', phone: '0944 123 456', creditLimitUsd: 100_000 });
    const line = (itemId: string, qtyE3: number) => ({ itemId, unitId: baseUnitOf(ctx, itemId), qtyE3 });
    const t0 = clock.now();
    // Day 1: a walk-in pays $10 for $5 of soap and gets $5 change.
    const cash = postSaleDocument(ctx, { currency: 'USD', lines: [line(soap, 2000)] }, { tenders: [{ currency: 'USD', minor: 1_000 }], changeCurrency: 'USD' });
    clock.advance(DAY);
    // Day 2: Ahmad buys tea on account, then soap in SYP paying $4 and leaving the rest on account.
    const credit = postSaleDocument(ctx, { currency: 'USD', partyId: ahmad, lines: [line(tea, 1000)] }, { tenders: [], changeCurrency: 'USD', credit: true });
    const partial = postSaleDocument(ctx, { currency: 'SYP', partyId: ahmad, lines: [line(soap, 4000)] }, { tenders: [{ currency: 'USD', minor: 400 }], changeCurrency: 'SYP', credit: true });
    // He brings the tea back: it comes off his account.
    const teaLine = documentDetail(ctx, credit.id).itemLines[0]!;
    const ret = postReturnDocument(ctx, { originalId: credit.id, lines: [{ originalLineId: teaLine.id, qtyE3: 1000 }], refund: { tenders: [], changeCurrency: 'USD', toAccount: true } });
    return { ctx, clock, t0, ahmad, cash, credit, partial, ret };
  }

  it('lists invoices and returns with what was paid and left on account', async () => {
    const { ctx, ahmad, cash, credit, partial, ret } = await shop();
    const r = listDocuments(ctx, {});
    expect(r.rows.map((x) => x.id)).toEqual([ret.id, partial.id, credit.id, cash.id]);
    const row = (id: string) => r.rows.find((x) => x.id === id)!;

    expect(row(cash.id)).toMatchObject({ type: 'sales_invoice', currency: 'USD', total: 500, paid: 500, paidUsd: 500, debt: null, debtUsd: 0, status: 'paid', party: null, itemCount: 1, returnsCount: 0, userName: 'Owner' });
    expect(row(credit.id)).toMatchObject({ total: 1_000, paid: 0, debt: { currency: 'USD', minor: 1_000 }, status: 'credit', returnsCount: 1, party: { id: ahmad, code: 'C1', phone: '0944 123 456' } });
    // $4 tendered on an SYP invoice reads as SYP at the invoice's rate (115); the debt stays in USD.
    expect(row(partial.id)).toMatchObject({ currency: 'SYP', total: 115_000, paid: 46_000, paidUsd: 400, debt: { currency: 'USD', minor: 600 }, debtUsd: 600, status: 'partial' });
    // A return reads in its own direction: nothing handed back in cash, $10 taken off the account.
    expect(row(ret.id)).toMatchObject({ type: 'sales_return', originalNumber: credit.number, paid: 0, debt: { currency: 'USD', minor: 1_000 }, debtUsd: 1_000, status: 'credit' });

    // Totals: invoices minus returns.
    expect(r.totals).toEqual({ count: 4, salesUsd: 500 + 1_000 + 1_000 - 1_000, paidUsd: 500 + 400, debtUsd: 1_000 + 600 - 1_000 });
    expect(r.truncated).toBe(false);
  });

  it('filters by kind, dates, number, name, phone and what is on account', async () => {
    const { ctx, t0, cash, credit, partial, ret } = await shop();
    const ids = (raw: unknown) => listDocuments(ctx, raw).rows.map((x) => x.id);
    expect(ids({ kind: 'sales_return' })).toEqual([ret.id]);
    expect(ids({ kind: 'sales_invoice' })).toEqual([partial.id, credit.id, cash.id]);
    expect(ids({ from: t0 + 1, to: null })).toEqual([ret.id, partial.id, credit.id]);
    expect(ids({ from: null, to: t0 + 1 })).toEqual([cash.id]);
    expect(ids({ query: partial.number!.toLowerCase() })).toEqual([partial.id]);
    // Arabic is compared without hamza; phones by their digits.
    expect(ids({ query: 'احمد' })).toEqual([ret.id, partial.id, credit.id]);
    expect(ids({ query: '٠٩٤٤-١٢٣' })).toEqual([ret.id, partial.id, credit.id]);
    expect(ids({ onAccount: true })).toEqual([ret.id, partial.id, credit.id]);
    expect(ids({ query: 'nobody' })).toEqual([]);
  });

  it('keeps the totals for every match when the list is cut', async () => {
    const { ctx } = await shop();
    const r = listDocuments(ctx, { limit: 2 });
    expect(r.rows).toHaveLength(2);
    expect(r.truncated).toBe(true);
    expect(r.totals.count).toBe(4);
    expect(r.totals.salesUsd).toBe(1_500);
  });

  it('is open to anyone who sells or views reports', async () => {
    const { ctx } = await shop();
    saveRole(ctx, { key: 'printer', nameAr: 'طباعة', nameEn: 'Labels', permissions: ['catalog.edit'], maxDiscountBps: 0 });
    const labelsRole = ctx.sqlite.prepare("SELECT id FROM roles WHERE key = 'printer'").get() as { id: string };
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    await saveUser(ctx, { username: 'stock1', displayName: 'S', roleId: roleIdForKey('stock_keeper'), password: 'stock123' });
    await saveUser(ctx, { username: 'lab1', displayName: 'L', roleId: labelsRole.id, password: 'labels12' });
    for (const [username, secret] of [['cash1', 'cashier1'], ['stock1', 'stock123']] as const) {
      logout(ctx);
      await login(ctx, { username, secret, kind: 'password' });
      expect(listDocuments(ctx, {}).totals.count).toBe(4);
    }
    logout(ctx);
    await login(ctx, { username: 'lab1', secret: 'labels12', kind: 'password' });
    expect(() => listDocuments(ctx, {})).toThrow(/permission/);
  });
});
