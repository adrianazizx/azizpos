import { NextResponse } from 'next/server';
import { enrolRequest } from '@azizpos/schema';
import { enrol, rateLimit, SyncHttpError } from '@azizpos/sync/server';
import { getPool } from '@/lib/db';
import { clientIp, errorResponse, readJson } from '@/lib/http';

/** A till exchanges a one-time enrolment code for a long random device token. */
export async function POST(req: Request) {
  try {
    const pool = getPool();
    if (!(await rateLimit(pool, `enrol:${clientIp(req)}`, 10, 15 * 60_000, Date.now()))) throw new SyncHttpError(429, 'Too many attempts', 'rate_limited');
    const body = enrolRequest.parse(await readJson(req, 10_000));
    return NextResponse.json(await enrol(pool, body, Date.now()));
  } catch (err) {
    return errorResponse(err);
  }
}
