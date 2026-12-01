import { NextResponse } from 'next/server';
import { MAX_BATCH_BYTES, pushRequest } from '@azizpos/schema';
import { handlePush } from '@azizpos/sync/server';
import { getPool } from '@/lib/db';
import { requireDevice } from '@/lib/device';
import { errorResponse, readJson } from '@/lib/http';

export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const device = await requireDevice(req);
    const body = pushRequest.parse(await readJson(req, MAX_BATCH_BYTES * 2));
    return NextResponse.json(await handlePush(getPool(), device, body, Date.now()));
  } catch (err) {
    return errorResponse(err);
  }
}
