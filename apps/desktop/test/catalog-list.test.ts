import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { RETAIL, baseUnitOf } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { postSaleDocument } from '../src/main/services/sales';
import { listItems, saveCategory, saveItem } from '../src/main/services/catalog';

const piece = [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [] }];
const price = (priceE4: number) => [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD' as const, priceE4 }];

describe('Items screen list (catalog.list)', () => {
  it('filters by category and stock state, sorts, and filters search results too', async () => {
    const { ctx } = await newShop();
    const food = saveCategory(ctx, { nameAr: 'غذائية' });
    const soap = saveCategory(ctx, { nameAr: 'منظفات' });
    const apple = saveItem(ctx, { code: 'A1', nameAr: 'تفاح أحمر', categoryId: food, minQtyE3: 5_000, units: piece, prices: price(10_000) });
    saveItem(ctx, { code: 'B1', nameAr: 'برتقال', categoryId: food, units: piece, prices: price(10_000) });
    const bar = saveItem(ctx, { code: 'C1', nameAr: 'صابون أحمر', categoryId: soap, units: piece, prices: price(10_000) });
    saveItem(ctx, { code: 'D1', nameAr: 'منظف قديم', categoryId: soap, active: false, units: piece, prices: price(10_000) });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    // Nothing was bought: selling the soap takes it below zero.
    postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: bar, unitId: baseUnitOf(ctx, bar), qtyE3: 2_000 }] }, { tenders: [{ currency: 'USD', minor: 200 }], changeCurrency: 'USD' });

    const codes = (input: Parameters<typeof listItems>[1]) => listItems(ctx, input).map((r) => r.code);
    expect(codes({})).toEqual(['A1', 'B1', 'C1', 'D1']);
    expect(codes({ categoryId: food })).toEqual(['A1', 'B1']);
    // Low = at or under its minimum (apple: 0 of 5); items without a minimum are never low.
    expect(codes({ stock: 'low' })).toEqual(['A1']);
    expect(codes({ stock: 'negative' })).toEqual(['C1']);
    expect(codes({ stock: 'inactive' })).toEqual(['D1']);
    expect(codes({ sort: 'stock' })).toEqual(['C1', 'A1', 'B1', 'D1']);
    expect(codes({ sort: 'code', desc: true })).toEqual(['D1', 'C1', 'B1', 'A1']);
    // "أحمر" matches the apple and the soap; the category narrows it to the apple.
    expect(codes({ query: 'أحمر' }).sort()).toEqual(['A1', 'C1']);
    expect(codes({ query: 'أحمر', categoryId: food })).toEqual(['A1']);
    expect(codes({ query: 'أحمر', stock: 'negative' })).toEqual(['C1']);
    expect(codes({ query: 'لا يوجد' })).toEqual([]);
    expect(listItems(ctx, { categoryId: food })[0]).toMatchObject({ id: apple, minQtyE3: 5_000, stockQtyE3: 0 });
    expect(() => listItems(ctx, { stock: 'everything' } as never)).toThrow();
  });
});
