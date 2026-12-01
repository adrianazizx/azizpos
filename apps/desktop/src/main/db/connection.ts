import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from '@azizpos/db/sqlite';

export type Sqlite = Database.Database;
export type Db = BetterSQLite3Database<typeof schema> & { $client: Sqlite };

/**
 * Open the shop database with the durability settings from spec §2:
 * WAL journal, synchronous=FULL (a confirmed document survives a power cut),
 * foreign keys on, and a busy timeout so background work never fails a sale.
 */
export function openSqlite(file: string, options: { readonly?: boolean } = {}): Sqlite {
  const sqlite = new Database(file, { readonly: options.readonly ?? false, fileMustExist: options.readonly ?? false });
  if (!options.readonly) {
    sqlite.pragma('journal_mode = WAL');
  }
  sqlite.pragma('synchronous = FULL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('cache_size = -16000'); // ~16 MB page cache; fine on 4 GB machines
  sqlite.pragma('temp_store = MEMORY');
  return sqlite;
}

export function wrapDrizzle(sqlite: Sqlite): Db {
  return drizzle({ client: sqlite, schema, casing: 'snake_case' }) as Db;
}

/** Quick integrity check run at every start-up. */
export function quickCheck(sqlite: Sqlite): { ok: boolean; messages: string[] } {
  const rows = sqlite.pragma('quick_check') as { quick_check: string }[];
  const messages = rows.map((r) => r.quick_check);
  return { ok: messages.length === 1 && messages[0] === 'ok', messages };
}

export function fullIntegrityCheck(sqlite: Sqlite): { ok: boolean; messages: string[] } {
  const rows = sqlite.pragma('integrity_check') as { integrity_check: string }[];
  const messages = rows.map((r) => r.integrity_check);
  return { ok: messages.length === 1 && messages[0] === 'ok', messages };
}
