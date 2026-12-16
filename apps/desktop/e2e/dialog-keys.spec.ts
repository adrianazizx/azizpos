/**
 * A till shortcut pressed the moment a dialog closes is not lost (DECISIONS T65).
 * React updates the screen, then yields to the browser before it runs its effects; a key that lands in
 * between used to reach a handler that still saw the dialog open. The test presses F3 in exactly that gap:
 * from a MutationObserver that fires when the dialog leaves the page, i.e. after the commit, before the effects.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app?.close();
});

/** Press `key` on the focused element as soon as the dialog now open is gone from the page. */
const pressWhenDialogCloses = (key: string) =>
  page.evaluate((key) => {
    const dialog = document.querySelector('[role="dialog"]');
    if (!dialog) throw new Error('no dialog open');
    const mo = new MutationObserver(() => {
      if (dialog.isConnected) return;
      mo.disconnect();
      (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    });
    mo.observe(document.body, { childList: true, subtree: true });
  }, key);

test('F3 right after the new-customer dialog closes opens the customer picker', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-keys-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  await page.getByLabel('اسم المتجر بالعربية').fill('متجر التجربة');
  await page.getByLabel('الاسم الظاهر').fill('المالك');
  await page.getByLabel('كلمة مرور المالك (٦ أحرف على الأقل)').fill('secret123');
  await page.getByLabel('رمز PIN للمالك (اختياري، ٤-٨ أرقام)').fill('1234');
  await page.getByLabel('سعر الصرف الحالي (ليرة جديدة لكل دولار)').fill('115');
  await page.getByRole('button', { name: 'إنشاء المتجر' }).click();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.getByRole('button', { name: 'دخول' }).click();
  await page.getByRole('button', { name: 'الوردية', exact: true }).click();
  await page.getByRole('button', { name: 'فتح وردية' }).last().click();
  await expect(page.getByRole('button', { name: 'وردية مفتوحة' })).toBeVisible();
  await page.getByRole('button', { name: 'البيع', exact: true }).click();

  // F4, a name, Enter: the customer is saved (an IPC round trip), the dialog closes, F3 lands in the gap.
  await page.keyboard.press('F4');
  await page.getByLabel('الاسم', { exact: true }).fill('أبو محمد');
  await pressWhenDialogCloses('F3');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /أبو محمد/ })).toBeVisible();
  await expect(page.getByPlaceholder('ابحث بالاسم أو الرمز أو الهاتف')).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('ابحث بالاسم أو الرمز أو الهاتف')).toHaveCount(0);
});
