import { NextResponse } from 'next/server';
import { snapshotQuery } from '@azizpos/schema';
import { handleSnapshot } from '@azizpos/sync/server';
import { getPool } from '@/lib/db';
import { requireDevice } from '@/lib/device';
import { errorResponse } from '@/lib/http';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

export async function GET(req: Request) {
  try {
    await requireDevice(req);
    const q = snapshotQuery.parse(Object.fromEntries(new URL(req.url).searchParams));
    return NextResponse.json(await handleSnapshot(getPool(), q, Date.now()), { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    return errorResponse(err);
  }
}
