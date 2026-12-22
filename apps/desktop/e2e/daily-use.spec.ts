/**
 * The mistakes of an ordinary day (DECISIONS T81–T86, T89), through the real Arabic UI: a scan while the payment
 * window is open, a scan after the mouse, half a kilo typed into the cart, a sale on account, a parked invoice
 * opened over another, closing the shift, a delivery with a forgotten cost, a stocktake left half way, and a
 * wrong expense undone. Each of these used to record wrong money or lose work without a word.
 * Screenshots: test-results/daily-use/.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-daily-'));
const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'daily-use');
fs.mkdirSync(SHOTS, { recursive: true });
const FAN = '6211000000017';
const POWDER = '6211000000024';
const GLASS = '6211000000031';

let app: ElectronApplication;
let page: Page;
const inv = <T = unknown>(method: string, args?: unknown) =>
  page.evaluate(
    async ([m, a]) => {
      const r = await (window as unknown as { azizpos: { invoke: (m: string, a?: unknown) => Promise<{ ok: boolean; value: unknown; error?: unknown }> } }).azizpos.invoke(m as string, a);
      if (!r.ok) throw new Error(`${m as string}: ${JSON.stringify(r.error)}`);
      return r.value;
    },
    [method, args] as const,
  ) as Promise<T>;
const shot = (name: string) => page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
/**
 * What a scanner does: the whole code a few milliseconds per key, then Enter, wherever the focus is. The keys are
 * sent together and carry their own times, as a real keyboard's do: waiting for each one made the gaps depend on
 * how busy the machine was, and a gap over 40 ms is a person (T81).
 */
const scan = async (code: string) => {
  const cdp = await page.context().newCDPSession(page);
  const start = Date.now() / 1000;
  await Promise.all(
    [...code, 'Enter'].flatMap((key, i) => {
      const k = key === 'Enter' ? { key, code: key, windowsVirtualKeyCode: 13 } : { key, code: `Digit${key}`, windowsVirtualKeyCode: key.charCodeAt(0) };
      const timestamp = start + i * 0.003;
      return [
        cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', text: key === 'Enter' ? '\r' : key, timestamp, ...k }),
        cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', timestamp: timestamp + 0.001, ...k }),
      ];
    }),
  );
  await cdp.detach();
};
const go = (name: string) => page.locator('nav').getByRole('button', { name, exact: true }).click();
/** Ctrl+L, tap the owner's name, type the PIN. */
const asOwner = async () => {
  if ((await inv<{ username: string } | null>('auth.session'))?.username === 'owner') return;
  await page.keyboard.press('Control+l');
  await page.getByRole('button', { name: 'المالك' }).click();
  await page.keyboard.type('1234', { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.locator('nav').getByRole('button', { name: 'السندات', exact: true })).toBeVisible();
};
const cart = () => page.locator('table.tbl tbody tr');
const lastSale = async () => (await inv<{ number: string; total: number; debtUsd: number }[]>('sales.recent'))[0];

test.beforeAll(async () => {
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await inv('setup.newShop', { shopNameAr: 'معرض العزيز', shopNameEn: 'Al-Aziz', ownerUsername: 'owner', ownerDisplayName: 'المالك', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_550_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const [retail] = await inv<{ id: string }[]>('priceLevels.list');
  const category = await inv<string>('categories.save', { nameAr: 'منزلية' });
  const item = (code: string, nameAr: string, barcode: string, priceE4: number) =>
    inv<string>('catalog.save', { item: { id: null, code, nameAr, categoryId: category, units: [{ nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }], prices: [{ unitIndex: 0, priceLevelId: retail!.id, currency: 'USD', priceE4 }] }, approvalToken: null });
  const fan = await item('A001', 'مروحة سقف', FAN, 280_000);
  const powder = await item('C002', 'مسحوق غسيل', POWDER, 16_000);
  const glass = await item('K001', 'طقم كاسات', GLASS, 55_000);
  await inv('stock.adjust', { input: { kind: 'opening', lines: [fan, powder, glass].map((itemId) => ({ itemId, deltaQtyE3: 20_000, costUsd: 10_000 })) }, approvalToken: null });
  await inv('parties.save', { id: null, code: 'C1', nameAr: 'مطعم الياسمين', kind: 'customer', phone: '0933765432', creditLimitUsd: 20_000 });
  await inv('parties.save', { id: null, code: 'V1', nameAr: 'شركة النور', kind: 'supplier' });
  const roles = await inv<{ id: string; key: string }[]>('roles.list');
  await inv('users.save', { id: null, username: 'rami', displayName: 'رامي', roleId: roles.find((r) => r.key === 'cashier')!.id, password: 'secret123', pin: '3333' });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 2_000_000 }, confirmedRateE4: 1_550_000 });
  await inv('auth.logout');
  await page.reload();
  // Tap the name, then type: the PIN box has the cursor.
  await page.getByRole('button', { name: 'رامي' }).click();
  await page.keyboard.type('3333', { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'البيع', level: 1 })).toBeVisible();
});

