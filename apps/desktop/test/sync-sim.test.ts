/**
 * Sync simulation (spec §15): several real tills (SQLite, the real repository and sync store)
 * and a REAL Postgres server run random interleavings of offline edits, duplicate deliveries,
 * lost acknowledgements and server crashes mid-push. Then every till syncs until quiet.
 *
 * Asserts: all tills and the cloud converge (every synced table identical), nothing is lost
 * (every change made on a till is in the cloud's change log), and replays change nothing.
 *
 * Needs TEST_DATABASE_URL (CI provides a Postgres service). Skipped without it.
 */
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { SYNCED_TABLES } from '@azizpos/db/sqlite';
import { applySqlMigrations, createEnrolmentCode, dumpEntity, enrol as serverEnrol, handlePull, handlePush, handleSnapshot, SyncHttpError, type DeviceAuth } from '@azizpos/sync/server';
import { SyncEngine, type Transport } from '@azizpos/sync';
import type { PushRequest } from '@azizpos/schema';
import { newShop, openTestApp, tempDir, TestClock, OWNER } from './helpers';
import { baseUnitOf, makeItem, RETAIL } from './fixtures';
import { createSyncStore, enrol, finishJoin, type TokenVault } from '../src/main/services/sync';
import { login } from '../src/main/services/auth';
import { saveItem, getItem } from '../src/main/services/catalog';
import { saveParty } from '../src/main/services/parties';
import { setRate } from '../src/main/services/rates';
import { openShift } from '../src/main/services/shifts';
import { postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import type { AppContext } from '../src/main/services/context';
import { MAIN_BRANCH_ID } from '../src/main/services/ids';

const DB_URL = process.env.TEST_DATABASE_URL;
const ROUNDS = Number(process.env.SYNC_SIM_ROUNDS ?? 60);
const SEED = Number(process.env.SYNC_SIM_SEED ?? 20261201);

/** Small deterministic PRNG so a failing run can be replayed with the same seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class NetworkDown extends Error {
  constructor() {
    super('network down (simulated)');
  }
}

/** In-process transport with faults: network down, lost responses, duplicate deliveries, crashes before commit. */
function faultyTransport(pool: pg.Pool, device: () => DeviceAuth, random: () => number, faults: { enabled: boolean }): Transport {
  const crashPool = {
    connect: async () => {
      const client = await pool.connect();
      const original = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      const patched = client as unknown as { query: unknown; release: (e?: unknown) => void };
      patched.query = (...args: unknown[]) => {
        if (args[0] === 'COMMIT' && faults.enabled && random() < 0.1) return Promise.reject(new Error('server crashed before commit (simulated)'));
        return original(...args);
      };
      // Pooled connections are reused: undo the patch when this one goes back to the pool.
      const release = client.release.bind(client);
      patched.release = (e?: unknown) => {
        patched.query = original;
        release(e as Error | undefined);
      };
      return client;
    },
    query: pool.query.bind(pool),
  } as unknown as pg.Pool;
  return {
    async push(req: PushRequest) {
      if (faults.enabled && random() < 0.1) throw new NetworkDown();
      const res = await handlePush(crashPool, device(), req, Date.now());
      if (faults.enabled && random() < 0.15) await handlePush(pool, device(), req, Date.now()); // duplicate delivery
      if (faults.enabled && random() < 0.1) throw new NetworkDown(); // response lost after commit
      return res;
    },
    async pull(since, limit) {
      if (faults.enabled && random() < 0.1) throw new NetworkDown();
      return handlePull(pool, device(), since, limit, Date.now());
    },
    async snapshot(q) {
      return handleSnapshot(pool, q, Date.now());
    },
  };
}

interface Till {
  name: string;
  ctx: AppContext;
  engine: SyncEngine;
  auth: DeviceAuth;
}

function memoryVault(): TokenVault & { token: string | null } {
  return { token: null, get() { return this.token; }, set(t) { this.token = t; }, clear() { this.token = null; } };
}

const newCode = (pool: pg.Pool) => createEnrolmentCode(pool, { branchId: MAIN_BRANCH_ID, deviceName: 'Till', createdBy: 'test', now: Date.now() });

/** Enrol through the real server function, answering the way the route handler does. */
async function enrolInProcess(pool: pg.Pool, ctx: AppContext, vault: TokenVault, code?: string): Promise<void> {
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    const zlib = await import('node:zlib');
    const body = JSON.parse(zlib.gunzipSync(init.body as Uint8Array).toString('utf8'));
    try {
      return new Response(JSON.stringify(await serverEnrol(pool, body, Date.now())), { status: 200 });
    } catch (e) {
      if (!(e instanceof SyncHttpError)) throw e;
      return new Response(JSON.stringify({ error: e.message, code: e.code }), { status: e.status });
    }
  }) as unknown as typeof fetch;
  await enrol(ctx, { apiUrl: 'http://test', code: code ?? (await newCode(pool)), appVersion: 'test', vault, fetchImpl });
}

