/**
 * Opening a document from an item's cost tabs (DECISIONS T68): a row of the purchase history opens
 * that supplier invoice over the item window (supplier, their invoice number, each line's cost in
 * dollars, free pieces, the item's own lines marked); the opening-stock row opens with quantities and
 * cost only; a sale row opens its invoice; Escape closes only the invoice and keeps unsaved edits.
 * Screenshots: test-results/invoice-from-history/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = path.join(import.meta.dirname, '..', 'test-results', 'invoice-from-history');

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
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-history-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test('a purchase, the opening stock and a sale open from the item window', async () => {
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
  const item = (code: string, nameAr: string, priceE4: number) =>
    inv<string>('catalog.save', {
      item: {
        id: null, code, nameAr, nameEn: null, categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null,
        units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [] }],
        prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4 }],
      },
      approvalToken: null,
    });
  const blender = await item('B1', 'خلاط كهربائي', 1_200_000);
  const kettle = await item('K1', 'غلاية ماء', 300_000);
  const pieceOf = async (id: string) => (await inv<{ units: { id: string; isBase: boolean }[] }>('catalog.get', { id })).units.find((u) => u.isBase)?.id as string;
  const [bPiece, kPiece] = [await pieceOf(blender), await pieceOf(kettle)];
  // Opening stock: 8 blenders at $18, 4 kettles at $10.
  await inv('stock.adjust', { input: { kind: 'opening', warehouseId: null, notes: null, lines: [{ itemId: blender, deltaQtyE3: 8_000, costUsd: 14_400 }, { itemId: kettle, deltaQtyE3: 4_000, costUsd: 4_000 }] }, approvalToken: null });
  const supplier = await inv<string>('parties.save', { id: null, code: 'V1', nameAr: 'ابو محمود', nameEn: null, kind: 'supplier', phone: '0944 555 111', address: null, creditLimitUsd: null });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 5_000_000 }, confirmedRateE4: 1_150_000 });
  // In pounds at 115: 5 blenders at 11,500.00 (= $100) + 1 free, 2 kettles at 2,300.00, less 10%;
  // 20,000.00 paid, the rest on the supplier's account. A blender on this line: $90.00; with the free one, $75.00.
  await inv('purchases.post', {
    input: {
      kind: 'purchase', partyId: supplier, currency: 'SYP', rateE4: 1_150_000, supplierInvoiceNo: 'A0222-1',
      lines: [
        { itemId: blender, unitId: bPiece, qtyE3: 5_000, unitCostE4: 115_000_000 },
        { itemId: blender, unitId: bPiece, qtyE3: 1_000, unitCostE4: 0 },
        { itemId: kettle, unitId: kPiece, qtyE3: 2_000, unitCostE4: 23_000_000 },
      ],
      discount: { kind: 'percent', bps: 1_000 },
      payment: { tenders: [{ currency: 'SYP', minor: 2_000_000 }], changeCurrency: 'SYP', credit: true },
    },
    approvalToken: null,
  });
  await inv('sales.post', { cart: { currency: 'USD', partyId: null, priceLevelId: null, lines: [{ itemId: blender, unitId: bPiece, qtyE3: 1_000 }], discount: null, draftId: null }, payment: { tenders: [{ currency: 'USD', minor: 12_000 }], changeCurrency: 'USD', credit: false }, approvals: {} });
  await inv('auth.logout');

  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'المواد', exact: true }).first().click();
  await page.getByText('خلاط كهربائي').first().click();
  const itemDlg = page.getByRole('dialog', { name: 'خلاط كهربائي' });
  // An edit not saved yet must survive opening and closing an invoice.
  await itemDlg.getByLabel('الاسم الإنكليزي').fill('Blender X');

  await itemDlg.getByRole('radio', { name: 'الكلفة والمشتريات' }).click();
  const purchaseRow = itemDlg.getByRole('row').filter({ hasText: 'A0222-1' });
  await expect(purchaseRow).toContainText('75.00 $');
  await shot('01-history');

  // The purchase: supplier, their number, each line's dollar cost, the free piece, the blender marked.
  await purchaseRow.click();
  const invoice = page.getByRole('dialog', { name: /فاتورة شراء/ });
  await expect(invoice).toBeVisible();
  await expect(invoice.getByText('ابو محمود')).toBeVisible();
  await expect(invoice.getByText('A0222-1')).toBeVisible();
  await expect(invoice.getByRole('columnheader', { name: 'الكلفة / الوحدة' })).toBeVisible();
  await expect(invoice.getByRole('columnheader', { name: 'الكلفة بالدولار' })).toBeVisible();
  const lines = invoice.locator('tbody tr');
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText('90.00 $');
  await expect(lines.nth(0)).toContainText('450.00 $');
  await expect(lines.nth(1)).toContainText('مجاني');
  await expect(lines.nth(0)).toHaveClass(/bg-brand-50/);
  await expect(lines.nth(1)).toHaveClass(/bg-brand-50/);
  await expect(lines.nth(2)).not.toHaveClass(/bg-brand-50/);
  await expect(invoice.getByText('على الحساب')).toBeVisible();
  await shot('02-purchase-invoice');

  // Escape closes the invoice only.
  await page.keyboard.press('Escape');
  await expect(invoice).toBeHidden();
  await expect(itemDlg).toBeVisible();

  // Opening stock: quantities and cost, no prices or payments.
  await itemDlg.getByRole('row').filter({ hasText: 'بضاعة أول المدة' }).click();
  const opening = page.getByRole('dialog', { name: /بضاعة أول المدة/ });
  await expect(opening.locator('tbody tr').first()).toContainText('144.00 $');
  await expect(opening.locator('tbody tr').first()).toContainText('18.00 $');
  await expect(opening.getByRole('columnheader', { name: 'سعر الوحدة' })).toHaveCount(0);
  await expect(opening.getByText('الدفعات')).toHaveCount(0);
  await shot('03-opening-stock');
  await page.keyboard.press('Escape');
  await expect(opening).toBeHidden();

  // Keyboard: a focused row opens with Enter.
  await purchaseRow.focus();
  await page.keyboard.press('Enter');
  await expect(invoice).toBeVisible();
  await page.keyboard.press('Escape');

  // A sale row opens its invoice.
  await itemDlg.getByRole('radio', { name: 'المبيعات والأرباح' }).click();
  await itemDlg.locator('tbody tr').first().click();
  const sale = page.getByRole('dialog', { name: /فاتورة مبيع/ });
  await expect(sale).toBeVisible();
  await expect(sale.getByRole('columnheader', { name: 'الكلفة بالدولار' })).toHaveCount(0);
  await shot('04-sale-invoice');
  await page.keyboard.press('Escape');
  await expect(sale).toBeHidden();

  await itemDlg.getByRole('radio', { name: 'المادة' }).click();
  await expect(itemDlg.getByLabel('الاسم الإنكليزي')).toHaveValue('Blender X');
  await page.keyboard.press('Escape');

  // English, left to right.
  await inv('settings.setDevice', { language: 'en' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await page.getByText('خلاط كهربائي').first().click();
  await page.getByRole('dialog').getByRole('radio', { name: 'Cost & purchases' }).click();
  await page.getByRole('dialog').getByRole('row').filter({ hasText: 'A0222-1' }).click();
  const en = page.getByRole('dialog', { name: /Purchase invoice/ });
  await expect(en.getByRole('columnheader', { name: 'Cost in USD' })).toBeVisible();
  await expect(en.getByText('Free')).toBeVisible();
  await shot('05-en-purchase-invoice');

  expect(errors).toEqual([]);
});
