/**
 * Architecture rule (spec §12): ONLY the repository layer (src/main/repo/) may write to
 * synced tables, so every change is captured in the outbox. This test scans the source and
 * fails on any insert/update/delete of a synced table anywhere else — via Drizzle or raw SQL.
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { getTableConfig } from 'drizzle-orm/sqlite-core';
import * as schema from '@azizpos/db/sqlite';

const SRC = path.resolve(__dirname, '../src');
const ALLOWED_DIR = path.join(SRC, 'main', 'repo');

const syncedExportNames = Object.entries(schema)
  .filter(([, v]) => Object.values(schema.SYNCED_TABLES).includes(v as never))
  .map(([k]) => k);
const syncedSqlNames = Object.values(schema.SYNCED_TABLES).map((t) => getTableConfig(t).name);

export function findViolations(source: string): string[] {
  const out: string[] = [];
  const drizzleWrite = new RegExp(`\\.(insert|update|delete)\\(\\s*(${syncedExportNames.join('|')})\\b`, 'g');
  for (const m of source.matchAll(drizzleWrite)) out.push(m[0]);
  const sqlWrite = new RegExp(`\\b(INSERT\\s+(?:OR\\s+\\w+\\s+)?INTO|UPDATE|DELETE\\s+FROM|REPLACE\\s+INTO)\\s+[\`"']?(${syncedSqlNames.join('|')})\\b`, 'g'); // SQL keywords are uppercase by convention (CLAUDE.md)
  for (const m of source.matchAll(sqlWrite)) out.push(m[0]);
  return out;
}

function walk(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return /\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.test.ts') ? [p] : [];
  });
}

describe('architecture', () => {
  it('the detector catches Drizzle and raw SQL writes', () => {
    expect(findViolations('db.insert(items).values({})')).toHaveLength(1);
    expect(findViolations('ctx.db.update(journalLines).set({})')).toHaveLength(1);
    expect(findViolations("sqlite.prepare('UPDATE documents SET x = 1')")).toHaveLength(1);
    expect(findViolations('INSERT OR REPLACE INTO `stock_movements` VALUES')).toHaveLength(1);
    expect(findViolations('db.insert(outbox).values({})')).toHaveLength(0);
    expect(findViolations('db.select().from(items)')).toHaveLength(0);
  });

  it('no code outside src/main/repo writes to synced tables', () => {
    const violations = walk(SRC)
      .filter((f) => !f.startsWith(ALLOWED_DIR + path.sep))
      .flatMap((f) => findViolations(fs.readFileSync(f, 'utf8')).map((v) => `${path.relative(SRC, f)}: ${v}`));
    expect(violations).toEqual([]);
  });

  it('the renderer never imports main-process or native modules', () => {
    const renderer = path.join(SRC, 'renderer');
    if (!fs.existsSync(renderer)) return;
    const bad = walk(renderer).filter((f) => /from ['"](better-sqlite3|electron|node:|fs|path|drizzle-orm|.*\/main\/)/.test(fs.readFileSync(f, 'utf8')));
    expect(bad).toEqual([]);
  });
});
