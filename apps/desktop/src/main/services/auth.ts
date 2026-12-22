/**
 * Local users, roles, login and manager approvals (spec §9).
 *
 * Secrets are hashed with Argon2id (memory-hard). A 4–8 digit PIN is protection against
 * casual use at the counter only — anyone with the database file could guess it — so
 * repeated failures lock the user for a while. Real protection of the file is the
 * encrypted database planned for M9.
 */
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
import { and, asc, eq, isNull } from 'drizzle-orm';
import { roles, users } from '@azizpos/db/sqlite';
import type { AppContext, Approval, Session } from './context';
import { AppError, assert } from './errors';
import { PERMISSIONS, type Permission } from './permissions';

/** OWASP-recommended Argon2id parameters (19 MiB, 2 iterations). Fine on 4 GB tills. */
const ARGON = { memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const;

export function hashSecret(secret: string): Promise<string> {
  return hash(secret, ARGON);
}

export async function verifySecret(hashed: string | null | undefined, secret: string): Promise<boolean> {
  if (!hashed) return false;
  try {
    return await verify(hashed, secret);
  } catch {
    return false;
  }
}

const MAX_FAILURES = 5;
const LOCK_MS = 5 * 60_000;
const failures = new Map<string, { count: number; lockedUntil: number }>();

function checkLock(ctx: AppContext, key: string): void {
  const f = failures.get(key);
  if (f && f.lockedUntil > ctx.now()) throw new AppError('errors.login_locked', { minutes: Math.ceil((f.lockedUntil - ctx.now()) / 60_000) });
}

function recordFailure(ctx: AppContext, key: string): void {
  const f = failures.get(key) ?? { count: 0, lockedUntil: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILURES) {
    f.lockedUntil = ctx.now() + LOCK_MS;
    f.count = 0;
  }
  failures.set(key, f);
}

export function resetLoginFailures(): void {
  failures.clear();
}

function findUser(ctx: AppContext, username: string) {
  return ctx.db
    .select()
    .from(users)
    .where(and(eq(users.username, username.trim().toLowerCase()), isNull(users.deletedAt)))
    .get();
}

function buildSession(ctx: AppContext, user: typeof users.$inferSelect): Session {
  const role = ctx.db.select().from(roles).where(eq(roles.id, user.roleId)).get();
  assert(role && !role.deletedAt, 'errors.role_missing');
  return {
    userId: user.id,
    username: user.username,
    displayName: user.displayName,
    roleId: role.id,
    roleKey: role.key,
    roleNameAr: role.nameAr,
    roleNameEn: role.nameEn,
    permissions: new Set(role.permissions),
    maxDiscountBps: role.maxDiscountBps,
    startedAt: ctx.now(),
  };
}

/** Log in with a password or a PIN. Both are audited, successful or not. */
export async function login(ctx: AppContext, input: { username: string; secret: string; kind: 'password' | 'pin' }): Promise<Session> {
  const key = input.username.trim().toLowerCase();
  checkLock(ctx, key);
  const user = findUser(ctx, key);
  const ok = !!user && user.active && (await verifySecret(input.kind === 'pin' ? user.pinHash : user.passwordHash, input.secret));
  if (!ok || !user) {
    recordFailure(ctx, key);
    ctx.asSystem(() => ctx.audit('auth.login_failed', { details: { username: key, kind: input.kind } }));
    throw new AppError('errors.login_failed');
  }
  failures.delete(key);
  ctx.session = buildSession(ctx, user);
  ctx.audit('auth.login', { entity: 'users', entityId: user.id, details: { kind: input.kind } });
  return ctx.session;
}

export function logout(ctx: AppContext): void {
  if (ctx.session) ctx.audit('auth.logout', { entity: 'users', entityId: ctx.session.userId });
  ctx.session = null;
}

/**
 * A manager approves an action on the cashier's screen with their own credentials.
 * Returns a one-off approval for exactly that permission; the action audits it.
 */
export async function approve(ctx: AppContext, input: { username: string; secret: string; permission: Permission }): Promise<Approval> {
  const key = input.username.trim().toLowerCase();
  checkLock(ctx, key);
  const user = findUser(ctx, key);
  const valid =
    !!user &&
    user.active &&
    ((await verifySecret(user.pinHash, input.secret)) || (await verifySecret(user.passwordHash, input.secret)));
  if (!valid || !user) {
    recordFailure(ctx, key);
    ctx.audit('auth.approval_failed', { details: { username: key, permission: input.permission } });
    throw new AppError('errors.login_failed');
  }
  const s = buildSession(ctx, user);
  if (!s.permissions.has(input.permission)) throw new AppError('errors.approver_lacks_permission', { permission: input.permission });
  ctx.audit('auth.approval', { entity: 'users', entityId: user.id, details: { permission: input.permission } });
  return { permission: input.permission, approvedBy: user.id };
}

/* ---------------- User and role management ---------------- */

export const userInput = z.object({
  username: z.string().trim().min(2).max(40).regex(/^[\p{L}\p{N}._-]+$/u),
  displayName: z.string().trim().min(1).max(80),
  roleId: z.string().min(1),
  password: z.string().min(6).max(200).nullable().optional(),
  pin: z.string().regex(/^\d{4,8}$/).nullable().optional(),
  active: z.boolean().default(true),
  locale: z.enum(['ar', 'en']).default('ar'),
});

export function listUsers(ctx: AppContext) {
  ctx.require('users.manage');
  return ctx.db
    .select({ id: users.id, username: users.username, displayName: users.displayName, roleId: users.roleId, active: users.active, locale: users.locale, hasPin: users.pinHash, hasPassword: users.passwordHash })
    .from(users)
    .where(isNull(users.deletedAt))
    .orderBy(asc(users.username))
    .all()
    .map((u) => ({ ...u, hasPin: !!u.hasPin, hasPassword: !!u.hasPassword }));
}

/** Names for pickers (login screen user list): no secrets. */
export function listLoginUsers(ctx: AppContext) {
  return ctx.db
    .select({ username: users.username, displayName: users.displayName, hasPin: users.pinHash })
    .from(users)
    .where(and(isNull(users.deletedAt), eq(users.active, true)))
    .orderBy(asc(users.displayName))
    .all()
    .map((u) => ({ username: u.username, displayName: u.displayName, hasPin: !!u.hasPin }));
}

/** Who can approve an action the current user may not do: other active users whose role has the permission. */
export function listApprovers(ctx: AppContext, permission: Permission) {
  const me = ctx.requireSession().userId;
  return ctx.db
    .select({ id: users.id, username: users.username, displayName: users.displayName, roleNameAr: roles.nameAr, roleNameEn: roles.nameEn, permissions: roles.permissions })
    .from(users)
    .innerJoin(roles, eq(roles.id, users.roleId))
    .where(and(isNull(users.deletedAt), eq(users.active, true), isNull(roles.deletedAt)))
    .orderBy(asc(users.displayName))
    .all()
    .filter((u) => u.id !== me && u.permissions.includes(permission))
    .map(({ username, displayName, roleNameAr, roleNameEn }) => ({ username, displayName, roleNameAr, roleNameEn }));
}

export async function saveUser(ctx: AppContext, raw: unknown): Promise<string> {
  ctx.require('users.manage');
  const input = userInput.parse(raw);
  const id = (raw as { id?: string | null }).id ?? null;
  const passwordHash = input.password ? await hashSecret(input.password) : undefined;
  const pinHash = input.pin ? await hashSecret(input.pin) : input.pin === null ? null : undefined;
  return ctx.repo.tx(() => {
    const clash = findUser(ctx, input.username);
    if (clash && clash.id !== id) throw new AppError('errors.username_taken');
    if (id) {
      ctx.repo.update('users', id, {
        username: input.username.toLowerCase(),
        displayName: input.displayName,
        roleId: input.roleId,
        active: input.active,
        locale: input.locale,
        ...(passwordHash !== undefined ? { passwordHash } : {}),
        ...(pinHash !== undefined ? { pinHash } : {}),
      });
      ctx.audit('users.update', { entity: 'users', entityId: id, details: { roleId: input.roleId, active: input.active, passwordChanged: !!passwordHash, pinChanged: pinHash !== undefined } });
      return id;
    }
    assert(passwordHash, 'errors.password_required');
    const u = ctx.repo.insert('users', {
      username: input.username.toLowerCase(),
      displayName: input.displayName,
      roleId: input.roleId,
      passwordHash,
      pinHash: pinHash ?? null,
      active: input.active,
      locale: input.locale,
    });
    ctx.audit('users.create', { entity: 'users', entityId: u.id, details: { roleId: input.roleId } });
    return u.id;
  });
}

export async function changeOwnPassword(ctx: AppContext, input: { current: string; next: string }): Promise<void> {
  const s = ctx.requireSession();
  const user = ctx.repo.getById('users', s.userId);
  assert(user && (await verifySecret(user.passwordHash, input.current)), 'errors.login_failed');
  assert(input.next.length >= 6, 'errors.password_too_short');
  const passwordHash = await hashSecret(input.next);
  ctx.repo.tx(() => {
    ctx.repo.update('users', s.userId, { passwordHash });
    ctx.audit('users.password_change', { entity: 'users', entityId: s.userId });
  });
}

export const roleInput = z.object({
  id: z.string().nullable().optional(),
  key: z.string().trim().min(1).max(40),
  nameAr: z.string().trim().min(1).max(60),
  nameEn: z.string().trim().min(1).max(60),
  permissions: z.array(z.enum(PERMISSIONS)),
  maxDiscountBps: z.number().int().min(0).max(10_000),
});

export function listRoles(ctx: AppContext) {
  return ctx.db.select().from(roles).where(isNull(roles.deletedAt)).orderBy(asc(roles.nameEn)).all();
}

export function saveRole(ctx: AppContext, raw: unknown): string {
  ctx.require('users.manage');
  const input = roleInput.parse(raw);
  return ctx.repo.tx(() => {
    if (input.id) {
      const existing = ctx.repo.getById('roles', input.id);
      assert(existing, 'errors.not_found');
      assert(!(existing.isSystem && existing.key === 'owner'), 'errors.owner_role_locked');
      ctx.repo.update('roles', input.id, { nameAr: input.nameAr, nameEn: input.nameEn, permissions: input.permissions, maxDiscountBps: input.maxDiscountBps });
      ctx.audit('roles.update', { entity: 'roles', entityId: input.id, details: { permissions: input.permissions, maxDiscountBps: input.maxDiscountBps } });
      return input.id;
    }
    const r = ctx.repo.insert('roles', { key: input.key, nameAr: input.nameAr, nameEn: input.nameEn, isSystem: false, permissions: input.permissions, maxDiscountBps: input.maxDiscountBps });
    ctx.audit('roles.create', { entity: 'roles', entityId: r.id, details: { permissions: input.permissions } });
    return r.id;
  });
}
