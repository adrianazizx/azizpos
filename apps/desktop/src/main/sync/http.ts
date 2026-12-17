/**
 * HTTPS transport to the cloud API (Vercel). Gzip-compressed JSON request bodies, generous
 * timeouts (a Neon cold start can take seconds), responses validated with Zod.
 */
import zlib from 'node:zlib';
import { enrolResponse, pullResponse, pushResponse, snapshotResponse, type EnrolRequest, type EnrolResponse, type PullResponse, type PushRequest, type PushResponse, type SnapshotResponse } from '@azizpos/schema';
import { UnauthorisedError, type Transport } from '@azizpos/sync';
import { ZodError, type z } from 'zod';
import { AppError } from '../services/errors';

export interface HttpOptions {
  readonly baseUrl: string;
  readonly token: () => string | null;
  readonly timeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** The server's machine-readable reason (`{ code }` in the body), when it sent one. */
    readonly code: string | null = null,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

function bodyCode(text: string): string | null {
  try {
    const v = JSON.parse(text) as { code?: unknown };
    return typeof v.code === 'string' ? v.code : null;
  } catch {
    return null;
  }
}

function url(base: string, path: string): string {
  return base.replace(/\/+$/, '') + path;
}

async function request<S extends z.ZodType>(opts: HttpOptions, method: 'GET' | 'POST', path: string, schema: S, body?: unknown, auth = true): Promise<z.infer<S>> {
  const headers: Record<string, string> = { Accept: 'application/json', 'Accept-Encoding': 'gzip' };
  let payload: Uint8Array | undefined;
  if (body !== undefined) {
    payload = zlib.gzipSync(Buffer.from(JSON.stringify(body), 'utf8'));
    headers['Content-Type'] = 'application/json';
    headers['Content-Encoding'] = 'gzip';
  }
  if (auth) {
    const token = opts.token();
    if (!token) throw new UnauthorisedError('This till is not enrolled');
    headers.Authorization = `Bearer ${token}`;
  }
  const res = await (opts.fetchImpl ?? fetch)(url(opts.baseUrl, path), {
    method,
    headers,
    body: payload,
    signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000),
  });
  if (auth && (res.status === 401 || res.status === 403)) throw new UnauthorisedError(`Server refused this till (${res.status})`);
  const text = await res.text();
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${text.slice(0, 300)}`, bodyCode(text));
  return schema.parse(JSON.parse(text));
}

export class HttpTransport implements Transport {
  constructor(private readonly opts: HttpOptions) {}
  push(req: PushRequest): Promise<PushResponse> {
    return request(this.opts, 'POST', '/api/sync/push', pushResponse, req);
  }
  pull(since: number, limit: number): Promise<PullResponse> {
    return request(this.opts, 'GET', `/api/sync/pull?since=${since}&limit=${limit}`, pullResponse);
  }
  snapshot(q: { pinnedSeq: number; entity?: string; after?: string; limit: number }): Promise<SnapshotResponse> {
    const p = new URLSearchParams({ pinnedSeq: String(q.pinnedSeq), limit: String(q.limit) });
    if (q.entity) p.set('entity', q.entity);
    if (q.after) p.set('after', q.after);
    return request(this.opts, 'GET', `/api/sync/snapshot?${p.toString()}`, snapshotResponse);
  }
}

/** Enrolment is the one sync call a person waits for, so its failures become translated messages. */
export async function enrolDevice(opts: Omit<HttpOptions, 'token'>, req: EnrolRequest): Promise<EnrolResponse> {
  try {
    return await request({ ...opts, token: () => null }, 'POST', '/api/devices/enrol', enrolResponse, req, false);
  } catch (err) {
    throw enrolError(err, req);
  }
}

export function enrolError(err: unknown, req: Pick<EnrolRequest, 'device'>): AppError {
  if (err instanceof HttpError) {
    switch (err.code) {
      case 'enrol_code_invalid':
        return new AppError('errors.enrol_code_invalid', {}, err.message);
      case 'enrol_no_shop':
        return new AppError('errors.enrol_no_shop', {}, err.message);
      case 'enrol_device_enrolled':
        return new AppError('errors.enrol_device_enrolled', {}, err.message);
      case 'enrol_device_code_taken':
        return new AppError('errors.enrol_device_code_taken', { code: req.device?.deviceCode ?? '' }, err.message);
      case 'rate_limited':
        return new AppError('errors.enrol_rate_limited', { minutes: 15 }, err.message);
      default:
        // A web page or another service at this address answers 404/405 without our error body.
        return err.code === null && err.status < 500 ? new AppError('errors.enrol_not_server', {}, err.message) : new AppError('errors.enrol_server_error', { status: err.status }, err.message);
    }
  }
  // A 200 that is not our JSON: a login wall, a captive portal or some other site.
  if (err instanceof SyntaxError || err instanceof ZodError || (err instanceof Error && err.name === 'ZodError')) return new AppError('errors.enrol_not_server', {}, err.message);
  return new AppError('errors.server_unreachable', {}, err instanceof Error ? err.message : String(err));
}
