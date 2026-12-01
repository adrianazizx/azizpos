import { NextResponse } from 'next/server';
import { toNextJsHandler } from 'better-auth/next-js';
import { rateLimit } from '@azizpos/sync/server';
import { getAuth } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { clientIp } from '@/lib/http';

export async function GET(req: Request) {
  return toNextJsHandler(getAuth()).GET(req);
}

/** Login attempts are rate-limited per IP (10 per 15 minutes), across all instances. */
export async function POST(req: Request) {
  if (new URL(req.url).pathname.includes('/sign-in')) {
    const ok = await rateLimit(getPool(), `login:${clientIp(req)}`, 10, 15 * 60_000, Date.now());
    if (!ok) return NextResponse.json({ error: 'Too many attempts' }, { status: 429 });
  }
  return toNextJsHandler(getAuth()).POST(req);
}
