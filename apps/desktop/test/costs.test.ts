import { describe, expect, it } from 'vitest';
import type { AppContext } from '../src/main/services/context';
import { newShop, type TestClock } from './helpers';
import { baseUnitOf, makeItem, makeSupplier, unitByName } from './fixtures';
import { costSummaries, itemCostDetail } from '../src/main/services/costs';
import { postAdjustmentDocument, postPurchaseDocument } from '../src/main/services/inventory';
import { postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { openShift } from '../src/main/services/shifts';
import { runReport } from '../src/main/services/reports';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

const DAY = 86_400_000;

function buy(ctx: AppContext, supplier: string, lines: { itemId: string; unitId: string; qtyE3: number; unitCostE4: number }[], currency: 'USD' | 'SYP' = 'USD', rateE4: number | null = null) {
  return postPurchaseDocument(ctx, { kind: 'purchase', partyId: supplier, currency, rateE4, supplierInvoiceNo: 'INV-1', lines, payment: { tenders: [], changeCurrency: currency, credit: true } });
}

function sell(ctx: AppContext, itemId: string, qtyE3: number, paidMinor: number) {
  return postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId, unitId: baseUnitOf(ctx, itemId), qtyE3 }] }, { tenders: [{ currency: 'USD', minor: paidMinor }], changeCurrency: 'USD' });
}

async function shop(): Promise<{ ctx: AppContext; clock: TestClock; iron: string; sup: string }> {
  const { ctx, clock } = await newShop();
  openShift(ctx, { counts: { USD: 0, SYP: 0 } });
  const iron = makeItem(ctx, { code: 'A003', nameAr: 'مكواة بخار', priceUsdE4: 175_000 }); // $17.50
  const sup = makeSupplier(ctx, 'S1');
  return { ctx, clock, iron, sup };
}

