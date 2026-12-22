/**
 * The daily-use round (DECISIONS T81–T90): undoing a voucher, counting the stock while the till sells, closing a
 * shift without knowing the answer, finding an invoice to return, and who can approve.
 */
import { describe, expect, it } from 'vitest';
import { newShop, openTestApp, OWNER, type TestClock } from './helpers';
import { accountBalanceUsd, baseUnitOf, makeCustomer, makeItem, makeSupplier, stockQty, unbalancedEntries } from './fixtures';
import type { AppContext } from '../src/main/services/context';
import { listApprovers, login, logout, saveUser } from '../src/main/services/auth';
import { cashBoxBalance } from '../src/main/services/accounts';
import { documentDetail } from '../src/main/services/documents';
import { postPurchaseDocument, postAdjustmentDocument, warehouseQty } from '../src/main/services/inventory';
import { balancesFor, savePartyRow } from '../src/main/services/parties';
import { partyOverview } from '../src/main/services/partyOverview';
import { kickDrawerForSale, openDrawerNoSale, shiftReportDocHtml } from '../src/main/services/printing';
import { setRate } from '../src/main/services/rates';
import { runReport } from '../src/main/services/reports';
import { listParked, parkCart, postReturnDocument, postSaleDocument, searchInvoices } from '../src/main/services/sales';
import { getShopSetting, setDeviceSettings } from '../src/main/services/settings';
import { roleIdForKey, WAREHOUSE_MAIN_ID } from '../src/main/services/setup';
import { dismissSetupProgress, setupProgress } from '../src/main/services/setupProgress';
import { checkCounts, closeShift, openShift, shiftReport, tillBoxes, visibleShiftReport } from '../src/main/services/shifts';
import { countItem, currentStocktake, discardStocktake, postCurrentStocktake, scanCount, startStocktake } from '../src/main/services/stocktake';
import { expenseAccounts, postCashTransferVoucher, postCurrencyExchangeVoucher, postExpenseVoucher, postJournalVoucher, postSettlementVoucher, recentVouchers, reverseVoucher } from '../src/main/services/vouchers';
import type { PrinterDriver } from '../src/main/printing/drivers';

const usd = (minor: number) => ({ currency: 'USD' as const, minor });
const syp = (minor: number) => ({ currency: 'SYP' as const, minor });

async function staff(ctx: AppContext) {
  const add = (username: string, role: string) => saveUser(ctx, { username, displayName: username, roleId: roleIdForKey(role), password: 'secret123', pin: '4321' });
  await add('cashier', 'cashier');
  await add('manager', 'manager');
  await add('keeper', 'stock_keeper');
  await add('books', 'accountant');
  return async (username: string) => {
    logout(ctx);
    await login(ctx, { username, secret: username === OWNER.username ? OWNER.password : 'secret123', kind: 'password' });
  };
}

/** Everything the books say, per account, party, box and currency: what a reversal must bring back. */
const books = (ctx: AppContext) =>
  ctx.sqlite
    .prepare(`SELECT account_id AS a, COALESCE(party_id, '') AS p, COALESCE(cash_box_id, '') AS b, currency AS c, SUM(amount) AS amount, SUM(usd) AS usd FROM journal_lines GROUP BY 1, 2, 3, 4 HAVING SUM(amount) <> 0 OR SUM(usd) <> 0 ORDER BY 1, 2, 3, 4`)
    .all();

