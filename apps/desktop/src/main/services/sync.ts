/**
 * Sync wiring (spec §12): the device store, the HTTPS transport and the engine, plus
 * enrolment. Sync runs in the background and never blocks a sale.
 */
import { SyncEngine, type SyncStatus, type Transport } from '@azizpos/sync';
import { SqliteSyncStore } from '../repo/remote';
import { enrolDevice, HttpTransport } from '../sync/http';
import type { AppContext } from './context';
import { AppError } from './errors';
import { refreshSearch } from './catalog';
import { getCostState, saveCostState } from './posting';
import { recordServerTime } from './clock';
import { getDeviceSettings, setDeviceSettings } from './settings';
import { seedDevice, seedShop } from './setup';

/** Where the device token lives. Electron's safeStorage in the app; memory in tests. */
export interface TokenVault {
  get(): string | null;
  set(token: string): void;
  clear(): void;
}

export function createSyncStore(ctx: AppContext): SqliteSyncStore {
  return new SqliteSyncStore(ctx.db, ctx.sqlite, {
    deviceId: () => ctx.identity().deviceId,
    now: () => ctx.now(),
    getLocal: (k) => ctx.getLocal(k),
    setLocal: (k, v) => ctx.setLocal(k, v),
    onServerTime: (serverTime, localTime) => recordServerTime(ctx, serverTime, localTime),
    onApplied: (entity, ids) => {
      if (entity === 'items') for (const id of ids) refreshSearch(ctx, id);
      if (entity === 'items' || entity === 'stock_movements') {
        // Keep the "last average cost" cache in step with movements from other tills.
        const itemIds =
          entity === 'items'
            ? ids
            : (ctx.sqlite.prepare(`SELECT DISTINCT item_id AS id FROM stock_movements WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as { id: string }[]).map((r) => r.id);
        for (const id of itemIds) {
          const s = getCostState(ctx, id);
          if (s.qtyE3 > 0) saveCostState(ctx, id, s);
        }
      }
    },
  });
}

export function createSyncEngine(ctx: AppContext, opts: { transport: Transport; appVersion: string; onStatus?: (s: SyncStatus) => void; intervalMs?: number }): SyncEngine {
  return new SyncEngine({
    transport: opts.transport,
    store: createSyncStore(ctx),
    appVersion: opts.appVersion,
    intervalMs: opts.intervalMs ?? 60_000,
    now: () => Date.now(),
    ...(opts.onStatus ? { onStatus: opts.onStatus } : {}),
  });
}

export function httpTransport(ctx: AppContext, vault: TokenVault, fetchImpl?: typeof fetch): HttpTransport {
  const apiUrl = getDeviceSettings(ctx).apiUrl;
  if (!apiUrl) throw new AppError('errors.sync_not_configured');
  return new HttpTransport({ baseUrl: apiUrl, token: () => vault.get(), ...(fetchImpl ? { fetchImpl } : {}) });
}

/**
 * Enrol this till with a one-time code from the dashboard.
 *  - A till already set up offline keeps its identity (device id and code).
 *  - A fresh till receives its identity; it must then download the shop (bootstrap) and
 *    create its own rows before anyone can log in.
 */
export async function enrol(ctx: AppContext, input: { apiUrl: string; code: string; appVersion: string; vault: TokenVault; fetchImpl?: typeof fetch }): Promise<{ fresh: boolean }> {
  if (ctx.isSetUp()) ctx.require('sync.manage');
  const fresh = !ctx.isSetUp();
  const id = fresh ? null : ctx.identity();
  const res = await enrolDevice(
    { baseUrl: input.apiUrl, ...(input.fetchImpl ? { fetchImpl: input.fetchImpl } : {}) },
    { code: input.code.trim(), appVersion: input.appVersion, ...(id ? { device: { deviceId: id.deviceId, deviceCode: id.deviceCode, deviceName: id.deviceName } } : {}) },
  );
  input.vault.set(res.token);
  setDeviceSettings(ctx, { apiUrl: input.apiUrl, syncEnabled: true });
  recordServerTime(ctx, res.serverTime, ctx.now());
  if (fresh) {
    ctx.setIdentity({ deviceId: res.deviceId, deviceCode: res.deviceCode, deviceName: res.deviceName, branchId: res.branchId });
    ctx.setLocal('needsDeviceSeed', true);
  } else {
    ctx.audit('sync.enrol', { details: { deviceCode: res.deviceCode } });
  }
  return { fresh };
}

/** After a fresh till's first successful sync: create its own rows (device, till boxes). */
export function finishJoin(ctx: AppContext): boolean {
  if (!ctx.getLocal<boolean>('needsDeviceSeed')) return false;
  ctx.repo.tx(() => {
    ctx.asSystem(() => {
      seedShop(ctx); // idempotent: everything already came with the snapshot
      seedDevice(ctx, ctx.identity());
    });
    ctx.setLocal('needsDeviceSeed', false);
  });
  return true;
}
