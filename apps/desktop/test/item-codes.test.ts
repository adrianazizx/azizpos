/**
 * Item codes from the category (DECISIONS T69): categories are numbered 1, 2, 3…, a new item
 * left without a code gets "<category>-0001", "<category>-0002"…; and the barcode check behind
 * the item window's "already belongs to" warning.
 */
import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { RETAIL } from './fixtures';
import { barcodeOwners, deleteItem, getItem, listCategories, previewItemCode, saveCategory, saveItem } from '../src/main/services/catalog';
import type { AppContext } from '../src/main/services/context';

const piece = (barcodes: string[] = []) => [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes }];
const outboxCount = (ctx: AppContext) => (ctx.sqlite.prepare('SELECT COUNT(*) AS n FROM outbox').get() as { n: number }).n;
const codeOf = (ctx: AppContext, id: string) => getItem(ctx, id).item.code;
const catCode = (ctx: AppContext, id: string) => listCategories(ctx).find((c) => c.id === id)?.code ?? null;

describe('item codes from the category', () => {
  it('numbers categories (sub-categories too) and gives new items the next code in theirs', async () => {
    const { ctx } = await newShop();
    const food = saveCategory(ctx, { nameAr: 'غذائية' });
    const soap = saveCategory(ctx, { nameAr: 'منظفات' });
    const juice = saveCategory(ctx, { nameAr: 'عصائر', parentId: food });
    expect([catCode(ctx, food), catCode(ctx, soap), catCode(ctx, juice)]).toEqual(['1', '2', '3']);

    const a = saveItem(ctx, { nameAr: 'رز', categoryId: food, units: piece(), prices: [] });
    const b = saveItem(ctx, { code: '', nameAr: 'سكر', categoryId: food, units: piece(), prices: [] });
    const c = saveItem(ctx, { code: null, nameAr: 'عصير', categoryId: juice, units: piece(), prices: [] });
    expect([codeOf(ctx, a), codeOf(ctx, b), codeOf(ctx, c)]).toEqual(['1-0001', '1-0002', '3-0001']);

    // A code typed by hand is kept, and the next generated one goes past it.
    saveItem(ctx, { code: '1-0005', nameAr: 'شاي', categoryId: food, units: piece(), prices: [] });
    expect(previewItemCode(ctx, food)).toBe('1-0006');
    // Codes of deleted items are not given again.
    const tea = saveItem(ctx, { nameAr: 'قهوة', categoryId: food, units: piece(), prices: [] });
    expect(codeOf(ctx, tea)).toBe('1-0006');
    expect(deleteItem(ctx, tea)).toBe('deleted');
    expect(previewItemCode(ctx, food)).toBe('1-0007');
    // Other codes in the shop that only look alike do not count.
    saveItem(ctx, { code: '1-ABC', nameAr: 'بهار', categoryId: food, units: piece(), prices: [] });
    saveItem(ctx, { code: '10-0042', nameAr: 'ملح', categoryId: soap, units: piece(), prices: [] });
    expect(previewItemCode(ctx, food)).toBe('1-0007');
  });

  it('needs a category to generate a code, and keeps an existing item’s code required', async () => {
    const { ctx } = await newShop();
    expect(() => saveItem(ctx, { nameAr: 'بلا تصنيف', units: piece(), prices: [] })).toThrow(/category_required/);
    const id = saveItem(ctx, { code: 'X1', nameAr: 'مادة', units: piece(), prices: [] });
    expect(() => saveItem(ctx, { id, code: '', nameAr: 'مادة', units: piece(), prices: [] })).toThrow(/code_required/);
    expect(codeOf(ctx, id)).toBe('X1');
  });

  it('numbers an old category on its first generated item (synced), and a preview writes nothing', async () => {
    const { ctx } = await newShop();
    const one = saveCategory(ctx, { nameAr: 'أدوات' });
    // Made the way the importer and older versions make categories: no number.
    const old = ctx.repo.tx(() => ctx.repo.insert('categories', { parentId: null, nameAr: 'قديم', nameEn: null, sort: 0 }).id);
    expect(catCode(ctx, old)).toBeNull();

    const before = outboxCount(ctx);
    expect(previewItemCode(ctx, old)).toBe('2-0001');
    expect(outboxCount(ctx)).toBe(before);
    expect(catCode(ctx, old)).toBeNull();

    const id = saveItem(ctx, { nameAr: 'مطرقة', categoryId: old, units: piece(), prices: [] });
    expect(codeOf(ctx, id)).toBe('2-0001');
    expect(catCode(ctx, old)).toBe('2');
    const updates = ctx.sqlite.prepare("SELECT COUNT(*) AS n FROM outbox WHERE entity = 'categories' AND entity_id = ? AND op = 'update'").get(old) as { n: number };
    expect(updates.n).toBe(1);
    expect(catCode(ctx, one)).toBe('1');
  });

  it('lets a category number be changed (digits only, unique) without renaming items', async () => {
    const { ctx } = await newShop();
    const food = saveCategory(ctx, { nameAr: 'غذائية' });
    const soap = saveCategory(ctx, { nameAr: 'منظفات', code: '٠٧' });
    expect(catCode(ctx, soap)).toBe('7');
    // The next automatic number follows the highest one given.
    expect(catCode(ctx, saveCategory(ctx, { nameAr: 'أدوات' }))).toBe('8');
    const rice = saveItem(ctx, { nameAr: 'رز', categoryId: food, units: piece(), prices: [] });

    expect(() => saveCategory(ctx, { id: food, nameAr: 'غذائية', code: '7' })).toThrow(/category_code_taken/);
    expect(() => saveCategory(ctx, { id: food, nameAr: 'غذائية', code: 'A1' })).toThrow(/category_code_invalid/);
    saveCategory(ctx, { id: food, nameAr: 'غذائية', code: '20' });
    expect(catCode(ctx, food)).toBe('20');
    // Renaming without a code keeps the number.
    saveCategory(ctx, { id: food, nameAr: 'مواد غذائية' });
    expect(catCode(ctx, food)).toBe('20');
    expect(codeOf(ctx, rice)).toBe('1-0001');
    expect(previewItemCode(ctx, food)).toBe('20-0001');
  });
});