test.afterAll(async () => {
  await app?.close();
});

test('a scan goes on the invoice wherever the cursor is, and never into a money box', async () => {
  await scan(FAN);
  await expect(cart()).toHaveCount(1);
  // After the mouse: the + button, a line, the other currency and the quantity box each keep the focus.
  await page.getByRole('button', { name: '+', exact: true }).click();
  await scan(POWDER);
  await expect(cart()).toHaveCount(2);
  await expect(cart().first().getByLabel('الكمية')).toHaveValue('2');
  await page.getByRole('radio', { name: /ليرة/ }).click();
  await cart().first().getByLabel('الكمية').click();
  await scan(GLASS);
  await expect(cart()).toHaveCount(3);
  await expect(cart().first().getByLabel('الكمية')).toHaveValue('2');
  await page.getByRole('radio', { name: /دولار/ }).click();

  // Half a kilo: shown as typed, and priced as half.
  await cart().nth(1).getByLabel('الكمية').click();
  await page.keyboard.type('0.5', { delay: 60 });
  await expect(cart().nth(1).getByLabel('الكمية')).toHaveValue('0.5');
  await expect(cart().nth(1)).toContainText('0.80');
  await page.keyboard.press('Enter');

  // In the payment window: one more item. Nothing is posted; the amount to pay follows the new total.
  await expect(page.getByTestId('sale-total')).toContainText('62.30');
  await page.keyboard.press('F12');
  const pay = page.getByRole('dialog', { name: 'الدفع' });
  await expect(pay.getByLabel('مدفوع دولار')).toHaveValue('62.30');
  await scan(GLASS);
  await expect(pay.getByLabel('مدفوع دولار')).toHaveValue('67.80');
  // A code nobody has says so and changes nothing.
  await scan('96385074');
  await expect(page.getByText('لا توجد مادة بالرمز 96385074')).toBeVisible();
  await expect(pay.getByLabel('مدفوع دولار')).toHaveValue('67.80');
  expect(await lastSale()).toBeUndefined();
  await shot('1-scan-while-paying');

  // An amount far too large is asked about, and the same Enter does not answer.
  await pay.getByLabel('مدفوع دولار').fill('6780');
  await pay.getByLabel('مدفوع دولار').press('Enter');
  const odd = page.getByRole('dialog', { name: 'المبلغ المدفوع كبير جداً' });
  await expect(odd).toBeVisible();
  await shot('2-odd-amount');
  await page.keyboard.press('Enter');
  await expect(odd).toBeHidden();
  expect(await lastSale()).toBeUndefined();
  await pay.getByLabel('مدفوع دولار').fill('70');
  await pay.getByLabel('مدفوع دولار').press('Enter');
  await expect(page.getByTestId('last-sale')).toBeVisible();
  expect(await lastSale()).toMatchObject({ total: 6_780, debtUsd: 0 });
});

test('on account means nothing paid now, and a parked invoice never costs you the open one', async () => {
  await scan(FAN);
  await page.keyboard.press('F3');
  await page.getByPlaceholder('ابحث بالاسم أو الرمز أو الهاتف').fill('الياسمين');
  await expect(page.getByRole('dialog').getByRole('button', { name: /مطعم الياسمين/ })).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.press('F5');
  await expect(page.getByLabel('اسم (اختياري)')).toHaveValue('مطعم الياسمين');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('action-badge')).toHaveText('1');

  await scan(GLASS);
  await expect(cart()).toContainText(['طقم كاسات']);
  await page.keyboard.press('F6');
  await page.getByRole('button', { name: 'استئناف' }).click();
  await expect(cart()).toContainText(['مروحة سقف']);
  await expect(page.getByRole('button', { name: /مطعم الياسمين/ })).toBeVisible(); // its customer came back with it
  await expect(page.getByTestId('action-badge')).toHaveText('1'); // the glasses wait now
  const parked = await inv<{ lineCount: number }[]>('sales.parked');
  expect(parked).toHaveLength(2);

  await page.keyboard.press('F12');
  const pay = page.getByRole('dialog', { name: 'الدفع' });
  await pay.getByRole('checkbox').check();
  await expect(pay.getByLabel('مدفوع دولار')).toHaveValue('');
  await expect(page.getByTestId('pay-credit')).toContainText('28.00');
  await expect(page.getByTestId('pay-credit')).toContainText('172.00');
  await shot('3-on-account');
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('last-sale')).toBeVisible();
  expect(await lastSale()).toMatchObject({ total: 2_800, debtUsd: 2_800 });
});

