import { describe, expect, it } from 'vitest';
import { newShop, OWNER } from './helpers';
import { baseUnitOf, makeCustomer, makeItem } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import { partyStatement } from '../src/main/services/parties';
import { documentDetail } from '../src/main/services/documents';
import { login, logout } from '../src/main/services/auth';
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
