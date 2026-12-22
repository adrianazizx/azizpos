/**
 * An item with no price in the cart (DECISIONS T63), through the real Arabic UI: every line keeps
 * its name, the unpriced line says so and blocks payment, and typing a price for it unblocks it.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-noprice-'));
const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'no-price');
fs.mkdirSync(SHOTS, { recursive: true });
let app: ElectronApplication;
let page: Page;

test.afterAll(async () => {
  await app?.close();
});

async function newItem(code: string, nameAr: string, barcode: string, price: string | null) {
  await page.getByRole('button', { name: 'مادة جديدة' }).first().click();
  // A new item chooses its category first (T69): the first one is added from the item window.
  const category = page.getByRole('dialog').locator('select[aria-label="التصنيف"]');
  if ((await category.locator('option').count()) > 1) await category.selectOption({ index: 1 });
  else {
    await page.getByRole('button', { name: 'تصنيف جديد' }).click();
    await page.getByLabel('تصنيف جديد').fill('عام');
    await page.keyboard.press('Enter');
  }
  await expect(page.getByLabel('الرمز').first()).not.toHaveValue('');
  await page.getByLabel('الرمز').first().fill(code);
  await page.getByLabel('الاسم العربي').fill(nameAr);
  await page.getByLabel('الباركود').first().fill(barcode);
  if (price) await page.getByLabel('مفرق — قطعة').fill(price);
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.getByText(nameAr)).toBeVisible();
}

test('a line with no price keeps the cart readable and blocks payment until priced', async () => {
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  await page.getByLabel('اسم المتجر بالعربية').fill('متجر التجربة');
  await page.getByLabel('الاسم الظاهر').fill('المالك');
  await page.getByLabel('كلمة مرور المالك (٦ أحرف على الأقل)').fill('secret123');
  await page.getByLabel('رمز PIN للمالك (اختياري، ٤-٨ أرقام)').fill('1234');
  await page.getByLabel('سعر الصرف الحالي (ليرة جديدة لكل دولار)').fill('155');
  await page.getByRole('button', { name: 'إنشاء المتجر' }).click();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.getByRole('button', { name: 'دخول' }).click();

  await page.getByRole('button', { name: 'المواد', exact: true }).click();
  await newItem('A001', 'مكواة بخار', '6211000000101', '17.5');
  await newItem('A00063', 'مكروويف', '6211000000118', null);
  await newItem('A007', 'دفاية كهربائية', '6211000000125', '29');
  await page.getByRole('button', { name: 'الوردية', exact: true }).click();
  await page.getByRole('button', { name: 'فتح وردية' }).last().click();
  await expect(page.getByRole('button', { name: 'وردية مفتوحة' })).toBeVisible();

  // Iron, then the unpriced microwave, then a heater after it.
  await page.getByRole('button', { name: 'البيع', exact: true }).click();
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  for (const code of ['6211000000101', '6211000000118', '6211000000125']) {
    await scan.fill(code);
    await scan.press('Enter');
  }
  const cart = page.locator('table.tbl tbody');
  // On a 1280-pixel screen the "only 0 in stock" mark must not squeeze the name away.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1280, 720);
  });
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(1280);
  await expect(cart.getByText('في المخزون 0 فقط').first()).toBeVisible();
  for (const w of await cart.getByTestId('line-name').evaluateAll((l) => l.map((e) => e.getBoundingClientRect().width))) expect(w).toBeGreaterThan(50);
  await expect(cart.getByText('مكواة بخار')).toBeVisible();
  await expect(cart.getByText('مكروويف')).toBeVisible();
  await expect(cart.getByText('دفاية كهربائية')).toBeVisible();
  await expect(cart.getByRole('button', { name: 'بلا سعر' })).toBeVisible();
  await expect(page.getByText('المادة «مكروويف» بلا سعر')).toBeVisible();
  await expect(page.getByTestId('sale-total')).toContainText('46.50'); // 17.50 + 29.00; the microwave counts for nothing yet
  const pay = page.getByRole('button', { name: /الدفع/ }).filter({ hasText: 'F12' });
  await expect(pay).toBeDisabled();
  await page.screenshot({ path: path.join(SHOTS, '1-unpriced.png') });

  // Type a price for it: the cart is payable.
  await cart.getByRole('button', { name: 'بلا سعر' }).click();
  const priceDlg = page.getByRole('dialog', { name: 'تعديل السعر' });
  await expect(priceDlg.getByText('لا يوجد سعر مسجل')).toBeVisible();
  await priceDlg.getByLabel('السعر الجديد لكل قطعة').fill('90');
  await priceDlg.getByRole('button', { name: 'تطبيق' }).click();
  await expect(cart.getByRole('button', { name: 'بلا سعر' })).toHaveCount(0);
  await expect(page.getByTestId('sale-total')).toContainText('136.50');
  await expect(pay).toBeEnabled();
  await page.screenshot({ path: path.join(SHOTS, '2-priced.png') });
});
