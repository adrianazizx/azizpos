import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { baseUnitOf, makeItem, makeSupplier, stockQty, unbalancedEntries } from './fixtures';
import { postAdjustmentDocument, postPurchaseDocument, postStocktake, postTransferDocument, saveWarehouse } from '../src/main/services/inventory';
import { findInvoice, parkCart, postReturnDocument, postSaleDocument, priceCart, resumeParked } from '../src/main/services/sales';
import { openShift } from '../src/main/services/shifts';
import { runReport } from '../src/main/services/reports';
import { batchesInStock, normalizeSerial, resolveTracking, serialHistory, serialsInStock, trackingDetails } from '../src/main/services/tracking';
import { WAREHOUSE_MAIN_ID } from '../src/main/services/setup';
import { logout, login, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';
import type { AppContext } from '../src/main/services/context';
import { PRINT_LABELS } from '../src/main/printing/labels';
import { setShopSetting } from '../src/main/services/settings';
import { receiptHtml, shiftReportHtml } from '../src/main/printing/templates';

const day = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d);
const track = (ctx: AppContext, itemId: string, patch: { trackBatches?: boolean; trackSerials?: boolean }) => ctx.repo.update('items', itemId, patch);
const cashPay = (usd: number) => ({ tenders: [{ currency: 'USD' as const, minor: usd }], changeCurrency: 'USD' as const });
const lineOf = (ctx: AppContext, documentId: string) =>
  ctx.sqlite.prepare('SELECT batch_no AS batchNo, expiry_date AS expiryDate, serial_no AS serialNo FROM document_lines WHERE document_id = ? ORDER BY line_no').all(documentId) as { batchNo: string | null; expiryDate: number | null; serialNo: string | null }[];

