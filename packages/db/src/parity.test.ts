/**
 * The SQLite (desktop) and Postgres (cloud) definitions of every synced table must
 * match: same columns, same nullability, compatible types. Sync payloads move rows
 * between them unchanged, so any drift would lose or corrupt data.
 */
import { describe, expect, it } from 'vitest';
import { getTableConfig as sqliteConfig } from 'drizzle-orm/sqlite-core';
import { getTableConfig as pgConfig } from 'drizzle-orm/pg-core';
import * as lite from './sqlite/schema';
import * as pg from './pg/schema';
import { INSERT_ONLY_ENTITIES } from './constants';

type Kind = 'int' | 'bool' | 'text' | 'json';

function liteKind(c: { columnType: string }): Kind {
  switch (c.columnType) {
    case 'SQLiteInteger':
    case 'SQLiteTimestamp':
      return 'int';
    case 'SQLiteBoolean':
      return 'bool';
    case 'SQLiteTextJson':
      return 'json';
    case 'SQLiteText':
      return 'text';
    default:
      throw new Error(`Unexpected SQLite column type ${c.columnType}`);
  }
}

function pgKind(c: { columnType: string }): Kind {
  switch (c.columnType) {
    case 'PgBigInt53':
      return 'int';
    case 'PgBoolean':
      return 'bool';
    case 'PgJsonb':
      return 'json';
    case 'PgText':
      return 'text';
    default:
      throw new Error(`Unexpected Postgres column type ${c.columnType}`);
  }
}

const COMMON = ['id', 'branchId', 'createdAt', 'createdBy', 'originDeviceId', 'updatedAt', 'deletedAt', 'serverSeq'];

describe('synced table parity', () => {
  it('both registries list the same entities', () => {
    expect(Object.keys(pg.SYNCED_TABLES).sort()).toEqual(Object.keys(lite.SYNCED_TABLES).sort());
  });

  for (const [entity, liteTable] of Object.entries(lite.SYNCED_TABLES)) {
    it(`${entity}: same columns, nullability and types`, () => {
      const pgTable = pg.SYNCED_TABLES[entity as keyof typeof pg.SYNCED_TABLES];
      const a = sqliteConfig(liteTable);
      const b = pgConfig(pgTable);
      expect(b.name).toBe(a.name);
      const describeCols = (cols: { name: string; notNull: boolean; columnType: string }[], kind: (c: { columnType: string }) => Kind) =>
        Object.fromEntries(cols.map((c) => [c.name, { notNull: c.notNull, kind: kind(c) }]));
      expect(describeCols(b.columns, pgKind)).toEqual(describeCols(a.columns, liteKind));
      for (const col of COMMON) expect(a.columns.map((c) => c.name)).toContain(col);
    });
  }

  it('every insert-only entity is a synced table', () => {
    for (const e of INSERT_ONLY_ENTITIES) expect(Object.keys(lite.SYNCED_TABLES)).toContain(e);
  });
});
