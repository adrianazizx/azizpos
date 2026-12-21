import { describe, expect, it } from 'vitest';
import type { AppContext } from '../src/main/services/context';
import { newShop, type TestClock } from './helpers';
import { baseUnitOf, makeItem, makeSupplier, unitByName } from './fixtures';
import { checkLinePrices, costSummaries, itemCostDetail } from '../src/main/services/costs';
import { postAdjustmentDocument, postPurchaseDocument } from '../src/main/services/inventory';
import { postReturnDocument, postSaleDocument, priceCart } from '../src/main/services/sales';
import { openShift } from '../src/main/services/shifts';
import { runReport } from '../src/main/services/reports';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';
import { setRate } from '../src/main/services/rates';
import { priceCheckLines } from '../src/shared/costs';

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

describe('sale prices against the last and average cost (T62)', () => {
  async function boughtTwice() {
    const { ctx, clock, iron, sup } = await shop();
    const piece = baseUnitOf(ctx, iron);
    buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 50_000 }]);
    clock.advance(DAY);
    const second = buy(ctx, sup, [{ itemId: iron, unitId: piece, qtyE3: 2_000, unitCostE4: 100_000 }]);
    const check = (unitPriceE4: number, discount: { kind: 'percent'; bps: number } | { kind: 'amount'; minor: number } | null = null, currency: 'USD' | 'SYP' = 'USD') =>
      checkLinePrices(ctx, { currency, lines: [{ itemId: iron, unitId: piece, qtyE3: 1_000, unitPriceE4, discount }] })[0]!;
    return { ctx, iron, piece, second, check };
  }

  it('bought at $5 then $10 (last $10, average $7.50): the owner sees both costs and the margin', async () => {
    const { second, check } = await boughtTwice();
    expect(check(175_000)).toEqual({
      netUnitE4: 175_000,
      lineNet: { currency: 'USD', minor: 1_750 },
      below: null,
      costs: {
        last: { unitCostE4: 100_000, profitE4: 75_000, marginBps: 4_286, markupBps: 7_500, date: expect.any(Number), number: second.number, type: 'purchase_invoice', partyName: 'مورد S1' },
        average: { unitCostE4: 75_000, profitE4: 100_000, marginBps: 5_714, markupBps: 13_333, stockQtyE3: 4_000 },
      },
    });
    expect(check(80_000).below).toBe('last');
    expect(check(70_000).below).toBe('both');
    expect(check(100_000).below).toBeNull(); // at cost is not below
  });

  it('counts the line discount, and a pound price at the rate', async () => {
    const { check } = await boughtTwice();
    // $9.50 less 20% = $7.60: under the last cost, over the average.
    expect(check(95_000, { kind: 'percent', bps: 2_000 })).toMatchObject({ netUnitE4: 76_000, lineNet: { minor: 760 }, below: 'last' });
    expect(() => check(95_000, { kind: 'amount', minor: 1_000 })).toThrow(/discount_exceeds_line/);
    // 1,000.00 SYP at 115 = $8.70; 1,200.00 SYP = $10.43.
    expect(check(10_000_000, null, 'SYP').below).toBe('last');
    expect(check(12_000_000, null, 'SYP').below).toBeNull();
  });

  it('a carton is compared with the cost of its pieces', async () => {
    const { ctx, sup } = await shop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000, cartonFactor: 12, cartonPriceE4: 270_000 });
    const carton = unitByName(ctx, soap, 'كرتونة');
    buy(ctx, sup, [{ itemId: soap, unitId: carton, qtyE3: 1_000, unitCostE4: 240_000 }]); // $24 a carton = $2 a piece
    const [r] = checkLinePrices(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: carton, qtyE3: 1_000, unitPriceE4: 230_000 }] });
    expect(r).toMatchObject({ below: 'both', costs: { last: { unitCostE4: 240_000, profitE4: -10_000 }, average: { unitCostE4: 240_000 } } });
  });

  it('an item never bought is never below cost', async () => {
    const { ctx, iron } = await shop();
    const [r] = checkLinePrices(ctx, { currency: 'USD', lines: [{ itemId: iron, unitId: baseUnitOf(ctx, iron), qtyE3: 1_000, unitPriceE4: 1 }] });
    expect(r).toMatchObject({ below: null, costs: { last: null, average: null } });
  });

  it('cashiers learn that a price is below cost, never the cost', async () => {
    const { ctx, check } = await boughtTwice();
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(check(80_000)).toEqual({ netUnitE4: 80_000, lineNet: { currency: 'USD', minor: 800 }, below: 'last', costs: null });
    expect(check(175_000)).toMatchObject({ below: null, costs: null });
  });

  it('the cart keeps the listed price beside a changed one, and the audit names a sale below cost', async () => {
    const { ctx, iron, piece } = await boughtTwice();
    const cart = { currency: 'SYP' as const, lines: [{ itemId: iron, unitId: piece, qtyE3: 1_000, priceOverrideE4: 9_000_000 }] };
    const line = priceCart(ctx, cart).lines[0]!;
    expect(line).toMatchObject({ overridden: true, unitPriceE4: 9_000_000, listedPriceE4: 20_130_000 }); // $17.50 at 115 = 2,012.50 → 2,013 SYP
    postSaleDocument(ctx, cart, { tenders: [{ currency: 'SYP', minor: 90_000 }], changeCurrency: 'SYP' });
    const audit = ctx.sqlite.prepare("SELECT details FROM audit_log WHERE action = 'sale.price_override'").get() as { details: string };
    expect(JSON.parse(audit.details)).toEqual({ lines: [{ itemId: iron, from: 175_000, to: 9_000_000, belowCost: 'last' }] });
  });
});

