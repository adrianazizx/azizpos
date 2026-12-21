import { describe, expect, it } from 'vitest';
import { newShop } from './helpers';
import { baseUnitOf, makeItem, RETAIL, unitByName, WHOLESALE } from './fixtures';
import { generateBarcode, lookupBarcode, saveCategory, saveItem } from '../src/main/services/catalog';
import { deleteLabelTemplate, labelItemData, labelTemplates, saveLabelTemplate, setDefaultLabelTemplate } from '../src/main/services/labels';
import { labelPreviewUrl, printLabels, printTestLabel } from '../src/main/services/printing';
import { deviceSettingsPatch, getDeviceSettings, setDeviceSettings } from '../src/main/services/settings';
import { login, logout, saveUser } from '../src/main/services/auth';
import { roleIdForKey } from '../src/main/services/setup';
import { DEFAULT_LABEL_TEMPLATE_ID, PRICE_QR_TEMPLATE_ID, type LabelTemplate } from '../src/shared/labels';
import { DEFAULT_API_URL } from '../src/shared/cloud';
import { itemIdFromPriceCheck } from '@azizpos/core';
import { ean13CheckDigit, isEan13 } from '../src/shared/barcode/ean13';
import type { LabelJob, LabelPrinter, PrintJob, PrinterDriver } from '../src/main/printing/drivers';
import type { AppContext } from '../src/main/services/context';

class FakeLabelPrinter implements LabelPrinter {
  readonly kind = 'tspl' as const;
  jobs: LabelJob[] = [];
  async print(job: LabelJob): Promise<void> {
    this.jobs.push(job);
  }
}
class FakeSheetPrinter implements PrinterDriver {
  readonly kind = 'html' as const;
  jobs: PrintJob[] = [];
  async print(job: PrintJob): Promise<void> {
    this.jobs.push(job);
  }
  async openDrawer(): Promise<void> {}
}

const err = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code;
  }
  return null;
};
const errAsync = async (p: Promise<unknown>) => p.then(() => null, (e: { code?: string }) => e.code);

async function asCashier(ctx: AppContext): Promise<void> {
  await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
  logout(ctx);
  await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
}

/** An item with a piece (barcode optional) and a carton of 12 (own barcode optional). */
function itemWithCarton(ctx: AppContext, opts: { code: string; pieceBarcode?: string; cartonBarcode?: string; categoryId?: string }): string {
  return saveItem(ctx, {
    code: opts.code,
    nameAr: `مادة ${opts.code}`,
    nameEn: `Item ${opts.code}`,
    categoryId: opts.categoryId ?? null,
    units: [
      { nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: opts.pieceBarcode ? [opts.pieceBarcode] : [] },
      { nameAr: 'كرتونة', nameEn: 'Carton', factorE3: 12_000, isBase: false, barcodes: opts.cartonBarcode ? [opts.cartonBarcode] : [] },
    ],
    prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 25_000 }],
  });
}

const custom = (id: string, extra: Partial<LabelTemplate> = {}): LabelTemplate => ({
  id,
  name: 'سعر فقط',
  width: 500,
  height: 250,
  elements: [{ id: 'p', field: 'price', x: 10, y: 10, w: 300, h: 100, fontPt: 12, bold: true, align: 'center', prefix: 'السعر: ', priceLevelId: WHOLESALE }],
  ...extra,
});

describe('generating barcodes', () => {
  it('makes an unused in-store EAN-13 that saves with the item and scans back', async () => {
    const { ctx } = await newShop();
    const code = generateBarcode(ctx);
    expect(code).toMatch(/^20\d{11}$/);
    expect(isEan13(code)).toBe(true);
    const id = makeItem(ctx, { code: 'G1', nameAr: 'مولد', priceUsdE4: 10_000, barcode: code });
    expect(lookupBarcode(ctx, code)).toEqual([{ itemId: id, unitId: baseUnitOf(ctx, id), factorE3: 1000 }]);
  });

  it('skips a code already used as a barcode or an item code', async () => {
    const { ctx } = await newShop();
    const first = '200000000001'; // "20" + rand 00000 + rand 00001
    const taken = `${first}${ean13CheckDigit(first)}`;
    makeItem(ctx, { code: 'T', nameAr: 'مأخوذ', priceUsdE4: 10_000, barcode: taken });
    const second = '200000000002';
    makeItem(ctx, { code: `${second}${ean13CheckDigit(second)}`, nameAr: 'رمز', priceUsdE4: 10_000 });
    const draws = [0, 1, 0, 2, 0, 3];
    const code = generateBarcode(ctx, () => draws.shift() as number);
    expect(code).toBe(`200000000003${ean13CheckDigit('200000000003')}`);
  });

  it('needs the right to edit items', async () => {
    const { ctx } = await newShop();
    await asCashier(ctx);
    expect(err(() => generateBarcode(ctx))).toBe('errors.permission');
  });
});

