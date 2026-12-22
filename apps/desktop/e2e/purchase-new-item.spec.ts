/**
 * A new item from the purchase invoice (DECISIONS T69), through the Arabic UI: an unknown barcode
 * scanned twice opens the item window with the barcode filled in; the category comes first and
 * fills in the code (1-0003); the saved item goes on the invoice. A barcode another item already
 * has (an inactive one too) is shown with that item, Save is blocked, and "Use this item" puts it
 * on the invoice instead. On the Items page the same warning opens the other item.
 * Screenshots: test-results/purchase-new-item/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'purchase-new-item');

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

async function shot(name: string) {
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
}

const item = (nameAr: string, categoryId: string, barcode: string, active = true) => ({
  id: null, code: null, nameAr, nameEn: null, categoryId, taxBps: 0, minQtyE3: null, maxQtyE3: null, active, trackBatches: false, trackSerials: false, notes: null,
  units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }],
  prices: [],
});

const COLA = '6211111111111';
const OLD_TEA = '6212222222222';
const NEW_ONE = '6213333333333';

test.beforeAll(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-new-item-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test('add a new item from a purchase invoice, and catch a barcode that is already used', async () => {
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 900);
  });
  await inv('setup.newShop', { shopNameAr: 'معرض العزيز', shopNameEn: 'Al-Aziz', ownerUsername: 'owner', ownerDisplayName: 'owner', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_550_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const drinks = await inv<string>('categories.save', { nameAr: 'مشروبات' });
  await inv<string>('categories.save', { nameAr: 'منظفات' });
  await inv('catalog.save', { item: item('كولا', drinks, COLA), approvalToken: null });
  await inv('catalog.save', { item: item('شاي قديم', drinks, OLD_TEA, false), approvalToken: null });
  await inv('shifts.open', { counts: { USD: 0, SYP: 0 }, confirmedRateE4: 1_550_000 });
  await inv('auth.logout');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'المشتريات', exact: true }).first().click();

  // 1. An unknown barcode: not found, then Enter again opens the new item with it filled in.
  const search = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  await search.fill(NEW_ONE);
  await search.press('Enter');
  await expect(page.getByText(`إضافة «${NEW_ONE}» كمادة جديدة`)).toBeVisible();
  await shot('01-not-found');
  await search.press('Enter');
  const editor = page.getByRole('dialog', { name: 'مادة جديدة' });
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel('الباركود', { exact: true })).toHaveValue(NEW_ONE);
  await expect(editor.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled();
  await expect(editor.locator('span').filter({ hasText: /^اختر التصنيف أولاً$/ })).toBeVisible();
  await shot('02-new-item-category-first');

  // The category comes first and fills in the code; the name is typed; saved onto the invoice.
  await editor.locator('select[aria-label="التصنيف"]').selectOption({ label: '1 — مشروبات' });
  await expect(editor.getByLabel('الرمز', { exact: true })).toHaveValue('1-0003');
  await editor.locator('label', { hasText: 'الاسم العربي' }).locator('input').fill('عصير برتقال');
  await shot('03-code-filled');
  await editor.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator('tbody tr').filter({ hasText: 'عصير برتقال' })).toContainText('1-0003');
  await shot('04-on-invoice');

  // 2. A barcode an inactive item has: shown with that item; Save is blocked.
  await page.getByRole('button', { name: 'مادة جديدة', exact: true }).click();
  await expect(editor).toBeVisible();
  const barcode = editor.getByLabel('الباركود', { exact: true });
  await barcode.fill(OLD_TEA);
  const taken = editor.getByTestId('barcode-taken');
  await expect(taken).toContainText('شاي قديم');
  await expect(taken).toContainText('غير فعال');
  await editor.locator('select[aria-label="التصنيف"]').selectOption({ label: '2 — منظفات' });
  await expect(editor.getByLabel('الرمز', { exact: true })).toHaveValue('2-0001');
  await expect(editor.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled();
  await shot('05-barcode-of-inactive-item');

  // The cola's barcode instead: "Use this item" puts the cola on the invoice.
  await barcode.fill(COLA);
  await expect(taken).toContainText('كولا');
  await expect(taken).toContainText('1-0001');
  await shot('06-barcode-taken');
  await taken.getByRole('button', { name: 'استخدام هذه المادة' }).click();
  await expect(editor).toBeHidden();
  await expect(page.locator('tbody tr').filter({ hasText: 'كولا' })).toContainText('1-0001');
  await shot('07-existing-item-used');

  // 3. The Items page: the same check, and the button opens the other item.
  await page.getByRole('button', { name: 'المواد', exact: true }).first().click();
  await page.getByRole('button', { name: 'مادة جديدة', exact: true }).first().click();
  await expect(editor).toBeVisible();
  await editor.getByLabel('الباركود', { exact: true }).fill(NEW_ONE);
  await expect(editor.getByTestId('barcode-taken')).toContainText('عصير برتقال');
  await shot('08-items-page-taken');
  await editor.getByRole('button', { name: 'فتح هذه المادة' }).click();
  await expect(page.getByRole('dialog', { name: 'عصير برتقال' })).toBeVisible();
  await page.keyboard.press('Escape');

  // Categories show their numbers.
  await page.getByRole('button', { name: 'التصنيفات', exact: true }).click();
  await expect(page.getByLabel('الرقم — مشروبات')).toHaveValue('1');
  await expect(page.getByLabel('الرقم — منظفات')).toHaveValue('2');
  await shot('09-categories');
  await page.keyboard.press('Escape');

  // On a slow PC the categories arrive while the barcode is being typed: the cursor stays where it is.
  await app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (...a: unknown[]) => unknown> })._invokeHandlers;
    const api = handlers.get('api')!;
    handlers.set('api', async (...a) => {
      if (a[1] === 'categories.list') await new Promise((r) => setTimeout(r, 700));
      return api(...a);
    });
  });
  await page.getByRole('button', { name: 'مادة جديدة', exact: true }).first().click();
  await editor.getByLabel('الباركود', { exact: true }).click();
  await page.keyboard.type('6214444444444', { delay: 90 });
  await expect(editor.getByLabel('الرمز', { exact: true })).not.toHaveValue(''); // the last category is chosen by now
  await expect(editor.getByLabel('الباركود', { exact: true })).toHaveValue('6214444444444');
  await expect(editor.getByLabel('الاسم العربي')).toHaveValue('');

  expect(errors).toEqual([]);
});
