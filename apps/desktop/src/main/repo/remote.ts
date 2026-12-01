/**
 * Device-side sync store (implements LocalSyncStore from @azizpos/sync).
 *
 * This is the second (and only other) writer of synced tables: it applies changes that came
 * FROM the server, so they must NOT go back into the outbox. It lives in src/main/repo/ so
 * the architecture test allows it.
 *
 * Field protection (docs/SYNC_PROTOCOL.md): a pulled change never overwrites a field this
 * till changed more recently — i.e. a field in an outbox record that is still pending, or
 * that the server ordered AFTER the pulled change. The till's own value wins at the server,
 * so skipping it locally is what makes every copy converge.
 */
import { and, asc, eq, gt, isNull, lte, or, sql } from 'drizzle-orm';
import { SYNCED_TABLES, outbox } from '@azizpos/db/sqlite';
import { decide, type LocalSyncStore, type Row } from '@azizpos/sync';
import type { ChangeRecord, PushResponse, ServerChange } from '@azizpos/schema';
import type { EntityName } from '@azizpos/schema';
import type { Db, Sqlite } from '../db/connection';

export interface RemoteStoreHooks {
  /** Called after rows of these entities changed (search index, cost cache). */
  readonly onApplied?: (entity: string, ids: readonly string[]) => void;
  readonly onServerTime?: (serverTime: number, localTime: number) => void;
  readonly deviceId: () => string;
  readonly now: () => number;
  readonly getLocal: <T>(key: string) => T | undefined;
  readonly setLocal: (key: string, value: unknown) => void;
}

export class SqliteSyncStore implements LocalSyncStore {
  constructor(
    private readonly db: Db,
    private readonly sqlite: Sqlite,
    private readonly hooks: RemoteStoreHooks,
  ) {}

  pendingBatch(maxChanges: number, maxBytes: number): ChangeRecord[] {
    const rows = this.db.select().from(outbox).where(isNull(outbox.pushedAt)).orderBy(asc(outbox.seq)).limit(maxChanges).all();
    const out: ChangeRecord[] = [];
    let bytes = 0;
    const deviceId = this.hooks.deviceId();
    for (const r of rows) {
      const rec: ChangeRecord = { changeId: r.changeId, deviceId, localSeq: r.seq, entity: r.entity as ChangeRecord['entity'], entityId: r.entityId, op: r.op, payload: r.payload, deviceTime: r.deviceTime };
      const size = JSON.stringify(rec).length;
      if (out.length > 0 && bytes + size > maxBytes) break;
      bytes += size;
      out.push(rec);
    }
    return out;
  }

  pendingCount(): number {
    return this.db.select({ n: sql<number>`count(*)` }).from(outbox).where(isNull(outbox.pushedAt)).get()?.n ?? 0;
  }

  markPushed(response: PushResponse, at: number): void {
    this.sqlite.transaction(() => {
      for (const r of response.results) {
        this.db.update(outbox).set({ pushedAt: at, serverSeq: r.serverSeq }).where(eq(outbox.seq, r.localSeq)).run();
      }
      // Anything at or below the acknowledged sequence is durably stored at the server.
      this.db
        .update(outbox)
        .set({ pushedAt: at })
        .where(and(isNull(outbox.pushedAt), lte(outbox.seq, response.ackedLocalSeq)))
        .run();
    })();
  }

  getCursor(): number {
    return this.hooks.getLocal<number>('syncCursor') ?? 0;
  }

  /** Fields of a row this device changed more recently than `serverSeq`. */
  private protectedFields(entity: string, entityId: string, serverSeq: number): Set<string> | 'all' {
    const rows = this.db
      .select({ op: outbox.op, payload: outbox.payload })
      .from(outbox)
      .where(and(eq(outbox.entity, entity), eq(outbox.entityId, entityId), or(isNull(outbox.pushedAt), isNull(outbox.serverSeq), gt(outbox.serverSeq, serverSeq))))
      .all();
    const fields = new Set<string>();
    for (const r of rows) for (const k of Object.keys(r.payload)) fields.add(k);
    return fields;
  }

  private getRow(entity: EntityName, id: string): Row | null {
    const table = SYNCED_TABLES[entity] as unknown as { id: never };
    return (this.db.select().from(SYNCED_TABLES[entity] as never).where(eq(table.id, id as never)).get() as Row | undefined) ?? null;
  }