describe('label templates', () => {
  it('starts with the three built-in templates', async () => {
    const { ctx } = await newShop();
    const { templates, defaultId } = labelTemplates(ctx);
    expect(templates.map((t) => t.id)).toEqual([DEFAULT_LABEL_TEMPLATE_ID, 'label-name-price-barcode', PRICE_QR_TEMPLATE_ID]);
    expect(defaultId).toBe(DEFAULT_LABEL_TEMPLATE_ID);
  });

  it('saves, replaces, makes default and deletes; the last one stays', async () => {
    const { ctx } = await newShop();
    saveLabelTemplate(ctx, custom('mine'));
    expect(labelTemplates(ctx).templates).toHaveLength(4);
    saveLabelTemplate(ctx, custom('mine', { name: 'سعر الجملة' }));
    expect(labelTemplates(ctx).templates.find((t) => t.id === 'mine')?.name).toBe('سعر الجملة');
    setDefaultLabelTemplate(ctx, 'mine');
    expect(labelTemplates(ctx).defaultId).toBe('mine');
    deleteLabelTemplate(ctx, 'mine');
    expect(labelTemplates(ctx).defaultId).toBe(DEFAULT_LABEL_TEMPLATE_ID);
    deleteLabelTemplate(ctx, 'label-name-price-barcode');
    // The price QR sticker comes back while no other template has a QR code (T79)…
    deleteLabelTemplate(ctx, PRICE_QR_TEMPLATE_ID);
    expect(labelTemplates(ctx).templates.map((t) => t.id)).toEqual([DEFAULT_LABEL_TEMPLATE_ID, PRICE_QR_TEMPLATE_ID]);
    // …so the last one standing is the QR sticker.
    deleteLabelTemplate(ctx, DEFAULT_LABEL_TEMPLATE_ID);
    expect(labelTemplates(ctx).defaultId).toBe(PRICE_QR_TEMPLATE_ID);
    expect(err(() => deleteLabelTemplate(ctx, PRICE_QR_TEMPLATE_ID))).toBe('errors.label_last_template');
    // The audit keeps names, not the whole design.
    const audit = ctx.sqlite.prepare("SELECT details FROM audit_log WHERE action = 'settings.change' ORDER BY rowid DESC LIMIT 1").get() as { details: string };
    expect(audit.details).not.toContain('elements');
  });

  it('refuses elements outside the sticker, unknown price levels, duplicate ids, bad sizes', async () => {
    const { ctx } = await newShop();
    const base = custom('bad');
    const bad = (t: unknown) => err(() => saveLabelTemplate(ctx, t));
    expect(bad({ ...base, elements: [{ ...base.elements[0]!, x: 300, w: 300 }] })).toBe('errors.label_template_invalid');
    expect(bad({ ...base, elements: [{ ...base.elements[0]!, priceLevelId: 'nope' }] })).toBe('errors.label_template_invalid');
    expect(bad({ ...base, elements: [base.elements[0]!, base.elements[0]!] })).toBe('errors.label_template_invalid');
    expect(bad({ ...base, width: 50 })).toBe('errors.label_template_invalid');
    expect(bad({ ...base, name: ' ' })).toBe('errors.label_template_invalid');
    expect(labelTemplates(ctx).templates).toHaveLength(3);
  });

  it('a stock keeper may design labels, a cashier may not', async () => {
    const { ctx } = await newShop();
    await saveUser(ctx, { username: 'stock1', displayName: 'S', roleId: roleIdForKey('stock_keeper'), password: 'stock123' });
    await saveUser(ctx, { username: 'cash1', displayName: 'C', roleId: roleIdForKey('cashier'), password: 'cashier1' });
    logout(ctx);
    await login(ctx, { username: 'stock1', secret: 'stock123', kind: 'password' });
    expect(saveLabelTemplate(ctx, custom('s')).id).toBe('s');
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: 'cashier1', kind: 'password' });
    expect(err(() => saveLabelTemplate(ctx, custom('c')))).toBe('errors.permission');
  });
});

