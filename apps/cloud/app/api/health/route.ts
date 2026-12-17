import { NextResponse } from 'next/server';
import type { HealthResponse } from '@azizpos/schema';
import { getPool } from '@/lib/db';

export const dynamic = 'force-dynamic';

/** Health check: proves the function can reach Neon. Used from the shop to test connectivity. */
export async function GET() {
  const started = Date.now();
  let db: HealthResponse['db'];
  try {
    await getPool().query('SELECT 1');
    db = { ok: true, latencyMs: Date.now() - started, error: null };
  } catch (err) {
    // This route is public: the real error (it can name hosts or settings) goes to the logs only.
    console.error('health: database check failed', err);
    db = { ok: false, latencyMs: null, error: 'Database unavailable' };
  }
  const body: HealthResponse = { ok: db.ok, db, serverTime: Date.now(), version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? 'dev', region: process.env.VERCEL_REGION ?? null };
  return NextResponse.json(body, { status: db.ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } });
}