describe('batches and expiry dates', () => {
  it('needs a batch on the way in, sells the first to expire, and reports batches with days left', async () => {
    const { ctx } = await newShop();
    const milk = makeItem(ctx, { code: 'M1', nameAr: 'حليب', priceUsdE4: 20_000 });
    track(ctx, milk, { trackBatches: true });
    const sup = makeSupplier(ctx, 'S1');
    const unit = baseUnitOf(ctx, milk);
    const buy = (lines: object[]) => postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', lines, payment: { tenders: [], changeCurrency: 'USD', credit: true } });

    expect(() => buy([{ itemId: milk, unitId: unit, qtyE3: 5000, unitCostE4: 10_000 }])).toThrow(/batch_required/);
    const p = buy([
      { itemId: milk, unitId: unit, qtyE3: 5000, unitCostE4: 10_000, batchNo: 'LATE', expiryDate: day(2027, 6, 1) },
      { itemId: milk, unitId: unit, qtyE3: 3000, unitCostE4: 10_000, batchNo: 'SOON', expiryDate: day(2026, 12, 20) },
    ]);
    expect(lineOf(ctx, p.id)).toEqual([
      { batchNo: 'LATE', expiryDate: day(2027, 6, 1), serialNo: null },
      { batchNo: 'SOON', expiryDate: day(2026, 12, 20), serialNo: null },
    ]);
    expect(batchesInStock(ctx, milk, WAREHOUSE_MAIN_ID).map((b) => [b.batchNo, b.qtyE3])).toEqual([['SOON', 3000], ['LATE', 5000]]);

    // The price screen shows the batch the line will come from.
    const cart = { currency: 'USD' as const, lines: [{ itemId: milk, unitId: unit, qtyE3: 2000 }] };
    const priced = priceCart(ctx, cart).lines[0]!;
    expect([priced.batchNo, priced.expiryDate, priced.batches.length]).toEqual(['SOON', day(2026, 12, 20), 2]);

    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const s1 = postSaleDocument(ctx, cart, cashPay(400));
    expect(lineOf(ctx, s1.id)).toEqual([{ batchNo: 'SOON', expiryDate: day(2026, 12, 20), serialNo: null }]);
    const s2 = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: milk, unitId: unit, qtyE3: 1000, batchNo: 'LATE' }] }, cashPay(200));
    expect(lineOf(ctx, s2.id)[0]!.batchNo).toBe('LATE');
    expect(batchesInStock(ctx, milk, WAREHOUSE_MAIN_ID).map((b) => [b.batchNo, b.qtyE3])).toEqual([['SOON', 1000], ['LATE', 4000]]);

    // A return goes back into the batch it was sold from.
    const inv = findInvoice(ctx, s1.id);
    const r = postReturnDocument(ctx, { originalId: s1.id, lines: [{ originalLineId: inv.lines[0]!.id, qtyE3: 1000 }], refund: { tenders: [{ currency: 'USD', minor: 200 }], changeCurrency: 'USD' } });
    expect(lineOf(ctx, r.id)[0]!.batchNo).toBe('SOON');

    // Report: soonest first, days left from today (the test clock is 2026-11-30).
    const rep = runReport(ctx, { id: 'batch_stock' });
    expect(rep.rows.map((x) => [x.batchNo, x.expiry, x.daysLeft, x.qty])).toEqual([
      ['SOON', '2026-12-20', 20, 2000],
      ['LATE', '2027-06-01', 183, 4000],
    ]);

    // Stocktake counts by item and records no batch: the difference stays untracked.
    expect(postStocktake(ctx, { counts: [{ itemId: milk, countedQtyE3: 7000 }] })).not.toBeNull();
    expect(stockQty(ctx, milk)).toBe(7000);
    expect(unbalancedEntries(ctx)).toBe(0);
  });

  it('a transfer moves a batch to the other warehouse and keeps its expiry', async () => {
    const { ctx } = await newShop();
    const milk = makeItem(ctx, { code: 'M1', nameAr: 'حليب', priceUsdE4: 20_000 });
    track(ctx, milk, { trackBatches: true });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: milk, deltaQtyE3: 10_000, costUsd: 1_000, batchNo: 'B1', expiryDate: day(2027, 1, 15) }] });
    const w2 = saveWarehouse(ctx, { code: 'W2', nameAr: 'مستودع ٢', nameEn: 'Store 2' });
    const t = postTransferDocument(ctx, { fromWarehouseId: WAREHOUSE_MAIN_ID, toWarehouseId: w2, lines: [{ itemId: milk, unitId: baseUnitOf(ctx, milk), qtyE3: 4000 }] });
    expect(lineOf(ctx, t.id)).toEqual([{ batchNo: 'B1', expiryDate: day(2027, 1, 15), serialNo: null }]);
    expect(batchesInStock(ctx, milk, WAREHOUSE_MAIN_ID)).toEqual([{ batchNo: 'B1', expiryDate: day(2027, 1, 15), qtyE3: 6000 }]);
    expect(batchesInStock(ctx, milk, w2)).toEqual([{ batchNo: 'B1', expiryDate: day(2027, 1, 15), qtyE3: 4000 }]);
    // A known batch keeps its expiry when a later document leaves the date empty.
    const adj = postAdjustmentDocument(ctx, { kind: 'adjustment', lines: [{ itemId: milk, deltaQtyE3: 1000, batchNo: 'B1' }] });
    expect(lineOf(ctx, adj.id)[0]!.expiryDate).toBe(day(2027, 1, 15));
  });
});