describe('undoing a voucher (T84)', () => {
  it('brings the books back exactly, whatever the rate does in between, for every kind of voucher', async () => {
    const { ctx, clock } = await newShop();
    const till = tillBoxes(ctx);
    const safe = ctx.sqlite.prepare("SELECT id FROM cash_boxes WHERE kind <> 'till' AND currency = 'USD'").get() as { id: string };
    const cust = makeCustomer(ctx, 'C1');
    const sup = makeSupplier(ctx, 'V1');
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const unit = baseUnitOf(ctx, soap);
    openShift(ctx, { counts: { USD: 100_000, SYP: 5_000_000 } });
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: soap, unitId: unit, qtyE3: 40_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    // A SYP debt to a supplier, so paying it later at another rate has an exchange difference.
    postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'SYP', lines: [{ itemId: soap, unitId: unit, qtyE3: 10_000, unitCostE4: 1_150_000 }], payment: { tenders: [], changeCurrency: 'SYP', credit: true } });
    clock.advance(60_000);
    setRate(ctx, { rateE4: 1_250_000 });
    const rent = expenseAccounts(ctx)[0]!.id;
    const sales = (ctx.sqlite.prepare("SELECT id FROM accounts WHERE role = 'sales'").get() as { id: string }).id;

    const kinds: [string, () => { id: string; number: string }][] = [
      ['expense_voucher', () => postExpenseVoucher(ctx, { lines: [{ accountId: rent, amount: syp(1_500_000), memo: 'مولدة' }], tenders: [syp(1_500_000)] })],
      ['receipt_voucher', () => postSettlementVoucher(ctx, { kind: 'receipt', partyId: cust, ledger: 'receivable', balanceCurrency: 'USD', tenders: [syp(312_500)] })],
      ['payment_voucher', () => postSettlementVoucher(ctx, { kind: 'payment', partyId: sup, ledger: 'payable', balanceCurrency: 'SYP', tenders: [syp(57_500)] })],
      ['cash_transfer', () => postCashTransferVoucher(ctx, { fromBoxId: till.USD.id, toBoxId: safe.id, amount: usd(20_000) })],
      ['currency_exchange', () => postCurrencyExchangeVoucher(ctx, { fromBoxId: till.USD.id, out: usd(1_000), toBoxId: till.SYP.id, in: syp(130_000) })],
      ['journal_voucher', () => postJournalVoucher(ctx, { lines: [{ accountId: rent, currency: 'USD', amount: 700 }, { accountId: sales, currency: 'USD', amount: -700 }] })],
    ];
    for (const [type, post] of kinds) {
      const before = books(ctx);
      const wrong = post();
      expect(books(ctx), type).not.toEqual(before);
      clock.advance(60_000);
      setRate(ctx, { rateE4: 1_250_000 + 10_000 * kinds.findIndex((k) => k[0] === type) + 10_000 });
      expect(documentDetail(ctx, wrong.id).reversible).toBe(true);
      const back = reverseVoucher(ctx, { id: wrong.id, reason: 'مبلغ خاطئ' });
      expect(books(ctx), type).toEqual(before);
      // The two point at each other, and neither can be undone again.
      const d = documentDetail(ctx, wrong.id);
      expect(d).toMatchObject({ reversible: false, returns: [{ id: back.id }] });
      expect(d.accountLines.length, type).toBeGreaterThan(0);
      expect(documentDetail(ctx, back.id)).toMatchObject({ type, reversible: false, original: { id: wrong.id }, notes: 'مبلغ خاطئ' });
      expect(() => reverseVoucher(ctx, { id: wrong.id, reason: 'مرة ثانية' })).toThrow(/already_reversed/);
      expect(() => reverseVoucher(ctx, { id: back.id, reason: 'مرة ثانية' })).toThrow(/not_reversible/);
    }
    expect(unbalancedEntries(ctx)).toBe(0);
    // The customer's page counts the receipt and its reversal as nothing paid.
    expect(partyOverview(ctx, cust).sales.vouchersUsd).toBe(0);
    expect(runReport(ctx, { id: 'expenses' }).totals?.amount ?? 0).toBe(0);
    const list = recentVouchers(ctx);
    expect(list).toHaveLength(12);
    expect(list.find((v) => v.type === 'expense_voucher' && !v.originalNumber)).toMatchObject({ returnsCount: 1, notes: 'مولدة' });
    expect(list.find((v) => v.type === 'cash_transfer')?.about).toContain('←');
    expect(recentVouchers(ctx, 3)).toHaveLength(3);
  });

  it('needs a reason, the right document and the right person', async () => {
    const { ctx } = await newShop();
    const as = await staff(ctx);
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    openShift(ctx, { counts: { USD: 10_000, SYP: 0 } });
    const sale = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1_000 }] }, { tenders: [usd(250)], changeCurrency: 'USD' });
    const rent = expenseAccounts(ctx)[0]!.id;
    const v = postExpenseVoucher(ctx, { lines: [{ accountId: rent, amount: usd(500) }], tenders: [usd(500)] });
    expect(() => reverseVoucher(ctx, { id: v.id, reason: '' })).toThrow();
    expect(() => reverseVoucher(ctx, { id: sale.id, reason: 'خطأ' })).toThrow(/not_reversible/); // a sale is returned, not undone
    expect(() => reverseVoucher(ctx, { id: 'nope', reason: 'خطأ' })).toThrow(/not_found/);
    await as('cashier');
    expect(() => reverseVoucher(ctx, { id: v.id, reason: 'خطأ' })).toThrow(/permission/);
    const manager = ctx.sqlite.prepare("SELECT id FROM users WHERE username = 'manager'").get() as { id: string };
    reverseVoucher(ctx, { id: v.id, reason: 'خطأ' }, { permission: 'journal.post', approvedBy: manager.id });
    const log = ctx.sqlite.prepare("SELECT approved_by AS a FROM audit_log WHERE action = 'voucher.reverse'").get() as { a: string };
    expect(log.a).toBe(manager.id);
  });
});

