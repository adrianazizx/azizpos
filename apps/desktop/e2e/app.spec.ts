/**
 * End-to-end: the real Electron app, driven through its Arabic UI.
 * First-run setup -> PIN login -> create an item -> open a shift -> scan -> pay in SYP.
 * Also checks: RTL, bundled font, no network requests to anything but the app itself.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const external: string[] = [];

test.beforeAll(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..')], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('file://') && !u.startsWith('data:') && !u.startsWith('devtools://')) external.push(u);
  });
});

test.afterAll(async () => {
  await app?.close();
});

test('first run, login, sell, and stay offline', async () => {
  await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
  await expect(page.getByText('إعداد المتجر')).toBeVisible();

  // Setup a new shop.
  await page.getByLabel('اسم المتجر بالعربية').fill('متجر التجربة');
  await page.getByLabel('الاسم الظاهر').fill('المالك');
  await page.getByLabel('كلمة مرور المالك (٦ أحرف على الأقل)').fill('secret123');
  await page.getByLabel('رمز PIN للمالك (اختياري، ٤-٨ أرقام)').fill('1234');
  await page.getByLabel('سعر الصرف الحالي (ليرة جديدة لكل دولار)').fill('115');
  await page.getByRole('button', { name: 'إنشاء المتجر' }).click();

  // Login with PIN.
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.getByRole('button', { name: 'دخول' }).click();
  await expect(page.getByText('115')).toBeVisible();

  // The bundled Arabic font is in use.
  const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(family).toContain('Noto Sans Arabic');

  // Create an item: $2.50 with a barcode.
  await page.getByRole('button', { name: 'المواد' }).click();
  await page.getByRole('button', { name: 'مادة جديدة' }).click();
  await page.getByLabel('الرمز').first().fill('S1');
  await page.getByLabel('الاسم العربي').fill('صابون غار');
  const unitRow = page.locator('table.tbl tbody tr').first();
  await unitRow.locator('input.input').nth(2).fill('6211000000017');
  await unitRow.locator('input.input').nth(3).fill('2.5');
  await page.getByRole('button', { name: 'حفظ' }).click();
  await expect(page.getByText('صابون غار')).toBeVisible();

  // Open a shift.
  await page.getByRole('button', { name: 'الوردية' }).click();
  await page.getByRole('button', { name: 'فتح وردية' }).last().click();
  await expect(page.getByText('وردية مفتوحة')).toBeVisible();

  // Sell: scan the barcode twice, pay in SYP.
  await page.getByRole('button', { name: 'البيع' }).click();
  const scan = page.getByPlaceholder('امسح الباركود أو اكتب للبحث (F2)');
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await expect(page.locator('.text-3xl').first()).toContainText('5.00');
  await page.keyboard.press('F12');
  await expect(page.getByRole('heading', { name: 'الدفع' })).toBeVisible();
  await page.getByLabel('مدفوع دولار').fill('');
  await page.getByLabel('مدفوع ليرة').fill('600');
  await expect(page.getByText('الباقي').first()).toBeVisible();
  await page.getByRole('button', { name: 'تأكيد الدفع (Enter)' }).click();
  await expect(page.getByText(/تم حفظ الفاتورة/)).toBeVisible();

  expect(external).toEqual([]);
});
