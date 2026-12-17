/**
 * Dashboard logins, as the owner manages them on the Users page (DECISIONS T76). Owners are made
 * with `scripts/create-owner.mjs` (same tables, same rules); this page adds and edits managers.
 * Every change that weakens a login (new password, removal) also ends its sessions.
 */
import crypto from 'node:crypto';
import type { Pool } from 'pg';
import { hashPassword } from 'better-auth/crypto';
import { AREAS, cleanAreas, MIN_PASSWORD, USERNAME_RE, type Area, type Role } from './perms';

export interface Login {
  readonly id: string;
  readonly name: string;
  readonly login: string;
  readonly role: Role;
  readonly areas: Area[];
  readonly createdAt: number;
  /** Last time a session of this login was used; null if it never signed in. */
  readonly lastSeenAt: number | null;
}

export class LoginError extends Error {
  constructor(readonly code: 'username' | 'password' | 'taken' | 'not_found' | 'not_manager') {
    super(code);
    this.name = 'LoginError';
  }
}

export async function listLogins(pool: Pool): Promise<Login[]> {
  const r = await pool.query(
    `SELECT u.id, u.name, COALESCE(u.display_username, u.username, u.email) AS login, u.role, u.permissions, u.created_at,
            (SELECT MAX(s.updated_at) FROM auth_session s WHERE s.user_id = u.id) AS last_seen
       FROM auth_user u ORDER BY (u.role = 'owner') DESC, u.created_at`,
  );
  return r.rows.map((x) => ({
    id: x.id as string,
    name: x.name as string,
    login: x.login as string,
    role: x.role === 'owner' ? 'owner' : 'manager',
    areas: x.role === 'owner' ? [...AREAS] : cleanAreas(x.permissions),
    createdAt: new Date(x.created_at as string).getTime(),
    lastSeenAt: x.last_seen ? new Date(x.last_seen as string).getTime() : null,
  }));
}

function checkPassword(password: string): void {
  if (password.length < MIN_PASSWORD) throw new LoginError('password');
}

export async function createManager(pool: Pool, input: { username: string; name: string; password: string; areas: readonly string[] }): Promise<string> {
  const username = input.username.trim().toLowerCase();
  if (!USERNAME_RE.test(username)) throw new LoginError('username');
  checkPassword(input.password);
  const taken = await pool.query(`SELECT 1 FROM auth_user WHERE username = $1 OR email = $2`, [username, `${username}@owner.azizpos.invalid`]);
  if (taken.rowCount) throw new LoginError('taken');
  const id = crypto.randomUUID();
  const hash = await hashPassword(input.password);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Better Auth needs an e-mail on every user; this one can never receive mail (T74).
    await client.query(
      `INSERT INTO auth_user (id, name, email, email_verified, role, username, display_username, permissions) VALUES ($1, $2, $3, true, 'manager', $4, $4, $5)`,
      [id, input.name.trim() || username, `${username}@owner.azizpos.invalid`, username, JSON.stringify(cleanAreas(input.areas))],
    );
    await client.query(`INSERT INTO auth_account (id, account_id, provider_id, user_id, password) VALUES ($1, $2, 'credential', $2, $3)`, [crypto.randomUUID(), id, hash]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return id;
}

async function requireManager(pool: Pool, id: string): Promise<void> {
  const r = await pool.query(`SELECT role FROM auth_user WHERE id = $1`, [id]);
  if (!r.rowCount) throw new LoginError('not_found');
  if (r.rows[0].role === 'owner') throw new LoginError('not_manager');
}

export async function setManagerAreas(pool: Pool, id: string, areas: readonly string[]): Promise<void> {
  await requireManager(pool, id);
  await pool.query(`UPDATE auth_user SET permissions = $2, updated_at = now() WHERE id = $1`, [id, JSON.stringify(cleanAreas(areas))]);
}

/** New password for a manager; their open sessions end, so a lost phone is signed out too. */
export async function setManagerPassword(pool: Pool, id: string, password: string): Promise<void> {
  await requireManager(pool, id);
  checkPassword(password);
  const hash = await hashPassword(password);
  await pool.query(`UPDATE auth_account SET password = $2, updated_at = now() WHERE user_id = $1 AND provider_id = 'credential'`, [id, hash]);
  await pool.query(`DELETE FROM auth_session WHERE user_id = $1`, [id]);
}

/** Remove a manager login; its sessions and password go with it (cascade). Owners cannot be removed here. */
export async function removeManager(pool: Pool, id: string): Promise<void> {
  await requireManager(pool, id);
  await pool.query(`DELETE FROM auth_user WHERE id = $1`, [id]);
}