describe('counting the stock (T85)', () => {
  async function countingShop(): Promise<{ ctx: AppContext; clock: TestClock; dir: string; soap: string; tea: string; carton: string }> {
    const { ctx, clock, dir } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000, barcode: '111', cartonFactor: 12 });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي', priceUsdE4: 40_000, barcode: '222' });
    const carton = (ctx.sqlite.prepare("SELECT id FROM item_units WHERE item_id = ? AND is_base = 0").get(soap) as { id: string }).id;
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 30_000, costUsd: 4_500 }, { itemId: tea, deltaQtyE3: 10_000, costUsd: 2_000 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    return { ctx, clock, dir, soap, tea, carton };
  }

  it('keeps every count through a restart, and a sale after counting is not a shortage', async () => {
    const { ctx, clock, dir, soap, tea } = await countingShop();
    expect(currentStocktake(ctx)).toBeNull();
    startStocktake(ctx, {});
    // 28 on the shelf where the system says 30: two really are missing.
    expect(countItem(ctx, { itemId: soap, countedQtyE3: 28_000 })).toMatchObject({ systemQtyE3: 30_000, deltaQtyE3: -2_000, valueUsd: -300 });
    postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 5_000 }] }, { tenders: [usd(1_250)], changeCurrency: 'USD' });

    // Power cut. The count is there for the same user; the tea was not counted yet.
    ctx.sqlite.close();
    const again = openTestApp(dir, clock);
    await login(again, { username: OWNER.username, secret: OWNER.password, kind: 'password' });
    const st = currentStocktake(again)!;
    expect(st.lines.map((l) => [l.code, l.systemQtyE3, l.countedQtyE3])).toEqual([['S1', 30_000, 28_000], ['T1', 10_000, null]]);
    // Starting again does not lose it.
    expect(startStocktake(again, {}).startedAt).toBe(st.startedAt);
    countItem(again, { itemId: tea, countedQtyE3: 0 });
    countItem(again, { itemId: tea, countedQtyE3: null });
    const posted = postCurrentStocktake(again, null)!;
    expect(posted.number).toBeTruthy();
    // 30 - 5 sold - 2 missing; the tea nobody counted is untouched.
    expect(stockQty(again, soap)).toBe(23_000);
    expect(stockQty(again, tea)).toBe(10_000);
    expect(currentStocktake(again)).toBeNull();
    expect(unbalancedEntries(again)).toBe(0);
    expect(() => postCurrentStocktake(again, null)).toThrow(/no_stocktake/);
  });

  it('counts by scanning: a piece adds one, a carton its pieces, an unknown code nothing', async () => {
    const { ctx, soap, carton } = await countingShop();
    ctx.repo.insert('barcodes', { itemId: soap, unitId: carton, barcode: '999' });
    startStocktake(ctx, {});
    expect(scanCount(ctx, { code: '111', add: false })).toMatchObject({ code: 'S1', countedQtyE3: null });
    scanCount(ctx, { code: '111', add: true });
    scanCount(ctx, { code: '111', add: true });
    expect(scanCount(ctx, { code: '999', add: true })).toMatchObject({ countedQtyE3: 14_000, deltaQtyE3: -16_000 });
    expect(scanCount(ctx, { code: 'nothing', add: true })).toBeNull();
    discardStocktake(ctx);
    expect(currentStocktake(ctx)).toBeNull();
    expect(warehouseQty(ctx, WAREHOUSE_MAIN_ID).get(soap)).toBe(30_000);
  });

  it('counts one category, lists what was scanned outside it, and says so when everything matches', async () => {
    const { ctx, soap, tea } = await countingShop();
    const as = await staff(ctx);
    ctx.repo.update('items', soap, { categoryId: 'cat-a' });
    await as('keeper');
    expect(startStocktake(ctx, { categoryId: 'cat-a' }).lines.map((l) => l.code)).toEqual(['S1']);
    expect(() => postCurrentStocktake(ctx, null)).toThrow(/nothing_counted/);
    scanCount(ctx, { code: '222', add: true });
    expect(currentStocktake(ctx)!.lines.map((l) => l.code)).toEqual(['S1', 'T1']);
    countItem(ctx, { itemId: tea, countedQtyE3: 10_000 });
    countItem(ctx, { itemId: soap, countedQtyE3: 30_000 });
    expect(postCurrentStocktake(ctx, null)).toBeNull();
    expect(currentStocktake(ctx)).toBeNull();
    await as('cashier');
    expect(() => startStocktake(ctx, {})).toThrow(/permission/);
  });
});

