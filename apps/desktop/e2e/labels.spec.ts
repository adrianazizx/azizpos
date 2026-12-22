/**
 * Barcode labels through the Arabic UI: generate a barcode in the item form, open the print
 * dialog (template, preview, quantity), change the template in the designer, the label settings,
 * and the price-check QR sticker from the item form (T79). Nothing is printed. Screenshots go to
 * test-results/labels/*.png.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'labels');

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

test.beforeAll(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-labels-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test('generate a barcode, print dialog, template designer, label settings', async () => {
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 860);
  });
  await inv('setup.newShop', { shopNameAr: 'بقالية العزيز', shopNameEn: 'Al-Aziz Grocery', ownerUsername: 'owner', ownerDisplayName: 'أبو سامر', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_150_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const retail = (await inv<{ id: string }[]>('priceLevels.list'))[0]?.id as string;
  await inv('catalog.save', {
    item: {
      id: null, code: 'F1', nameAr: 'زيت زيتون بكر ممتاز ١ لتر', nameEn: 'Extra virgin olive oil 1 L', categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null,
      units: [
        { id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [] },
        { id: null, nameAr: 'كرتونة', nameEn: 'Carton', factorE3: 12_000, isBase: false, barcodes: [] },
      ],
      prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4: 60_000 }],
    },
    approvalToken: null,
  });
  await inv('auth.logout');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'المواد', exact: true }).first().click();

  // Item form: generate a barcode for the piece.
  await page.getByText('زيت زيتون بكر ممتاز ١ لتر').first().click();
  await page.getByRole('button', { name: 'توليد' }).first().click();
  const barcode = page.getByRole('dialog').getByLabel('الباركود', { exact: true }).first();
  await expect(barcode).toHaveValue(/^20\d{11}$/);
  await shot('01-item-generated');

  // Save & print label: the dialog shows the template, a preview and the quantity.
  await page.getByRole('button', { name: 'حفظ وطباعة ملصق' }).click();
  const dialog = page.getByRole('dialog', { name: 'طباعة ملصقات' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('iframe')).toBeVisible();
  await dialog.getByRole('textbox', { name: 'الكمية' }).fill('5');
  await expect(dialog.getByRole('button', { name: 'طباعة 5 ملصق' })).toBeDisabled(); // no label printer yet
  await expect(dialog.getByText('لم تُحدَّد طابعة ملصقات')).toBeVisible();
  await shot('02-print-dialog');

  // Designer: add the price and move it.
  await dialog.getByRole('button', { name: 'تعديل القالب' }).click();
  const designer = page.getByRole('dialog', { name: 'تصميم الملصق' });
  await expect(designer).toBeVisible();
  // The screens are in Cairo; a label is drawn in the font it prints in (T91).
  const labelFont = await designer.locator('.lbl').first().evaluate(async (el) => {
    await document.fonts.ready;
    return { family: getComputedStyle(el).fontFamily, loaded: [...document.fonts].some((f) => f.family.includes('Noto Sans Arabic') && f.status === 'loaded') };
  });
  expect(labelFont.family).toContain('Noto Sans Arabic');
  expect(labelFont.loaded).toBe(true);
  await designer.getByRole('button', { name: 'السعر', exact: true }).click();
  const box = await designer.locator('.cursor-move').last().boundingBox();
  if (box) {
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 - 40, { steps: 5 });
    await page.mouse.up();
  }
  await shot('03-designer');
  await designer.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.getByRole('dialog', { name: 'طباعة ملصقات' })).toBeVisible();
  await shot('04-print-dialog-with-price');
  const s = await inv<{ shop: { 'labels.templates': { id: string; elements: { field: string; y: number }[] }[] } }>('settings.get');
  const saved = s.shop['labels.templates'].find((x) => x.id === 'label-name-barcode');
  expect(saved?.elements.map((e) => e.field)).toEqual(['nameAr', 'barcode', 'price']);
  await page.keyboard.press('Escape');

  // Settings → Printing: label printer and templates.
  await page.getByRole('button', { name: 'الإعدادات', exact: true }).first().click();
  await page.getByRole('button', { name: 'الطباعة', exact: true }).first().click();
  await expect(page.getByText('قوالب الملصقات')).toBeVisible();
  await page.getByText('قوالب الملصقات').scrollIntoViewIfNeeded();
  await shot('05-settings-printing');

  // The item form prints the customer price-check QR sticker (T79); this till is not enrolled, so it says the page will not know the item yet.
  await page.getByRole('button', { name: 'المواد', exact: true }).first().click();
  await page.getByText('زيت زيتون بكر ممتاز ١ لتر').first().click();
  await page.getByRole('button', { name: 'حفظ وطباعة رمز السعر' }).click();
  const qr = page.getByRole('dialog', { name: 'طباعة ملصقات' });
  await expect(qr.getByRole('combobox').first()).toHaveValue('label-price-qr');
  await expect(qr.getByText('هذا الجهاز غير متصل بالسحابة')).toBeVisible();
  await expect(qr.frameLocator('iframe').locator('.qr svg')).toBeVisible();
  await expect(qr.frameLocator('iframe').getByText('امسح الرمز لمعرفة السعر')).toBeVisible();
  await shot('06-price-qr-dialog');
  await qr.getByRole('button', { name: 'تعديل القالب' }).click();
  const qrDesigner = page.getByRole('dialog', { name: 'تصميم الملصق' });
  await expect(qrDesigner.getByRole('button', { name: 'رمز السعر QR', exact: true })).toBeVisible();
  await shot('07-price-qr-designer');
  await page.keyboard.press('Escape');

  expect(errors).toEqual([]);
});
