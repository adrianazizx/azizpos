import { authenticateDevice, rateLimit, SyncHttpError, type DeviceAuth } from '@azizpos/sync/server';
import { getPool } from './db';
import { bearer, clientIp } from './http';

/** Authenticate a till by its bearer token and apply the sync rate limit. */
export async function requireDevice(req: Request): Promise<DeviceAuth> {
  const pool = getPool();
  const now = Date.now();
  if (!(await rateLimit(pool, `sync-ip:${clientIp(req)}`, 600, 60_000, now))) throw new SyncHttpError(429, 'Too many requests', 'rate_limited');
  const device = await authenticateDevice(pool, bearer(req), now);
  if (!device) throw new SyncHttpError(401, 'Unknown or revoked device', 'device_unauthorised');
  if (!(await rateLimit(pool, `sync-device:${device.deviceId}`, 300, 60_000, now))) throw new SyncHttpError(429, 'Too many requests', 'rate_limited');
  return device;
}