  /** Apply one change from the server. Returns what happened, for tests and logs. */
  applyOne(change: Pick<ServerChange, 'entity' | 'entityId' | 'op' | 'payload' | 'serverSeq'>): 'insert' | 'update' | 'ignore' | 'reject' {
    const entity = change.entity as EntityName;
    const table = SYNCED_TABLES[entity];
    if (!table) return 'reject';
    const existing = this.getRow(entity, change.entityId);
    const decision = decide({ change, existing, serverSeq: change.serverSeq, protectedFields: this.protectedFields(entity, change.entityId, change.serverSeq) });
    switch (decision.kind) {
      case 'insert':
        this.db.insert(table).values(decision.row as never).run();
        return 'insert';
      case 'update': {
        const t = table as unknown as { id: never };
        this.db
          .update(table)
          .set(decision.patch as never)
          .where(eq(t.id, change.entityId as never))
          .run();
        return 'update';
      }
      case 'ignore':
        return 'ignore';
      case 'reject':
        // The server already accepted this change, so a local rejection means this copy has
        // diverged. Keep a local note; the manager resolves it (data is never dropped).
        this.sqlite
          .prepare(
            `INSERT INTO sync_conflicts (id, branch_id, created_at, created_by, origin_device_id, updated_at, kind, entity, entity_id, details)
             VALUES (lower(hex(randomblob(16))), '', ?, NULL, ?, ?, 'local_reject', ?, ?, ?)`,
          )
          .run(this.hooks.now(), this.hooks.deviceId(), this.hooks.now(), change.entity, change.entityId, JSON.stringify({ reason: decision.reason, serverSeq: change.serverSeq }));
        return 'reject';
    }
  }

  applyPulled(changes: readonly ServerChange[], nextSince: number): void {
    const touched = new Map<string, Set<string>>();
    this.sqlite.transaction(() => {
      for (const c of changes) {
        const r = this.applyOne(c);
        if (r === 'insert' || r === 'update') {
          const set = touched.get(c.entity) ?? new Set<string>();
          set.add(c.entityId);
          if (c.entity === 'barcodes' || c.entity === 'item_units' || c.entity === 'stock_movements') {
            const itemId = (c.payload.itemId as string | undefined) ?? (this.getRow(c.entity as EntityName, c.entityId)?.itemId as string | undefined);
            if (itemId) touched.set('items', (touched.get('items') ?? new Set()).add(itemId));
          }
          touched.set(c.entity, set);
        }
      }
      this.hooks.setLocal('syncCursor', nextSince);
      // Pushed records ordered at or before the cursor no longer protect anything.
      this.db
        .delete(outbox)
        .where(and(lte(outbox.serverSeq, nextSince), sql`${outbox.pushedAt} IS NOT NULL`, lte(outbox.pushedAt, this.hooks.now() - 7 * 86_400_000)))
        .run();
      for (const [entity, ids] of touched) this.hooks.onApplied?.(entity, [...ids]);
    })();
  }

  isBootstrapped(): boolean {
    return this.hooks.getLocal<boolean>('bootstrapped') === true;
  }

  applySnapshotPage(entity: string, rows: readonly Record<string, unknown>[]): void {
    const ids: string[] = [];
    this.sqlite.transaction(() => {
      for (const row of rows) {
        const id = String(row.id);
        const r = this.applyOne({ entity: entity as ServerChange['entity'], entityId: id, op: 'insert', payload: stripSeq(row), serverSeq: Number(row.serverSeq ?? 1) || 1 });
        if (r === 'insert' || r === 'update') ids.push(id);
      }
      if (ids.length) this.hooks.onApplied?.(entity, ids);
    })();
  }

  finishBootstrap(pinnedSeq: number): void {
    this.sqlite.transaction(() => {
      this.hooks.setLocal('syncCursor', pinnedSeq);
      this.hooks.setLocal('bootstrapped', true);
    })();
  }

  setServerTime(serverTime: number, at: number): void {
    this.hooks.onServerTime?.(serverTime, at);
  }
}

function stripSeq(row: Record<string, unknown>): Record<string, unknown> {
  const { serverSeq: _s, ...rest } = row;
  return rest;
}

