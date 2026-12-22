/**
 * A till the owner disconnected comes back with a new code (DECISIONS T86). Before this it could never
 * reconnect: the server said "revoke it first" about a till that was revoked. Against a real Postgres, in its
 * own schema. Needs TEST_DATABASE_URL.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { applySqlMigrations, authenticateDevice, createEnrolmentCode, enrol as serverEnrol, handlePull, handlePush, handleSnapshot, SyncHttpError } from '@azizpos/sync/server';
import { SyncEngine, UnauthorisedError, type Transport } from '@azizpos/sync';
import { newShop, TestClock } from './helpers';
import { baseUnitOf, makeItem } from './fixtures';
import { MAIN_BRANCH_ID } from '../src/main/services/ids';
import { postSaleDocument } from '../src/main/services/sales';
import { openShift } from '../src/main/services/shifts';
import { createSyncStore, enrol, type TokenVault } from '../src/main/services/sync';

const DB_URL = process.env.TEST_DATABASE_URL;
const SCHEMA = 'cloud_rejoin_test';

describe.skipIf(!DB_URL)('a disconnected till', () => {
  it('reconnects with a new code and uploads what it sold meanwhile, once', async () => {
    const admin = new pg.Pool({ connectionString: DB_URL, max: 1 });
    await admin.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA};`);
    await admin.end();
    const pool = new pg.Pool({ connectionString: DB_URL, max: 4, options: `-c search_path=${SCHEMA}` });
    const dir = path.resolve(__dirname, '../../cloud/drizzle');
    await applySqlMigrations(pool, fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort().map((f) => fs.readFileSync(path.join(dir, f), 'utf8').replaceAll('"public".', '')));

    const { ctx, clock } = await newShop({ clock: new TestClock(Date.now()) });
    clock.now = () => Date.now(); // the till checks its clock against the server's
    const soap = makeItem(ctx, { code: 'S1', nameAr: 'صابون', priceUsdE4: 25_000 });
    openShift(ctx, { counts: { USD: 0, SYP: 0 } });
    const sell = () => postSaleDocument(ctx, { currency: 'USD', lines: [{ itemId: soap, unitId: baseUnitOf(ctx, soap), qtyE3: 1_000 }] }, { tenders: [{ currency: 'USD', minor: 250 }], changeCurrency: 'USD' });

    let token: string | null = null;
    const vault: TokenVault = { get: () => token, set: (t) => void (token = t), clear: () => void (token = null) };
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      try {
        return new Response(JSON.stringify(await serverEnrol(pool, JSON.parse(zlib.gunzipSync(init.body as Uint8Array).toString('utf8')), Date.now())), { status: 200 });
      } catch (e) {
        if (!(e instanceof SyncHttpError)) throw e;
        return new Response(JSON.stringify({ error: e.message, code: e.code }), { status: e.status });
      }
    }) as unknown as typeof fetch;
    const code = () => createEnrolmentCode(pool, { branchId: MAIN_BRANCH_ID, deviceName: 'Till', createdBy: 'test', now: Date.now() });
    const join = async (c?: string) => enrol(ctx, { apiUrl: 'http://test', code: c ?? (await code()), appVersion: 'test', vault, fetchImpl });
    // Every request is let in only with a live token, as the route handlers do.
    const auth = async () => {
      const d = await authenticateDevice(pool, token, Date.now());
      if (!d) throw new UnauthorisedError();
      return d;
    };
    const transport: Transport = {
      push: async (req) => handlePush(pool, await auth(), req, Date.now()),
      pull: async (since, limit) => handlePull(pool, await auth(), since, limit, Date.now()),
      snapshot: async (q) => (await auth(), handleSnapshot(pool, q, Date.now())),
    };
    const sync = () => new SyncEngine({ transport, store: createSyncStore(ctx), appVersion: 'test', now: () => Date.now() }).syncNow();
    const inCloud = async () => Number((await pool.query(`SELECT COUNT(*) AS n FROM documents WHERE type = 'sales_invoice'`)).rows[0].n);

    await join();
    sell();
    expect((await sync()).state).toBe('idle');
    expect(await inCloud()).toBe(1);
    const firstToken = token;

    // Still connected: another code is refused, as before, and stays unused.
    const spare = await code();
    await expect(join(spare)).rejects.toMatchObject({ code: 'errors.enrol_device_enrolled' });

    // The owner disconnects it. It keeps selling; nothing goes up.
    await pool.query('UPDATE device_credentials SET revoked_at = $1', [Date.now()]);
    sell();
    expect((await sync()).state).toBe('unauthorised');
    expect(await inCloud()).toBe(1);

    // The same code now lets it back in, under its own name and number, and the waiting sale goes up once.
    await join(spare);
    expect(token).not.toBe(firstToken);
    expect((await sync()).state).toBe('idle');
    expect((await sync()).pending).toBe(0);
    expect(await inCloud()).toBe(2);
    const rows = (await pool.query('SELECT device_id, code, revoked_at FROM device_credentials')).rows;
    expect(rows).toEqual([{ device_id: ctx.identity().deviceId, code: 'T1', revoked_at: null }]);
    expect(await authenticateDevice(pool, firstToken, Date.now())).toBeNull(); // the old token stays dead
    await expect(join(spare)).rejects.toMatchObject({ code: 'errors.enrol_code_invalid' }); // a code works once
    await pool.end();
  });
});
