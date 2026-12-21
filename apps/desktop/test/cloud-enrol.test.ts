/**
 * Enrolling a till with the cloud: the shared main-branch id, and every way enrolment can fail
 * turning into a translated message (no network: the server is a stubbed fetch).
 */
import { describe, expect, it } from 'vitest';
import { MAIN_BRANCH_ID as SHARED_MAIN_BRANCH_ID, RETAIL_PRICE_LEVEL_ID } from '@azizpos/db/constants';
import { MAIN_BRANCH_ID, seedId } from '../src/main/services/ids';
import { enrolDevice } from '../src/main/sync/http';
import { enrol, type TokenVault } from '../src/main/services/sync';
import { SHOP_DEFAULTS } from '../src/main/services/settings';
import { AppError } from '../src/main/services/errors';
import ar from '../src/renderer/src/i18n/ar';
import en from '../src/renderer/src/i18n/en';
import { newShop, openTestApp, tempDir } from './helpers';

const vault = (): TokenVault & { t: string | null } => ({ t: null, get() { return this.t; }, set(x) { this.t = x; }, clear() { this.t = null; } });

/** A fetch that always answers with this status and body. */
const answer = (status: number, body: string, contentType = 'application/json') => (async () => new Response(body, { status, headers: { 'Content-Type': contentType } })) as unknown as typeof fetch;
const refuse = (status: number, code: string) => answer(status, JSON.stringify({ error: `refused: ${code}`, code }));

async function enrolError(fetchImpl: typeof fetch, device?: { deviceId: string; deviceCode: string; deviceName: string }): Promise<AppError> {
  const err = await enrolDevice({ baseUrl: 'https://cloud.test', fetchImpl }, { code: '12345678-ABCDEF', appVersion: 'test', ...(device ? { device } : {}) }).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  return err as AppError;
}

describe('main branch id', () => {
  it('the cloud binds enrolment codes to the id every till seeds', () => {
    expect(seedId('branch:main')).toBe(SHARED_MAIN_BRANCH_ID);
    expect(MAIN_BRANCH_ID).toBe(SHARED_MAIN_BRANCH_ID);
  });
  it('the cloud price-check page falls back to the retail level every till seeds', () => {
    expect(seedId('price_level:retail')).toBe(RETAIL_PRICE_LEVEL_ID);
    expect(SHOP_DEFAULTS['sales.defaultPriceLevelId']).toBe(RETAIL_PRICE_LEVEL_ID);
  });
});

describe('enrolment errors', () => {
  it('maps every server reason to a message that exists in Arabic and English', async () => {
    const device = { deviceId: 'd1', deviceCode: 'T1', deviceName: 'Till 1' };
    const cases: [typeof fetch, string, Record<string, string | number>][] = [
      [refuse(401, 'enrol_code_invalid'), 'errors.enrol_code_invalid', {}],
      [refuse(409, 'enrol_no_shop'), 'errors.enrol_no_shop', {}],
      [refuse(409, 'enrol_device_enrolled'), 'errors.enrol_device_enrolled', {}],
      [refuse(409, 'enrol_device_code_taken'), 'errors.enrol_device_code_taken', { code: 'T1' }],
      [refuse(429, 'rate_limited'), 'errors.enrol_rate_limited', { minutes: 15 }],
      [refuse(500, 'server_error'), 'errors.enrol_server_error', { status: 500 }],
      // Wrong address: some other site, or Vercel's login wall answering 200 with a web page.
      [answer(404, '<html>Not found</html>', 'text/html'), 'errors.enrol_not_server', {}],
      [answer(200, '<html>Log in to Vercel</html>', 'text/html'), 'errors.enrol_not_server', {}],
      [answer(200, JSON.stringify({ hello: 'world' })), 'errors.enrol_not_server', {}],
      [(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch, 'errors.server_unreachable', {}],
    ];
    for (const [fetchImpl, code, params] of cases) {
      const err = await enrolError(fetchImpl, device);
      expect({ code: err.code, params: err.params }).toEqual({ code, params });
      const key = code.slice('errors.'.length);
      expect((ar.errors as Record<string, string>)[key], key).toBeTruthy();
      expect((en.errors as Record<string, string>)[key], key).toBeTruthy();
    }
  });

  it('a fresh till refused by an empty cloud stays not set up, with no token', async () => {
    const ctx = openTestApp(tempDir());
    const v = vault();
    await expect(enrol(ctx, { apiUrl: 'https://cloud.test', code: '12345678-ABCDEF', appVersion: 'test', vault: v, fetchImpl: refuse(409, 'enrol_no_shop') })).rejects.toMatchObject({ code: 'errors.enrol_no_shop' });
    expect(v.t).toBeNull();
    expect(ctx.isSetUp()).toBe(false);
  });

  it('a set-up till with a wrong code keeps sync off and its identity', async () => {
    const { ctx } = await newShop();
    const before = ctx.identity();
    const v = vault();
    await expect(enrol(ctx, { apiUrl: 'https://cloud.test', code: '12345678-ABCDEF', appVersion: 'test', vault: v, fetchImpl: refuse(401, 'enrol_code_invalid') })).rejects.toMatchObject({ code: 'errors.enrol_code_invalid' });
    expect(v.t).toBeNull();
    expect(ctx.identity()).toEqual(before);
  });
});
