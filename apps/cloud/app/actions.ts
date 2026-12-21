'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { MAIN_BRANCH_ID } from '@azizpos/db/constants';
import { createEnrolmentCode } from '@azizpos/sync/server';
import { getAuth } from '@/lib/auth';
import { getPool } from '@/lib/db';
import { requireOwner, requirePerm } from '@/lib/session';
import { findCode, stockList } from '@/lib/queries';
import { createManager, LoginError, removeManager, setManagerAreas, setManagerPassword } from '@/lib/owners';
import { AREAS } from '@/lib/perms';

export async function toggleLanguage() {
  const jar = await cookies();
  jar.set('lang', jar.get('lang')?.value === 'en' ? 'ar' : 'en', { path: '/', maxAge: 31_536_000, sameSite: 'lax', secure: true, httpOnly: true });
}

export async function signOut() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect('/login');
}

/* ---------------- Tills ---------------- */

export async function revokeDevice(formData: FormData) {
  const u = await requireOwner();
  const deviceId = String(formData.get('deviceId'));
  await getPool().query('UPDATE device_credentials SET revoked_at = $2 WHERE device_id = $1 AND revoked_at IS NULL', [deviceId, Date.now()]);
  console.info(`device ${deviceId} revoked by ${u.login}`);
  revalidatePath('/devices');
}

export async function newEnrolmentCode(_prev: { code: string | null }, formData: FormData): Promise<{ code: string | null }> {
  const u = await requireOwner();
  const deviceName = String(formData.get('deviceName') ?? '').trim().slice(0, 60) || 'Till';
  // Every till seeds the same main-branch id, so a code made before any till has synced still matches it.
  const code = await createEnrolmentCode(getPool(), { branchId: MAIN_BRANCH_ID, deviceName, createdBy: u.id, now: Date.now() });
  return { code };
}

/* ---------------- Scan ---------------- */

/**
 * Price check (T79): where a scanned or typed code leads. A shelf label's QR link, a barcode or an
 * exact item code opens the item. Typed text with no exact hit is searched like the stock list
 * (name, code prefix, barcode): one match opens it, several open the list, none is not found.
 */
export async function lookupCode(code: string, typed = false): Promise<{ href: string } | { notFound: true }> {
  await requirePerm('stock');
  const c = z.string().trim().min(1).max(200).safeParse(code);
  if (!c.success) return { notFound: true };
  const db = getPool();
  const hit = await findCode(db, c.data);
  if (hit) return { href: `/items/${encodeURIComponent(hit.itemId)}${hit.unitId ? `?unit=${encodeURIComponent(hit.unitId)}` : ''}` };
  if (!typed) return { notFound: true };
  const q = c.data.slice(0, 64);
  const { rows } = await stockList(db, { q, costs: false, limit: 2 });
  if (rows.length === 1) return { href: `/items/${encodeURIComponent(rows[0]!.id)}` };
  return rows.length > 1 ? { href: `/stock?${new URLSearchParams({ q }).toString()}` } : { notFound: true };
}

/* ---------------- Logins (owner only) ---------------- */

export type LoginResult = { ok: true; at: number } | { ok: false; error: 'username' | 'password' | 'taken' | 'generic'; at: number };

const areasOf = (fd: FormData) => AREAS.filter((a) => fd.get(`area_${a}`) === 'on');

async function guard(run: () => Promise<void>): Promise<LoginResult> {
  try {
    await run();
    revalidatePath('/users');
    return { ok: true, at: Date.now() };
  } catch (e) {
    if (e instanceof LoginError && (e.code === 'username' || e.code === 'password' || e.code === 'taken')) return { ok: false, error: e.code, at: Date.now() };
    console.error(e);
    return { ok: false, error: 'generic', at: Date.now() };
  }
}

export async function addManagerAction(_prev: LoginResult | null, fd: FormData): Promise<LoginResult> {
  const u = await requirePerm('admin');
  const input = z.object({ username: z.string().max(64), name: z.string().max(80), password: z.string().max(200) }).parse({ username: fd.get('username') ?? '', name: fd.get('name') ?? '', password: fd.get('password') ?? '' });
  return guard(async () => {
    await createManager(getPool(), { ...input, areas: areasOf(fd) });
    console.info(`manager ${input.username} added by ${u.login}`);
  });
}

export async function saveAreasAction(_prev: LoginResult | null, fd: FormData): Promise<LoginResult> {
  const u = await requirePerm('admin');
  const id = z.string().min(1).max(64).parse(fd.get('id'));
  return guard(async () => {
    await setManagerAreas(getPool(), id, areasOf(fd));
    console.info(`manager ${id} areas set by ${u.login}`);
  });
}

export async function setPasswordAction(_prev: LoginResult | null, fd: FormData): Promise<LoginResult> {
  const u = await requirePerm('admin');
  const id = z.string().min(1).max(64).parse(fd.get('id'));
  const password = z.string().max(200).parse(fd.get('password') ?? '');
  return guard(async () => {
    await setManagerPassword(getPool(), id, password);
    console.info(`manager ${id} password set by ${u.login}`);
  });
}

export async function removeManagerAction(fd: FormData): Promise<void> {
  const u = await requirePerm('admin');
  const id = z.string().min(1).max(64).parse(fd.get('id'));
  await removeManager(getPool(), id);
  console.info(`manager ${id} removed by ${u.login}`);
  revalidatePath('/users');
}
