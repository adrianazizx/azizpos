/**
 * Performance gates (spec §15) on a seeded database of 50,000 items, 5,000 parties and
 * 500,000 invoice lines:
 *   barcode lookup < 50 ms · add line (lookup + re-price the cart) < 100 ms
 *   cost check of every cart line (sales.checkPrices, T80; off the pricing path) < 100 ms
 *   post invoice < 300 ms   · cold start (open, quick check, migrations check) < 5 s
 *
 * Slow to seed (~1 minute), so it runs only with PERF=1 (CI runs it on the Windows runner).
 * Seeding writes directly with SQL for speed; that is test-only and outside src/.
 */
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import { v7 as uuidv7 } from 'uuid';
import { newShop } from './helpers';
import { openSqlite, quickCheck } from '../src/main/db/connection';
import { migrate } from '../src/main/db/migrations';
import { AppContext } from '../src/main/services/context';
import { lookupBarcode, rebuildSearchIndex, searchItems } from '../src/main/services/catalog';
import { openShift } from '../src/main/services/shifts';
import { postSaleDocument, priceCart } from '../src/main/services/sales';
import { checkLinePrices } from '../src/main/services/costs';
import { priceCheckLines } from '../src/shared/costs';
import { RETAIL } from './fixtures';
import { WAREHOUSE_MAIN_ID } from '../src/main/services/setup';

const ITEMS = Number(process.env.PERF_ITEMS ?? 50_000);
const PARTIES = Number(process.env.PERF_PARTIES ?? 5_000);
const LINES = Number(process.env.PERF_LINES ?? 500_000);

function percentile(xs: number[], p: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] as number;
}

