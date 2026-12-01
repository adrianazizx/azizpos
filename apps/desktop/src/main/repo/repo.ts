/**
 * THE ONLY WRITER OF SYNCED TABLES (spec §12, architecture test in test/architecture.test.ts).
 *
 * Every insert, update and soft delete of a synced table goes through `Repo`, which writes
 * the row and appends a change record to the local `outbox` in the same SQLite transaction.
 * Nothing else may write synced tables, so nothing can change without being synced.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { v7 as uuidv7 } from 'uuid';
import { SYNCED_TABLES, outbox } from '@azizpos/db/sqlite';
import { isInsertOnly, type EntityName } from '@azizpos/schema';
import type { Db, Sqlite } from '../db/connection';

export type Row = Record<string, unknown>;

/** Columns every synced row has. The repository fills them. */
export const COMMON_COLUMNS = ['id', 'branchId', 'createdAt', 'createdBy', 'originDeviceId', 'updatedAt', 'deletedAt', 'serverSeq'] as const;

export interface RepoContext {
  readonly deviceId: string;
  readonly branchId: string;
  /** Current user, or null for system actions (seeding, migrations). */
  readonly userId: string | null;
  readonly now: () => number;
}

type Table = (typeof SYNCED_TABLES)[EntityName];
type InsertOf<E extends EntityName> = (typeof SYNCED_TABLES)[E]['$inferInsert'];
type SelectOf<E extends EntityName> = (typeof SYNCED_TABLES)[E]['$inferSelect'];
/** What callers provide on insert: business columns, optionally an id. */
export type NewRow<E extends EntityName> = Omit<InsertOf<E>, (typeof COMMON_COLUMNS)[number]> & { id?: string };

export class InsertOnlyError extends Error {
  constructor(entity: string) {
    super(`${entity} is insert-only: posted history is never changed`);
    this.name = 'InsertOnlyError';
  }
}

export class Repo {
  constructor(
    readonly db: Db,
    readonly sqlite: Sqlite,
    private readonly ctx: () => RepoContext,
  ) {}

  private table(entity: EntityName): Table {
    return SYNCED_TABLES[entity];
  }

  /** Run `fn` in one transaction (nested calls become savepoints). */
  tx<T>(fn: () => T): T {
    return this.sqlite.transaction(fn)();
  }

  private appendOutbox(entity: EntityName, entityId: string, op: 'insert' | 'update' | 'delete', payload: Row, now: number): void {
    this.db.insert(outbox).values({ changeId: uuidv7(), entity, entityId, op, payload, deviceTime: now }).run();
  }

  /** Insert a new row; fills common columns; returns the stored row. */
  insert<E extends EntityName>(entity: E, values: NewRow<E>): SelectOf<E> {
    const c = this.ctx();
    const now = c.now();
    const row = {
      ...values,
      id: values.id ?? uuidv7(),
      branchId: c.branchId,
      createdAt: now,
      createdBy: c.userId,
      originDeviceId: c.deviceId,
      updatedAt: now,
      deletedAt: null,
      serverSeq: null,
    } as unknown as SelectOf<E>;
    return this.tx(() => {
      this.db.insert(this.table(entity)).values(row as never).run();
      const stored = this.getById(entity, (row as Row).id as string) as SelectOf<E>;
      this.appendOutbox(entity, (row as Row).id as string, 'insert', stored as Row, now);
      return stored;
    });
  }

  /** Insert many rows of one entity in one transaction. */
  insertMany<E extends EntityName>(entity: E, values: readonly NewRow<E>[]): SelectOf<E>[] {
    return this.tx(() => values.map((v) => this.insert(entity, v)));
  }

  getById<E extends EntityName>(entity: E, id: string): SelectOf<E> | undefined {
    const t = this.table(entity) as unknown as { id: never };
    return this.db
      .select()
      .from(this.table(entity) as never)
      .where(eq(t.id, id as never))
      .get() as SelectOf<E> | undefined;
  }

  /**
   * Update master data. Only fields that actually change are written and synced
   * (field-level last-writer-wins). Returns the updated row.
   */
  update<E extends EntityName>(entity: E, id: string, patch: Partial<Omit<InsertOf<E>, (typeof COMMON_COLUMNS)[number]>>): SelectOf<E> {
    if (isInsertOnly(entity)) throw new InsertOnlyError(entity);
    return this.tx(() => {
      const current = this.getById(entity, id) as Row | undefined;
      if (!current) throw new Error(`${entity} ${id} not found`);
      const changed: Row = {};
      for (const [k, v] of Object.entries(patch as Row)) {
        if ((COMMON_COLUMNS as readonly string[]).includes(k)) continue;
        if (v === undefined) continue;
        if (JSON.stringify(current[k] ?? null) !== JSON.stringify(v ?? null)) changed[k] = v;
      }
      if (Object.keys(changed).length === 0) return current as SelectOf<E>;
      const now = this.ctx().now();
      changed.updatedAt = now;
      const t = this.table(entity) as unknown as { id: never };
      this.db
        .update(this.table(entity) as never)
        .set(changed as never)
        .where(eq(t.id, id as never))
        .run();
      this.appendOutbox(entity, id, 'update', changed, now);
      return this.getById(entity, id) as SelectOf<E>;
    });
  }

  /** Soft delete (sets deletedAt). Posted history cannot be deleted. */
  softDelete(entity: EntityName, id: string): void {
    if (isInsertOnly(entity)) throw new InsertOnlyError(entity);
    this.tx(() => {
      const now = this.ctx().now();
      const t = this.table(entity) as unknown as { id: never; deletedAt: never };
      const res = this.db
        .update(this.table(entity) as never)
        .set({ deletedAt: now, updatedAt: now } as never)
        .where(and(eq(t.id, id as never), isNull(t.deletedAt)))
        .run();
      if (res.changes > 0) this.appendOutbox(entity, id, 'delete', { deletedAt: now, updatedAt: now }, now);
    });
  }

  /** Number of changes waiting to be pushed. */
  pendingCount(): number {
    const r = this.db.select({ n: sql<number>`count(*)` }).from(outbox).where(isNull(outbox.pushedAt)).get();
    return r?.n ?? 0;
  }
}
