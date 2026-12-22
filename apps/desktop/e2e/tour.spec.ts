/**
 * UI tour: seeds a small shop through the app's own API, then visits every screen and saves a
 * screenshot of each (test-results/tour/*.png). It doubles as a smoke test: every screen must render
 * without a renderer error. Run with `pnpm --filter @azizpos/desktop e2e tour`.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;
const errors: string[] = [];
const outDir = process.env.TOUR_DIR ?? path.join(import.meta.dirname, '..', 'test-results', 'tour');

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
  await page.waitForTimeout(250);
  await page.screenshot({ path: path.join(outDir, `${name}.png`) });
}

/**
 * Numbers sit under their headers (DECISIONS T67): in every end-aligned column the header's label and
 * each cell's text end at the same edge. A `.num` cell is itself left to right, which once flipped this.
 */
async function expectNumbersUnderHeaders(table: Locator) {
  const off = await table.evaluate((t: HTMLTableElement) => {
    const rtl = getComputedStyle(t).direction === 'rtl';
    const edge = (el: Element) => {
      const xs: number[] = [];
      const walk = (n: Node) => {
        if (n.nodeType !== Node.TEXT_NODE) return n.childNodes.forEach(walk);
        if (!n.textContent?.trim()) return;
        const r = document.createRange();
        r.selectNodeContents(n);
        const b = r.getBoundingClientRect();
        xs.push(rtl ? b.left : b.right);
      };
      walk(el);
      return xs.length ? (rtl ? Math.min(...xs) : Math.max(...xs)) : null;
    };
    const out: string[] = [];
    Array.from(t.tHead?.rows[0]?.cells ?? []).forEach((th, i) => {
      const h = th.classList.contains('text-end') ? edge(th) : null;
      if (h === null) return;
      for (const tr of Array.from(t.querySelectorAll<HTMLTableRowElement>('tbody tr, tfoot tr'))) {
        if (Array.from(tr.cells).some((c) => c.colSpan > 1)) continue;
        const td = tr.cells[i];
        const e = td ? edge(td) : null;
        if (e !== null && Math.abs(e - h) > 1) out.push(`${th.textContent?.trim()} / ${td?.textContent?.trim()}: ${Math.trunc(e - h)}px`);
      }
    });
    return out;
  });
  expect(off).toEqual([]);
}

test.beforeAll(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-tour-'));
  // Its own Electron profile, so a running copy of the app (single-instance lock) does not block the test.
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
});

test.afterAll(async () => {
  await app?.close();
});

/** usd in cents, syp in new pounds, cost in US cents per piece. */
const ITEMS: { code: string; ar: string; en: string; cat: number; usd?: number; syp?: number; barcode: string; stock: number; cost: number /* cents */ }[] = [
  { code: 'S1', ar: 'صابون غار حلبي', en: 'Aleppo laurel soap', cat: 0, usd: 250, barcode: '6211000000017', stock: 120, cost: 140 },
  { code: 'S2', ar: 'شامبو ٤٠٠ مل', en: 'Shampoo 400 ml', cat: 0, usd: 475, barcode: '6211000000024', stock: 36, cost: 310 },
  { code: 'S3', ar: 'معجون أسنان', en: 'Toothpaste', cat: 0, usd: 180, barcode: '6211000000031', stock: 60, cost: 105 },
  { code: 'F1', ar: 'زيت زيتون ١ لتر', en: 'Olive oil 1 L', cat: 1, usd: 600, barcode: '6211000000048', stock: 24, cost: 420 },
  { code: 'F2', ar: 'رز بسمتي ٥ كغ', en: 'Basmati rice 5 kg', cat: 1, usd: 850, barcode: '6211000000055', stock: 18, cost: 630 },
  { code: 'F3', ar: 'سكر ١ كغ', en: 'Sugar 1 kg', cat: 1, syp: 140, barcode: '6211000000062', stock: 80, cost: 90 },
  { code: 'F4', ar: 'شاي ٤٥٠ غ', en: 'Tea 450 g', cat: 1, usd: 325, barcode: '6211000000079', stock: 40, cost: 220 },
  { code: 'F5', ar: 'قهوة مع هال ٢٥٠ غ', en: 'Coffee with cardamom 250 g', cat: 1, syp: 520, barcode: '6211000000086', stock: 30, cost: 340 },
  { code: 'H1', ar: 'طقم كاسات زجاج ٦', en: 'Glass set of 6', cat: 2, usd: 550, barcode: '6211000000093', stock: 12, cost: 360 },
  { code: 'E1', ar: 'بطارية AA (٤ قطع)', en: 'AA batteries (4)', cat: 3, usd: 150, barcode: '6211000000109', stock: 3, cost: 80 },
  { code: 'E2', ar: 'لمبة LED ١٢ واط', en: 'LED bulb 12 W', cat: 3, usd: 220, barcode: '6211000000116', stock: 50, cost: 130 },
];

