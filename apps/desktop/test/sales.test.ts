import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { accountBalanceUsd, baseUnitOf, makeCustomer, makeItem, stockQty, unbalancedEntries, unitByName } from './fixtures';
import { closeShift, openShift, shiftReport } from '../src/main/services/shifts';
import { findInvoice, listParked, parkCart, postReturnDocument, postSaleDocument, previewPayment, priceCart, resumeParked } from '../src/main/services/sales';
import { setRate } from '../src/main/services/rates';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import { customerDebtUsd } from '../src/main/services/parties';
import { lookupBarcode, saveItem, searchItems } from '../src/main/services/catalog';
import { logout, login, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

describe('a full day at the till', () => {
  it('open shift, sell in both currencies, credit, park/resume, return, close with variance', async () => {
    const { ctx, clock } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000, barcode: '6211000000017', cartonFactor: 12, cartonPriceE4: 270_000 });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 100_300, barcode: '6211000000024' });
    // Stock in: 50 soap at $1.50, 20 tea at $7.00 (opening stock).
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 50_000, costUsd: 7_500 }, { itemId: tea, deltaQtyE3: 20_000, costUsd: 14_000 }] });

    // Search and scan
    expect(searchItems(ctx, { query: 'صابون' }).map((h) => h.id)).toEqual([soap]);
    expect(searchItems(ctx, { query: 'احمد' }).map((h) => h.id)).toEqual([tea]); // alef normalised
    expect(lookupBarcode(ctx, '6211000000017')).toEqual([{ itemId: soap, unitId: baseUnitOf(ctx, soap), factorE3: 1000 }]);

    expect(() => postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] }, { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD' })).toThrow(/no_open_shift/);
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });

    // 1) USD invoice paid in SYP: 2 soap ($5.00) + 1 tea ($10.03) = $15.03 -> 1,728.45 SYP -> 1,730.00 with the 10-pound step.
    const cart1 = { currency: 'USD' as const, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2000 }, { itemId: tea, unitId: baseUnitOf(ctx, tea), qtyE3: 1000 }] };
    const priced = priceCart(ctx, cart1);
    expect(priced.totals.total).toEqual({ currency: 'USD', minor: 1_503 });
    expect(priced.otherTotal).toEqual({ currency: 'SYP', minor: 173_000 });
    const pv = previewPayment(ctx, cart1, { tenders: [{ currency: 'SYP', minor: 200_000 }], changeCurrency: 'SYP' });
    expect(pv.settlement.change?.money).toEqual({ currency: 'SYP', minor: 27_000 }); // 271.55 -> 270.00
    const s1 = postSaleDocument(ctx, cart1, { tenders: [{ currency: 'SYP', minor: 200_000 }], changeCurrency: 'SYP' });
    expect(s1.number).toBe('T1-2026-000001');

    // 2) SYP invoice paid with $5 + SYP (example E2-like) and a carton.
    const cart2 = { currency: 'SYP' as const, lines: [{ itemId: soap, unitId: unitByName(ctx, soap, 'كرتونة'), qtyE3: 1000 }] };
    const p2 = priceCart(ctx, cart2);
    expect(p2.lines[0]!.unitPriceE4).toBe(31_050_000); // $27.00 x 115 = 3,105.00
    expect(p2.totals.total).toEqual({ currency: 'SYP', minor: 311_000 }); // 3,105.00 cash-rounded half-up to 3,110.00
    postSaleDocument(ctx, cart2, { tenders: [{ currency: 'USD', minor: 500 }, { currency: 'SYP', minor: 260_000 }], changeCurrency: 'SYP' });

    // 3) Credit sale to a customer, debt in USD.
    const cust = makeCustomer(ctx, 'C1', 5_000);
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: tea, unitId: baseUnitOf(ctx, tea), qtyE3: 2000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    expect(customerDebtUsd(ctx, cust)).toBe(2_006);
    // Over the credit limit needs approval.
    expect(() => postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: tea, unitId: baseUnitOf(ctx, tea), qtyE3: 3000 }] }, { tenders: [], changeCurrency: 'USD', credit: true })).not.toThrow(); // owner has the permission

    // 4) Park, rate change, resume -> re-priced, cashier told.
    const draftId = parkCart(ctx, { currency: 'SYP', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1000 }] });
    expect(listParked(ctx)).toHaveLength(1);
    clock.advance(60_000);
    setRate(ctx, { rateE4: 1_250_000 });
    const resumed = resumeParked(ctx, draftId);
    expect(resumed.rateChanged).toBe(true);
    expect(priceCart(ctx, resumed.cart).lines[0]!.unitPriceE4).toBe(3_130_000); // $2.50 x 125 = 312.50 -> 313.00
    postSaleDocument(ctx, resumed.cart, { tenders: [{ currency: 'SYP', minor: 31_000 }], changeCurrency: 'SYP' });
    expect(listParked(ctx)).toHaveLength(0);

    // 5) Return one soap from invoice 1, refund in SYP at today's rate.
    const inv = findInvoice(ctx, 'T1-2026-000001');
    const soapLine = inv.lines.find((l) => l.itemId === soap)!;
    const ret = postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: soapLine.id, qtyE3: 1000 }], refund: { tenders: [{ currency: 'SYP', minor: 31_000 }], changeCurrency: 'SYP', toAccount: false } });
    expect(ret.totals.total).toEqual({ currency: 'USD', minor: 250 });
    expect(() => postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: soapLine.id, qtyE3: 2000 }], refund: { tenders: [], changeCurrency: 'SYP', toAccount: false } })).toThrow(/return_exceeds_sold/);

    // Stock: soap 50 - 2 - 12 - 1 + 1 = 36; tea 20 - 1 - 2 - 3 = 14
    expect(stockQty(ctx, soap)).toBe(36_000);
    expect(stockQty(ctx, tea)).toBe(14_000);

    // X report, then close with a 1,000 SYP shortage.
    const x = shiftReport(ctx);
    const expectedSyp = x.cash.SYP.expected;
    const expectedUsd = x.cash.USD.expected;
    expect(expectedUsd).toBe(500);
    const z = closeShift(ctx, { counts: { USD: expectedUsd, SYP: expectedSyp - 100_000 } });
    expect(z.cash.SYP.variance).toBe(-100_000);
    expect(accountBalanceUsd(ctx, 'cash_over_short')).toBeGreaterThan(0);

    // Books balance, inventory matches stock value.
    expect(unbalancedEntries(ctx)).toBe(0);
    const stockValue = (ctx.sqlite.prepare('SELECT SUM(cost_usd) v FROM stock_movements').get() as { v: number }).v;
    expect(accountBalanceUsd(ctx, 'inventory')).toBe(stockValue);
  });

  it('a cashier cannot exceed their discount limit without approval', async () => {
    const { ctx } = await newShop();
    const item = makeItem(ctx, { code: 'X', nameAr: 'منتج', priceUsdE4: 100_000 });
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    const cart = { currency: 'USD' as const, lines: [{ itemId: item, unitId: baseUnitOf(ctx, item), qtyE3: 1000, discount: { kind: 'percent' as const, bps: 2000 } }] };
    expect(() => postSaleDocument(ctx, cart, { tenders: [{ currency: 'USD', minor: 800 }], changeCurrency: 'USD' })).toThrow(/permission/);
    const small = { ...cart, lines: [{ ...cart.lines[0]!, discount: { kind: 'percent' as const, bps: 500 } }] };
    expect(() => postSaleDocument(ctx, small, { tenders: [{ currency: 'USD', minor: 950 }], changeCurrency: 'USD' })).not.toThrow();
    expect(() => postSaleDocument(ctx, { ...small, lines: [{ ...small.lines[0]!, priceOverrideE4: 1 }] }, { tenders: [{ currency: 'USD', minor: 950 }], changeCurrency: 'USD' })).toThrow(/permission/);
  });
});