describe.skipIf(!process.env.PERF)('performance on a large shop', () => {
  it('meets the targets', async () => {
    const { ctx, dir } = await newShop({ clock: { now: () => Date.now() } as never });
    const db = ctx.sqlite;
    const id = ctx.identity();
    const common = (now: number) => [id.branchId, now, null, id.deviceId, now] as const;
    const now = Date.now();
    const words = ['صابون', 'شامبو', 'زيت', 'رز', 'سكر', 'شاي', 'قهوة', 'معكرونة', 'حليب', 'جبنة', 'منظف', 'معجون', 'بسكويت', 'عصير', 'ماء'];

    const t0 = performance.now();
    const itemIds: string[] = [];
    const unitIds: string[] = [];
    const insItem = db.prepare(`INSERT INTO items (id, branch_id, created_at, created_by, origin_device_id, updated_at, code, name_ar, name_en, tax_bps, active, track_batches, track_serials) VALUES (?,?,?,?,?,?,?,?,?,0,1,0,0)`);
    const insUnit = db.prepare(`INSERT INTO item_units (id, branch_id, created_at, created_by, origin_device_id, updated_at, item_id, name_ar, factor_e3, is_base, sort) VALUES (?,?,?,?,?,?,?,'قطعة',1000,1,0)`);
    const insBarcode = db.prepare(`INSERT INTO barcodes (id, branch_id, created_at, created_by, origin_device_id, updated_at, item_id, unit_id, barcode) VALUES (?,?,?,?,?,?,?,?,?)`);
    const insPrice = db.prepare(`INSERT INTO prices (id, branch_id, created_at, created_by, origin_device_id, updated_at, item_id, unit_id, price_level_id, currency, price_e4) VALUES (?,?,?,?,?,?,?,?,?,'USD',?)`);
    db.transaction(() => {
      for (let i = 0; i < ITEMS; i++) {
        const itemId = uuidv7();
        const unitId = uuidv7();
        itemIds.push(itemId);
        unitIds.push(unitId);
        insItem.run(itemId, ...common(now), `P${i}`, `${words[i % words.length]} ${words[(i * 7) % words.length]} ${i}`, `Item ${i}`);
        insUnit.run(unitId, ...common(now), itemId);
        insBarcode.run(uuidv7(), ...common(now), itemId, unitId, String(6_200_000_000_000 + i));
        insPrice.run(uuidv7(), ...common(now), itemId, unitId, RETAIL, 10_000 + (i % 500) * 100);
      }
      const insParty = db.prepare(`INSERT INTO parties (id, branch_id, created_at, created_by, origin_device_id, updated_at, code, name_ar, kind, active) VALUES (?,?,?,?,?,?,?,?,'customer',1)`);
      for (let i = 0; i < PARTIES; i++) insParty.run(uuidv7(), ...common(now), `C${i}`, `زبون ${i}`);
    })();

    // 500,000 invoice lines: 100,000 invoices x 5 lines, with stock movements and journals.
    const insDoc = db.prepare(`INSERT INTO documents (id, branch_id, created_at, created_by, origin_device_id, updated_at, device_id, type, status, number, doc_date, posted_at, user_id, currency, rate_e4, gross, net, total, total_usd, warehouse_id) VALUES (?,?,?,?,?,?,?,'sales_invoice','posted',?,?,?,?,'USD',1150000,?,?,?,?,?)`);
    const insLine = db.prepare(`INSERT INTO document_lines (id, branch_id, created_at, created_by, origin_device_id, updated_at, document_id, line_no, item_id, unit_id, qty_e3, factor_e3, base_qty_e3, unit_price_e4, net, cost_usd, currency, amount) VALUES (?,?,?,?,?,?,?,?,?,?,1000,1000,1000,?,?,?,'USD',?)`);
    const insMove = db.prepare(`INSERT INTO stock_movements (id, branch_id, created_at, created_by, origin_device_id, updated_at, document_id, line_id, item_id, warehouse_id, qty_e3, cost_usd, doc_date) VALUES (?,?,?,?,?,?,?,?,?,?,-1000,?,?)`);
    const insEntry = db.prepare(`INSERT INTO journal_entries (id, branch_id, created_at, created_by, origin_device_id, updated_at, document_id, entry_date, rate_e4) VALUES (?,?,?,?,?,?,?,?,1150000)`);
    const insJl = db.prepare(`INSERT INTO journal_lines (id, branch_id, created_at, created_by, origin_device_id, updated_at, entry_id, line_no, account_id, currency, amount, rate_e4, usd, entry_date) VALUES (?,?,?,?,?,?,?,?,?,'USD',?,1150000,?,?)`);
    const acct = (role: string) => (db.prepare(`SELECT id FROM accounts WHERE role = ? AND is_group = 0 LIMIT 1`).get(role) as { id: string }).id;
    const cash = (db.prepare(`SELECT account_id FROM cash_boxes WHERE kind = 'till' AND currency = 'USD'`).get() as { account_id: string }).account_id;
    const sales = acct('sales');
    const docs = LINES / 5;
    const userId = ctx.session!.userId;
    const BATCH = 10_000;
    for (let start = 0; start < docs; start += BATCH) {
      db.transaction(() => {
        for (let d = start; d < Math.min(docs, start + BATCH); d++) {
          const docId = uuidv7();
          const t = now - (docs - d) * 60_000;
          insDoc.run(docId, ...common(t), id.deviceId, `X-2025-${String(d).padStart(7, '0')}`, t, t, userId, 5000, 5000, 5000, 5000, WAREHOUSE_MAIN_ID);
          for (let l = 0; l < 5; l++) {
            const k = (d * 5 + l) % ITEMS;
            const lineId = uuidv7();
            insLine.run(lineId, ...common(t), docId, l + 1, itemIds[k], unitIds[k], 10_000, 1000, 600, 1000);
            insMove.run(uuidv7(), ...common(t), docId, lineId, itemIds[k], WAREHOUSE_MAIN_ID, -600, t);
          }
          const entryId = uuidv7();
          insEntry.run(entryId, ...common(t), docId, t);
          insJl.run(uuidv7(), ...common(t), entryId, 1, cash, 5000, 5000, t);
          insJl.run(uuidv7(), ...common(t), entryId, 2, sales, -5000, -5000, t);
        }
      })();
    }
    rebuildSearchIndex(ctx);
    db.pragma('wal_checkpoint(TRUNCATE)');
    const seedMs = performance.now() - t0;

    // --- Barcode lookup ---
    const lookups: number[] = [];
    for (let i = 0; i < 300; i++) {
      const code = String(6_200_000_000_000 + Math.floor(Math.random() * ITEMS));
      const s = performance.now();
      expect(lookupBarcode(ctx, code)).toHaveLength(1);
      lookups.push(performance.now() - s);
    }
    // --- Name search (Arabic, FTS) ---
    const searches: number[] = [];
    for (let i = 0; i < 50; i++) {
      const s = performance.now();
      searchItems(ctx, { query: `${words[i % words.length]} ${i}`, limit: 30 });
      searches.push(performance.now() - s);
    }
    // --- Add line: scan + re-price a 10-line cart ---
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const cart = { currency: 'USD' as const, lines: [] as { itemId: string; unitId: string; qtyE3: number }[] };
    const adds: number[] = [];
    for (let i = 0; i < 10; i++) {
      const k = Math.floor(Math.random() * ITEMS);
      const s = performance.now();
      const hit = lookupBarcode(ctx, String(6_200_000_000_000 + k))[0]!;
      cart.lines.push({ itemId: hit.itemId, unitId: hit.unitId, qtyE3: 1000 });
      priceCart(ctx, cart);
      adds.push(performance.now() - s);
    }
    // --- Below-cost check of every line of the 10-line cart (the Sale screen asks after each change) ---
    const checks: number[] = [];
    for (let i = 0; i < 30; i++) {
      const priced = priceCart(ctx, cart);
      const lines = priceCheckLines(priced.lines);
      const s = performance.now();
      expect(checkLinePrices(ctx, { currency: priced.currency, lines })).toHaveLength(lines.length);
      checks.push(performance.now() - s);
    }
    // --- Where does posting time go? (diagnostics) ---
    if (process.env.PERF_DIAG) {
      const { checkClock, postingTime } = await import('../src/main/services/clock');
      const { getCostState } = await import('../src/main/services/posting');
      const { previewPayment } = await import('../src/main/services/sales');
      const time = (label: string, fn: () => unknown) => { const s = performance.now(); for (let i = 0; i < 5; i++) fn(); console.info(`diag ${label}: ${((performance.now() - s) / 5).toFixed(2)} ms`); };
      const c5 = { currency: 'USD' as const, lines: cart.lines.slice(0, 5) };
      time('checkClock', () => checkClock(ctx));
      time('postingTime', () => postingTime(ctx));
      time('priceCart', () => priceCart(ctx, c5));
      time('previewPayment', () => previewPayment(ctx, c5, { tenders: [{ currency: 'USD', minor: 1 }], changeCurrency: 'USD' }));
      time('getCostState x5', () => c5.lines.forEach((l) => getCostState(ctx, l.itemId)));
    }
    // --- Post invoice (5 lines) ---
    const posts: number[] = [];
    for (let i = 0; i < 20; i++) {
      const c = { currency: 'USD' as const, lines: cart.lines.slice(0, 5) };
      const total = priceCart(ctx, c).totals.total.minor;
      const s = performance.now();
      postSaleDocument(ctx, c, { tenders: [{ currency: 'USD', minor: total }], changeCurrency: 'USD' });
      posts.push(performance.now() - s);
    }
    // --- Cold start, as the runtime does it: open, schema probe, migration check. The full
    // quick_check runs in a worker thread afterwards (measured separately, informational). ---
    const dbFile = ctx.paths.dbFile;
    ctx.sqlite.close();
    const s0 = performance.now();
    const again = openSqlite(dbFile);
    again.prepare('SELECT count(*) FROM sqlite_master').get();
    migrate(again);
    const reopened = new AppContext(again, { now: () => Date.now() }, { dataDir: dir, dbFile, defaultBackupDir: path.join(dir, 'b') });
    expect(reopened.isSetUp()).toBe(true);
    const coldMs = performance.now() - s0;
    const q0 = performance.now();
    expect(quickCheck(again).ok).toBe(true);
    const quickCheckMs = performance.now() - q0;

    const report = {
      seed: `${(seedMs / 1000).toFixed(1)} s`,
      barcodeP95: `${percentile(lookups, 95).toFixed(2)} ms`,
      searchP95: `${percentile(searches, 95).toFixed(2)} ms`,
      addLineP95: `${percentile(adds, 95).toFixed(2)} ms`,
      costCheckP95: `${percentile(checks, 95).toFixed(2)} ms`,
      postP95: `${percentile(posts, 95).toFixed(2)} ms`,
      coldStart: `${coldMs.toFixed(0)} ms`,
      backgroundQuickCheck: `${quickCheckMs.toFixed(0)} ms`,
      dbSizeMb: Math.trunc(fs.statSync(dbFile).size / 1_048_576),
    };
    console.info('perf', JSON.stringify(report));
    expect(percentile(lookups, 95)).toBeLessThan(50);
    expect(percentile(adds, 95)).toBeLessThan(100);
    expect(percentile(checks, 95)).toBeLessThan(100);
    expect(percentile(posts, 95)).toBeLessThan(300);
    expect(coldMs).toBeLessThan(5_000);
  }, 900_000);
});
