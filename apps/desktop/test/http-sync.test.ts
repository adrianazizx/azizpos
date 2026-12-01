/**
 * End-to-end over real HTTP against a running cloud app (next start) and its Postgres.
 * Run with CLOUD_URL and CLOUD_DATABASE_URL set; skipped otherwise.
 */
import pg from 'pg';
import { describe, expect, it } from 'vitest';
import { createEnrolmentCode } from '@azizpos/sync/server';
import { newShop, openTestApp, tempDir, OWNER } from './helpers';
import { baseUnitOf, makeItem, stockQty } from './fixtures';
import { createSyncEngine, enrol, finishJoin, httpTransport, type TokenVault } from '../src/main/services/sync';
import { login } from '../src/main/services/auth';
import { openShift } from '../src/main/services/shifts';
import { postSaleDocument } from '../src/main/services/sales';
import { postAdjustmentDocument } from '../src/main/services/inventory';
import { MAIN_BRANCH_ID } from '../src/main/services/ids';

const URL_ = process.env.CLOUD_URL;
const DB = process.env.CLOUD_DATABASE_URL;

const vault = (): TokenVault & { t: string | null } => ({ t: null, get() { return this.t; }, set(x) { this.t = x; }, clear() { this.t = null; } });

describe.skipIf(!URL_ || !DB)('HTTP sync end to end', () => {
  it('two tills enrol with dashboard codes and exchange a sale through the cloud', async () => {
    const pool = new pg.Pool({ connectionString: DB });
    const code = () => createEnrolmentCode(pool, { branchId: MAIN_BRANCH_ID, deviceName: 'Till', createdBy: 'test', now: Date.now() });

    const a = await newShop({ deviceCode: `A${Math.floor(Math.random() * 99)}`, clock: { now: () => Date.now() } as never });
    const item = makeItem(a.ctx, { code: `H${Date.now()}`, nameAr: 'منتج شبكة', priceUsdE4: 30_000 });
    postAdjustmentDocument(a.ctx, { kind: 'opening', lines: [{ itemId: item, deltaQtyE3: 10_000, costUsd: 2_000 }] });
    const va = vault();
    await enrol(a.ctx, { apiUrl: URL_!, code: await code(), appVersion: 'e2e', vault: va });
    const engineA = createSyncEngine(a.ctx, { transport: httpTransport(a.ctx, va), appVersion: 'e2e' });
    expect((await engineA.syncNow()).state).toBe('idle');

    const b = openTestApp(tempDir(), { now: () => Date.now() } as never);
    const vb = vault();
    expect((await enrol(b, { apiUrl: URL_!, code: await code(), appVersion: 'e2e', vault: vb })).fresh).toBe(true);
    const engineB = createSyncEngine(b, { transport: httpTransport(b, vb), appVersion: 'e2e' });
    const s = await engineB.syncNow();
    expect(s.state, s.lastError ?? '').toBe('idle');
    finishJoin(b);
    await login(b, { username: OWNER.username, secret: OWNER.password, kind: 'password' });
    expect(stockQty(b, item)).toBe(10_000);

    openShift(b, { counts: { USD: 0, SYP: 0 } });
    postSaleDocument(b, { currency: 'USD', lines: [{ itemId: item, unitId: baseUnitOf(b, item), qtyE3: 2_000 }] }, { tenders: [{ currency: 'USD', minor: 600 }], changeCurrency: 'USD' });
    expect((await engineB.syncNow()).state).toBe('idle');
    expect((await engineA.syncNow()).state).toBe('idle');
    expect(stockQty(a.ctx, item)).toBe(8_000);

    // A revoked till is refused.
    await pool.query('UPDATE device_credentials SET revoked_at = $2 WHERE device_id = $1', [b.identity().deviceId, Date.now()]);
    expect((await engineB.syncNow()).state).toBe('unauthorised');
    await pool.end();
  }, 120_000);
});