describe('returns against an invoice sold partly on credit', () => {
  it('hand back at most the cash the customer paid; the rest comes off their account', async () => {
    const { ctx } = await newShop();
    const mixer = makeItem(ctx, { code: 'A002', nameAr: 'خلاط كهربائي', priceUsdE4: 270_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: mixer, deltaQtyE3: 10_000, costUsd: 15_000 }] });
    openShift(ctx, { counts: { USD: 10_000, SYP: 1_000_000 } });
    const cust = makeCustomer(ctx, 'C1', 100_000);
    const unit = baseUnitOf(ctx, mixer);

    // 2 x $27.00 = $54.00: $20.00 paid, $34.00 on credit.
    const sale = postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: mixer, unitId: unit, qtyE3: 2000 }] }, { tenders: [{ currency: 'USD', minor: 2_000 }], changeCurrency: 'USD', credit: true });
    expect(customerDebtUsd(ctx, cust)).toBe(3_400);
    const inv = findInvoice(ctx, sale.number);
    expect(inv.payment).toEqual({ paid: 2_000, refunded: 0, debtUsd: 3_400, cashLimit: 2_000 });
    const line = inv.lines[0]!;
    const ret = (qtyE3: number, tenders: { currency: 'USD' | 'SYP'; minor: number }[]) =>
      postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: line.id, qtyE3 }], refund: { tenders, changeCurrency: 'USD', toAccount: false } });

    // Cannot hand back the full $54.00, nor $20.00 + 1 pound.
    expect(() => ret(2000, [{ currency: 'USD', minor: 5_400 }])).toThrow(/refund_exceeds_paid/);
    expect(() => ret(1000, [{ currency: 'USD', minor: 2_000 }, { currency: 'SYP', minor: 100 }])).toThrow(/refund_exceeds_paid/);

    // Return one: $20.00 handed back (as 2,300 SYP at 115), the other $7.00 off the account.
    const r1 = ret(1000, [{ currency: 'SYP', minor: 230_000 }]);
    expect(r1.totals.total).toEqual({ currency: 'USD', minor: 2_700 });
    expect(r1.settlement.debt?.usd.minor).toBe(700);
    expect(customerDebtUsd(ctx, cust)).toBe(2_700);
    expect(findInvoice(ctx, sale.number).payment).toEqual({ paid: 2_000, refunded: 2_000, debtUsd: 3_400, cashLimit: 0 });

    // Nothing paid is left: the second one comes off the account in full, with no cash.
    expect(() => ret(1000, [{ currency: 'USD', minor: 100 }])).toThrow(/refund_exceeds_paid/);
    const r2 = ret(1000, []);
    expect(r2.settlement.debt?.usd.minor).toBe(2_700);
    expect(customerDebtUsd(ctx, cust)).toBe(0);
    expect(unbalancedEntries(ctx)).toBe(0);
  });

  it('an invoice paid in full has no cap, and one paid in SYP is capped at what that was worth', async () => {
    const { ctx } = await newShop();
    const mixer = makeItem(ctx, { code: 'A002', nameAr: 'خلاط كهربائي', priceUsdE4: 270_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: mixer, deltaQtyE3: 10_000, costUsd: 15_000 }] });
    openShift(ctx, { counts: { USD: 10_000, SYP: 1_000_000 } });
    const cust = makeCustomer(ctx, 'C1', 100_000);
    const unit = baseUnitOf(ctx, mixer);

    const cashSale = postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: mixer, unitId: unit, qtyE3: 1000 }] }, { tenders: [{ currency: 'USD', minor: 2_700 }], changeCurrency: 'USD' });
    expect(findInvoice(ctx, cashSale.number).payment.cashLimit).toBeNull();

    // $27.00 with 1,150.00 SYP (= $10.00 at 115) paid and $17.00 on credit.
    const sale = postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: mixer, unitId: unit, qtyE3: 1000 }] }, { tenders: [{ currency: 'SYP', minor: 115_000 }], changeCurrency: 'SYP', credit: true });
    const inv = findInvoice(ctx, sale.number);
    expect(inv.payment).toEqual({ paid: 1_000, refunded: 0, debtUsd: 1_700, cashLimit: 1_000 });
    const ret = (tenders: { currency: 'USD' | 'SYP'; minor: number }[]) =>
      postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: inv.lines[0]!.id, qtyE3: 1000 }], refund: { tenders, changeCurrency: 'SYP', toAccount: false } });
    expect(() => ret([{ currency: 'SYP', minor: 116_000 }])).toThrow(/refund_exceeds_paid/);
    const r = ret([{ currency: 'SYP', minor: 115_000 }]);
    expect(r.settlement.debt?.usd.minor).toBe(1_700);
    expect(customerDebtUsd(ctx, cust)).toBe(0);
    expect(unbalancedEntries(ctx)).toBe(0);
  });
});