describe('closing the shift (T83)', () => {
  it('a cashier sees what the drawer should hold only after counting, and the check is written down', async () => {
    const { ctx } = await newShop();
    const as = await staff(ctx);
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    await as('cashier');
    openShift(ctx, { counts: { USD: 10_000, SYP: 0 } });
    postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2_000 }] }, { tenders: [usd(500)], changeCurrency: 'USD' });

    const seen = visibleShiftReport(ctx);
    expect(seen).toMatchObject({ blind: true, tenders: [], cash: { USD: { opening: 10_000, movement: null, expected: null } } });
    expect(shiftReportDocHtml(ctx)).not.toContain('105.00'); // the printed X report hides it too
    expect(checkCounts(ctx, { USD: 10_400, SYP: 0 })).toEqual({ USD: { expected: 10_500, counted: 10_400, variance: -100 }, SYP: { expected: 0, counted: 0, variance: 0 } });
    const log = ctx.sqlite.prepare("SELECT details FROM audit_log WHERE action = 'shift.count_check'").all() as { details: string }[];
    expect(log).toHaveLength(1);
    expect(JSON.parse(log[0]!.details)).toMatchObject({ counts: { USD: 10_400 }, variances: { USD: -100 } });
    // Checking changes nothing; closing records the difference, and then the report is open to read.
    expect(shiftReport(ctx).shift.status).toBe('open');
    closeShift(ctx, { counts: { USD: 10_400, SYP: 0 } });
    const shift = ctx.sqlite.prepare('SELECT id FROM shifts').get() as { id: string };
    expect(visibleShiftReport(ctx, shift.id)).toMatchObject({ blind: false, cash: { USD: { expected: 10_500, counted: 10_400, variance: -100 } } });
    expect(accountBalanceUsd(ctx, 'cash_over_short')).toBe(100 - 10_000);

    await as('manager');
    openShift(ctx, { counts: { USD: 10_400, SYP: 0 } });
    expect(visibleShiftReport(ctx)).toMatchObject({ blind: false, cash: { USD: { expected: 10_400 } } });
  });
});

