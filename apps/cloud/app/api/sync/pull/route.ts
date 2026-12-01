import { NextResponse } from 'next/server';
import { pullQuery } from '@azizpos/schema';
import { handlePull } from '@azizpos/sync/server';
import { getPool } from '@/lib/db';
import { requireDevice } from '@/lib/device';
import { errorResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  try {
    const device = await requireDevice(req);
    const q = pullQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
    return NextResponse.json(await handlePull(getPool(), device, q.since, q.limit, Date.now()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return errorResponse(err);
  }
}
