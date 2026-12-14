/**
 * Item cost through the Arabic UI (DECISIONS T50–T51), with the owner's example: 4 steam irons
 * bought at $5, 2 sold, then 2 bought at $10 (last cost $10, average $7.50), 1 more sold.
 * Checks the item form (cost strip, margin hints, purchase history, sale margins), the item
 * list, the last-cost hint on a purchase line, the review-prices dialog after posting, and
 * the Cost changes report; then the item form in English. Screenshots: test-results/costs/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'costs');

type Invoke = (method: string, args?: unknown) => Promise<{ ok: true; value: unknown } | { ok: false; error: { code: string } }>;

async function inv<T>(method: string, args?: unknown): Promise<T> {
  return page.evaluate(
    async ([m, a]) => {
      const r = await (window as unknown as { azizpos: { invoke: Invoke } }).azizpos.invoke(m as string, a);
      if (!r.ok) throw new Error(`${m as string}: ${JSON.stringify(r.error)}`);
      return r.value;
    },
    [method, args] as const,
  ) as Promise<T>;
}

/** Amounts in Arabic sentences are wrapped in left-to-right isolates (components/costs.tsx `ltr`). */
const iso = (s: string) => `\u2066${s}\u2069`;

async function shot(name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
}

test.beforeAll(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-costs-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test('last cost beside the average, purchase history, sale margins, review prices after a purchase', async () => {
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 900);
  });
  await inv('setup.newShop', { shopNameAr: 'بقالية العزيز', shopNameEn: 'Al-Aziz Grocery', ownerUsername: 'owner', ownerDisplayName: 'أبو سامر', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_150_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const levels = await inv<{ id: string; code: string }[]>('priceLevels.list');
  const level = (code: string) => levels.find((l) => l.code === code)?.id as string;
  const iron = await inv<string>('catalog.save', {
    item: {
      id: null, code: 'A003', nameAr: 'مكواة بخار', nameEn: 'Steam iron', categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null,
      units: [
        { id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: ['6219000000031'] },
        { id: null, nameAr: 'كرتونة', nameEn: 'Carton', factorE3: 6_000, isBase: false, barcodes: [] },
      ],
      prices: [
        { unitIndex: 0, priceLevelId: level('R'), currency: 'USD', priceE4: 175_000 },
        { unitIndex: 0, priceLevelId: level('W'), currency: 'USD', priceE4: 95_000 },
        { unitIndex: 1, priceLevelId: level('W'), currency: 'USD', priceE4: 540_000 },
      ],
    },
    approvalToken: null,
  });
  const piece = (await inv<{ units: { id: string; isBase: boolean }[] }>('catalog.get', { id: iron })).units.find((u) => u.isBase)?.id as string;
  const supplier = await inv<string>('parties.save', { id: null, code: 'V1', nameAr: 'شركة النور للتوزيع', nameEn: null, kind: 'supplier', phone: null, address: null, creditLimitUsd: null });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 0 }, confirmedRateE4: 1_150_000 });
  const buy = (qty: number, costE4: number, no: string) =>
    inv('purchases.post', { input: { kind: 'purchase', partyId: supplier, currency: 'USD', supplierInvoiceNo: no, lines: [{ itemId: iron, unitId: piece, qtyE3: qty * 1000, unitCostE4: costE4 }], payment: { tenders: [], changeCurrency: 'USD', credit: true } }, approvalToken: null });
  const sell = (qty: number) =>
    inv('sales.post', { cart: { currency: 'USD', partyId: null, priceLevelId: null, lines: [{ itemId: iron, unitId: piece, qtyE3: qty * 1000 }], discount: null, draftId: null }, payment: { tenders: [{ currency: 'USD', minor: qty * 1_750 }], changeCurrency: 'USD', credit: false }, approvals: {} });
  await buy(4, 50_000, '1187');
  await sell(2); // booked at $5.00: the higher margin
  await buy(2, 100_000, '1342'); // last $10.00; stock 2 @ $5 + 2 @ $10 = average $7.50
  await sell(1); // booked at the average, $7.50
  await inv('auth.logout');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');

  // Item list: last cost and margin columns.
  await page.getByRole('button', { name: 'المواد', exact: true }).first().click();
  await expect(page.getByRole('columnheader', { name: 'آخر كلفة' })).toBeVisible();
  await shot('01-catalog');

  // Item form: last cost $10 beside the average $7.50, the hint, margins under the prices.
  await page.getByText('مكواة بخار').first().click();
  const dlg = page.getByRole('dialog');
  await expect(dlg.getByText(`آخر كلفة شراء ${iso('10.00 $')}، ومتوسط كلفة المخزون الحالي ${iso('7.50 $')}`, { exact: false })).toBeVisible();
  await expect(dlg.getByText(`ربح ${iso('7.50 $')} · ${iso('42.86%')}`)).toBeVisible(); // $17.50 over the last cost $10
  await expect(dlg.getByText(`أقل من الكلفة بـ ${iso('0.50 $')}`)).toBeVisible(); // wholesale $9.50 is below cost
  await shot('02-item-cost-strip');
  await dlg.getByText(`أقل من الكلفة بـ ${iso('0.50 $')}`).scrollIntoViewIfNeeded();
  await shot('02b-item-price-hints');

  await dlg.getByRole('radio', { name: 'الكلفة والمشتريات' }).click();
  await expect(dlg.getByText('سجل الشراء')).toBeVisible();
  await expect(dlg.getByText('1342', { exact: true })).toBeVisible();
  await shot('03-item-purchases');

  await dlg.getByRole('radio', { name: 'المبيعات والأرباح' }).click();
  await expect(dlg.getByText('71.43%')).toBeVisible(); // the first two, bought at $5
  await expect(dlg.getByText('57.14%')).toBeVisible(); // sold at the $7.50 average
  await shot('04-item-sales-margins');
  await page.keyboard.press('Escape');

  // Purchase: the line shows the last cost and the change; after posting, review prices.
  await page.getByRole('button', { name: 'المشتريات', exact: true }).first().click();
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  await scan.fill('6219000000031');
  await scan.press('Enter');
  await page.getByLabel('كلفة الوحدة ($)').fill('12');
  await expect(page.getByText(`آخر كلفة ${iso('10.00 $')}`)).toBeVisible();
  await page.getByText('اختر المورد').click();
  await page.getByText('شركة النور للتوزيع').first().click();
  await page.waitForTimeout(300);
  await shot('05-purchase-line-hint');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  const review = page.getByRole('dialog', { name: 'تغيرت الكلفة — راجع الأسعار' });
  await expect(review).toBeVisible();
  await expect(review.getByText('31.43%')).toBeVisible(); // $17.50 over the new $12
  await shot('06-review-prices');

  // Edit price from the review: $19.50 -> margin on $12 = 38.46%.
  await review.getByRole('button', { name: 'تعديل السعر' }).click();
  const editor = page.getByRole('dialog', { name: 'مكواة بخار' });
  await editor.getByLabel('مفرق — قطعة').fill('19.5');
  await expect(editor.getByText(`ربح ${iso('7.50 $')} · ${iso('38.46%')}`)).toBeVisible();
  await editor.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(review.getByText('38.46%')).toBeVisible();
  await shot('07-review-after-edit');
  await review.getByRole('button', { name: 'تم' }).click();

  // Report: Cost changes.
  await page.getByRole('button', { name: 'التقارير', exact: true }).first().click();
  await page.getByRole('button', { name: 'تغيرات الكلفة' }).click();
  await page.getByRole('button', { name: 'عرض', exact: true }).first().click();
  await expect(page.getByRole('cell', { name: 'مكواة بخار' })).toBeVisible();
  await shot('08-report-cost-changes');

  // English, left to right.
  await inv('settings.setDevice', { language: 'en' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page.getByText('Steam iron').first().click();
  await expect(page.getByText(`Last purchase cost ${iso('$12.00')}`, { exact: false })).toBeVisible();
  await shot('09-en-item-cost-strip');
  await page.getByRole('dialog').getByRole('radio', { name: 'Sales & margins' }).click();
  await shot('10-en-item-sales-margins');

  expect(errors).toEqual([]);
});