describe('serial numbers', () => {
  it('one serial per piece, in and out, returns, and the history of a serial', async () => {
    const { ctx } = await newShop();
    const tv = makeItem(ctx, { code: 'TV', nameAr: 'تلفاز', priceUsdE4: 2_000_000 });
    track(ctx, tv, { trackSerials: true });
    const unit = baseUnitOf(ctx, tv);
    const opening = (serials: string[] | null, qty = 2000) => postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: tv, deltaQtyE3: qty, costUsd: 20_000, serials }] });

    expect(() => opening(['A1'])).toThrow(/serials_count/);
    expect(() => opening(['A1', 'a1'])).toThrow(/serial_duplicate/); // compared without case
    expect(() => opening(['A1', 'A2'], 1500)).toThrow(/serial_whole_qty/);
    opening([' a1 ', 'A٢']); // spaces, lower case and Arabic digits are normalised
    expect(serialsInStock(ctx, tv)).toEqual(['A1', 'A2']);
    expect(() => opening(['A2', 'A3'])).toThrow(/serial_in_stock/);
    opening(['A3', 'A4']);

    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    expect(() => postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: tv, unitId: unit, qtyE3: 2000, serials: ['A1'] }] }, cashPay(400_000))).toThrow(/serials_count/);
    const sale = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: tv, unitId: unit, qtyE3: 2000, serials: ['A1', 'A3'] }] }, cashPay(400_000));
    expect(lineOf(ctx, sale.id)[0]!.serialNo).toBe('A1\nA3');
    expect(serialsInStock(ctx, tv)).toEqual(['A2', 'A4']);

    // Returns name the serials that come back; only ones on the invoice and not yet returned.
    const inv = findInvoice(ctx, sale.id);
    const line = inv.lines[0]!;
    expect(line.serials).toEqual(['A1', 'A3']);
    const refund = { tenders: [{ currency: 'USD' as const, minor: 200_000 }], changeCurrency: 'USD' as const };
    expect(() => postReturnDocument(ctx, { originalId: sale.id, lines: [{ originalLineId: line.id, qtyE3: 1000 }], refund })).toThrow(/serials_count/);
    expect(() => postReturnDocument(ctx, { originalId: sale.id, lines: [{ originalLineId: line.id, qtyE3: 1000, serials: ['A2'] }], refund })).toThrow(/serial_not_on_invoice/);
    postReturnDocument(ctx, { originalId: sale.id, lines: [{ originalLineId: line.id, qtyE3: 1000, serials: ['a3'] }], refund });
    expect(findInvoice(ctx, sale.id).lines[0]!.returnedSerials).toEqual(['A3']);
    expect(() => postReturnDocument(ctx, { originalId: sale.id, lines: [{ originalLineId: line.id, qtyE3: 1000, serials: ['A3'] }], refund })).toThrow(/serial_not_on_invoice/);
    expect(serialsInStock(ctx, tv)).toEqual(['A2', 'A3', 'A4']);

    // History: where A3 has been.
    expect(serialHistory(ctx, 'a3').map((h) => h.type)).toEqual(['opening_stock', 'sales_invoice', 'sales_return']);
    expect(runReport(ctx, { id: 'serial_history', query: 'A3' }).rows).toHaveLength(3);
    expect(runReport(ctx, { id: 'serial_history' }).rows).toEqual([]);

    // A transfer needs the serials to be in the source warehouse.
    const w2 = saveWarehouse(ctx, { code: 'W2', nameAr: 'مستودع ٢', nameEn: 'Store 2' });
    expect(() => postTransferDocument(ctx, { fromWarehouseId: WAREHOUSE_MAIN_ID, toWarehouseId: w2, lines: [{ itemId: tv, unitId: unit, qtyE3: 1000, serials: ['A1'] }] })).toThrow(/serial_not_in_stock/);
    postTransferDocument(ctx, { fromWarehouseId: WAREHOUSE_MAIN_ID, toWarehouseId: w2, lines: [{ itemId: tv, unitId: unit, qtyE3: 1000, serials: ['A4'] }] });
    expect(serialsInStock(ctx, tv, w2)).toEqual(['A4']);
    expect(serialsInStock(ctx, tv, WAREHOUSE_MAIN_ID)).toEqual(['A2', 'A3']);
    expect(unbalancedEntries(ctx)).toBe(0);
  });

  it('selling a serial the till does not have needs the same approval as negative stock', async () => {
    const { ctx } = await newShop();
    const tv = makeItem(ctx, { code: 'TV', nameAr: 'تلفاز', priceUsdE4: 2_000_000 });
    track(ctx, tv, { trackSerials: true });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: tv, deltaQtyE3: 2000, costUsd: 20_000, serials: ['A1', 'A2'] }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    setShopSetting(ctx, 'sales.allowNegativeStock', false);
    expect(resolveTracking(ctx, [{ itemId: tv, baseQtyE3: 1000, direction: 'out', serials: ['ZZ'] }], WAREHOUSE_MAIN_ID, { unknownSerial: 'report' }).unknownSerials).toEqual(['ZZ']);
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    const cart = { currency: 'USD' as const, lines: [{ itemId: tv, unitId: baseUnitOf(ctx, tv), qtyE3: 1000, serials: ['ZZ'] }] };
    expect(() => postSaleDocument(ctx, cart, cashPay(200_000))).toThrow(/permission/);
    expect(postSaleDocument(ctx, { ...cart, lines: [{ ...cart.lines[0]!, serials: ['A2'] }] }, cashPay(200_000)).number).toBeTruthy();
  });

  it('a parked invoice keeps its serials and batch', async () => {
    const { ctx } = await newShop();
    const tv = makeItem(ctx, { code: 'TV', nameAr: 'تلفاز', priceUsdE4: 2_000_000 });
    track(ctx, tv, { trackSerials: true, trackBatches: true });
    const id = parkCart(ctx, { currency: 'USD', lines: [{ itemId: tv, unitId: baseUnitOf(ctx, tv), qtyE3: 1000, serials: ['X9'], batchNo: 'B7' }] });
    expect(resumeParked(ctx, id).cart.lines[0]).toMatchObject({ serials: ['X9'], batchNo: 'B7' });
  });
});

