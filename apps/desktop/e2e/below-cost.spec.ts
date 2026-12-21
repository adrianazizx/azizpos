/**
 * A line at its LISTED price that sells under cost is flagged too (DECISIONS T80), with the
 * owner's case: an invoice in pounds at 155, a table fan at a price typed by hand (3,000 SYP,
 * over its $14 cost) and a blender at its listed $75 (11,625 SYP) after 5 more were bought at
 * $100. The blender line gets the "below cost" mark and a note under the cart; the owner sees by
 * how much, a cashier only that it is below cost. Screenshots: test-results/below-cost/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'below-cost');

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

const BLENDER = '6219000000024';
const FAN = '6219000000062';

test.afterAll(async () => {
  await app?.close();
});

test('a listed price under the last cost is flagged on the sale screen', async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-below-cost-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 900);
  });
  await inv('setup.newShop', { shopNameAr: 'محل العزيز', shopNameEn: 'Al-Aziz', ownerUsername: 'owner', ownerDisplayName: 'المالك', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_550_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const retail = (await inv<{ id: string; code: string }[]>('priceLevels.list')).find((l) => l.code === 'R')?.id as string;
  const item = async (code: string, nameAr: string, barcode: string, priceE4: number) => {
    const id = await inv<string>('catalog.save', {
      item: { id: null, code, nameAr, nameEn: null, categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null, units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }], prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4 }] },
      approvalToken: null,
    });
    const unit = (await inv<{ units: { id: string; isBase: boolean }[] }>('catalog.get', { id })).units.find((u) => u.isBase)?.id as string;
    return { id, unit };
  };
  const blender = await item('A002', 'خلاط كهربائي', BLENDER, 750_000); // $75.00
  const fan = await item('A006', 'مروحة طاولة 16 إنش', FAN, 220_000); // $22.00
  const supplier = await inv<string>('parties.save', { id: null, code: 'V1', nameAr: 'شركة النور للتوزيع', nameEn: null, kind: 'supplier', phone: null, address: null, creditLimitUsd: null });
  await inv('shifts.open', { counts: { USD: 0, SYP: 0 }, confirmedRateE4: 1_550_000 });
  const buy = (no: string, lines: { itemId: string; unitId: string; qtyE3: number; unitCostE4: number }[]) =>
    inv('purchases.post', { input: { kind: 'purchase', partyId: supplier, currency: 'USD', supplierInvoiceNo: no, lines, payment: { tenders: [], changeCurrency: 'USD', credit: true } }, approvalToken: null });
  await buy('1187', [{ itemId: blender.id, unitId: blender.unit, qtyE3: 8_000, unitCostE4: 180_000 }, { itemId: fan.id, unitId: fan.unit, qtyE3: 9_000, unitCostE4: 140_000 }]);
  await buy('1342', [{ itemId: blender.id, unitId: blender.unit, qtyE3: 5_000, unitCostE4: 1_000_000 }]); // blender: last $100, average $49.54
  const roles = await inv<{ id: string; key: string }[]>('roles.list');
  await inv('users.save', { id: null, username: 'cash1', displayName: 'سامي', roleId: roles.find((r) => r.key === 'cashier')?.id, active: true, password: 'cashier1', pin: '5678' });
  await inv('auth.logout');

  const login = async (who: string, pin: string) => {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
    await page.getByRole('button', { name: who }).click();
    await page.getByPlaceholder('رمز PIN').fill(pin);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'البيع', level: 1 })).toBeVisible();
  };
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  const rows = page.locator('table.tbl tbody tr');
  const note = page.getByTestId('below-cost-note');
  const chip = (row: number) => rows.nth(row).getByText('تحت الكلفة', { exact: true });

  // Owner: an invoice in pounds; the fan at a price typed by hand, over its cost.
  await login('المالك', '1234');
  await page.keyboard.press('F10');
  await scan.fill(FAN);
  await scan.press('Enter');
  await expect(rows).toHaveCount(1);
  await page.keyboard.press('F11');
  const dlg = page.getByRole('dialog', { name: 'تعديل السعر' });
  await dlg.getByLabel('السعر الجديد لكل قطعة').fill('3000');
  await expect(dlg.getByText(/ربح/).first()).toBeVisible();
  await expect(dlg.getByText('هذا السعر أقل من الكلفة.')).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(dlg).toHaveCount(0);

  // The blender at its listed price: 11,625 SYP = $75.00, $25.00 under the last cost.
  await scan.fill(BLENDER);
  await scan.press('Enter');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('11,625.00');
  await expect(chip(1)).toBeVisible();
  await expect(chip(0)).toHaveCount(0);
  await expect(note).toContainText('سعر «خلاط كهربائي» أقل من الكلفة.');
  await expect(note).toContainText(`أقل من آخر كلفة بـ ${iso('25.00 $')}`);
  await expect(note.getByText(/متوسط الكلفة/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /الدفع/ }).filter({ hasText: 'F12' })).toBeEnabled(); // a warning, never a block
  await shot('01-owner-listed-price-below-cost');

  // Without the blender, no warning.
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(1);
  await expect(note).toHaveCount(0);
  await expect(page.getByText('تحت الكلفة', { exact: true })).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(rows).toHaveCount(0);
  await page.waitForTimeout(600); // the open cart is saved a moment after a change (T53)
  await inv('auth.logout');

  // Cashier: the same mark and note, never the cost.
  await login('سامي', '5678');
  await scan.fill(BLENDER);
  await scan.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(chip(0)).toBeVisible();
  await expect(note).toContainText('سعر «خلاط كهربائي» أقل من الكلفة.');
  await expect(note.getByText(/آخر كلفة/)).toHaveCount(0);
  await expect(page.getByText('25.00 $')).toHaveCount(0);
  await shot('02-cashier-warning-only');

  expect(errors).toEqual([]);
});
