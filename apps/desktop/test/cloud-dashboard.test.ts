/**
 * The owner dashboard shows the till's numbers (DECISIONS T76). A real till posts opening stock, a
 * purchase, cash and credit sales, a return and an old credit sale; it syncs to a real Postgres
 * through the server functions; then the dashboard's queries (apps/cloud/lib/queries.ts) must give
 * what the till's own Home screen, cost summary, ageing reports and statements give.
 *
 * Also covers the dashboard's logins (apps/cloud/lib/owners.ts) and its Arabic search folding.
 * Needs TEST_DATABASE_URL. Runs in its own schema so it never meets the sync simulation's tables.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { normalizeArabic, priceCheckUrl, sellingUnitPrice } from '@azizpos/core';
import { applySqlMigrations, handlePull, handlePush, handleSnapshot, type DeviceAuth } from '@azizpos/sync/server';
import { SyncEngine, type Transport } from '@azizpos/sync';
import { newShop, TestClock } from './helpers';
import { RETAIL, WHOLESALE, baseUnitOf, makeCustomer, makeSupplier, unitByName } from './fixtures';
import { createSyncStore } from '../src/main/services/sync';
import { saveItem } from '../src/main/services/catalog';
import { checkCounts, closeShift, openShift } from '../src/main/services/shifts';
import { documentDetail } from '../src/main/services/documents';
import { listCashBoxes } from '../src/main/services/vouchers';
import { findInvoice, postReturnDocument, postSaleDocument, priceCart } from '../src/main/services/sales';
import { labelItemData } from '../src/main/services/labels';
import { postAdjustmentDocument, postPurchaseDocument } from '../src/main/services/inventory';
import { currentRate as tillRate, setRate } from '../src/main/services/rates';
import { dashboard } from '../src/main/services/dashboard';
import { costSummaries } from '../src/main/services/costs';
import { runReport } from '../src/main/services/reports';
import { partyStatement } from '../src/main/services/parties';
import { ean13CheckDigit } from '../src/shared/barcode/ean13';
import { cashOverview, currentRate, dayDetail, debts, findCode, freshness, invoiceDetail, isDay, itemDetail, partyDetail, publicPrice, rates, shopSettings, stockList, today } from '../../cloud/lib/queries';
import { foldSql } from '../../cloud/lib/sqlparts';
import { createManager, listLogins, LoginError, removeManager, setManagerAreas, setManagerPassword } from '../../cloud/lib/owners';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = 'cloud_dashboard_test';
const DAY = 86_400_000;
const ean = (first12: string) => `${first12}${ean13CheckDigit(first12)}`;

/**
 * A cloud database in its own schema. The shop the first test builds stays in `SCHEMA` afterwards:
 * the dashboard's browser test (apps/cloud/e2e) runs against it.
 */