describe('printing', () => {
  it('prints batch, expiry and serial numbers under a receipt line', () => {
    const details = trackingDetails({ batchNo: 'B1', expiryDate: day(2027, 1, 15), serialNo: 'A1\nA2' }, PRINT_LABELS.en);
    expect(details).toEqual(['Batch: B1 · Expiry: 2027-01-15', 'Serial no.: A1, A2']);
    const shop = { nameAr: 'متجر', nameEn: 'Shop', address: '', phone: '', footer: '', logoDataUrl: null };
    const html = receiptHtml(
      {
        shop,
        title: 'Sales invoice',
        number: 'T1-1',
        date: day(2026, 11, 30),
        cashier: 'C',
        customer: null,
        currency: 'USD',
        rateE4: 1_150_000,
        lines: [{ name: 'TV', unit: 'Piece', qtyE3: 2000, unitPriceE4: 2_000_000, net: 40_000, discount: 0, details }],
        gross: 40_000,
        discounts: 0,
        tax: 0,
        total: 40_000,
        otherTotal: { currency: 'SYP', minor: 4_600_000 },
        payments: [],
        change: null,
        debt: null,
        balances: [],
        labels: PRINT_LABELS.en,
      },
      { sypUnit: 'new', digits: 'latn', lang: 'en' },
      { widthMm: 80, fontCss: '' },
    );
    expect(html).toContain('Serial no.: A1, A2');
    expect(html).toContain('Batch: B1 · Expiry: 2027-01-15');
  });

  it('prints an X or Z report on the receipt printer', () => {
    const data = {
      shop: { nameAr: 'متجر', nameEn: 'Shop', address: '', phone: '', footer: '', logoDataUrl: null },
      closed: true,
      device: 'T1 — Till 1',
      openedBy: 'Owner',
      closedBy: 'Owner',
      openedAt: day(2026, 11, 30),
      closedAt: day(2026, 11, 30) + 8 * 3_600_000,
      printedAt: day(2026, 11, 30) + 8 * 3_600_000,
      rateE4: 1_150_000,
      salesUsd: 12_345,
      returnsUsd: 500,
      creditSalesUsd: 1_000,
      discountsUsd: 50,
      documents: [{ label: 'Sales invoice', count: 3, totalUsd: 12_345 }],
      cash: [
        { currency: 'USD' as const, opening: 0, movement: 10_000, expected: 10_000, counted: 9_900, variance: -100 },
        { currency: 'SYP' as const, opening: 0, movement: 0, expected: 0, counted: null, variance: null },
      ],
      labels: PRINT_LABELS.en,
    };
    const z = shiftReportHtml(data, { sypUnit: 'new', digits: 'latn', lang: 'en' }, { widthMm: 80, fontCss: '' });
    expect(z).toContain('Z report (shift close)');
    expect(z).toContain('123.45');
    expect(z).toContain('Signature');
    const x = shiftReportHtml({ ...data, closed: false, closedAt: null, closedBy: null, labels: PRINT_LABELS.ar }, { sypUnit: 'new', digits: 'latn', lang: 'ar' }, { widthMm: 58, fontCss: '' });
    expect(x).toContain(PRINT_LABELS.ar.xReport);
    expect(x).not.toContain(PRINT_LABELS.ar.signature);
  });
});

describe('serial normalisation', () => {
  it('ignores case, spaces and Arabic-Indic digits', () => {
    expect(normalizeSerial(' sn ١٢٣-ab ')).toBe('SN123-AB');
  });
});
