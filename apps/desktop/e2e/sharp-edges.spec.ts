/**
 * The "sharp edges" round (DECISIONS T53), through the real Arabic UI: the open cart survives
 * another screen and a restart, the change stays on screen after a sale, Clear and Delete ask
 * first, and a till that is not enrolled shows no sync chip.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-edges-'));
const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'edges');
fs.mkdirSync(SHOTS, { recursive: true });
let app: ElectronApplication;
let page: Page;

async function launch() {
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
}

async function loginWithPin() {
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.getByRole('button', { name: 'دخول' }).click();
}

test.afterAll(async () => {
  await app?.close();
});

test('the open cart is kept, the change stays on screen, destructive actions ask first', async () => {
  await launch();
  await page.getByLabel('اسم المتجر بالعربية').fill('متجر التجربة');
  await page.getByLabel('الاسم الظاهر').fill('المالك');
  await page.getByLabel('كلمة مرور المالك (٦ أحرف على الأقل)').fill('secret123');
  await page.getByLabel('رمز PIN للمالك (اختياري، ٤-٨ أرقام)').fill('1234');
  await page.getByLabel('سعر الصرف الحالي (ليرة جديدة لكل دولار)').fill('115');
  await page.getByRole('button', { name: 'إنشاء المتجر' }).click();
  await loginWithPin();

  // Not enrolled: no sync chip in the top bar.
  await expect(page.locator('header')).toBeVisible();
  await expect(page.getByTestId('sync-chip')).toHaveCount(0);

  // An item and a shift.
  await page.getByRole('button', { name: 'المواد', exact: true }).click();
  await page.getByRole('button', { name: 'مادة جديدة' }).first().click();
  // A new item chooses its category first (T69): a new shop has none, so add one from here.
  await page.getByRole('button', { name: 'تصنيف جديد' }).click();
  await page.getByLabel('تصنيف جديد').fill('منظفات');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('الرمز').first()).toHaveValue('1-0001');
  await page.getByLabel('الرمز').first().fill('S1');
  await page.getByLabel('الاسم العربي').fill('صابون غار');
  await page.getByLabel('الباركود').first().fill('6211000000017');
  await page.getByLabel('مفرق — قطعة').fill('2.5');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.getByText('صابون غار')).toBeVisible();
  await page.getByRole('button', { name: 'الوردية', exact: true }).click();
  await page.getByRole('button', { name: 'فتح وردية' }).last().click();
  await expect(page.getByRole('button', { name: 'وردية مفتوحة' })).toBeVisible();

  // Two pieces in the cart, then the rate chip in the top bar, then back: the cart is still there.
  await page.getByRole('button', { name: 'البيع', exact: true }).click();
  // A function, not a locator: the window is a new one after the restart below.
  const scan = () => page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  for (let i = 0; i < 2; i++) {
    await scan().fill('6211000000017');
    await scan().press('Enter');
  }
  await expect(page.getByTestId('sale-total')).toContainText('5.00');
  await page.locator('header').getByRole('button').first().click();
  await expect(page.getByRole('heading', { name: 'سعر الصرف', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'البيع', exact: true }).click();
  await expect(page.getByTestId('sale-total')).toContainText('5.00');

  // A restart: still there.
  await app.close();
  await launch();
  await loginWithPin();
  await expect(page.getByTestId('sale-total')).toContainText('5.00');

  // Clear asks first; Escape keeps the cart.
  await page.getByRole('button', { name: 'مسح', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'مسح الفاتورة الحالية؟' })).toBeVisible();
  await page.screenshot({ path: path.join(SHOTS, 'clear-confirm.png') });
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'مسح الفاتورة الحالية؟' })).toHaveCount(0);
  await expect(page.getByTestId('sale-total')).toContainText('5.00');

  // Pay 600 SYP: the change stays on screen until the next scan.
  await page.keyboard.press('F12');
  await expect(page.getByRole('heading', { name: 'الدفع' })).toBeVisible();
  await page.getByLabel('مدفوع دولار').fill('');
  await page.getByLabel('مدفوع ليرة').fill('600');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page.getByTestId('last-sale')).toContainText('الباقي');
  await expect(page.getByTestId('last-sale')).toContainText('ل.س');
  await page.screenshot({ path: path.join(SHOTS, 'last-sale.png') });
  await page.waitForTimeout(4_000); // the toast is gone; the panel is not
  await expect(page.getByTestId('last-sale')).toContainText('الباقي');
  await scan().fill('6211000000017');
  await scan().press('Enter');
  await expect(page.getByTestId('last-sale')).toHaveCount(0);
  await expect(page.getByTestId('sale-total')).toContainText('2.50');

  // Deleting an item asks first.
  await page.getByRole('button', { name: 'المواد', exact: true }).click();
  await page.getByText('صابون غار').click();
  await page.getByRole('button', { name: 'حذف', exact: true }).click();
  const ask = page.getByRole('dialog', { name: 'حذف المادة؟' });
  await expect(ask).toContainText('صابون غار');
  await ask.getByRole('button', { name: 'إلغاء' }).click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByLabel('الاسم العربي')).toHaveValue('صابون غار');
});
