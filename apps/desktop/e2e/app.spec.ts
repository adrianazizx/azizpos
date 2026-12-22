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
  // Its own Electron profile, so a running copy of the app (single-instance lock) does not block the test.
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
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

  // The bundled Arabic font is in use, from the app's own files (not one installed on this computer).
  const font = await page.evaluate(async () => {
    await document.fonts.ready;
    return { family: getComputedStyle(document.body).fontFamily, loaded: [...document.fonts].some((f) => f.family.includes('Cairo') && f.status === 'loaded') };
  });
  expect(font.family).toMatch(/^"?Cairo/);
  expect(font.loaded).toBe(true);

  // Create an item: $2.50 with a barcode.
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

  // Open a shift.
  await page.getByRole('button', { name: 'الوردية', exact: true }).click();
  await page.getByRole('button', { name: 'فتح وردية' }).last().click();
  await expect(page.getByRole('button', { name: 'وردية مفتوحة' })).toBeVisible();

  // Sell: scan the barcode twice, pay in SYP.
  await page.getByRole('button', { name: 'البيع', exact: true }).click();
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('5.00');
  await page.keyboard.press('F12');
  await expect(page.getByRole('heading', { name: 'الدفع' })).toBeVisible();
  await page.getByLabel('مدفوع دولار').fill('');
  await page.getByLabel('مدفوع ليرة').fill('600');
  await expect(page.getByText('الباقي').first()).toBeVisible();
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page.getByText(/تم حفظ الفاتورة/)).toBeVisible();

  // Register customers from the till: F4 with a name and phone; F3 with a name nobody has yet.
  await page.keyboard.press('F4');
  await page.getByLabel('الاسم', { exact: true }).fill('أبو محمد');
  await page.getByLabel('الهاتف').fill('0944 555 666');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /أبو محمد/ })).toBeVisible();
  await page.keyboard.press('F3');
  // The list shows «أبو محمد»; a name typed and Enter at once, before the search for it answers,
  // must act on that name, not on the list still on screen (CI's slower machine hit that gap).
  await expect(page.getByRole('dialog').getByRole('button', { name: /أبو محمد/ })).toBeVisible();
  await page.getByPlaceholder('ابحث بالاسم أو الرمز أو الهاتف').fill('أم علي');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('الاسم', { exact: true })).toHaveValue('أم علي');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /أم علي/ })).toBeVisible();

  // In the payment window: a registered number, typed another way, finds its customer (DECISIONS T64).
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('2.50');
  await page.keyboard.press('F12');
  await expect(page.getByTestId('pay-customer')).toContainText('أم علي');
  await page.getByRole('button', { name: 'إزالة الزبون (زبون عابر)' }).click();
  await page.getByLabel('هاتف الزبون').fill('+963 944 555 666');
  await expect(page.getByTestId('phone-match')).toContainText('أبو محمد');
  await page.getByLabel('هاتف الزبون').press('Enter');
  await expect(page.getByTestId('pay-customer')).toContainText('أبو محمد');
  await expect(page.getByText('على الحساب (دين بالدولار)')).toBeVisible();
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page.getByTestId('last-sale')).toBeVisible();

  // A number nobody has: its name is asked for, and the new customer is attached.
  await scan.fill('6211000000017');
  await scan.press('Enter');
  await expect(page.getByTestId('sale-total')).toContainText('2.50');
  await page.keyboard.press('F12');
  await expect(page.getByRole('heading', { name: 'الدفع' })).toBeVisible();
  await page.keyboard.press('F3');
  // At a person's speed: keys with no gap between them are a scanner, and a scan never fills a box here (T81).
  await page.keyboard.type('0933 777 888', { delay: 60 });
  await page.keyboard.press('Enter');
  await page.getByLabel('اسم الزبون الجديد').fill('أبو سمير');
  await page.getByLabel('اسم الزبون الجديد').press('Enter');
  await expect(page.getByTestId('pay-customer')).toContainText('أبو سمير');
  await page.getByRole('button', { name: 'تأكيد الدفع' }).click();
  await expect(page.getByTestId('last-sale')).toBeVisible();

  // One customer per number: F4 with a taken number offers the customer and does not save another.
  await page.keyboard.press('F4');
  await page.getByLabel('الاسم', { exact: true }).fill('شخص آخر');
  await page.getByLabel('الهاتف').fill('0933777888');
  await expect(page.getByTestId('phone-match')).toContainText('أبو سمير');
  await expect(page.getByRole('button', { name: /حفظ واختيار/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  expect(external).toEqual([]);
});