describe('barcode already in use', () => {
  it('names the item that has it, inactive ones included, but not the item itself or deleted ones', async () => {
    const { ctx } = await newShop();
    const cat = saveCategory(ctx, { nameAr: 'عام' });
    const cola = saveItem(ctx, { nameAr: 'كولا', categoryId: cat, units: [...piece(['111']), { nameAr: 'كرتونة', factorE3: 24_000, isBase: false, barcodes: ['222'] }], prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 10_000 }] });
    const old = saveItem(ctx, { nameAr: 'قديم', categoryId: cat, active: false, units: piece(['333']), prices: [] });
    const gone = saveItem(ctx, { nameAr: 'محذوف', categoryId: cat, units: piece(['444']), prices: [] });
    deleteItem(ctx, gone);

    const owners = barcodeOwners(ctx, { barcodes: ['222', '333', '444', '555', '222'], exceptItemId: null });
    expect(owners).toHaveLength(2);
    expect(owners.find((o) => o.barcode === '222')).toMatchObject({ itemId: cola, code: '1-0001', nameAr: 'كولا', active: true, unitNameAr: 'كرتونة' });
    expect(owners.find((o) => o.barcode === '333')).toMatchObject({ itemId: old, active: false });
    expect(barcodeOwners(ctx, { barcodes: ['111'], exceptItemId: cola })).toEqual([]);
    expect(barcodeOwners(ctx, { barcodes: [], exceptItemId: null })).toEqual([]);

    // Saving refuses the same way, naming the item; a barcode twice in one item is its own error.
    expect(() => saveItem(ctx, { nameAr: 'جديد', categoryId: cat, units: piece(['333']), prices: [] })).toThrow(expect.objectContaining({ code: 'errors.barcode_taken', params: { barcode: '333', name: 'قديم', code: '1-0002' } }));
    expect(() => saveItem(ctx, { nameAr: 'جديد', categoryId: cat, units: [...piece(['777']), { nameAr: 'علبة', factorE3: 6_000, isBase: false, barcodes: ['777'] }], prices: [] })).toThrow(/barcode_repeated/);
    // A deleted item's barcode is free again.
    const again = saveItem(ctx, { nameAr: 'جديد', categoryId: cat, units: piece(['444']), prices: [] });
    expect(barcodeOwners(ctx, { barcodes: ['444'], exceptItemId: null }).map((o) => o.itemId)).toEqual([again]);
  });
});