describe('label data', () => {
  it('uses the unit’s own barcode, the item code for a base unit without one, nothing for a carton without one', async () => {
    const { ctx } = await newShop();
    const cat = saveCategory(ctx, { nameAr: 'منظفات' });
    const a = itemWithCarton(ctx, { code: 'A1', cartonBarcode: '5901234123457', categoryId: cat });
    const piece = labelItemData(ctx, a);
    expect(piece).toMatchObject({ nameAr: 'مادة A1', code: 'A1', barcode: 'A1', unit: 'قطعة', unitFactor: null, category: 'منظفات' });
    expect(piece.prices[RETAIL]).toEqual({ currency: 'USD', priceE4: 25_000 });
    expect(piece.prices[WHOLESALE]).toBeNull();
    const carton = labelItemData(ctx, a, unitByName(ctx, a, 'كرتونة'), 'en');
    expect(carton).toMatchObject({ barcode: '5901234123457', unit: 'Carton', unitFactor: '12', category: 'منظفات' });
    // The carton has no price of its own: 12 x the piece price.
    expect(carton.prices[RETAIL]).toEqual({ currency: 'USD', priceE4: 300_000 });
    const b = itemWithCarton(ctx, { code: 'B1' });
    expect(labelItemData(ctx, b, unitByName(ctx, b, 'كرتونة')).barcode).toBe('');
  });
});