async function freshCloud(schema = SCHEMA): Promise<pg.Pool> {
  const admin = new pg.Pool({ connectionString: DB_URL, max: 1 });
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE; CREATE SCHEMA ${schema};`);
  await admin.end();
  const pool = new pg.Pool({ connectionString: DB_URL, max: 4, options: `-c search_path=${schema}` });
  const dir = path.resolve(__dirname, '../../cloud/drizzle');
  // drizzle-kit names "public" in two foreign keys; this test lives in its own schema.
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('"public".', ''));
  await applySqlMigrations(pool, files);
  return pool;
}

describe.skipIf(!DB_URL)('owner dashboard against a till', () => {
  it('shows the same numbers as the till', async () => {
    const pool = await freshCloud();
    // Today's documents at 09:00 UTC (or a minute ago, before 09:00): the same calendar day for the
    // till (any zone CI or the Mac uses) and the cloud (Damascus), and already past, so the rate
    // set with them is the one in force when the browser test runs. From 21:00 UTC Damascus is on
    // the next day; the browser test then finds these sales on the Sales page instead of Today.
    const utcMidnight = Math.floor(Date.now() / DAY) * DAY;
    const docTime = utcMidnight + Math.min(9 * 3_600_000, Math.max(1_000, Date.now() - utcMidnight - 60_000));
    const { ctx, clock } = await newShop({ clock: new TestClock(docTime - 70 * DAY) });

    const soapCode = ean('629104150021');
    const cartonCode = ean('629104150099');
    const soap = saveItem(ctx, {
      code: 'S1',
      nameAr: 'صابونة غار',
      nameEn: 'Laurel soap',
      minQtyE3: 30_000,
      units: [
        { nameAr: 'قطعة', nameEn: 'Piece', factorE3: 1000, isBase: true, barcodes: [soapCode] },
        { nameAr: 'كرتونة', nameEn: 'Carton', factorE3: 12_000, isBase: false, barcodes: [cartonCode] },
      ],
      prices: [
        { unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 25_000 },
        { unitIndex: 1, priceLevelId: RETAIL, currency: 'USD', priceE4: 270_000 },
        { unitIndex: 0, priceLevelId: WHOLESALE, currency: 'SYP', priceE4: 2_300_000 },
      ],
    });
    const tea = saveItem(ctx, { code: 'T1', nameAr: 'شاي أخضر', units: [{ nameAr: 'علبة', nameEn: 'Box', factorE3: 1000, isBase: true, barcodes: [] }], prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 40_000 }] });
    // For the customer price check (T79): an item priced in SYP, one with no retail price, one stopped.
    const piece = (nameAr: string) => [{ nameAr, nameEn: null, factorE3: 1000, isBase: true, barcodes: [] }];
    const nuts = saveItem(ctx, { code: 'N1', nameAr: 'جوز هند', units: piece('كيس'), prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'SYP', priceE4: 1_234_567 }] });
    const bulk = saveItem(ctx, { code: 'N2', nameAr: 'رز سائب', units: piece('كيلو'), prices: [{ unitIndex: 0, priceLevelId: WHOLESALE, currency: 'USD', priceE4: 9_000 }] });
    const stopped = saveItem(ctx, { code: 'N3', nameAr: 'مادة موقوفة', active: false, units: piece('قطعة'), prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 9_000 }] });
    const carton = unitByName(ctx, soap, 'كرتونة');
    const cust1 = makeCustomer(ctx, 'C1');
    const cust2 = makeCustomer(ctx, 'C2');
    const sup = makeSupplier(ctx, 'V1');
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });

    // 70 days ago: 24 soap in stock at $1.50; customer C1 buys 4 for $10, pays $4.
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 24_000, costUsd: 3_600 }] }, null, 'opening_stock');
    postSaleDocument(ctx, { currency: 'USD', partyId: cust1, lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 4_000 }] }, { tenders: [{ currency: 'USD', minor: 400 }], changeCurrency: 'USD', credit: true });
    clock.advance(70 * DAY);
    setRate(ctx, { rateE4: 1_180_000 });

    // Today: a carton of 12 bought on credit at $21.60 (last cost $1.80); a cash sale of 2, a carton on
    // credit to C2, then one soap of the cash sale comes back. Tea is sold without stock (negative).
    postPurchaseDocument(ctx, { kind: 'purchase', partyId: sup, currency: 'USD', supplierInvoiceNo: 'V-9', lines: [{ itemId: soap, unitId: carton, qtyE3: 1_000, unitCostE4: 216_000 }], payment: { tenders: [], changeCurrency: 'USD', credit: true } });
    const cash = postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 2_000 }, { itemId: tea, unitId: baseUnitOf(ctx, tea), qtyE3: 1_000 }] }, { tenders: [{ currency: 'USD', minor: 900 }], changeCurrency: 'USD' });
    postSaleDocument(ctx, { currency: 'USD', partyId: cust2, lines: [{ itemId: soap, unitId: carton, qtyE3: 1_000 }] }, { tenders: [], changeCurrency: 'USD', credit: true });
    const inv = findInvoice(ctx, cash.number);
    postReturnDocument(ctx, { originalId: inv.document.id, lines: [{ originalLineId: inv.lines[0]!.id, qtyE3: 1_000 }], refund: { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD', toAccount: false } });
    // The drawer is counted twice, a dollar short, and the shift closed; another one opens.
    const usdDrawer = 400 + 900 - 250;
    checkCounts(ctx, { USD: usdDrawer - 300, SYP: 0 });
    checkCounts(ctx, { USD: usdDrawer - 100, SYP: 0 });
    closeShift(ctx, { counts: { USD: usdDrawer - 100, SYP: 0 } });
    openShift(ctx, { counts: { USD: usdDrawer - 100, SYP: 0 } });

    // The till uploads everything through the real server functions.
    const auth: DeviceAuth = { deviceId: ctx.identity().deviceId, branchId: ctx.identity().branchId, code: ctx.identity().deviceCode };
    const transport: Transport = {
      push: (req) => handlePush(pool, auth, req, Date.now()),
      pull: (since, limit) => handlePull(pool, auth, since, limit, Date.now()),
      snapshot: (q) => handleSnapshot(pool, q, Date.now()),
    };
    const s = await new SyncEngine({ transport, store: createSyncStore(ctx), appVersion: 'test', now: () => Date.now() }).syncNow();
    expect(s.state, s.lastError ?? '').toBe('idle');

    const now = clock.now();
    const all = { sales: true, costs: true, stock: true, debts: true };

    // Today = the till's Home screen.
    const home = dashboard(ctx);
    const td = await today(pool, now, all);
    expect(td.day).toBe(home.day);
    expect(td.sales).toMatchObject({ salesUsd: home.today.salesUsd, invoices: home.today.invoices, returns: home.today.returns, averageUsd: home.today.averageUsd, creditUsd: home.today.creditUsd });
    expect(td.sales!.days.map((x) => x.salesUsd)).toEqual(home.days.map((x) => x.salesUsd));
    expect(td.sales!.days.map((x) => x.day)).toEqual(home.days.map((x) => x.day));
    expect(td.profit).toEqual({ profitUsd: home.today.profitUsd, marginBps: home.today.marginBps });
    expect(td.stock).toMatchObject({ low: home.attention.lowStock, negative: home.attention.negativeStock });
    expect(td.stock!.lowItems.map((x) => x.code)).toEqual(home.lowStockItems.map((x) => x.code));
    expect(td.debts).toEqual({ receivables: home.attention.receivables, overdue: home.attention.overdue, customersOwing: home.attention.customersOwing });
    // The numbers themselves: $5.00 + $4.00 tea + $27.00 - $2.50; C1's $6.00 is over 60 days old.
    expect(td.sales).toMatchObject({ salesUsd: 3_350, invoices: 2, returns: 1, creditUsd: 2_700 });
    expect(td.debts!.overdue.USD).toBe(600);

    // The day behind the number (T90): the same totals, every invoice, and each invoice as the till shows it.
    const dd = await dayDetail(pool, home.day, { costs: true });
    expect(dd).toMatchObject({ salesUsd: home.today.salesUsd, invoices: home.today.invoices, returns: home.today.returns, creditUsd: home.today.creditUsd, profitUsd: home.today.profitUsd });
    expect(dd.rows.map((r) => r.type).sort()).toEqual(['sales_invoice', 'sales_invoice', 'sales_return']);
    expect(dd.cashiers).toEqual([{ name: 'Owner', invoices: 2, salesUsd: 3_350 }]);
    expect((await dayDetail(pool, home.day, { costs: false })).profitUsd).toBeNull();
    expect(await dayDetail(pool, '2020-01-01', { costs: true })).toMatchObject({ salesUsd: 0, invoices: 0, rows: [], cashiers: [] });
    expect([isDay(home.day), isDay('2026-13-40'), isDay("2026-01-01'"), isDay('')]).toEqual([true, false, false, false]);
    let profit = 0;
    for (const row of dd.rows) {
      const doc = documentDetail(ctx, row.id);
      const v = (await invoiceDetail(pool, row.id, { costs: true }))!;
      expect(v).toMatchObject({ number: doc.number, at: doc.date, currency: doc.currency, total: doc.total, totalUsd: doc.totalUsd, rateE4: doc.rateE4, cashier: 'Owner', debtUsd: Math.abs(doc.debt?.minor ?? 0) });
      expect(v.lines.map((l) => [l.code, l.qtyE3, l.unitPriceE4, l.net])).toEqual(doc.itemLines.map((l) => [l.code, l.qtyE3, l.unitPriceE4, l.net]));
      expect(v.returnedBy.map((x) => x.id)).toEqual(doc.returns.map((x) => x.id));
      expect(v.original?.id ?? null).toBe(doc.original?.id ?? null);
      expect(v.payments.reduce((a, x) => a + x.minor, 0)).toBe(row.type === 'sales_return' ? -250 : row.debtUsd ? 0 : 900);
      profit += v.profitUsd!;
      expect((await invoiceDetail(pool, row.id, { costs: false }))!.lines.every((l) => l.profitUsd === null)).toBe(true);
    }
    expect(profit).toBe(home.today.profitUsd);
    expect(await invoiceDetail(pool, "x' OR 1=1", { costs: true })).toBeNull();

    // Cash and shifts: every box as the till has it; the close that was a dollar short, checked twice.
    const box = await cashOverview(pool);
    expect(new Map(box.boxes.map((b) => [b.id, b.amount]))).toEqual(new Map(listCashBoxes(ctx).filter((b) => b.active).map((b) => [b.id, b.balance.amount])));
    expect(box.shifts).toHaveLength(2);
    expect(box.shifts[0]).toMatchObject({ closedAt: null, counts: [], checks: 0, till: 'Till 1', openedBy: 'Owner' });
    expect(box.shifts[1]).toMatchObject({ closedBy: 'Owner', checks: 2, counts: [{ currency: 'USD', counted: 950, expected: 1_050, variance: -100 }, { currency: 'SYP', variance: 0 }] });

    // The item: stock, last and average cost = the till's cost summary.
    const [cs] = costSummaries(ctx, [soap]);
    const rateE4 = (await rates(pool, 1))[0]!.rateE4;
    expect(rateE4).toBe(1_180_000);
    const item = await itemDetail(pool, soap, { costs: true, rateE4 });
    expect(item!.qtyE3).toBe(cs!.stockQtyE3);
    expect(item!.costs).toMatchObject({ lastE4: cs!.last!.costE4, avgE4: cs!.avgCostE4, valueUsd: cs!.valueUsd });
    expect(item!.costs!.lastE4).toBe(18_000);
    expect(item!.units.map((u) => [u.nameAr, u.factorE3, u.barcodes])).toEqual([['قطعة', 1000, [soapCode]], ['كرتونة', 12_000, [cartonCode]]]);
    expect(item!.prices.map((p) => [p.currency, p.priceE4]).sort()).toEqual([['SYP', 2_300_000], ['USD', 25_000], ['USD', 270_000]].sort());
    // Every price compared with both costs; the SYP one at today's rate.
    expect(item!.prices.every((p) => p.vsCost?.last && p.vsCost.average)).toBe(true);
    expect(item!.stock.reduce((a, w) => a + w.qtyE3, 0)).toBe(item!.qtyE3);
    expect(item!.movements[0]).toMatchObject({ type: 'sales_return', qtyE3: 1_000 });

    // A manager without costs sees no cost anywhere.
    expect((await itemDetail(pool, soap, { costs: false, rateE4 }))!.costs).toBeNull();
    expect((await itemDetail(pool, soap, { costs: false, rateE4 }))!.prices.every((p) => p.vsCost === null)).toBe(true);
    expect((await stockList(pool, { costs: false })).valueUsd).toBeNull();
    expect((await stockList(pool, { costs: true })).valueUsd).toBe(costSummaries(ctx, [soap, tea]).reduce((a, c) => a + c.valueUsd, 0));
    expect((await today(pool, now, { sales: true, costs: false, stock: false, debts: false })).profit).toBeNull();

    // Scanning: the carton's barcode opens the item on the carton; Arabic-Indic digits work too.
    expect(await findCode(pool, cartonCode)).toEqual({ itemId: soap, unitId: carton });
    expect(await findCode(pool, soapCode.replace(/\d/g, (c) => '٠١٢٣٤٥٦٧٨٩'[Number(c)]!))).toEqual({ itemId: soap, unitId: baseUnitOf(ctx, soap) });
    expect(await findCode(pool, 't1')).toEqual({ itemId: tea, unitId: null });
    expect(await findCode(pool, '0000000000000')).toBeNull();

    // Price check (T79). A shelf label's QR link opens its item; a link to no item finds nothing.
    const link = labelItemData(ctx, soap).priceCheckUrl;
    expect(await findCode(pool, link)).toEqual({ itemId: soap, unitId: null });
    expect(await findCode(pool, priceCheckUrl('https://azizpos.vercel.app', '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70'))).toBeNull();
    // The rate in force and the settings are the till's.
    expect((await currentRate(pool, now))?.rateE4).toBe(tillRate(ctx)!.rateE4);
    const settings = await shopSettings(pool);
    expect(settings.retailLevelId).toBe(RETAIL);
    // The customer page: the retail price of the base unit in SYP, exactly what an SYP sale charges.
    const tillPrice = (itemId: string, currency: 'USD' | 'SYP', priceLevelId = RETAIL) =>
      priceCart(ctx, { currency, priceLevelId, lines: [{ itemId, unitId: baseUnitOf(ctx, itemId), qtyE3: 1000 }] }).lines[0]!.listedPriceE4;
    for (const id of [soap, tea, nuts]) {
      const pp = await publicPrice(pool, id, now);
      expect(pp.status, id).toBe('ok');
      expect(pp.status === 'ok' && pp.syp).toEqual({ currency: 'SYP', e4: tillPrice(id, 'SYP') });
    }
    // $2.50 at 118 = 295.00, rounded to the 1.00 step.
    expect(await publicPrice(pool, soap, now)).toEqual({ status: 'ok', nameAr: 'صابونة غار', unitAr: 'قطعة', syp: { currency: 'SYP', e4: 2_950_000 }, doubt: false });
    // With the shop offline (T87) the price comes with a warning, and after half a day not at all.
    const at = (age: number) => pool.query(`INSERT INTO device_credentials (device_id, branch_id, name, code, token_hash, created_at, last_seen_at) VALUES ('d', 'b', 'Till 1', 'T1', 'x', 1, $1) ON CONFLICT (device_id) DO UPDATE SET last_seen_at = $1`, [now - age]);
    await at(60_000);
    expect(await freshness(pool, now)).toEqual({ state: 'live', at: now - 60_000, quiet: [] });
    expect(await publicPrice(pool, soap, now)).toMatchObject({ status: 'ok', doubt: false });
    await at(3_600_000);
    expect(await freshness(pool, now)).toMatchObject({ state: 'old', quiet: [{ name: 'Till 1' }] });
    expect(await publicPrice(pool, soap, now)).toMatchObject({ status: 'ok', doubt: true });
    await at(13 * 3_600_000);
    expect(await publicPrice(pool, soap, now)).toEqual({ status: 'noPrice', nameAr: 'صابونة غار', unitAr: 'قطعة' });
    await pool.query(`DELETE FROM device_credentials`);
    expect(await publicPrice(pool, nuts, now)).toMatchObject({ syp: { currency: 'SYP', e4: 1_234_567 } });
    expect(await publicPrice(pool, bulk, now)).toEqual({ status: 'noPrice', nameAr: 'رز سائب', unitAr: 'كيلو' });
    expect(await publicPrice(pool, stopped, now)).toEqual({ status: 'missing' });
    expect(await publicPrice(pool, '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70', now)).toEqual({ status: 'missing' });
    // The owner's item page: every price in both currencies, as the till charges it in each.
    const both = (await itemDetail(pool, soap, { costs: false, rateE4, priceRounding: settings.priceRounding, retailLevelId: settings.retailLevelId }))!;
    expect(both.retail).toEqual({ syp: { currency: 'SYP', e4: tillPrice(soap, 'SYP') }, usd: { currency: 'USD', e4: tillPrice(soap, 'USD') } });
    const wholesale = both.prices.find((x) => x.levelId === WHOLESALE)!;
    expect(wholesale.syp).toEqual({ currency: 'SYP', e4: 2_300_000 });
    expect(wholesale.usd).toEqual({ currency: 'USD', e4: tillPrice(soap, 'USD', WHOLESALE) });
    expect(both.prices.find((x) => x.unitId === carton)!.syp).toEqual(sellingUnitPrice({ currency: 'USD', e4: 270_000 }, 'SYP', rateE4));
    expect((await itemDetail(pool, bulk, { costs: false, rateE4 }))!.retail).toBeNull();
    expect((await itemDetail(pool, soap, { costs: false, rateE4: null }))!.retail).toEqual({ syp: null, usd: { currency: 'USD', e4: 25_000 } });

    // Search folds Arabic like the till: taa marbuta, hamza on alef, tashkeel; every word must match.
    const ids = async (q: string) => (await stockList(pool, { q, costs: false })).rows.map((r) => r.id);
    expect(await ids('صابونه')).toEqual([soap]);
    expect(await ids('صَابُونة غار')).toEqual([soap]);
    expect(await ids('شاي اخضر')).toEqual([tea]);
    expect(await ids('soap')).toEqual([soap]);
    expect(await ids('s')).toEqual([soap]);
    expect(await ids('صابونة شاي')).toEqual([]);
    expect(await ids(cartonCode)).toEqual([soap]);
    expect((await stockList(pool, { filter: 'negative', costs: false })).rows.map((r) => r.id)).toEqual([tea]);

    // Debts = the till's ageing reports; statements = the till's statements.
    const cloudDebts = await debts(pool, now);
    const recv = runReport(ctx, { id: 'receivables_ageing' }).rows;
    const pay = runReport(ctx, { id: 'payables_ageing' }).rows;
    const asRows = (rows: readonly Record<string, unknown>[]) => rows.map((r) => ({ partyId: r.partyId, currency: r.currency, balance: r.balance, overdue: Number(r.b60) + Number(r.b90) })).sort((a, b) => String(a.partyId).localeCompare(String(b.partyId)));
    const pick = (role: string) => cloudDebts.filter((r) => r.role === role).map((r) => ({ partyId: r.partyId, currency: r.currency, balance: r.balance, overdue: r.overdue })).sort((a, b) => a.partyId.localeCompare(b.partyId));
    expect(pick('receivable')).toEqual(asRows(recv));
    expect(pick('payable')).toEqual(asRows(pay));
    expect(pick('receivable').map((r) => r.balance).sort((a, b) => a - b)).toEqual([600, 2_700]);

    const st = partyStatement(ctx, { partyId: cust1, currency: 'USD' });
    const p = await partyDetail(pool, cust1);
    expect(p!.statements).toHaveLength(1);
    expect(p!.statements[0]!.closing).toBe(st.closing);
    expect([...p!.statements[0]!.lines].reverse().map((l) => [l.debit, l.credit, l.balance])).toEqual(st.lines.map((l) => [l.debit, l.credit, l.balance]));
    await pool.end();
  }, 120_000);

  it('search folding in the database matches normalizeArabic', async () => {
    const pool = await freshCloud(`${SCHEMA}_aux`);
    const samples = ['صَابُونَة', 'أحمد إبراهيم آمنة ٱلقمر', 'مستشفى', 'مؤسسة شاطئ', 'رقم ٠١٢٣٤٥ و ۶۷۸۹', 'Laurel SOAP', 'كتـــاب'];
    for (const s of samples) {
      const r = await pool.query(`SELECT ${foldSql('$1::text')} AS f`, [s]);
      expect(r.rows[0].f, s).toBe(normalizeArabic(s));
    }
    await pool.end();
  });

  it('manager logins: rules, areas, new password ends sessions, owners stay', async () => {
    const pool = await freshCloud(`${SCHEMA}_aux`);
    await pool.query(`INSERT INTO auth_user (id, name, email, email_verified, role, username) VALUES ('own1', 'Aziz', 'azizadmin@owner.azizpos.invalid', true, 'owner', 'azizadmin')`);

    const code = async (p: Promise<unknown>) => p.then(() => 'ok', (e: unknown) => (e instanceof LoginError ? e.code : String(e)));
    expect(await code(createManager(pool, { username: 'ab', name: 'x', password: 'long-enough-pw', areas: [] }))).toBe('username');
    expect(await code(createManager(pool, { username: 'has space', name: 'x', password: 'long-enough-pw', areas: [] }))).toBe('username');
    expect(await code(createManager(pool, { username: 'store.mgr', name: 'x', password: 'short', areas: [] }))).toBe('password');
    const id = await createManager(pool, { username: 'Store.Mgr', name: 'Sami', password: 'long-enough-pw', areas: ['stock', 'nonsense', 'costs'] });
    expect(await code(createManager(pool, { username: 'store.mgr', name: 'y', password: 'long-enough-pw', areas: [] }))).toBe('taken');
    expect(await code(createManager(pool, { username: 'azizadmin', name: 'y', password: 'long-enough-pw', areas: [] }))).toBe('taken');

    let list = await listLogins(pool);
    expect(list.map((l) => [l.login, l.role, l.areas])).toEqual([
      ['azizadmin', 'owner', ['stock', 'sales', 'costs', 'debts']],
      ['store.mgr', 'manager', ['stock', 'costs']],
    ]);
    // The password works with Better Auth's own check.
    const cloudRequire = createRequire(path.resolve(__dirname, '../../cloud/package.json'));
    const { verifyPassword } = (await import(pathToFileURL(cloudRequire.resolve('better-auth/crypto')).href)) as { verifyPassword: (o: { hash: string; password: string }) => Promise<boolean> };
    const hash = (await pool.query(`SELECT password FROM auth_account WHERE user_id = $1`, [id])).rows[0].password as string;
    expect(await verifyPassword({ hash, password: 'long-enough-pw' })).toBe(true);

    await setManagerAreas(pool, id, ['sales']);
    list = await listLogins(pool);
    expect(list[1]!.areas).toEqual(['sales']);

    await pool.query(`INSERT INTO auth_session (id, expires_at, token, user_id) VALUES ('s1', now() + interval '1 day', 'tok', $1)`, [id]);
    expect(await code(setManagerPassword(pool, id, 'short'))).toBe('password');
    await setManagerPassword(pool, id, 'another-long-pw');
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM auth_session WHERE user_id = $1`, [id])).rows[0].n).toBe(0);

    expect(await code(setManagerAreas(pool, 'own1', []))).toBe('not_manager');
    expect(await code(removeManager(pool, 'own1'))).toBe('not_manager');
    expect(await code(removeManager(pool, 'nobody'))).toBe('not_found');
    await removeManager(pool, id);
    expect((await listLogins(pool)).map((l) => l.login)).toEqual(['azizadmin']);
    expect((await pool.query(`SELECT COUNT(*)::int AS n FROM auth_account WHERE user_id = $1`, [id])).rows[0].n).toBe(0);
    await pool.end();
  });
});
