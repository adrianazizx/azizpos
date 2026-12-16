import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { baseUnitOf, makeItem, makeSupplier } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument, postPurchaseDocument } from '../src/main/services/inventory';
import { postSettlementVoucher } from '../src/main/services/vouchers';
import { saveParty } from '../src/main/services/parties';
import { documentDetail } from '../src/main/services/documents';
import { partyOverview } from '../src/main/services/partyOverview';
import { runReport } from '../src/main/services/reports';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

const DAY = 86_400_000;

async function shop() {
  const { ctx, clock } = await newShop();
  const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000 });
  const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 100_000 });
  postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 50_000, costUsd: 7_500 }, { itemId: tea, deltaQtyE3: 20_000, costUsd: 14_000 }] });
  openShift(ctx, { counts: { USD: 10_000, SYP: 0 } });
  const ahmad = saveParty(ctx, { code: 'C1', nameAr: 'أحمد الحلبي', kind: 'customer', phone: '0944 123 456', address: 'حلب، الجميلية', notes: 'يدفع آخر الشهر', creditLimitUsd: 100_000 });
  const line = (itemId: string, qtyE3: number) => ({ itemId, unitId: baseUnitOf(ctx, itemId), qtyE3 });
  clock.advance(DAY);
  const day2 = clock.now();
  const credit = postSaleDocument(ctx, { currency: 'USD', partyId: ahmad, lines: [line(tea, 1000)] }, { tenders: [], changeCurrency: 'USD', credit: true });
  const partial = postSaleDocument(ctx, { currency: 'SYP', partyId: ahmad, lines: [line(soap, 4000)] }, { tenders: [{ currency: 'USD', minor: 400 }], changeCurrency: 'SYP', credit: true });
  const teaLine = documentDetail(ctx, credit.id).itemLines[0]!;
  const ret = postReturnDocument(ctx, { originalId: credit.id, lines: [{ originalLineId: teaLine.id, qtyE3: 1000 }], refund: { tenders: [], changeCurrency: 'USD', toAccount: true } });
  clock.advance(DAY);
  const day3 = clock.now();
  const receipt = postSettlementVoucher(ctx, { kind: 'receipt', partyId: ahmad, ledger: 'receivable', balanceCurrency: 'USD', tenders: [{ currency: 'USD', minor: 300 }] });
  return { ctx, clock, soap, tea, ahmad, day2, day3, credit, partial, ret, receipt };
}

describe("a customer's page (DECISIONS T65)", () => {
  it('shows the customer, what they bought and paid, their invoices, items and receipts', async () => {
    const { ctx, soap, tea, ahmad, day2, day3, credit, partial, ret, receipt } = await shop();
    const o = partyOverview(ctx, ahmad);

    expect(o.party).toMatchObject({ code: 'C1', nameAr: 'أحمد الحلبي', kind: 'customer', phone: '0944 123 456', address: 'حلب، الجميلية', notes: 'يدفع آخر الشهر', creditLimitUsd: 100_000, active: true });
    // Owes $10 + $6 - $10 - $3 = $3.
    expect(o.party.balances.filter((b) => b.currency === 'USD').reduce((a, b) => a + b.amount, 0)).toBe(300);
    expect(o.firstDate).toBe(day2);
    expect(o.lastDate).toBe(day3);

    // Bought $10 + $10 - $10 returned; paid $4 with the soap and $3 by receipt.
    expect(o.sales).toEqual({ invoices: 2, returns: 1, netUsd: 1_000, tillUsd: 400, vouchersUsd: 300, lastDate: day2 });
    expect(o.purchases).toEqual({ invoices: 0, returns: 0, netUsd: 0, tillUsd: 0, vouchersUsd: 0, lastDate: null });

    expect(o.documents.map((d) => d.id)).toEqual([ret.id, partial.id, credit.id]);
    expect(o.documents.find((d) => d.id === partial.id)).toMatchObject({ paid: 46_000, debtUsd: 600, status: 'partial' });
    expect(o.vouchers.map((v) => [v.id, v.type, v.paidUsd, v.status])).toEqual([[receipt.id, 'receipt_voucher', 300, 'none']]);

    // Items net of returns: the tea came back. Amounts are the lines before the invoice's cash
    // rounding (as in Sales by item): the SYP soap line is a few cents over its $10 total.
    expect(o.itemsSold.map((i) => [i.itemId, i.code, i.unitNameAr, i.qtyE3, i.invoices])).toEqual([
      [soap, 'S1', 'قطعة', 4_000, 1],
      [tea, 'T1', 'قطعة', 0, 1],
    ]);
    expect(Math.abs(o.itemsSold[0]!.usd - 1_000)).toBeLessThanOrEqual(5);
    expect(o.itemsSold[1]!.usd).toBe(0);
  });

  it("shows a supplier's purchases and payments; purchase prices only to those who see costs", async () => {
    const { ctx, clock, soap } = await shop();
    const sup = makeSupplier(ctx, 'V1');
    clock.advance(DAY);
    const inv = postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 10_000, unitCostE4: 15_000 }], payment: { tenders: [{ currency: 'USD', minor: 500 }], changeCurrency: 'USD', credit: true } });
    postSettlementVoucher(ctx, { kind: 'payment', partyId: sup, ledger: 'payable', balanceCurrency: 'USD', tenders: [{ currency: 'USD', minor: 400 }] });

    const o = partyOverview(ctx, sup);
    expect(o.purchases).toMatchObject({ invoices: 1, returns: 0, netUsd: 1_500, tillUsd: 500, vouchersUsd: 400 });
    expect(o.sales.invoices).toBe(0);
    expect(o.documents[0]).toMatchObject({ id: inv.id, type: 'purchase_invoice', paid: 500, debt: { currency: 'USD', minor: 1_000 }, status: 'partial' });
    expect(o.vouchers[0]).toMatchObject({ type: 'payment_voucher', paid: 400 });
    expect(o.itemsBought.map((i) => [i.code, i.qtyE3, i.usd])).toEqual([['S1', 10_000, 1_500]]);

    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    const seen = partyOverview(ctx, sup);
    expect(seen.purchases.netUsd).toBe(1_500);
    expect(seen.itemsBought).toEqual([]);
  });

  it('report rows carry the party id so names open the page', async () => {
    const { ctx, ahmad } = await shop();
    const ageing = runReport(ctx, { id: 'receivables_ageing' });
    expect(ageing.columns[0]).toMatchObject({ key: 'label', partyIdField: 'partyId' });
    expect(ageing.rows).toEqual([expect.objectContaining({ partyId: ahmad, label: 'أحمد الحلبي', balance: 300 })]);

    const byCustomer = runReport(ctx, { id: 'sales_by_customer' });
    expect(byCustomer.columns[0]).toMatchObject({ key: 'label', partyIdField: 'key' });
    expect(byCustomer.rows.find((r) => r.key === ahmad)).toMatchObject({ label: 'أحمد الحلبي' });

    const docs = runReport(ctx, { id: 'documents' });
    expect(docs.columns.find((c) => c.key === 'party')).toMatchObject({ partyIdField: 'partyId' });
    expect(docs.rows.filter((r) => r.partyId === ahmad)).toHaveLength(4);
  });
});
