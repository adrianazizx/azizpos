import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { RETAIL, baseUnitOf, makeCustomer, makeItem } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { findInvoice, postReturnDocument, postSaleDocument } from '../src/main/services/sales';
import { saveItem } from '../src/main/services/catalog';
import { runReport } from '../src/main/services/reports';
import { dashboard, dayKey } from '../src/main/services/dashboard';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';

const DAY = 86_400_000;

describe('Home screen (dashboard.today)', () => {
  it('matches the reports: today net of returns, 14 days, profit, stock and debts', async () => {
    const { ctx, clock } = await newShop();
    const soap = makeItem(ctx, { code: 'S', nameAr: 'صابون', priceUsdE4: 25_000 });
    const oil = makeItem(ctx, { code: 'O', nameAr: 'زيت', priceUsdE4: 60_000 });
    saveItem(ctx, { code: 'R', nameAr: 'رز', minQtyE3: 5_000, units: [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [] }], prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 10_000 }] });
    const cust = makeCustomer(ctx, 'C1');
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });

    // Yesterday: 2 soap for $5.00 cash.
    postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2_000 }] }, { tenders: [{ currency: 'USD', minor: 500 }], changeCurrency: 'USD' });
    clock.advance(DAY);
    // Today: one oil cash, one oil on credit, then the cash one comes back.
    const cash = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 1_000 }] }, { tenders: [{ currency: 'USD', minor: 600 }], changeCurrency: 'USD' });
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: oil, unitId: baseUnitOf(ctx, oil), qtyE3: 1_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    const inv = findInvoice(ctx, cash.number);
    postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: inv.lines[0]!.id, qtyE3: 1_000 }], refund: { tenders: [{ currency: 'USD', minor: 600 }], changeCurrency: 'USD', toAccount: false } });

    const d = dashboard(ctx);
    expect(d.day).toBe(dayKey(clock.now()));
    expect(d.today).toMatchObject({ salesUsd: 600, invoices: 2, returns: 1, averageUsd: 300, creditUsd: 600 });
    // Same numbers as the reports the owner can open from here.
    const byDay = runReport(ctx, { id: 'sales_by_day' }).rows;
    expect(d.days).toHaveLength(14);
    expect(d.days.at(-1)).toEqual({ day: d.day, salesUsd: Number(byDay.find((r) => r.label === d.day)!.sales) });
    expect(d.days.at(-2)!.salesUsd).toBe(500);
    expect(d.days.slice(0, 12).every((x) => x.salesUsd === 0)).toBe(true);
    const profit = runReport(ctx, { id: 'profit_by_item', from: clock.now() - DAY / 4, to: clock.now() }).totals!;
    expect(d.today.profitUsd).toBe(profit.profit);

    // Nothing was bought: soap and oil are below zero, rice is below its minimum of 5.
    expect(d.attention).toMatchObject({ negativeStock: 2, lowStock: 1, expiringSoon: 0, expired: 0, customersOwing: 1, lastBackupAt: null });
    expect(d.attention.receivables).toEqual({ USD: 600, SYP: 0 });
    expect(d.attention.overdue).toEqual({ USD: 0, SYP: 0 });
    expect(d.lowStockItems.map((r) => r.code)).toEqual(['R']);
    expect(d.cashBoxes.length).toBeGreaterThan(0);
    expect(d.cashBoxes.find((b) => b.currency === 'USD' && b.amount === 500)).toBeTruthy();
  });

  it('needs reports.view; cash boxes only for users who handle money', async () => {
    const { ctx } = await newShop();
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    await saveUser(ctx, { username: 'stock1', displayName: 'S', roleId: roleIdForKey('stock_keeper'), password: 'stock123' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(() => dashboard(ctx)).toThrow(/permission/);
    logout(ctx);
    await login(ctx, { username: 'stock1', secret: 'stock123', kind: 'password' });
    const d = dashboard(ctx);
    expect(d.cashBoxes).toEqual([]);
    expect(d.today.profitUsd).toBe(0);
  });
});
