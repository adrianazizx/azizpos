import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openSqlite } from '../src/main/db/connection';
import { migrate } from '../src/main/db/migrations';
import { AppContext, type Clock } from '../src/main/services/context';
import { setupNewShop } from '../src/main/services/setup';
import { login, resetLoginFailures } from '../src/main/services/auth';
import { resetClockConfirmation } from '../src/main/services/clock';

export class TestClock implements Clock {
  constructor(public t = Date.UTC(2026, 10, 30, 9, 0, 0)) {}
  now(): number {
    return this.t;
  }
  advance(ms: number): void {
    this.t += ms;
  }
}

export function tempDir(prefix = 'azizpos-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function openTestApp(dir = tempDir(), clock = new TestClock()): AppContext {
  const dbFile = path.join(dir, 'shop.db');
  const sqlite = openSqlite(dbFile);
  migrate(sqlite);
  resetLoginFailures();
  resetClockConfirmation();
  return new AppContext(sqlite, clock, { dataDir: dir, dbFile, defaultBackupDir: path.join(dir, 'backups') });
}

export const OWNER = { username: 'owner', password: 'secret123', pin: '1234' };

/** A new shop, set up and logged in as the owner, at rate 115. */
export async function newShop(opts: { dir?: string; clock?: TestClock; deviceCode?: string; rateE4?: number } = {}): Promise<{ ctx: AppContext; clock: TestClock; dir: string }> {
  const dir = opts.dir ?? tempDir();
  const clock = opts.clock ?? new TestClock();
  const ctx = openTestApp(dir, clock);
  await setupNewShop(ctx, {
    shopNameAr: 'متجر الاختبار',
    shopNameEn: 'Test shop',
    ownerUsername: OWNER.username,
    ownerDisplayName: 'Owner',
    ownerPassword: OWNER.password,
    ownerPin: OWNER.pin,
    deviceCode: opts.deviceCode ?? 'T1',
    deviceName: 'Till 1',
    initialRateE4: opts.rateE4 ?? 1_150_000,
  });
  await login(ctx, { username: OWNER.username, secret: OWNER.password, kind: 'password' });
  return { ctx, clock, dir };
}
