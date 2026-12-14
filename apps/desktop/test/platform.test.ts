import { describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { outbox } from '@azizpos/db/sqlite';
import { newShop, OWNER, openTestApp, tempDir } from './helpers';
import { login, logout, approve, saveUser } from '../src/main/services/auth';
import { currentRate, setRate } from '../src/main/services/rates';
import { checkClock, confirmClock, guardClock, recordServerTime } from '../src/main/services/clock';
import { nextDocumentNumber } from '../src/main/services/numbering';
import { roleIdForKey, tillName } from '../src/main/services/setup';
import { currentSchemaVersion, migrate, NewerSchemaError, SCHEMA_VERSION } from '../src/main/db/migrations';
import { openSqlite } from '../src/main/db/connection';
import { InsertOnlyError } from '../src/main/repo/repo';
import path from 'node:path';

describe('database', () => {
  it('runs with WAL, synchronous=FULL and foreign keys on', async () => {
    const { ctx } = await newShop();
    expect(ctx.sqlite.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(ctx.sqlite.pragma('synchronous', { simple: true })).toBe(2); // FULL
    expect(ctx.sqlite.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('refuses a database with a newer schema', () => {
    const dir = tempDir();
    const file = path.join(dir, 'x.db');
    const db = openSqlite(file);
    migrate(db);
    expect(currentSchemaVersion(db)).toBe(SCHEMA_VERSION);
    db.prepare('INSERT INTO __migrations (idx, tag, applied_at) VALUES (?, ?, ?)').run(SCHEMA_VERSION, 'future', 0);
    expect(() => migrate(db)).toThrow(NewerSchemaError);
  });

  it('calls the backup hook only when there is something to migrate', () => {
    const db = openSqlite(path.join(tempDir(), 'y.db'));
    let calls = 0;
    migrate(db, () => calls++);
    migrate(db, () => calls++);
    expect(calls).toBe(1);
  });
});

describe('setup, login and audit', () => {
  it('seeds the shop and logs the owner in', async () => {
    const { ctx } = await newShop();
    expect(ctx.session?.roleKey).toBe('owner');
    expect(ctx.identity().deviceCode).toBe('T1');
    const accountsCount = ctx.sqlite.prepare('SELECT count(*) n FROM accounts').get() as { n: number };
    expect(accountsCount.n).toBeGreaterThan(30);
    const boxes = ctx.sqlite.prepare('SELECT kind, currency FROM cash_boxes ORDER BY kind, currency').all();
    expect(boxes).toEqual([
      { kind: 'safe', currency: 'SYP' },
      { kind: 'safe', currency: 'USD' },
      { kind: 'till', currency: 'SYP' },
      { kind: 'till', currency: 'USD' },
    ]);
  });

  it('PIN login, failed logins are audited and lock after 5 tries', async () => {
    const { ctx } = await newShop();
    logout(ctx);
    await expect(login(ctx, { username: 'owner', secret: OWNER.pin, kind: 'pin' })).resolves.toMatchObject({ username: 'owner' });
    logout(ctx);
    for (let i = 0; i < 5; i++) await expect(login(ctx, { username: 'owner', secret: '0000', kind: 'pin' })).rejects.toMatchObject({ code: 'errors.login_failed' });
    await expect(login(ctx, { username: 'owner', secret: OWNER.pin, kind: 'pin' })).rejects.toMatchObject({ code: 'errors.login_locked' });
    const fails = ctx.sqlite.prepare("SELECT count(*) n FROM audit_log WHERE action = 'auth.login_failed'").get() as { n: number };
    expect(fails.n).toBe(5);
  });

  it('a cashier cannot set the rate, but can with a manager approval (audited)', async () => {
    const { ctx } = await newShop();
    await saveUser(ctx, { username: 'cash1', displayName: 'Cashier', roleId: roleIdForKey('cashier'), password: 'cashier1', pin: '5555' });
    logout(ctx);
    await login(ctx, { username: 'cash1', secret: '5555', kind: 'pin' });
    expect(() => setRate(ctx, { rateE4: 1_200_000 })).toThrow(/permission/);
    const approval = await approve(ctx, { username: 'owner', secret: OWNER.pin, permission: 'rate.set' });
    setRate(ctx, { rateE4: 1_200_000 }, approval);
    expect(currentRate(ctx)?.rateE4).toBe(1_200_000);
    const audit = ctx.sqlite.prepare("SELECT approved_by, details FROM audit_log WHERE action = 'rate.set'").get() as { approved_by: string; details: string };
    expect(audit.approved_by).toBeTruthy();
    expect(JSON.parse(audit.details)).toMatchObject({ oldRateE4: 1_150_000, newRateE4: 1_200_000, changeBps: 435 });
  });
});

describe('outbox and immutability', () => {
  it('every synced write appends an outbox row in the same transaction', async () => {
    const { ctx } = await newShop();
    const before = ctx.repo.pendingCount();
    const item = ctx.repo.insert('items', { code: 'A1', nameAr: 'صابون', taxBps: 0, active: true, trackBatches: false, trackSerials: false });
    ctx.repo.update('items', item.id, { nameAr: 'صابون غار' });
    ctx.repo.update('items', item.id, { nameAr: 'صابون غار' }); // no change -> no outbox row
    ctx.repo.softDelete('items', item.id);
    expect(ctx.repo.pendingCount()).toBe(before + 3);
    const last = ctx.db.select().from(outbox).orderBy(sql`seq desc`).limit(2).all();
    expect(last.map((r) => r.op)).toEqual(['delete', 'update']);
    expect(last[1]!.payload).toMatchObject({ nameAr: 'صابون غار' });
    // A failing transaction leaves neither the row nor the outbox entry.
    const n = ctx.repo.pendingCount();
    expect(() =>
      ctx.repo.tx(() => {
        ctx.repo.insert('items', { code: 'B', nameAr: 'x', taxBps: 0, active: true, trackBatches: false, trackSerials: false });
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(ctx.repo.pendingCount()).toBe(n);
  });

  it('insert-only rows cannot be updated or deleted, by code or by SQL', async () => {
    const { ctx } = await newShop();
    const rate = currentRate(ctx)!;
    expect(() => ctx.repo.update('exchange_rates', rate.id, { rateE4: 1 } as never)).toThrow(InsertOnlyError);
    expect(() => ctx.repo.softDelete('exchange_rates', rate.id)).toThrow(InsertOnlyError);
    expect(() => ctx.sqlite.prepare('UPDATE exchange_rates SET rate_e4 = 1').run()).toThrow(/insert-only/);
    expect(() => ctx.sqlite.prepare('DELETE FROM exchange_rates').run()).toThrow(/insert-only/);
    // Only the server sequence may be stamped.
    expect(() => ctx.sqlite.prepare('UPDATE exchange_rates SET server_seq = 5').run()).not.toThrow();
  });
});

describe('numbering and clock guard', () => {
  it('numbers are gapless per device, type and year', async () => {
    const { ctx } = await newShop();
    const d = Date.UTC(2026, 5, 1);
    expect(nextDocumentNumber(ctx, 'sales_invoice', d)).toBe('T1-2026-000001');
    expect(nextDocumentNumber(ctx, 'sales_invoice', d)).toBe('T1-2026-000002');
    expect(nextDocumentNumber(ctx, 'purchase_invoice', d)).toBe('T1-2026-000001');
    expect(nextDocumentNumber(ctx, 'sales_invoice', Date.UTC(2027, 0, 2))).toBe('T1-2027-000001');
  });

  it('blocks posting when the server reported a large clock difference until a manager confirms', async () => {
    const { ctx, clock } = await newShop();
    expect(checkClock(ctx).ok).toBe(true);
    recordServerTime(ctx, clock.now() - 2 * 86_400_000, clock.now());
    expect(() => guardClock(ctx)).toThrow(/clock/);
    confirmClock(ctx);
    expect(() => guardClock(ctx)).not.toThrow();
  });

  it('an unset-up app reports it', () => {
    const ctx = openTestApp();
    expect(ctx.isSetUp()).toBe(false);
    expect(() => ctx.identity()).toThrow();
  });
});

describe('till cash-box names', () => {
  it('do not repeat صندوق / Till when the device name already has it', () => {
    expect(tillName('الصندوق ١', 'ar', 'T1')).toBe('الصندوق ١');
    expect(tillName('صندوق المدخل', 'ar', 'T2')).toBe('صندوق المدخل');
    expect(tillName('Front', 'ar', 'T1')).toBe('صندوق Front');
    expect(tillName('Till 1', 'en', 'T1')).toBe('Till 1');
    expect(tillName('Front', 'en', 'T1')).toBe('Till Front');
    expect(tillName('الصندوق ١', 'en', 'T1')).toBe('Till T1');
  });
});