describe('an item with no price in the cart', () => {
  it('prices the other lines, flags the unpriced one, and refuses to post until it has a price', async () => {
    const { ctx } = await newShop();
    const iron = makeItem(ctx, { code: 'A001', nameAr: 'مكواة بخار', priceUsdE4: 175_000 });
    const microwave = saveItem(ctx, { code: 'A00063', nameAr: 'مكروويف', units: [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [] }], prices: [] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const cart = { currency: 'USD' as const, lines: [{ itemId: iron, unitId: baseUnitOf(ctx, iron), qtyE3: 2000 }, { itemId: microwave, unitId: baseUnitOf(ctx, microwave), qtyE3: 1000 }] };

    // The till still sees every line (names, stock) and the total of what it can price.
    const priced = priceCart(ctx, cart);
    expect(priced.lines.map((l) => [l.code, l.nameAr, l.noPrice])).toEqual([['A001', 'مكواة بخار', false], ['A00063', 'مكروويف', true]]);
    expect(priced.lines[1]!.unitPriceE4).toBe(0);
    expect(priced.totals.total).toEqual({ currency: 'USD', minor: 3_500 });

    // Never sold at zero by accident.
    expect(() => postSaleDocument(ctx, cart, { tenders: [{ currency: 'USD', minor: 3_500 }], changeCurrency: 'USD' })).toThrow(/no_price/);
    expect(() => previewPayment(ctx, cart, { tenders: [{ currency: 'USD', minor: 3_500 }], changeCurrency: 'USD' })).toThrow(/no_price/);

    // A price typed at the till (price override) makes it sellable.
    const withPrice = { ...cart, lines: [cart.lines[0]!, { ...cart.lines[1]!, priceOverrideE4: 900_000 }] };
    expect(priceCart(ctx, withPrice).lines[1]!.noPrice).toBe(false);
    expect(postSaleDocument(ctx, withPrice, { tenders: [{ currency: 'USD', minor: 12_500 }], changeCurrency: 'USD' }).priced.totals.total).toEqual({ currency: 'USD', minor: 12_500 });
  });
});