describe('printing labels', () => {
  it('needs a label printer, then sends one page per item with its quantity', async () => {
    const { ctx } = await newShop();
    const a = itemWithCarton(ctx, { code: 'A1', pieceBarcode: '4006381333931' });
    const b = makeItem(ctx, { code: 'B1', nameAr: 'صابون', priceUsdE4: 10_000 });
    const labels = new FakeLabelPrinter();
    const sheet = new FakeSheetPrinter();
    const input = { items: [{ itemId: a, copies: 3 }, { itemId: b, copies: 1 }], target: 'label' };
    expect(await errAsync(printLabels(ctx, labels, sheet, input))).toBe('errors.no_label_printer');

    setDeviceSettings(ctx, { labelPrinterName: 'XP-365B', labelDriver: 'tspl', labelDpi: 300, labelGapMm: 3, labelFlip: true });
    expect(await printLabels(ctx, labels, sheet, input)).toBe(4);
    const job = labels.jobs[0]!;
    expect(job).toMatchObject({ printerName: 'XP-365B', width: 400, height: 300, gapMm: 3, dpi: 300, flip: true });
    expect(job.labels.map((l) => l.copies)).toEqual([3, 1]);
    expect(job.labels[0]!.html()).toContain('مادة A1');
    expect(job.labels[0]!.html()).toContain('4006381333931');
    expect(job.labels[1]!.html()).toContain('صابون');
    expect(job.labels[1]!.html()).toContain('>B1</div>'); // the item code is the barcode
    expect(job.sheetHtml().match(/class="lbl"/g)).toHaveLength(4);
    expect(getDeviceSettings(ctx).lastLabelTemplateId).toBe(DEFAULT_LABEL_TEMPLATE_ID);
    expect(sheet.jobs).toHaveLength(0);
  });

  it('uses the chosen template and its size; A4 goes to the main printer', async () => {
    const { ctx } = await newShop();
    const a = makeItem(ctx, { code: 'A1', nameAr: 'أ', priceUsdE4: 10_000 });
    saveItem(ctx, { id: a, code: 'A1', nameAr: 'أ', units: [{ id: baseUnitOf(ctx, a), nameAr: 'قطعة', factorE3: 1000, isBase: true, barcodes: [] }], prices: [{ unitIndex: 0, priceLevelId: WHOLESALE, currency: 'SYP', priceE4: 1_500_000 }] });
    saveLabelTemplate(ctx, custom('mine'));
    setDeviceSettings(ctx, { labelPrinterName: 'Zebra', printerName: 'Office' });
    const labels = new FakeLabelPrinter();
    const sheet = new FakeSheetPrinter();
    await printLabels(ctx, labels, sheet, { templateId: 'mine', items: [{ itemId: a, copies: 2 }], target: 'label' });
    expect(labels.jobs[0]).toMatchObject({ width: 500, height: 250 });
    expect(labels.jobs[0]!.labels[0]!.html()).toContain('السعر: 150');
    expect(getDeviceSettings(ctx).lastLabelTemplateId).toBe('mine');

    await printLabels(ctx, labels, sheet, { templateId: 'mine', items: [{ itemId: a, copies: 5 }], target: 'a4' });
    expect(sheet.jobs).toHaveLength(1);
    expect(sheet.jobs[0]).toMatchObject({ page: 'A4', printerName: 'Office' });
    expect(sheet.jobs[0]!.html.match(/class="lbl"/g)).toHaveLength(5);
  });

  it('the price QR sticker carries the item’s price-check link on the cloud this till syncs with (T79)', async () => {
    const { ctx } = await newShop();
    const a = itemWithCarton(ctx, { code: 'A1' });
    const link = labelItemData(ctx, a).priceCheckUrl;
    expect(link.startsWith(`${DEFAULT_API_URL}/p/`)).toBe(true);
    expect(itemIdFromPriceCheck(link)).toBe(a);
    // The same link on every unit's label: the page shows the item.
    expect(labelItemData(ctx, a, unitByName(ctx, a, 'كرتونة')).priceCheckUrl).toBe(link);
    setDeviceSettings(ctx, { apiUrl: 'https://shop.example.com/', labelPrinterName: 'P' });
    expect(labelItemData(ctx, a).priceCheckUrl).toBe(link.replace(DEFAULT_API_URL, 'https://shop.example.com'));
    // No barcode needed: a carton without one still gets its QR sticker.
    const labels = new FakeLabelPrinter();
    const carton = unitByName(ctx, a, 'كرتونة');
    expect(await printLabels(ctx, labels, new FakeSheetPrinter(), { templateId: PRICE_QR_TEMPLATE_ID, items: [{ itemId: a, unitId: carton, copies: 2 }], target: 'label' })).toBe(2);
    const html = labels.jobs[0]!.labels[0]!.html();
    expect(html).toContain('class="qr"');
    expect(html).toContain('امسح الرمز لمعرفة السعر');
    expect(html).not.toContain('2.50');
  });

  it('refuses a carton label that would scan as one piece, unless the template has no barcode', async () => {
    const { ctx } = await newShop();
    const a = itemWithCarton(ctx, { code: 'A1' });
    setDeviceSettings(ctx, { labelPrinterName: 'P' });
    const carton = unitByName(ctx, a, 'كرتونة');
    const labels = new FakeLabelPrinter();
    expect(await errAsync(printLabels(ctx, labels, new FakeSheetPrinter(), { items: [{ itemId: a, unitId: carton, copies: 1 }], target: 'label' }))).toBe('errors.label_needs_barcode');
    saveLabelTemplate(ctx, custom('nobarcode'));
    expect(await printLabels(ctx, labels, new FakeSheetPrinter(), { templateId: 'nobarcode', items: [{ itemId: a, unitId: carton, copies: 1 }], target: 'label' })).toBe(1);
  });

  it('a cashier can print labels, a test label and a preview', async () => {
    const { ctx } = await newShop();
    const a = makeItem(ctx, { code: 'A1', nameAr: 'مادة للمعاينة', priceUsdE4: 10_000 });
    setDeviceSettings(ctx, { labelPrinterName: 'P' });
    await asCashier(ctx);
    const labels = new FakeLabelPrinter();
    expect(await printLabels(ctx, labels, new FakeSheetPrinter(), { items: [{ itemId: a, copies: 1 }], target: 'label' })).toBe(1);
    await printTestLabel(ctx, labels);
    expect(labels.jobs[1]!.labels[0]!.html()).toContain('شامبو'); // sample data
    const url = labelPreviewUrl(ctx, { itemId: a });
    expect(url.startsWith('data:text/html;charset=utf-8;base64,')).toBe(true);
    expect(Buffer.from(url.split(',')[1]!, 'base64').toString('utf8')).toContain('مادة للمعاينة');
    // A template being designed can be previewed before it is saved.
    const draft = Buffer.from(labelPreviewUrl(ctx, { template: custom('draft') }).split(',')[1]!, 'base64').toString('utf8');
    expect(draft).toContain('size: 50mm 25mm');
  });

  it('limits the size of a print run', async () => {
    const { ctx } = await newShop();
    const a = makeItem(ctx, { code: 'A1', nameAr: 'أ', priceUsdE4: 10_000 });
    setDeviceSettings(ctx, { labelPrinterName: 'P' });
    const run = (copies: number, n: number) => printLabels(ctx, new FakeLabelPrinter(), new FakeSheetPrinter(), { items: Array.from({ length: n }, () => ({ itemId: a, copies })), target: 'label' });
    await expect(run(1000, 1)).rejects.toThrow();
    await expect(run(999, 3)).rejects.toThrow();
    expect(await run(999, 2)).toBe(1998);
  });
});

describe('label printer settings', () => {
  it('accepts valid values and refuses anything else', () => {
    expect(deviceSettingsPatch.parse({ labelDriver: 'zpl', labelDpi: 300, labelGapMm: 3, labelFlip: true, labelPrinterName: null })).toEqual({ labelDriver: 'zpl', labelDpi: 300, labelGapMm: 3, labelFlip: true, labelPrinterName: null });
    expect(deviceSettingsPatch.safeParse({ labelDpi: 250 }).success).toBe(false);
    expect(deviceSettingsPatch.safeParse({ labelGapMm: 20 }).success).toBe(false);
    expect(deviceSettingsPatch.safeParse({ labelDriver: 'epl' }).success).toBe(false);
    expect(deviceSettingsPatch.safeParse({ somethingElse: 1 }).success).toBe(false);
    expect(deviceSettingsPatch.safeParse({ autoPrint: false, language: 'en' }).success).toBe(true);
  });
});