describe('every cart line is checked against cost, at the listed price too (T80)', () => {
  // The owner's till: a blender listed at $75 was bought at $18, then 5 more at $100. Sold in
  // pounds at 155 beside a fan whose price was typed by hand; the blender gave no warning.
  async function ownersCart() {
    const { ctx, sup } = await shop();
    setRate(ctx, { rateE4: 1_550_000 });
    const blender = makeItem(ctx, { code: 'A002', nameAr: 'خلاط كهربائي', priceUsdE4: 750_000 }); // $75.00
    const fan = makeItem(ctx, { code: 'A006', nameAr: 'مروحة طاولة 16 إنش', priceUsdE4: 220_000 }); // $22.00
    const [bPiece, fPiece] = [baseUnitOf(ctx, blender), baseUnitOf(ctx, fan)];
    buy(ctx, sup, [{ itemId: blender, unitId: bPiece, qtyE3: 8_000, unitCostE4: 180_000 }, { itemId: fan, unitId: fPiece, qtyE3: 9_000, unitCostE4: 140_000 }]);
    sell(ctx, blender, 3_000, 22_500);
    buy(ctx, sup, [{ itemId: blender, unitId: bPiece, qtyE3: 5_000, unitCostE4: 1_000_000 }]); // last $100; 10 left, average $59.00
    const cart = { currency: 'SYP' as const, lines: [{ itemId: fan, unitId: fPiece, qtyE3: 1_000, priceOverrideE4: 30_000_000 }, { itemId: blender, unitId: bPiece, qtyE3: 1_000 }] };
    return { ctx, blender, fan, cart };
  }

  it('a line at its listed price, under the last cost, is flagged; the typed price above cost is not', async () => {
    const { ctx, blender, fan, cart } = await ownersCart();
    const priced = priceCart(ctx, cart);
    expect(priced.lines.map((l) => [l.itemId, l.overridden, l.unitPriceE4])).toEqual([
      [fan, true, 30_000_000], // 3,000.00 SYP = $19.35
      [blender, false, 116_250_000], // $75.00 at 155 = 11,625.00 SYP
    ]);
    const lines = priceCheckLines(priced.lines);
    expect(lines.map((l) => l.itemId)).toEqual([fan, blender]);
    const [fanCheck, blenderCheck] = checkLinePrices(ctx, { currency: priced.currency, lines });
    expect(fanCheck).toMatchObject({ below: null, costs: { last: { unitCostE4: 140_000 }, average: { unitCostE4: 140_000 } } });
    expect(blenderCheck).toMatchObject({
      below: 'last',
      costs: { last: { unitCostE4: 1_000_000, profitE4: -250_000 }, average: { unitCostE4: 590_000, profitE4: 160_000, stockQtyE3: 10_000 } },
    });
  });

  it('a line with no price is left to its own warning, and identical lines are asked once', () => {
    const line = { itemId: 'i', unitId: 'u', qtyE3: 1_000, unitPriceE4: 10_000, discount: null, noPrice: false };
    expect(priceCheckLines([line, { ...line }, { ...line, itemId: 'j', unitPriceE4: 0, noPrice: true }, { ...line, discount: { kind: 'percent', bps: 1_000 } }])).toEqual([
      { itemId: 'i', unitId: 'u', qtyE3: 1_000, unitPriceE4: 10_000, discount: null },
      { itemId: 'i', unitId: 'u', qtyE3: 1_000, unitPriceE4: 10_000, discount: { kind: 'percent', bps: 1_000 } },
    ]);
  });
});