test('tour every screen', async () => {
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  // The app maximises itself when shown; screenshot at a common shop-PC size instead.
  await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows()[0];
    w?.unmaximize();
    w?.setContentSize(1366, 768);
  });
  await shot('01-setup');

  // Seed through the same API the screens use.
  await inv('setup.newShop', {
    shopNameAr: 'بقالية العزيز',
    shopNameEn: 'Al-Aziz Grocery',
    ownerUsername: 'owner',
    ownerDisplayName: 'أبو سامر',
    ownerPassword: 'secret123',
    ownerPin: '1234',
    deviceCode: 'T1',
    deviceName: 'الصندوق ١',
    initialRateE4: 1_150_000,
  });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const levels = await inv<{ id: string; code: string }[]>('priceLevels.list');
  const retail = levels[0]?.id as string;
  const wholesale = levels.find((l) => l.code === 'W')?.id as string;
  const cats: string[] = [];
  for (const name of ['منظفات', 'مواد غذائية', 'أدوات منزلية', 'كهربائيات']) cats.push(await inv<string>('categories.save', { nameAr: name, parentId: null }));
  const ids: Record<string, { itemId: string; unitId: string }> = {};
  for (const it of ITEMS) {
    const itemId = await inv<string>('catalog.save', {
      item: {
        id: null, code: it.code, nameAr: it.ar, nameEn: it.en, categoryId: cats[it.cat], taxBps: 0, minQtyE3: 10_000, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null,
        units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [it.barcode] }],
        prices: [
          { unitIndex: 0, priceLevelId: retail, currency: it.usd ? 'USD' : 'SYP', priceE4: it.usd ? it.usd * 100 : (it.syp ?? 0) * 10_000 },
          // Rice is cheaper at wholesale, for the wholesale customer below.
          ...(it.code === 'F2' ? [{ unitIndex: 0, priceLevelId: wholesale, currency: 'USD', priceE4: 800 * 100 }] : []),
        ],
      },
      approvalToken: null,
    });
    const d = await inv<{ units: { id: string }[] }>('catalog.get', { id: itemId });
    ids[it.code] = { itemId, unitId: d.units[0]?.id as string };
  }
  await inv('stock.adjust', { input: { kind: 'opening', warehouseId: null, notes: null, lines: ITEMS.map((it) => ({ itemId: ids[it.code]?.itemId, deltaQtyE3: it.stock * 1000, costUsd: it.cost * it.stock })) }, approvalToken: null });
  // Tracked items (DECISIONS T38–T41): a TV sold by serial number, milk kept in batches.
  for (const [code, ar, en, cat, usd, barcode, flags] of [
    ['TV1', 'تلفاز ٣٢ بوصة', '32-inch TV', 3, 18_000, '6211000000123', { trackBatches: false, trackSerials: true }],
    ['M1', 'حليب طويل الأجل ١ لتر', 'UHT milk 1 L', 1, 120, '6211000000130', { trackBatches: true, trackSerials: false }],
  ] as const) {
    const itemId = await inv<string>('catalog.save', {
      item: {
        id: null, code, nameAr: ar, nameEn: en, categoryId: cats[cat], taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, ...flags, notes: null,
        units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }],
        prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4: usd * 100 }],
      },
      approvalToken: null,
    });
    const d = await inv<{ units: { id: string }[] }>('catalog.get', { id: itemId });
    ids[code] = { itemId, unitId: d.units[0]?.id as string };
  }
  const soon = new Date(Date.now() + 12 * 86_400_000);
  await inv('stock.adjust', {
    input: {
      kind: 'opening', warehouseId: null, notes: null,
      lines: [
        { itemId: ids.TV1?.itemId, deltaQtyE3: 3000, costUsd: 3 * 14_000, serials: ['TV-1001', 'TV-1002', 'TV-1003'] },
        { itemId: ids.M1?.itemId, deltaQtyE3: 24_000, costUsd: 24 * 80, batchNo: 'L-SOON', expiryDate: Date.UTC(soon.getFullYear(), soon.getMonth(), soon.getDate()) },
        { itemId: ids.M1?.itemId, deltaQtyE3: 24_000, costUsd: 24 * 80, batchNo: 'L-LATER', expiryDate: Date.UTC(soon.getFullYear() + 1, 2, 15) },
      ],
    },
    approvalToken: null,
  });
  const customers: string[] = [];
  for (const [code, ar, phone] of [['C1', 'أبو أحمد الحلبي', '0944 123 456'], ['C2', 'مطعم الياسمين', '0933 765 432'], ['C3', 'أم خالد', '0955 222 111']] as const) {
    customers.push(await inv<string>('parties.save', { id: null, code, nameAr: ar, nameEn: null, kind: 'customer', phone, address: null, creditLimitUsd: 50_000 }));
  }
  await inv('parties.save', { id: null, code: 'C4', nameAr: 'محل الجملة', nameEn: null, kind: 'customer', phone: '0988 100 200', address: null, creditLimitUsd: null, defaultPriceLevelId: wholesale });
  await inv('parties.save', { id: null, code: 'V1', nameAr: 'شركة النور للتوزيع', nameEn: null, kind: 'supplier', phone: '011 444 5566', address: null, creditLimitUsd: null });
  await inv('shifts.open', { counts: { USD: 10_000, SYP: 500_000 }, confirmedRateE4: 1_150_000 });
  const line = (code: string, qty: number) => ({ ...ids[code], qtyE3: qty * 1000 });
  const sale = (lines: ReturnType<typeof line>[], currency: 'USD' | 'SYP', tenders: { currency: 'USD' | 'SYP'; minor: number }[], partyId: string | null = null, credit = false) =>
    inv('sales.post', { cart: { currency, partyId, priceLevelId: null, lines, discount: null, draftId: null }, payment: { tenders, changeCurrency: 'SYP', credit }, approvals: {} });
  await sale([line('S1', 3), line('F4', 1)], 'USD', [{ currency: 'USD', minor: 2_000 }]);
  await sale([line('F2', 1), line('F1', 2)], 'SYP', [{ currency: 'SYP', minor: 300_000 }]);
  await sale([line('E2', 4), line('E1', 2)], 'USD', [], customers[1], true);
  // 2 bulbs + 1 glass set = $9.90: $4.00 paid, the rest on credit (for the return dialog).
  const partCredit = (await sale([line('E2', 2), line('H1', 1)], 'USD', [{ currency: 'USD', minor: 400 }], customers[0], true)) as { number: string };
  await inv('sales.park', { cart: { currency: 'USD', partyId: null, priceLevelId: null, lines: [line('H1', 1), line('S2', 2)], discount: null, draftId: null }, label: 'أم خالد' });
  await inv('auth.logout');

  // Login.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await shot('02-login');
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  await expect(page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها')).toBeVisible();
  await shot('03-sale-empty');

  // A cart.
  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  for (const b of ['6211000000017', '6211000000017', '6211000000048', '6211000000062', '6211000000086']) {
    await scan.fill(b);
    await scan.press('Enter');
    await page.waitForTimeout(120);
  }
  // Milk comes from the batch that expires first; the TV asks for its serial number.
  await scan.fill('6211000000130');
  await scan.press('Enter');
  await expect(page.getByRole('combobox', { name: 'الدفعة' })).toBeVisible();
  await scan.fill('6211000000123');
  await scan.press('Enter');
  const serialBox = page.getByRole('textbox', { name: 'الأرقام التسلسلية' });
  await expect(serialBox).toBeFocused();
  await serialBox.fill('tv-1002');
  await serialBox.press('Enter');
  await expect(page.getByText('TV-1002').first()).toBeVisible();
  await shot('05b-serial-dialog');
  await serialBox.press('Enter'); // an empty Enter confirms
  await expect(serialBox).toBeHidden();
  await scan.fill('شا');
  await page.waitForTimeout(400);
  await shot('04-sale-search');
  await scan.fill('');
  await page.waitForTimeout(200);
  await shot('05-sale-cart');
  // A long basket: at 1366×768 at least 12 lines must be visible without scrolling.
  for (const b of ['6211000000109', '6211000000116', '6211000000055', '6211000000079', '6211000000093', '6211000000024', '6211000000031']) {
    await scan.fill(b);
    await scan.press('Enter');
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(800); // the scanned line's flash fades
  await shot('05c-sale-long-cart');
  await expectNumbersUnderHeaders(page.locator('table').first());
  const fullyVisible = await page.locator('table tbody tr').evaluateAll((rows) => {
    const box = rows[0]?.closest('.overflow-auto')?.getBoundingClientRect();
    return box ? rows.filter((r) => { const b = r.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= box.bottom + 1; }).length : 0;
  });
  expect(fullyVisible).toBeGreaterThanOrEqual(12);
  // An unknown code: the box turns red and says so.
  await scan.fill('9999999999994');
  await scan.press('Enter');
  await expect(page.getByText(/لا توجد مادة بالرمز/)).toBeVisible();
  await shot('05d-not-found');
  await scan.fill('');
  await page.keyboard.press('F12');
  await page.waitForTimeout(300);
  await shot('06-payment');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F6');
  await shot('07-parked');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F3');
  await page.getByPlaceholder('ابحث بالاسم أو الرمز أو الهاتف').fill('أبو');
  await page.waitForTimeout(300);
  await shot('07b-customer-search');
  await page.keyboard.press('Escape');
  await page.keyboard.press('F4');
  await page.getByLabel('الاسم', { exact: true }).fill('أبو محمد');
  await page.getByLabel('الهاتف').fill('0944 123 456');
  await page.waitForTimeout(400);
  await shot('07c-new-customer');
  await page.getByLabel('الهاتف').fill('0955 000 111');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: /أبو محمد/ })).toBeVisible();
  await shot('07d-customer-set');
  // The payment window shows the customer; a registered number typed another way finds its customer (T64).
  await page.keyboard.press('F12');
  await expect(page.getByTestId('pay-customer')).toContainText('أبو محمد');
  await page.getByRole('button', { name: 'إزالة الزبون (زبون عابر)' }).click();
  await page.getByLabel('هاتف الزبون').fill('+963 944 123 456');
  await expect(page.getByTestId('phone-match')).toContainText('أبو أحمد الحلبي');
  await shot('07d2-pay-customer-found');
  // A wholesale customer: the total follows their prices, and the untouched amount follows the total.
  await page.getByLabel('هاتف الزبون').fill('0988100200');
  await page.getByLabel('هاتف الزبون').press('Enter');
  await expect(page.getByTestId('pay-customer')).toContainText('محل الجملة');
  await expect(page.getByText(/تغيّر الإجمالي حسب أسعار هذا الزبون/)).toBeVisible();
  await expect(page.getByText('لا باقي — المبلغ مضبوط')).toBeVisible();
  await shot('07d3-pay-customer-repriced');
  await page.getByRole('button', { name: 'إزالة الزبون (زبون عابر)' }).click();
  await expect(page.getByTestId('pay-customer')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('heading', { name: 'الدفع' })).toBeHidden();
  // Return against an invoice sold partly on credit: cash back is capped at what was paid.
  await page.keyboard.press('F7');
  // Found by the end of its number, as the customer reads it out (T89).
  await page.getByPlaceholder(/آخر أرقام الفاتورة/).fill(partCredit.number.slice(-1));
  await expect(page.getByTestId('return-invoices').locator('tbody tr')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').locator('tr', { hasText: 'لمبة LED' }).locator('input').fill('2');
  await page.getByRole('dialog').locator('tr', { hasText: 'طقم كاسات' }).locator('input').fill('1');
  await page.getByRole('button', { name: /رد المدفوع/ }).click();
  await shot('07e-return-credit');
  await page.getByLabel('مدفوع دولار').fill('9.90');
  await expect(page.getByRole('button', { name: 'حفظ المرتجع' })).toBeDisabled();
  await shot('07f-return-credit-over');
  await page.keyboard.press('Escape');

  const nav = async (label: string, name: string) => {
    await page.getByRole('button', { name: label, exact: true }).first().click();
    await shot(name);
  };
  await nav('اليوم', '08a-home');
  await nav('الوردية', '08-shift');
  await nav('المواد', '09-catalog');
  await page.getByRole('radio', { name: 'تحت الحد الأدنى' }).click();
  await expect(page.getByText('المعروض:')).toBeVisible();
  await shot('09b-catalog-low');
  await page.getByRole('radio', { name: 'الكل' }).first().click();
  await page.getByText('زيت زيتون ١ لتر').first().click();
  await shot('10-item-editor');
  await page.keyboard.press('Escape');
  await nav('العملاء والموردون', '11-parties');
  // Receive part of a debt straight from the customer list (DECISIONS T61): $11.80 owed, $5 paid.
  await page.locator('tr', { hasText: 'مطعم الياسمين' }).getByRole('button', { name: 'قبض' }).click();
  await expect(page.getByRole('dialog', { name: 'قبض من مطعم الياسمين' })).toBeVisible();
  await page.getByLabel('المبلغ — دولار').fill('5');
  await expect(page.getByText('الرصيد بعد السند')).toBeVisible();
  await shot('11b-receive');
  await page.getByLabel('المبلغ — دولار').press('Enter');
  await expect(page.getByRole('dialog', { name: 'قبض من مطعم الياسمين' })).toBeHidden();
  await expect(page.locator('tr', { hasText: 'مطعم الياسمين' })).toContainText('6.80');
  await shot('11c-after-receive');
  await nav('المشتريات', '12-purchases');
  await nav('المخزون', '13-stock');
  await nav('السندات', '14-vouchers');
  await nav('سعر الصرف', '15-rates');
  await nav('التقارير', '16-reports');
  await page.getByRole('button', { name: 'عرض', exact: true }).first().click();
  await shot('17-report-result');
  await expectNumbersUnderHeaders(page.locator('table').first());
  await page.getByRole('button', { name: 'الدفعات وتواريخ الانتهاء', exact: true }).click();
  await expect(page.getByText('L-SOON').first()).toBeVisible();
  await shot('17b-batch-report');
  await nav('الإعدادات', '18-settings');

  // The same screens left to right, in English.
  await inv('settings.setDevice', { language: 'en' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
  await page.getByRole('button', { name: 'Sale', exact: true }).click();
  await page.getByPlaceholder('Scan a barcode or search by item name or code').fill('6211000000048');
  await page.keyboard.press('Enter');
  await shot('19-en-sale');
  await page.keyboard.press('F12');
  await shot('20-en-payment');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Items', exact: true }).click();
  await shot('21-en-catalog');
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await expect(page.getByTestId('home')).toBeVisible();
  await shot('22-en-home');

  expect(errors).toEqual([]);
});