test('a cashier counts first, then sees the difference; one key does not close the shift', async () => {
  await go('الوردية');
  await expect(page.getByText('المبلغ المتوقع يظهر بعد أن تعدّ النقد.')).toBeVisible();
  const close = page.locator('main').getByRole('button', { name: 'إغلاق الوردية' });
  await expect(close).toBeDisabled();
  await page.keyboard.type('150', { delay: 60 });
  await page.keyboard.press('Enter');
  await page.keyboard.type('20000', { delay: 60 });
  await page.keyboard.press('Enter');
  const check = page.getByTestId('shift-check');
  await expect(check).toContainText('170.00'); // 100 + 70 paid; the change went out in pounds
  await expect(check).toContainText('-20.00');
  await shot('4-shift-check');
  await page.keyboard.press('Enter'); // the default is to count again
  await expect(check).toBeHidden();
  expect(await inv('shifts.current')).not.toBeNull();
});

test('a delivery needs its costs, and a stocktake is still there after another screen', async () => {
  await asOwner();
  await go('المشتريات');
  await expect(page.getByRole('heading', { name: 'المشتريات', level: 1 })).toBeVisible();
  await scan(FAN);
  await expect(page.locator('main tbody tr')).toHaveCount(1);
  await scan(FAN);
  await expect(page.locator('main tbody tr')).toHaveCount(1);
  await expect(page.locator('main tbody').getByLabel('الكمية')).toHaveValue('2');
  await expect(page.getByTestId('missing-cost')).toContainText('مروحة سقف');
  await expect(page.getByRole('button', { name: 'حفظ', exact: true })).toBeDisabled();
  await shot('5-missing-cost');
  await page.locator('main tbody').getByLabel(/كلفة الوحدة/).fill('19');
  await expect(page.locator('main tbody tr')).toContainText('38.00');
  await page.getByRole('button', { name: 'اختر المورد' }).or(page.getByText('اختر المورد')).first().click();
  await page.getByRole('dialog').getByRole('button', { name: /شركة النور/ }).click();
  await page.getByRole('button', { name: 'حفظ', exact: true }).click();
  // The fan's cost changed, so the prices to look at open a moment after saving.
  const costs = page.getByRole('dialog', { name: /تغيرت الكلفة/ });
  await expect(costs).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(costs).toBeHidden();

  await go('المخزون');
  await page.getByRole('button', { name: 'جرد', exact: true }).or(page.getByRole('radio', { name: 'جرد' })).first().click();
  await page.getByRole('button', { name: 'بدء الجرد' }).click();
  await expect(page.getByTestId('stocktake-progress')).toHaveText('0 / 3');
  await scan(GLASS);
  await expect(page.getByLabel('المعدود — طقم كاسات')).toBeFocused();
  await page.keyboard.type('15', { delay: 60 });
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('stocktake-progress')).toHaveText('1 / 3');
  await go('المواد');
  await go('المخزون');
  await page.getByRole('radio', { name: 'جرد' }).click();
  await expect(page.getByTestId('stocktake-progress')).toHaveText('1 / 3');
  await expect(page.getByLabel('المعدود — طقم كاسات')).toHaveValue('15');
  await shot('6-stocktake');
  await page.getByRole('button', { name: 'ترحيل الجرد' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'ترحيل الجرد' }).click();
  await expect(page.getByText(/تم ترحيل الجرد/)).toBeVisible();
  const [glass] = await inv<{ stockQtyE3: number }[]>('catalog.search', { query: 'كاسات' });
  expect(glass!.stockQtyE3).toBe(15_000);
});

test('a wrong expense is undone, once, and the drawer is back where it was', async () => {
  const drawer = async () => (await inv<{ kind: string; currency: string; balance: { amount: number } }[]>('books.cashBoxes')).find((b) => b.kind === 'till' && b.currency === 'USD')!.balance.amount;
  await asOwner();
  const before = await drawer();
  await go('السندات');
  await page.getByRole('button', { name: /سند مصروف/ }).click();
  await page.locator('main select').first().selectOption({ label: 'إيجار' });
  await page.getByRole('radio', { name: 'دولار' }).click();
  await page.getByLabel('المبلغ').fill('50');
  await page.getByLabel('المبلغ').press('Enter');
  const rows = page.getByTestId('recent-vouchers').locator('tbody tr');
  await expect(rows).toHaveCount(1);
  expect(await drawer()).toBe(before - 5_000);
  await rows.first().click();
  await page.getByRole('button', { name: 'عكس السند' }).click();
  await page.getByLabel('السبب').fill('المبلغ خطأ');
  await page.getByLabel('السبب').press('Enter');
  await expect(page.getByText('تم عكس السند')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('معكوس');
  expect(await drawer()).toBe(before);
  await rows.nth(1).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'إغلاق' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'عكس السند' })).toHaveCount(0);
  await shot('7-undone');
});
