/**
 * Spec §15: kill the process at random points while posting, at least 100 times; the
 * database must always be consistent with no half-posted document.
 *
 * A SIGKILL stops the process instantly (no cleanup, no flush from our side). It proves the
 * transaction design (atomicity). Durability against a real power loss additionally depends
 * on the disk honouring fsync; see docs/ARCHITECTURE.md.
 */
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';
import { newShop, tempDir } from './helpers';
import { baseUnitOf, makeItem } from './fixtures';
import { openShift } from '../src/main/services/shifts';
import { openSqlite, quickCheck } from '../src/main/db/connection';
import { postAdjustmentDocument } from '../src/main/services/inventory';

const require = createRequire(import.meta.url);
const ITERATIONS = Number(process.env.POWERCUT_ITERATIONS ?? 100);

function check(dbFile: string): string[] {
  const db = openSqlite(dbFile);
  const problems: string[] = [];
  try {
    if (!quickCheck(db).ok) problems.push('quick_check failed');
    const q = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
    if (q(`SELECT COUNT(*) n FROM documents d WHERE type = 'sales_invoice' AND (SELECT COUNT(*) FROM document_lines l WHERE l.document_id = d.id) <> 2`)) problems.push('document with missing lines');
    if (q(`SELECT COUNT(*) n FROM documents d WHERE NOT EXISTS (SELECT 1 FROM journal_entries e WHERE e.document_id = d.id)`)) problems.push('document without journal entry');
    if (q(`SELECT COUNT(*) n FROM documents d WHERE type = 'sales_invoice' AND (SELECT COUNT(*) FROM stock_movements m WHERE m.document_id = d.id) <> 2`)) problems.push('document with missing stock movements');
    if (q(`SELECT COUNT(*) n FROM documents d WHERE type = 'sales_invoice' AND NOT EXISTS (SELECT 1 FROM document_payments p WHERE p.document_id = d.id)`)) problems.push('document without payments');
    if (q(`SELECT COUNT(*) n FROM (SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(usd) <> 0)`)) problems.push('unbalanced journal entry');
    if (q(`SELECT COUNT(*) n FROM journal_entries e WHERE NOT EXISTS (SELECT 1 FROM journal_lines l WHERE l.entry_id = e.id) AND e.document_id IN (SELECT id FROM documents WHERE type = 'sales_invoice')`)) problems.push('entry without lines');
    // Every synced row created has its outbox record, and vice versa.
    for (const t of ['documents', 'document_lines', 'document_payments', 'stock_movements', 'journal_entries', 'journal_lines']) {
      const rows = q(`SELECT COUNT(*) n FROM ${t}`);
      const out = q(`SELECT COUNT(*) n FROM outbox WHERE entity = '${t}' AND op = 'insert'`);
      if (rows !== out) problems.push(`${t}: ${rows} rows but ${out} outbox records`);
    }
    // Numbers are gapless.
    const nums = (db.prepare(`SELECT number FROM documents WHERE type = 'sales_invoice' ORDER BY number`).all() as { number: string }[]).map((r) => Number(r.number.split('-')[2]));
    nums.forEach((n, i) => {
      if (n !== i + 1) problems.push(`numbering gap at ${i + 1}`);
    });
    const counter = db.prepare(`SELECT next FROM doc_counters WHERE type = 'sales_invoice'`).get() as { next: number } | undefined;
    if (counter && counter.next !== nums.length + 1) problems.push(`counter ${counter.next} vs ${nums.length} documents`);
  } finally {
    db.close();
  }
  return problems;
}

describe('power-cut', () => {
  it(`survives ${ITERATIONS} hard kills while posting`, async () => {
    const out = path.join(tempDir('azizpos-powercut-'), 'child.cjs');
    await build({
      entryPoints: [path.join(__dirname, 'powercut/child.ts')],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node24',
      outfile: out,
      external: ['better-sqlite3', '@node-rs/argon2', 'electron'],
      logLevel: 'silent',
    });

    const { ctx, dir } = await newShop({ clock: { now: () => Date.now(), advance: () => undefined, t: 0 } as never });
    const item = makeItem(ctx, { code: 'P', nameAr: 'منتج', priceUsdE4: 25_000 });
    postAdjustmentDocument(ctx, { kind: 'opening', lines: [{ itemId: item, deltaQtyE3: 1_000_000, costUsd: 150_000 }] });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const unit = baseUnitOf(ctx, item);
    const dbFile = ctx.paths.dbFile;
    ctx.sqlite.close();

    const electron = require('electron') as unknown as string;
    for (let i = 0; i < ITERATIONS; i++) {
      await new Promise<void>((resolve, reject) => {
        const child = spawn(electron, [out, dbFile, item, unit], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', NODE_PATH: path.join(__dirname, '../node_modules') }, stdio: ['ignore', 'pipe', 'pipe'] });
        let err = '';
        child.stderr.on('data', (d) => (err += String(d)));
        child.stdout.on('data', (d) => {
          if (String(d).includes('ready')) setTimeout(() => child.kill('SIGKILL'), 5 + Math.floor(Math.random() * 120));
        });
        child.on('exit', (code, signal) => (signal === 'SIGKILL' || child.killed ? resolve() : reject(new Error(`child exited ${code}: ${err}`))));
      });
      const problems = check(dbFile);
      expect(problems, `after kill #${i + 1}`).toEqual([]);
    }
    const db = openSqlite(dbFile);
    const posted = (db.prepare(`SELECT COUNT(*) n FROM documents WHERE type = 'sales_invoice'`).get() as { n: number }).n;
    db.close();
    expect(posted).toBeGreaterThan(ITERATIONS / 2);
    void dir;
  }, 600_000);
});