describe('item cost: last cost, average and real margins (T51)', () => {
  it("owner's example: 2 bought at $5 and sold, then 2 bought at $10", async () => {
    const { ctx, clock, iron, sup } = await shop();
    const piece = baseUnitOf(ctx, iron);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 50_000 }]);
    clock.advance(DAY);
    sell(ctx, iron, 2_000, 3_500);
    clock.advance(30 * DAY);
    const second = buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 100_000 }]);
    clock.advance(DAY);
    sell(ctx, iron, 1_000, 1_750);

    const [s] = costSummaries(ctx, [iron]);
    expect(s).toMatchObject({ code: 'A003', stockQtyE3: 1_000, valueUsd: 1_000, avgCostE4: 100_000, changeBps: 10_000, basePrice: { currency: 'USD', priceE4: 175_000 } });
    expect(s!.last).toMatchObject({ costE4: 100_000, number: second.number, type: 'purchase_invoice', partyName: 'مورد S1' });
    expect(s!.previous).toMatchObject({ costE4: 50_000 });

    const d = itemCostDetail(ctx, iron);
    expect(d.purchases.map((p) => [p.costE4, p.changeBps])).toEqual([[100_000, 10_000], [50_000, null]]);
    expect(d.purchases[0]).toMatchObject({ supplierInvoiceNo: 'INV-1', qtyE3: 2_000, entered: { unitName: 'قطعة', qtyE3: 2_000, unitPriceE4: 100_000 } });
    // Newest sale first: the later one at $10 cost, the first two at $5 earned the higher margin.
    expect(d.sales.map((r) => [r.qtyE3, r.unitPriceE4, r.unitCostE4, r.profitUsd, r.marginBps])).toEqual([
      [1_000, 175_000, 100_000, 750, 4_286],
      [2_000, 175_000, 50_000, 2_500, 7_143],
    ]);
    expect(d.salesTotals).toEqual({ lines: 2, qtyE3: 3_000, salesUsd: 5_250, costUsd: 2_000, profitUsd: 3_250, marginBps: 6_190 });

    // A return counts negative, at the cost it left with.
    const firstSale = d.sales[1]!;
    const line = ctx.sqlite.prepare('SELECT id FROM document_lines WHERE document_id = ?').get(firstSale.documentId) as { id: string };
    postReturnDocument(ctx, { originalId: firstSale.documentId, lines: [{ originalLineId: line.id, qtyE3: 1_000 }], refund: { tenders: [{ currency: 'USD', minor: 1_750 }], changeCurrency: 'USD', toAccount: false } });
    const after = itemCostDetail(ctx, iron);
    expect(after.sales[0]).toMatchObject({ type: 'sales_return', qtyE3: -1_000, salesUsd: -1_750, costUsd: -500 });
    expect(after.salesTotals).toMatchObject({ qtyE3: 2_000, salesUsd: 3_500, costUsd: 1_500, profitUsd: 2_000 });
  });

  it('old and new stock together: average $7.50 for the books, last cost $10 for pricing', async () => {
    const { ctx, clock, iron, sup } = await shop();
    const piece = baseUnitOf(ctx, iron);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 50_000 }]);
    clock.advance(30 * DAY);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 100_000 }]);
    expect(costSummaries(ctx, [iron])[0]).toMatchObject({ stockQtyE3: 4_000, valueUsd: 3_000, avgCostE4: 75_000, last: { costE4: 100_000 }, previous: { costE4: 50_000 } });

    clock.advance(DAY);
    sell(ctx, iron, 1_000, 1_750);
    // Weighted average is unchanged (T6): the sale is booked at $7.50.
    expect(itemCostDetail(ctx, iron).sales[0]).toMatchObject({ costUsd: 750, marginBps: 5_714 });
    expect(costSummaries(ctx, [iron])[0]).toMatchObject({ avgCostE4: 75_000, last: { costE4: 100_000 } });

    const report = runReport(ctx, { id: 'cost_changes' });
    expect(report.rows).toEqual([
      expect.objectContaining({ code: 'A003', previous: 50_000, last: 100_000, changeBps: 10_000, average: 75_000, price: 175_000, currency: 'USD', marginBps: 4_286 }),
    ]);
  });

  it('an SYP invoice is costed at its own rate', async () => {
    const { ctx, clock, iron, sup } = await shop();
    const piece = baseUnitOf(ctx, iron);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 10_000, unitCostE4: 5_750_000 }], 'SYP'); // 575.00 at 115 = $5.00
    clock.advance(DAY);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 10_000, unitCostE4: 12_500_000 }], 'SYP', 1_250_000); // 1,250.00 at 125 = $10.00
    const [s] = costSummaries(ctx, [iron]);
    expect(s).toMatchObject({ last: { costE4: 100_000 }, previous: { costE4: 50_000 }, changeBps: 10_000, avgCostE4: 75_000 });
    expect(itemCostDetail(ctx, iron).purchases[0]).toMatchObject({ currency: 'SYP', rateE4: 1_250_000, entered: { unitPriceE4: 12_500_000 } });
  });

  it('bonus pieces lower the cost; a carton is costed per piece', async () => {
    const { ctx, clock, sup } = await shop();
    const tea = makeItem(ctx, { code: 'T', nameAr: 'شاي', priceUsdE4: 15_000, cartonFactor: 12, cartonPriceE4: 150_000 });
    const piece = baseUnitOf(ctx, tea);
    buy(ctx, sup, [
      { itemId: tea, unitId: piece, qtyE3: 10_000, unitCostE4: 10_000 },
      { itemId: tea, unitId: piece, qtyE3: 2_000, unitCostE4: 0 },
    ]);
    const bonus = itemCostDetail(ctx, tea).purchases[0]!;
    expect(bonus).toMatchObject({ qtyE3: 12_000, totalUsd: 1_000, costE4: 8_333, entered: null });

    clock.advance(DAY);
    buy(ctx, sup, [{ itemId: tea, unitId: unitByName(ctx, tea, 'كرتونة'), qtyE3: 1_000, unitCostE4: 132_000 }]); // a carton of 12 for $13.20
    const [s] = costSummaries(ctx, [tea]);
    expect(s).toMatchObject({ last: { costE4: 11_000 }, previous: { costE4: 8_333 }, changeBps: 3_201 });
    expect(itemCostDetail(ctx, tea).purchases[0]).toMatchObject({ qtyE3: 12_000, entered: { unitName: 'كرتونة', qtyE3: 1_000, unitPriceE4: 132_000 } });
  });

  it('opening stock is the last cost until the first purchase; items without cost have none', async () => {
    const { ctx, iron } = await shop();
    const other = makeItem(ctx, { code: 'B', nameAr: 'ب', priceUsdE4: 10_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: iron, deltaQtyE3: 5_000, costUsd: 1_500 }] });
    const [a, b] = costSummaries(ctx, [iron, other]);
    expect(a).toMatchObject({ itemId: iron, avgCostE4: 30_000, last: { costE4: 30_000, type: 'opening_stock', partyName: null }, previous: null, changeBps: null });
    expect(b).toMatchObject({ itemId: other, stockQtyE3: 0, avgCostE4: 0, last: null, previous: null });
    expect(itemCostDetail(ctx, iron).purchases[0]).toMatchObject({ type: 'opening_stock', entered: null });
    expect(itemCostDetail(ctx, other)).toMatchObject({ purchases: [], sales: [], salesTotals: { lines: 0, marginBps: null } });
  });

  it('cashiers cannot see costs', async () => {
    const { ctx, iron } = await shop();
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(() => costSummaries(ctx, [iron])).toThrow();
    expect(() => itemCostDetail(ctx, iron)).toThrow();
  });
});
