/**
 * Changing a line's price on the sale screen (DECISIONS T62), with the owner's example: steam
 * irons bought at $5 then $10 (last cost $10, average $7.50), listed at $17.50. The owner sees
 * the listed price, both costs per piece and the margin, and a warning below either cost; the
 * line keeps a "below cost" mark; switching the invoice to pounds converts the typed price. A
 * cashier gets the warning without any cost. Screenshots: test-results/price-edit/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'price-edit');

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
const iso = (s: string) => `⁦${s}⁩`;

async function shot(name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
}

test.beforeAll(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-price-edit-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test('change a line price: costs, margin and the below-cost warning', async () => {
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
  const retail = levels.find((l) => l.code === 'R')?.id as string;
  const iron = await inv<string>('catalog.save', {
    item: {
      id: null, code: 'A003', nameAr: 'مكواة بخار', nameEn: 'Steam iron', categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null,
      units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: ['6219000000031'] }],
      prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4: 175_000 }],
    },
    approvalToken: null,
  });
  const piece = (await inv<{ units: { id: string; isBase: boolean }[] }>('catalog.get', { id: iron })).units.find((u) => u.isBase)?.id as string;
  const supplier = await inv<string>('parties.save', { id: null, code: 'V1', nameAr: 'شركة النور للتوزيع', nameEn: null, kind: 'supplier', phone: null, address: null, creditLimitUsd: null });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 0 }, confirmedRateE4: 1_150_000 });
  const buy = (qty: number, costE4: number, no: string) =>
    inv('purchases.post', { input: { kind: 'purchase', partyId: supplier, currency: 'USD', supplierInvoiceNo: no, lines: [{ itemId: iron, unitId: piece, qtyE3: qty * 1000, unitCostE4: costE4 }], payment: { tenders: [], changeCurrency: 'USD', credit: true } }, approvalToken: null });
  await buy(2, 50_000, '1187');
  await buy(2, 100_000, '1342'); // last $10.00, average $7.50
  const roles = await inv<{ id: string; key: string }[]>('roles.list');
  await inv('users.save', { id: null, username: 'cash1', displayName: 'سامي', roleId: roles.find((r) => r.key === 'cashier')?.id, active: true, password: 'cashier1', pin: '5678' });
  await page.reload();

  // Owner: scan the iron, F11 opens the price window.
  await page.getByRole('button', { name: 'البيع', exact: true }).first().click();
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  await scan.fill('6219000000031');
  await scan.press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('17.50');
  await page.keyboard.press('F11');
  const dlg = page.getByRole('dialog', { name: 'تعديل السعر' });
  await expect(dlg.getByText('السعر المسجل')).toBeVisible();
  await expect(dlg.getByText('شركة النور للتوزيع')).toBeVisible();
  await expect(dlg.getByText(`ربح ${iso('7.50 $')} · ${iso('42.86%')}`)).toBeVisible(); // over the last cost $10
  await expect(dlg.getByText(`ربح ${iso('10.00 $')} · ${iso('57.14%')}`)).toBeVisible(); // over the average $7.50
  await expect(dlg.getByText('هذا السعر أقل من الكلفة.')).toHaveCount(0);
  await shot('01-owner-listed-price');

  // $8: below the last cost, not the average. Warn only: Apply still works.
  await dlg.getByLabel('السعر الجديد لكل قطعة').fill('8');
  await expect(dlg.getByText('هذا السعر أقل من الكلفة.')).toBeVisible();
  await expect(dlg.getByText(`أقل من آخر كلفة بـ ${iso('2.00 $')}`)).toBeVisible();
  await expect(dlg.getByText(/أقل من متوسط الكلفة/)).toHaveCount(0);
  await shot('02-owner-below-last');

  // $7: below both.
  await dlg.getByLabel('السعر الجديد لكل قطعة').fill('7');
  await expect(dlg.getByText(`أقل من متوسط الكلفة بـ ${iso('0.50 $')}`)).toBeVisible();
  await expect(dlg.getByText(`أقل من آخر كلفة بـ ${iso('3.00 $')}`)).toBeVisible();
  await shot('03-owner-below-both');
  await dlg.getByLabel('السعر الجديد لكل قطعة').fill('8');
  await expect(dlg.getByText(`أقل من آخر كلفة بـ ${iso('2.00 $')}`)).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(dlg).toHaveCount(0);
  await expect(page.getByTestId('sale-total')).toContainText('8.00');
  await expect(page.getByText('تحت الكلفة', { exact: true })).toBeVisible();
  await shot('04-owner-line-below-cost');

  // Pounds: the typed $8.00 becomes 920 SYP at 115, not 8 pounds.
  await page.keyboard.press('F10');
  await expect(page.getByTestId('sale-total')).toContainText('920');
  await expect(page.getByText('تحت الكلفة', { exact: true })).toBeVisible();
  await shot('05-owner-in-pounds');

  // Back to the listed price.
  await page.keyboard.press('F11');
  await dlg.getByRole('button', { name: 'العودة للسعر المسجل' }).click();
  await expect(page.getByText('تحت الكلفة', { exact: true })).toHaveCount(0);
  await page.keyboard.press('F10');
  await expect(page.getByTestId('sale-total')).toContainText('17.50');
  await page.keyboard.press('Delete');
  await expect(page.getByTestId('sale-total')).toContainText('0.00');
  await page.waitForTimeout(600); // the open cart is saved a moment after a change (T53)

  // Cashier: the warning, never the cost.
  await inv('auth.logout');
  await inv('auth.login', { username: 'cash1', secret: 'cashier1', kind: 'password' });
  await page.reload();
  await page.getByRole('button', { name: 'البيع', exact: true }).first().click();
  await scan.fill('6219000000031');
  await scan.press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('17.50');
  await page.keyboard.press('F11');
  await dlg.getByLabel('السعر الجديد لكل قطعة').fill('8');
  await expect(dlg.getByText('هذا السعر أقل من الكلفة.')).toBeVisible();
  await expect(dlg.getByText('يحتاج موافقة المدير عند الدفع.')).toBeVisible();
  await expect(dlg.getByText('آخر كلفة')).toHaveCount(0);
  await expect(dlg.getByText(/أقل من آخر كلفة/)).toHaveCount(0);
  await expect(dlg.getByText('10.00 $')).toHaveCount(0);
  await shot('06-cashier-warning-only');
  await page.keyboard.press('Enter');
  await expect(page.getByText('تحت الكلفة', { exact: true })).toBeVisible();
  await shot('07-cashier-line');

  // English, left to right.
  await inv('settings.setDevice', { language: 'en' });
  await inv('auth.logout');
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByRole('button', { name: 'Sale', exact: true }).first().click();
  await page.getByPlaceholder(/Scan a barcode/).fill('6219000000031');
  await page.getByPlaceholder(/Scan a barcode/).press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('17.50');
  await page.keyboard.press('F11');
  const en = page.getByRole('dialog', { name: 'Change price' });
  await en.getByLabel('New price per Piece').fill('7');
  await expect(en.getByText(`${iso('$0.50')} below the average cost`)).toBeVisible();
  await shot('08-en-owner-below-both');

  expect(errors).toEqual([]);
});
