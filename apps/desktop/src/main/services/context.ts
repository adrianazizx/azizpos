import { eq } from 'drizzle-orm';
import { localState } from '@azizpos/db/sqlite';
import { wrapDrizzle, type Db, type Sqlite } from '../db/connection';
import { Repo, type RepoContext } from '../repo/repo';
import { AppError, PermissionError } from './errors';
import type { Permission } from './permissions';

export interface Clock {
  now(): number;
}

export interface DeviceIdentity {
  readonly deviceId: string;
  readonly deviceCode: string;
  readonly deviceName: string;
  readonly branchId: string;
}

export interface Session {
  readonly userId: string;
  readonly username: string;
  readonly displayName: string;
  readonly roleId: string;
  readonly roleKey: string;
  /** The role's names, shown under the user's name in the sidebar. */
  readonly roleNameAr: string;
  readonly roleNameEn: string;
  readonly permissions: ReadonlySet<string>;
  readonly maxDiscountBps: number;
  readonly startedAt: number;
}

/** A one-off manager approval for an action the current user may not do alone (spec §9). */
export interface Approval {
  readonly permission: Permission;
  readonly approvedBy: string;
}

export interface AppPaths {
  readonly dataDir: string;
  readonly dbFile: string;
  readonly defaultBackupDir: string;
}

export class AppContext {
  readonly db: Db;
  readonly repo: Repo;
  session: Session | null = null;
  private identityCache: DeviceIdentity | null = null;
  private systemDepth = 0;

  constructor(
    readonly sqlite: Sqlite,
    readonly clock: Clock,
    readonly paths: AppPaths,
  ) {
    this.db = wrapDrizzle(sqlite);
    this.repo = new Repo(this.db, sqlite, () => this.repoContext());
  }

  now(): number {
    return this.clock.now();
  }

  getLocal<T>(key: string): T | undefined {
    const row = this.db.select().from(localState).where(eq(localState.key, key)).get();
    return row ? (row.value as T) : undefined;
  }

  setLocal(key: string, value: unknown): void {
    this.db
      .insert(localState)
      .values({ key, value, updatedAt: this.now() })
      .onConflictDoUpdate({ target: localState.key, set: { value, updatedAt: this.now() } })
      .run();
  }

  isSetUp(): boolean {
    return this.getLocal<DeviceIdentity>('device') !== undefined;
  }

  identity(): DeviceIdentity {
    if (this.identityCache) return this.identityCache;
    const id = this.getLocal<DeviceIdentity>('device');
    if (!id) throw new AppError('errors.not_set_up');
    this.identityCache = id;
    return id;
  }

  setIdentity(id: DeviceIdentity): void {
    this.setLocal('device', id);
    this.identityCache = id;
  }

  /** Run `fn` as the system (seeding, sync bookkeeping): rows get createdBy = null. */
  asSystem<T>(fn: () => T): T {
    this.systemDepth += 1;
    try {
      return fn();
    } finally {
      this.systemDepth -= 1;
    }
  }

  private repoContext(): RepoContext {
    const id = this.identity();
    return {
      deviceId: id.deviceId,
      branchId: id.branchId,
      userId: this.systemDepth > 0 ? null : (this.session?.userId ?? null),
      now: () => this.now(),
    };
  }

  requireSession(): Session {
    if (!this.session) throw new AppError('errors.not_logged_in');
    return this.session;
  }

  can(permission: Permission): boolean {
    return this.session?.permissions.has(permission) ?? false;
  }

  /**
   * Require a permission. A manager approval for exactly this permission also passes;
   * it is audited by the caller via `audit(..., approval)`.
   */
  require(permission: Permission, approval?: Approval | null): void {
    this.requireSession();
    if (this.can(permission)) return;
    if (approval && approval.permission === permission) return;
    throw new PermissionError(permission);
  }

  /** Append to the audit log (spec §2.7). Part of the caller's transaction when inside one. */
  audit(action: string, opts: { entity?: string; entityId?: string; details?: Record<string, unknown>; approval?: Approval | null } = {}): void {
    this.repo.insert('audit_log', {
      at: this.now(),
      userId: this.session?.userId ?? null,
      approvedBy: opts.approval?.approvedBy ?? null,
      action,
      entity: opts.entity ?? null,
      entityId: opts.entityId ?? null,
      details: opts.details ?? null,
    });
  }
}
