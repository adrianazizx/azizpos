/**
 * The owner dashboard in a phone-sized Chrome, in Arabic, then on a wide screen in English
 * (DECISIONS T76). Screenshots for review go to test-results/dashboard/.
 */
import { expect, test, type Page } from '@playwright/test';

const PHONE = { width: 390, height: 844 };
const shot = (page: Page, name: string) => page.screenshot({ path: `test-results/dashboard/${name}.png`, fullPage: true });

async function signIn(page: Page, login: string, password: string) {
  await page.goto('/login');
  await page.getByLabel(/اسم المستخدم|Username/).fill(login);
  await page.getByLabel(/كلمة المرور|Password/).fill(password);
  await page.getByRole('button', { name: /تسجيل الدخول|Sign in/ }).click();
  await page.waitForURL((u) => u.pathname === '/');
}

test('owner adds a stock-only manager; the manager scans a carton and sees stock and prices but no costs', async ({ browser }) => {
  const owner = process.env.E2E_OWNER_PASSWORD!;
  const managerPw = process.env.E2E_MANAGER_PASSWORD!;
  const cartonCode = process.env.E2E_CARTON_BARCODE!;
  const itemId = process.env.E2E_CARTON_ITEM!;

  // ---- The owner, on a phone, in Arabic ----
  const ownerCtx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, locale: 'ar' });
  const page = await ownerCtx.newPage();
  await page.goto('/login');
  await shot(page, '01-login-ar');
  await signIn(page, 'e2e.owner', owner);
  await expect(page.getByRole('heading', { name: 'اليوم' })).toBeVisible();
  // Today's sales the till made ($9 + $27 - $2.50), profit for the owner, the bottom tabs.
  await expect(page.getByText(/33\.50/).first()).toBeVisible();
  await expect(page.getByText('الربح')).toBeVisible();
  const tabs = page.locator('nav.fixed');
  await expect(tabs.getByRole('link')).toHaveText(['اليوم', 'مسح', 'المخزون', 'الذمم', 'المزيد']);
  await shot(page, '02-owner-today-ar');

  // Stock search folds Arabic (ة/ه), the item shows costs to the owner.
  await page.goto('/stock?q=صابونه');
  await page.getByRole('link', { name: /صابونة غار/ }).click();
  await expect(page.getByText('آخر كلفة')).toBeVisible();
  await expect(page.getByText('المخزون حسب المستودع')).toBeVisible();
  await shot(page, '03-owner-item-ar');

  // Debts: the customer who owes for over 60 days is marked overdue.
  await page.goto('/debts');
  await expect(page.getByText('متأخر').first()).toBeVisible();
  await shot(page, '04-owner-debts-ar');

  // Add a manager who may only see stock.
  await page.goto('/users');
  await page.locator('input[name=username]').fill('stock.mgr');
  await page.locator('input[name=name]').fill('سامي');
  await page.locator('input[name=password]').fill(managerPw);
  for (const area of ['المبيعات', 'الكلفة والأرباح', 'ذمم الزبائن والموردين']) await page.getByRole('checkbox', { name: area }).first().uncheck();
  await page.getByRole('button', { name: 'إضافة مدير' }).click();
  await expect(page.getByText('سامي')).toBeVisible();
  await expect(page.getByRole('status').first()).toBeVisible();
  await shot(page, '05-owner-users-ar');
  await ownerCtx.close();

  // ---- The manager, on a phone ----
  const mgrCtx = await browser.newContext({ viewport: PHONE, isMobile: true, hasTouch: true, locale: 'ar' });
  const m = await mgrCtx.newPage();
  await signIn(m, 'stock.mgr', managerPw);
  await expect(m.locator('nav.fixed').getByRole('link')).toHaveText(['اليوم', 'مسح', 'المخزون', 'المزيد']);
  await expect(m.getByText('مبيعات اليوم')).toHaveCount(0);
  await expect(m.getByText('الربح')).toHaveCount(0);
  await shot(m, '06-manager-today-ar');

  // No camera in this browser: the scanner says so, and a typed barcode opens the item on the carton.
  await m.goto('/scan');
  await expect(m.getByText(/لا تتوفر كاميرا|لم يُسمح باستخدام الكاميرا/)).toBeVisible();
  await m.getByLabel('اكتب الباركود أو رمز المادة').fill(cartonCode);
  await m.getByRole('button', { name: 'بحث' }).click();
  await m.waitForURL(new RegExp(`/items/${itemId}\\?unit=`));
  await expect(m.getByText(/الوحدة الممسوحة/)).toBeVisible();
  await expect(m.getByRole('heading', { name: 'الأسعار' })).toBeVisible();
  await expect(m.getByText('آخر كلفة')).toHaveCount(0);
  await expect(m.getByText('الهامش')).toHaveCount(0);
  await shot(m, '07-manager-scanned-item-ar');

  // An unknown code is reported, not opened.
  await m.goto('/scan');
  await m.getByLabel('اكتب الباركود أو رمز المادة').fill('0000000000000');
  await m.getByRole('button', { name: 'بحث' }).click();
  await expect(m.getByRole('status')).toContainText('0000000000000');

  // Pages outside the manager's areas send them back to Today.
  for (const path of ['/debts', '/sales', '/users', '/devices', '/conflicts', `/parties/x`]) {
    await m.goto(path);
    await expect(m).toHaveURL(/\/$/);
  }
  await mgrCtx.close();

  // ---- The owner on a wide screen, in English ----
  const wide = await browser.newContext({ viewport: { width: 1366, height: 860 }, locale: 'en' });
  await wide.addCookies([{ name: 'lang', value: 'en', url: 'http://localhost:3210' }]);
  const w = await wide.newPage();
  await signIn(w, 'e2e.owner', owner);
  await expect(w.getByRole('heading', { name: 'Today' })).toBeVisible();
  await expect(w.locator('aside').getByRole('link', { name: 'Users' })).toBeVisible();
  await shot(w, '08-owner-today-en-wide');
  await w.goto(`/items/${itemId}`);
  await expect(w.getByText('Last cost')).toBeVisible();
  await shot(w, '09-owner-item-en-wide');
  await wide.close();
});
