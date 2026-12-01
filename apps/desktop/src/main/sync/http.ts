/**
 * HTTPS transport to the cloud API (Vercel). Gzip-compressed JSON request bodies, generous
 * timeouts (a Neon cold start can take seconds), responses validated with Zod.
 */
import zlib from 'node:zlib';
import { enrolResponse, pullResponse, pushResponse, snapshotResponse, type EnrolRequest, type EnrolResponse, type PullResponse, type PushRequest, type PushResponse, type SnapshotResponse } from '@azizpos/schema';
import { UnauthorisedError, type Transport } from '@azizpos/sync';
import type { z } from 'zod';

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
  ) {
    super(message);
    this.name = 'HttpError';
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
  if (res.status === 401 || res.status === 403) throw new UnauthorisedError(`Server refused this till (${res.status})`);
  const text = await res.text();
  if (!res.ok) throw new HttpError(res.status, `HTTP ${res.status}: ${text.slice(0, 300)}`);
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

export function enrolDevice(opts: Omit<HttpOptions, 'token'>, req: EnrolRequest): Promise<EnrolResponse> {
  return request({ ...opts, token: () => null }, 'POST', '/api/devices/enrol', enrolResponse, req, false);
}
