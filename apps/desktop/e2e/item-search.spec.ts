/**
 * The till's item search box on the Sale screen, through the Arabic UI. Its search runs 120 ms after
 * typing stops, so for a moment the list on screen still answers the text typed before: Enter in that
 * gap must act on the typed text, not on that list. Scans go to the exact barcode first, and fast
 * consecutive scans all land, in order.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

let app: ElectronApplication;
let page: Page;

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

const OIL = '6215000000011';
const TEA = '6215000000028';
const SUGAR = '6215000000035';
const RICE = '6215000000042';
const LENTILS = '6215000000059';
const SALT = '6215000000066';

test.afterAll(async () => {
  await app?.close();
});

test('Enter right after typing acts on the typed text; scans keep their order', async () => {
  // Launched here, not in beforeAll, so every --repeat-each run starts from a new shop.
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'azizpos-e2e-search-'));
  app = await electron.launch({ args: [path.join(import.meta.dirname, '..'), `--user-data-dir=${path.join(dataDir, 'electron')}`], env: { ...process.env, AZIZPOS_DATA_DIR: dataDir } });
  page = await app.firstWindow();
  await expect(page.getByText('إعداد المتجر')).toBeVisible();
  await inv('setup.newShop', { shopNameAr: 'بقالية التجربة', shopNameEn: 'Test Grocery', ownerUsername: 'owner', ownerDisplayName: 'المالك', ownerPassword: 'secret123', ownerPin: '1234', deviceCode: 'T1', deviceName: 'الصندوق ١', initialRateE4: 1_150_000 });
  await inv('auth.login', { username: 'owner', secret: 'secret123', kind: 'password' });
  await inv('settings.setDevice', { autoPrint: false });
  const retail = (await inv<{ id: string }[]>('priceLevels.list'))[0]?.id as string;
  for (const [code, nameAr, barcode, cents] of [['G1', 'زيت زيتون', OIL, 600], ['G2', 'شاي أحمر', TEA, 200], ['G3', 'سكر', SUGAR, 100], ['G4', 'رز مصري', RICE, 150], ['G5', 'عدس أحمر', LENTILS, 120], ['G6', 'ملح طعام', SALT, 50]] as const) {
    await inv('catalog.save', {
      item: { id: null, code, nameAr, nameEn: null, categoryId: null, taxBps: 0, minQtyE3: null, maxQtyE3: null, active: true, trackBatches: false, trackSerials: false, notes: null, units: [{ id: null, nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [barcode] }], prices: [{ unitIndex: 0, priceLevelId: retail, currency: 'USD', priceE4: cents * 100 }] },
      approvalToken: null,
    });
  }
  await inv('shifts.open', { counts: { USD: 0, SYP: 0 }, confirmedRateE4: 1_150_000 });
  await inv('auth.logout');
  await page.reload();
  await expect(page.getByRole('heading', { name: 'تسجيل الدخول' })).toBeVisible();
  await page.getByPlaceholder('رمز PIN').fill('1234');
  await page.keyboard.press('Enter');
  // The till opens on the Sale screen. (Clicking «البيع» again would take the focus from the box,
  // and the box closes its list 150 ms after losing the focus, even if the list opened since.)
  await expect(page.getByRole('heading', { name: 'البيع', level: 1 })).toBeVisible();

  const scan = page.getByPlaceholder('امسح الباركود أو ابحث باسم المادة أو رمزها');
  const list = scan.locator('xpath=..'); // the box and its list of hits
  const rows = page.locator('table.tbl tbody tr'); // cart lines, in the order added

  // 1. The list shows the oil; «شاي» typed and Enter at once, before its search answers: the tea, not the oil.
  await scan.fill('زيت');
  await expect(list.getByRole('button', { name: /زيت زيتون/ })).toBeVisible();
  await scan.fill('شاي');
  await scan.press('Enter');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('شاي أحمر');

  // 2. The list shows the sugar; a text nothing matches, Enter at once: nothing added, the box says so.
  await scan.fill('سكر');
  await expect(list.getByRole('button', { name: /سكر/ })).toBeVisible();
  await scan.fill('قهوة');
  await scan.press('Enter');
  await expect(list.getByText('لا توجد مادة بالرمز «قهوة»')).toBeVisible();
  await expect(scan).toHaveValue('قهوة');
  await expect(rows).toHaveCount(1);

  // 3. A scan while a list is showing goes to the exact barcode: the sugar, not the oil on screen.
  await scan.fill('زيت');
  await expect(list.getByRole('button', { name: /زيت زيتون/ })).toBeVisible();
  await scan.fill(SUGAR);
  await scan.press('Enter');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(1)).toContainText('سكر');

  // 4. A scanner types code + Enter faster than any search: every scan lands, in the order scanned.
  for (const code of [RICE, LENTILS, SALT]) {
    await scan.pressSequentially(code);
    await scan.press('Enter');
  }
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(2)).toContainText('رز مصري');
  await expect(rows.nth(3)).toContainText('عدس أحمر');
  await expect(rows.nth(4)).toContainText('ملح طعام');
});