describe('small daily things', () => {
  it('finds an invoice by its last digits, the customer, their phone or an item on it (T89)', async () => {
    const { ctx, clock } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون غار', priceUsdE4: 25_000, barcode: '6211' });
    const tea = makeItem(ctx, { code: 'T1', nameAr: 'شاي أحمد', priceUsdE4: 40_000 });
    const yas = savePartyRow(ctx, { code: 'C7', nameAr: 'مطعم الياسمين', kind: 'customer', phone: '0933 765 432' });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const sell = (itemId: string, partyId: string | null) => {
      clock.advance(1_000);
      return postSaleDocument(ctx, { currency: 'USD', partyId, lines: [{ itemId, unitId: baseUnitOf(ctx, itemId), qtyE3: 1_000 }] }, { tenders: [usd(1_000)], changeCurrency: 'USD' });
    };
    const one = sell(soap, null);
    const two = sell(tea, yas);
    const three = sell(soap, null);
    const found = (q: string) => searchInvoices(ctx, q).map((r) => r.id);
    expect(found('')).toEqual([three.id, two.id, one.id]);
    expect(found('2')).toEqual([two.id]);
    expect(found('٢')).toEqual([two.id]);
    expect(found('t1-2026-000003')).toEqual([three.id]);
    expect(found('الياسمين')).toEqual([two.id]);
    expect(found('0933765')).toEqual([two.id]);
    expect(found('6211')).toEqual([three.id, one.id]);
    expect(found('شاي')).toEqual([two.id]);
    expect(found('لا شيء')).toEqual([]);
    const inv = searchInvoices(ctx, '1')[0]!;
    const line = ctx.sqlite.prepare('SELECT id FROM document_lines WHERE document_id = ?').get(inv.id) as { id: string };
    postReturnDocument(ctx, { originalId: inv.id, lines: [{ originalLineId: line.id, qtyE3: 1_000 }], refund: { tenders: [usd(250)], changeCurrency: 'USD', toAccount: false } });
    expect(searchInvoices(ctx, '1')[0]).toMatchObject({ id: one.id, returnsCount: 1 });
  });

  it('offers only the people who can approve, never the one who asks', async () => {
    const { ctx } = await newShop();
    const as = await staff(ctx);
    await saveUser(ctx, { username: 'gone', displayName: 'gone', roleId: roleIdForKey('manager'), password: 'secret123', active: false });
    await as('cashier');
    expect(listApprovers(ctx, 'sale.return').map((u) => u.username).sort()).toEqual(['manager', 'owner']);
    expect(listApprovers(ctx, 'journal.post').map((u) => u.username).sort()).toEqual(['books', 'manager', 'owner']);
    await as('manager');
    expect(listApprovers(ctx, 'sale.return').map((u) => u.username)).toEqual(['owner']);
  });

  it('a till without a receipt printer says nothing about the drawer after a sale', async () => {
    const { ctx } = await newShop();
    const calls: (string | null)[] = [];
    const driver: PrinterDriver = { kind: 'html', print: async () => undefined, openDrawer: async (p) => void calls.push(p) };
    await kickDrawerForSale(ctx, driver);
    await expect(openDrawerNoSale(ctx, driver, 'فكة')).rejects.toMatchObject({ code: 'errors.no_drawer_printer' });
    setDeviceSettings(ctx, { printerName: 'XP-80' });
    await kickDrawerForSale(ctx, driver);
    expect(calls).toEqual(['XP-80']);
  });

  it('parking an invoice again keeps the name it had', async () => {
    const { ctx } = await newShop();
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const cust = makeCustomer(ctx, 'C1');
    const cart = { currency: 'USD' as const, partyId: cust, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1_000 }] };
    const id = parkCart(ctx, cart, 'الطاولة 3');
    parkCart(ctx, { ...cart, draftId: id }, null);
    expect(listParked(ctx)).toMatchObject([{ id, label: 'الطاولة 3', partyName: 'زبون C1' }]);
  });

  it('the first-day checklist ticks itself and can be put away', async () => {
    const { ctx } = await newShop();
    const done = () => setupProgress(ctx, false).steps.filter((s) => s.done).map((s) => s.key);
    expect(done()).toEqual([]);
    expect(setupProgress(ctx, false).show).toBe(true);
    makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    const as = await staff(ctx);
    setDeviceSettings(ctx, { printerName: 'XP-80' });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    expect(done()).toEqual(['items', 'users', 'printer', 'shift']);
    expect(setupProgress(ctx, true).steps.find((s) => s.key === 'cloud')?.done).toBe(true);
    await as('cashier');
    expect(setupProgress(ctx, false).show).toBe(false);
    await as('owner');
    dismissSetupProgress(ctx);
    expect(setupProgress(ctx, false).show).toBe(false);
    expect(getShopSetting(ctx, 'sales.quickItems')).toEqual([]);
  });
});

// Balances and boxes used above, kept honest: a receipt really moves both.
describe('the voucher that is undone', () => {
  it('had moved the box and the customer before', async () => {
    const { ctx } = await newShop();
    const cust = makeCustomer(ctx, 'C1');
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    postSaleDocument(ctx, { currency: 'USD', partyId: cust, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 4_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    const r = postSettlementVoucher(ctx, { kind: 'receipt', partyId: cust, ledger: 'receivable', balanceCurrency: 'USD', tenders: [usd(600)] });
    const owed = () => balancesFor(ctx, [cust]).get(cust)!.reduce((a, b) => a + b.usd, 0);
    expect([owed(), cashBoxBalance(ctx, tillBoxes(ctx).USD.id).amount]).toEqual([400, 600]);
    reverseVoucher(ctx, { id: r.id, reason: 'الزبون الخطأ' });
    expect([owed(), cashBoxBalance(ctx, tillBoxes(ctx).USD.id).amount]).toEqual([1_000, 0]);
  });
});