async function dumpDevice(ctx: AppContext, entity: string): Promise<Record<string, unknown>[]> {
  const rows = ctx.db.select().from(SYNCED_TABLES[entity as keyof typeof SYNCED_TABLES] as never).all() as Record<string, unknown>[];
  return rows.sort((a, b) => String(a.id).localeCompare(String(b.id)));
}

const strip = (rows: Record<string, unknown>[]) => rows.map(({ serverSeq: _s, ...r }) => r);

describe.skipIf(!DB_URL)('sync simulation against real Postgres', () => {
  it(`converges after ${ROUNDS} random rounds with faults (seed ${SEED})`, async () => {
    const random = rng(SEED);
    const pool = new pg.Pool({ connectionString: DB_URL, max: 6 });
    await pool.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    const migrationsDir = path.resolve(__dirname, '../../cloud/drizzle');
    await applySqlMigrations(pool, fs.readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(migrationsDir, f), 'utf8')));

    const faults = { enabled: true };
    const tills: Till[] = [];

    // An empty cloud refuses a fresh till (it would download no users) and leaves the code unused.
    const earlyCode = await newCode(pool);
    const tooEarly = openTestApp(tempDir(), { now: () => Date.now() } as never);
    await expect(enrolInProcess(pool, tooEarly, memoryVault(), earlyCode)).rejects.toMatchObject({ code: 'errors.enrol_no_shop' });
    expect(tooEarly.isSetUp()).toBe(false);
    expect((await pool.query('SELECT used_at FROM enrolment_codes')).rows).toEqual([{ used_at: null }]);

    // Till A: set up offline as a new shop, then enrolled keeping its identity.
    const a = await newShop({ clock: new TestClock(Date.now()) as never });
    (a.ctx as unknown as { clock: { now: () => number } }).clock.now = () => Date.now();
    const soap = makeItem(a.ctx, { code: 'S', nameAr: 'صابون', priceUsdE4: 25_000, barcode: '111' });
    postAdjustmentDocument(a.ctx, { kind: 'opening', lines: [{ itemId: soap, deltaQtyE3: 500_000, costUsd: 75_000 }] });
    const vaultA = memoryVault();
    await enrolInProcess(pool, a.ctx, vaultA);
    const addTill = (name: string, ctx: AppContext) => {
      const auth: DeviceAuth = { deviceId: ctx.identity().deviceId, branchId: ctx.identity().branchId, code: ctx.identity().deviceCode };
      const engine = new SyncEngine({ transport: faultyTransport(pool, () => auth, random, faults), store: createSyncStore(ctx), appVersion: 'test', now: () => Date.now() });
      tills.push({ name, ctx, engine, auth });
    };
    addTill('A', a.ctx);
    faults.enabled = false;
    await tills[0]!.engine.syncNow();
    faults.enabled = true;

    // Tills B and C: fresh, join the shop (enrol, download snapshot, create their own rows).
    for (const name of ['B', 'C']) {
      const ctx = name === 'B' ? tooEarly : openTestApp(tempDir(), { now: () => Date.now() } as never);
      // B retries with the code the empty cloud refused; it works once A has uploaded the shop.
      await enrolInProcess(pool, ctx, memoryVault(), name === 'B' ? earlyCode : undefined);
      addTill(name, ctx);
      faults.enabled = false;
      const s = await tills.at(-1)!.engine.syncNow();
      expect(s.state, `${name} bootstrap: ${s.lastError}`).toBe('idle');
      faults.enabled = true;
      expect(finishJoin(ctx)).toBe(true);
      await login(ctx, { username: OWNER.username, secret: OWNER.password, kind: 'password' });
    }
    for (const t of tills) openShift(t.ctx, { counts: { USD: 0, SYP: 0 } });

    // Deterministic offline conflict: B and C both create code DUP with barcode 999 before syncing.
    makeItem(tills[1]!.ctx, { code: 'DUP', nameAr: 'من ب', priceUsdE4: 10_000, barcode: '999' });
    makeItem(tills[2]!.ctx, { code: 'DUP', nameAr: 'من ج', priceUsdE4: 12_000, barcode: '999' });

    // ---- Random interleavings ----
    let made = 0;
    for (let round = 0; round < ROUNDS; round++) {
      const t = tills[Math.floor(random() * tills.length)]!;
      const op = random();
      try {
        if (op < 0.25) {
          const unit = baseUnitOf(t.ctx, soap);
          postSaleDocument(t.ctx, { currency: random() < 0.5 ? 'USD' : 'SYP', lines: [{ itemId: soap, unitId: unit, qtyE3: 1000 + Math.floor(random() * 3) * 1000 }] }, { tenders: [{ currency: 'USD', minor: 100_00 }], changeCurrency: 'SYP' });
        } else if (op < 0.4) {
          // Concurrent edits of the same item: last writer (at the server) wins per field.
          const d = getItem(t.ctx, soap);
          saveItem(t.ctx, {
            id: soap,
            code: d.item.code,
            nameAr: `صابون ${t.name}${round}`,
            nameEn: random() < 0.5 ? `Soap ${round}` : d.item.nameEn,
            units: d.units.map((u) => ({ id: u.id, nameAr: u.nameAr, nameEn: u.nameEn, factorE3: u.factorE3, isBase: u.isBase, barcodes: u.barcodes })),
            prices: [{ unitIndex: 0, priceLevelId: RETAIL, currency: 'USD', priceE4: 25_000 + Math.floor(random() * 10) * 100 }],
          });
        } else if (op < 0.5) {
          // Two tills may create the same code offline: both kept, conflict recorded.
          makeItem(t.ctx, { code: `N${Math.floor(random() * 4)}`, nameAr: `جديد ${round}`, priceUsdE4: 10_000, barcode: `B${Math.floor(random() * 4)}` });
        } else if (op < 0.6) {
          saveParty(t.ctx, { code: `C${round}`, nameAr: `زبون ${round}`, kind: 'customer' });
        } else if (op < 0.65) {
          setRate(t.ctx, { rateE4: 1_150_000 + Math.floor(random() * 20) * 10_000 });
        } else {
          await t.engine.syncNow();
        }
        made++;
      } catch (e) {
        // Business errors from random ops (e.g. duplicate code on the same till) are fine.
        if (!(e instanceof Error && /errors\./.test(e.message))) throw e;
      }
    }
    expect(made).toBeGreaterThan(ROUNDS / 2);

    // ---- Quiesce: faults off, everyone syncs twice ----
    faults.enabled = false;
    for (let pass = 0; pass < 3; pass++) {
      for (const t of tills) {
        const s = await t.engine.syncNow();
        expect(s.state, `${t.name}: ${s.lastError}`).toBe('idle');
      }
    }

    // ---- Convergence: every synced table identical on every till and in the cloud ----
    for (const entity of Object.keys(SYNCED_TABLES)) {
      const cloud = strip(await dumpEntity(pool, entity));
      for (const t of tills) {
        const local = strip(await dumpDevice(t.ctx, entity));
        expect(local, `${entity} on till ${t.name}`).toEqual(cloud);
      }
    }

    // ---- Nothing lost: every change made on a till is in the change log ----
    const logged = new Set(((await pool.query('SELECT change_id FROM change_log')).rows as { change_id: string }[]).map((r) => r.change_id));
    for (const t of tills) {
      const ids = (t.ctx.sqlite.prepare('SELECT change_id AS id FROM outbox').all() as { id: string }[]).map((r) => r.id);
      for (const id of ids) expect(logged.has(id), `change ${id} from ${t.name}`).toBe(true);
      expect(t.ctx.repo.pendingCount()).toBe(0);
    }

    // Duplicate codes made offline were kept and flagged.
    const dupCodes = (await pool.query(`SELECT code FROM items WHERE deleted_at IS NULL GROUP BY code HAVING COUNT(*) > 1`)).rows.length;
    const conflicts = (await pool.query(`SELECT COUNT(*) n FROM sync_conflicts WHERE kind = 'duplicate_code'`)).rows[0] as { n: string };
    expect(dupCodes).toBeGreaterThan(0);
    expect(Number(conflicts.n)).toBeGreaterThan(0);
    const dupBarcodes = (await pool.query(`SELECT COUNT(*) n FROM sync_conflicts WHERE kind = 'duplicate_barcode'`)).rows[0] as { n: string };
    expect(Number(dupBarcodes.n)).toBeGreaterThan(0);

    // ---- Replays change nothing ----
    const before = JSON.stringify(await Promise.all(Object.keys(SYNCED_TABLES).map((e) => dumpEntity(pool, e))));
    for (const t of tills) {
      const all = (t.ctx.sqlite.prepare('SELECT * FROM outbox ORDER BY seq').all() as { seq: number; change_id: string; entity: string; entity_id: string; op: 'insert' | 'update' | 'delete'; payload: string; device_time: number }[]).map((r) => ({
        changeId: r.change_id,
        deviceId: t.auth.deviceId,
        localSeq: r.seq,
        entity: r.entity as never,
        entityId: r.entity_id,
        op: r.op,
        payload: JSON.parse(r.payload) as Record<string, unknown>,
        deviceTime: r.device_time,
      }));
      for (let i = 0; i < all.length; i += 200) {
        const res = await handlePush(pool, t.auth, { changes: all.slice(i, i + 200), pending: 0, appVersion: 'replay' }, Date.now());
        expect(res.results.every((r) => r.status === 'duplicate')).toBe(true);
      }
    }
    const after = JSON.stringify(await Promise.all(Object.keys(SYNCED_TABLES).map((e) => dumpEntity(pool, e))));
    expect(after).toBe(before);

    // Valid edits are never rejected; the faults really happened.
    const rejected = (await pool.query(`SELECT COUNT(*) n FROM sync_conflicts WHERE kind = 'rejected_change'`)).rows[0] as { n: string };
    expect(Number(rejected.n)).toBe(0);
    const stats = (await pool.query(`SELECT COUNT(*) n, COUNT(DISTINCT device_id) d FROM change_log`)).rows[0] as { n: string; d: string };
    console.info(`sync-sim seed ${SEED}: ${stats.n} changes from ${stats.d} sources, duplicate-code conflicts ${conflicts.n}`);

    // Books balance in the cloud too.
    const unbalanced = (await pool.query(`SELECT COUNT(*) n FROM (SELECT entry_id FROM journal_lines GROUP BY entry_id HAVING SUM(usd) <> 0) x`)).rows[0] as { n: string };
    expect(Number(unbalanced.n)).toBe(0);
    await pool.end();
  }, 600_000);
});
