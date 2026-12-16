/**
 * The customer's page and the Invoices screen (DECISIONS T65), through the real Arabic UI: a name in
 * the debts report opens the customer, an invoice opens from their page, Back returns to the same
 * report; the Invoices screen finds an invoice by number; editing a customer keeps what the form
 * does not show. Screenshots: test-results/customer-page/*.png.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'customer-page');
let app: ElectronApplication;
let page: Page;
const errors: string[] = [];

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
const shot = async (name: string) => {
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
};

test.beforeAll(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-customer-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

test("a customer's page from the debts report, the Invoices screen, and editing a customer", async () => {
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 768);
  });

  // A shop with two items, a customer on the wholesale price level, and two sales to him.
  await inv('setup.newShop', { shopNameAr: 'بقالية العزيز', shopNameEn: 'Al-Aziz', ownerUsername: 'owner', ownerDisplayName: 'أبو سامر', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_150_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const levels = await inv<{ id: string }[]>('priceLevels.list');
  const retail = levels[0]?.id as string;
  const wholesale = levels.find((l) => l.id !== retail)?.id as string;
  const ids: Record<string, { itemId: string; unitId: string }> = {};
  for (const [code, ar, cents, barcode] of [['S1', 'صابون غار', 250, '6211000000017'], ['T1', 'شاي أحمد', 1_000, '6211000000024']] as const) {
    const itemId = await inv<string>('catalog.save', {
      item: { id: null, code, nameAr: ar, nameEn: null, categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null, units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }], prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4: cents * 100 }] },
      approvalToken: null,
    });
    const d = await inv<{ units: { id: string }[] }>('catalog.get', { id: itemId });
    ids[code] = { itemId, unitId: d.units[0]?.id as string };
  }
  await inv('stock.adjust', { input: { kind: 'opening', warehouseId: null, notes: null, lines: Object.values(ids).map((x) => ({ itemId: x.itemId, deltaQtyE3: 50_000, costUsd: 5_000 })) }, approvalToken: null });
  const cust = await inv<string>('parties.save', { id: null, code: 'C1', nameAr: 'أبو أحمد الحلبي', nameEn: null, kind: 'customer', phone: '0944 123 456', address: 'حلب، الجميلية', creditLimitUsd: 50_000, defaultPriceLevelId: wholesale, notes: 'يدفع آخر الشهر' });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 0 }, confirmedRateE4: 1_150_000 });
  const sale = (lines: { code: string; qty: number }[], tenders: { currency: 'USD' | 'SYP'; minor: number }[], credit: boolean) =>
    inv<{ number: string }>('sales.post', { cart: { currency: 'USD', partyId: cust, priceLevelId: retail, lines: lines.map((l) => ({ ...ids[l.code], qtyE3: l.qty * 1000 })), discount: null, draftId: null }, payment: { tenders, changeCurrency: 'USD', credit }, approvals: {} });
  const onCredit = await sale([{ code: 'T1', qty: 2 }], [], true);
  const partly = await sale([{ code: 'S1', qty: 4 }], [{ currency: 'USD', minor: 400 }], true);
  await inv('auth.logout');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await expect(page.getByText('أبو سامر')).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها')).toBeVisible();

  // The debts report: the name opens the customer's page.
  await page.getByRole('button', { name: 'التقارير', exact: true }).click();
  await page.getByRole('button', { name: 'أعمار ديون الزبائن', exact: true }).first().click();
  const nameLink = page.getByRole('button', { name: 'أبو أحمد الحلبي' });
  await expect(nameLink).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'حتى ٣٠ يوماً' })).toBeVisible();
  await shot('01-ageing');
  await nameLink.click();
  await expect(page.getByRole('heading', { name: 'أبو أحمد الحلبي' })).toBeVisible();
  await expect(page.getByText('0944 123 456').first()).toBeVisible();
  await expect(page.getByText('حلب، الجميلية')).toBeVisible();
  await expect(page.getByText('يدفع آخر الشهر')).toBeVisible();
  // $20 tea + $10 soap bought; $4 paid; $26 owed.
  await expect(page.getByText('مجموع مشترياته').locator('..')).toContainText('30.00');
  await expect(page.getByText('مجموع ما دفعه').locator('..')).toContainText('4.00');
  await expect(page.getByText('الرصيد بالدولار').locator('..')).toContainText('26.00');
  await expect(page.getByRole('tab', { name: 'الفواتير (2)' })).toBeVisible();
  await expect(page.getByRole('row', { name: new RegExp(onCredit.number) })).toContainText('على الحساب');
  await expect(page.getByRole('row', { name: new RegExp(partly.number) })).toContainText('مدفوعة جزئياً');
  await shot('02-customer-page');

  await page.getByRole('tab', { name: /المواد التي اشتراها/ }).click();
  await expect(page.getByRole('row', { name: /شاي أحمد/ })).toContainText('20.00');
  await shot('03-customer-items');
  await page.getByRole('tab', { name: 'كشف الحساب' }).click();
  await expect(page.getByText('الرصيد الافتتاحي')).toBeVisible();
  await page.getByRole('tab', { name: 'الفواتير (2)' }).click();

  // An invoice opens with every line; Escape closes it, then Escape returns to the same report.
  await page.getByRole('row', { name: new RegExp(onCredit.number) }).click();
  const dlg = page.getByRole('dialog');
  await expect(dlg).toContainText('شاي أحمد');
  await expect(dlg).toContainText('على الحساب');
  await shot('04-invoice-from-page');
  await page.keyboard.press('Escape');
  await expect(dlg).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'أبو أحمد الحلبي' })).toBeVisible();
  await page.getByRole('button', { name: 'رجوع إلى التقارير' }).click();
  await expect(page.getByRole('heading', { name: 'أعمار ديون الزبائن' })).toBeVisible();
  await expect(nameLink).toBeVisible();

  // The Invoices screen: find the part-paid invoice by number and open it.
  await page.getByRole('button', { name: 'الفواتير', exact: true }).click();
  await expect(page.getByRole('row', { name: new RegExp(onCredit.number) })).toBeVisible();
  await shot('05-invoices');
  await page.getByPlaceholder('ابحث برقم الفاتورة أو اسم الزبون أو هاتفه').fill(partly.number.slice(-4));
  await expect(page.getByRole('row', { name: new RegExp(onCredit.number) })).toHaveCount(0);
  const row = page.getByRole('row', { name: new RegExp(partly.number) });
  await expect(row).toContainText('6.00');
  await row.click();
  await expect(page.getByRole('dialog')).toContainText('صابون غار');
  await shot('06-invoice-dialog');
  // The customer's name in the invoice opens his page; Escape goes back to the list.
  await page.getByRole('dialog').getByRole('button', { name: 'أبو أحمد الحلبي' }).click();
  await expect(page.getByRole('heading', { name: 'أبو أحمد الحلبي' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByPlaceholder('ابحث برقم الفاتورة أو اسم الزبون أو هاتفه')).toHaveValue(partly.number.slice(-4));

  // Customers & suppliers: the row opens the page; editing keeps the address, notes and price level.
  await page.getByRole('button', { name: 'العملاء والموردون', exact: true }).click();
  await page.getByRole('row', { name: /أبو أحمد الحلبي/ }).click();
  await expect(page.getByRole('heading', { name: 'أبو أحمد الحلبي' })).toBeVisible();
  await page.getByRole('button', { name: 'تعديل', exact: true }).click();
  await expect(page.getByLabel('العنوان')).toHaveValue('حلب، الجميلية');
  await page.getByLabel('الهاتف').fill('0944 123 457');
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  await expect(page.getByText('0944 123 457').first()).toBeVisible();
  const saved = await inv<{ address: string | null; notes: string | null; defaultPriceLevelId: string | null; active: boolean }>('parties.get', { id: cust });
  expect(saved).toMatchObject({ address: 'حلب، الجميلية', notes: 'يدفع آخر الشهر', defaultPriceLevelId: wholesale, active: true });

  // English, left to right.
  await inv('settings.setDevice', { language: 'en' });
  await page.reload();
  await page.getByRole('button', { name: 'Invoices', exact: true }).click();
  await expect(page.getByRole('row', { name: new RegExp(partly.number) })).toContainText('Partly paid');
  await shot('07-en-invoices');
  await page.getByRole('row', { name: new RegExp(partly.number) }).getByRole('button', { name: 'أبو أحمد الحلبي' }).click();
  await expect(page.getByRole('button', { name: 'Back to Invoices' })).toBeVisible();
  await shot('08-en-customer-page');

  expect(errors).toEqual([]);
});
