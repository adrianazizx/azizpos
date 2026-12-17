import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getAuth } from './auth';
import { getPool } from './db';
import { can, cleanAreas, type DashUser, type Perm } from './perms';

/**
 * The signed-in dashboard user, or a redirect to the login page. Role and areas are read from
 * `auth_user` on every request (not from the session), so the owner's changes apply at once.
 * Cached per request.
 */
export const requireUser = cache(async (): Promise<DashUser> => {
  const session = await getAuth().api.getSession({ headers: await headers() });
  if (!session) redirect('/login');
  const r = await getPool().query(`SELECT id, name, COALESCE(display_username, username, email) AS login, role, permissions FROM auth_user WHERE id = $1`, [session.user.id]);
  const row = r.rows[0] as { id: string; name: string; login: string; role: string; permissions: unknown } | undefined;
  if (!row) redirect('/login');
  return { id: row.id, name: row.name, login: row.login, role: row.role === 'owner' ? 'owner' : 'manager', areas: cleanAreas(row.permissions) };
});

/** The user, if they may use `perm`; otherwise back to Today (which every user may open). */
export async function requirePerm(perm: Perm): Promise<DashUser> {
  const user = await requireUser();
  if (!can(user, perm)) redirect('/');
  return user;
}

/** Older name for the owner check. */
export const requireOwner = () => requirePerm('admin');
