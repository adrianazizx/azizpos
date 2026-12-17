'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { MAIN_BRANCH_ID } from '@azizpos/db/constants';
import { createEnrolmentCode } from '@azizpos/sync/server';
import { getAuth } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { requireOwner } from '@/lib/session';

export async function toggleLanguage() {
  const jar = await cookies();
  jar.set('lang', jar.get('lang')?.value === 'en' ? 'ar' : 'en', { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: true, httpOnly: true });
}

export async function signOut() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect('/login');
}

export async function revokeDevice(formData: FormData) {
  const s = await requireOwner();
  const deviceId = String(formData.get('deviceId'));
  await getPool().query('UPDATE device_credentials SET revoked_at = $2 WHERE device_id = $1 AND revoked_at IS NULL', [deviceId, Date.now()]);
  console.info(`device ${deviceId} revoked by ${s.user.email}`);
  revalidatePath('/devices');
}

export async function newEnrolmentCode(_prev: { code: string | null }, formData: FormData): Promise<{ code: string | null }> {
  const s = await requireOwner();
  const deviceName = String(formData.get('deviceName') ?? '').trim().slice(0, 60) || 'Till';
  // Every till seeds the same main-branch id, so a code made before any till has synced still matches it.
  const code = await createEnrolmentCode(getPool(), { branchId: MAIN_BRANCH_ID, deviceName, createdBy: s.user.id, now: Date.now() });
  return { code };
}
