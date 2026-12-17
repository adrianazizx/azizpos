import { gunzipSync } from 'node:zlib';
import { NextResponse } from 'next/server';
import { ZodError } from 'zod';
import { SyncHttpError } from '@azizpos/sync/server';

/** Read a JSON body that may be gzip-compressed (the tills compress sync batches). */
export async function readJson(req: Request, maxBytes = 4_000_000): Promise<unknown> {
  const buf = Buffer.from(await req.arrayBuffer());
  if (buf.length > maxBytes) throw new SyncHttpError(413, 'Request too large', 'too_large');
  const raw = req.headers.get('content-encoding') === 'gzip' ? gunzipSync(buf, { maxOutputLength: 20_000_000 }) : buf;
  return JSON.parse(raw.toString('utf8'));
}

export function clientIp(req: Request): string {
  return req.headers.get('x-real-ip') ?? req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ?? 'unknown';
}

export function bearer(req: Request): string | null {
  const h = req.headers.get('authorization');
  return h?.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

/** Error bodies are `{ error, code }`: `code` is what the till translates, `error` is for logs. */
export function errorResponse(err: unknown): NextResponse {
  if (err instanceof SyncHttpError) return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  if (err instanceof ZodError) return NextResponse.json({ error: 'Invalid request', code: 'bad_request', issues: err.issues.slice(0, 20) }, { status: 400 });
  if (err instanceof SyntaxError) return NextResponse.json({ error: 'Invalid JSON', code: 'bad_request' }, { status: 400 });
  console.error(err);
  return NextResponse.json({ error: 'Server error', code: 'server_error' }, { status: 500 });
}
