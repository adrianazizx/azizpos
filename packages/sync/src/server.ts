/**
 * Server side of the sync protocol (docs/SYNC_PROTOCOL.md), shared by the Vercel route
 * handlers and the sync simulation tests. Works on any node-postgres Pool.
 *
 * Push:  one transaction; pg_advisory_xact_lock(org) so server_seq order equals commit order
 *        (it must be the TRANSACTION-scoped lock: Neon's pooled connections run PgBouncer in
 *        transaction mode). Duplicates (device, local_seq) are skipped. Each change is applied
 *        through the shared reducer inside a savepoint; anything that cannot be applied is
 *        recorded as a sync conflict, never dropped, and the batch carries on.
 * Pull:  changes after a cursor that did not originate from the caller.
 * Snapshot: keyset-paginated rows pinned to a server_seq for bootstrapping a new till.
 */
import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { SYNCED_TABLES } from '@azizpos/db/pg';
import type { ChangeRecord, EntityName, EnrolRequest, EnrolResponse, PullResponse, PushRequest, PushResponse, PushResult, ServerChange, SnapshotResponse } from '@azizpos/schema';
import { decide, naturalKey, type Row } from './reducer';

/** Single-organisation deployment: one advisory-lock key. */
export const ORG_LOCK_KEY = 0x417a697a; // "Aziz"
export const SERVER_DEVICE_ID = 'server';

/** Snapshot order: master data first, then history. */
export const SNAPSHOT_ORDER = [
  'branches',
  'warehouses',
  'devices',
  'accounts',
  'cash_boxes',
  'settings',
  'roles',
  'users',
  'parties',
  'categories',
  'items',
  'item_units',
  'barcodes',
  'price_levels',
  'prices',
  'exchange_rates',
  'shifts',
  'documents',
  'document_lines',
  'document_payments',
  'stock_movements',
  'journal_entries',
  'journal_lines',
  'cash_counts',
  'audit_log',
  'sync_conflicts',
] as const satisfies readonly (keyof typeof SYNCED_TABLES)[];

/* ---------------- Table metadata (column <-> property) ---------------- */

interface TableMeta {
  readonly sqlName: string;
  /** property name -> column name */
  readonly columns: ReadonlyMap<string, string>;
  /** column name -> property name */
  readonly properties: ReadonlyMap<string, string>;
  readonly jsonColumns: ReadonlySet<string>;
  readonly intColumns: ReadonlySet<string>;
}

/** Drizzle's snake_case casing: createdAt -> created_at (explicit names are kept). */
const snakeCase = (prop: string) => prop.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

const META = new Map<string, TableMeta>();
for (const [entity, table] of Object.entries(SYNCED_TABLES)) {
  const cfg = getTableConfig(table);
  const columns = new Map<string, string>();
  const properties = new Map<string, string>();
  const jsonColumns = new Set<string>();
  const intColumns = new Set<string>();
  for (const [prop, col] of Object.entries(table as unknown as Record<string, { name?: string; columnType?: string }>)) {
    if (!col || typeof col !== 'object' || typeof col.name !== 'string' || !col.columnType) continue;
    const name = col.name === prop ? snakeCase(prop) : col.name;
    columns.set(prop, name);
    properties.set(name, prop);
    if (col.columnType === 'PgJsonb') jsonColumns.add(name);
    if (col.columnType === 'PgBigInt53') intColumns.add(name);
  }
  META.set(entity, { sqlName: cfg.name, columns, properties, jsonColumns, intColumns });
}

function meta(entity: string): TableMeta {
  const m = META.get(entity);
  if (!m) throw new Error(`Unknown entity ${entity}`);
  return m;
}

const q = (ident: string) => `"${ident.replace(/"/g, '""')}"`;

/** A Postgres row (snake_case, int8 as strings) as a sync row (camelCase, numbers). */
function toRow(entity: string, dbRow: Record<string, unknown>): Row {
  const m = meta(entity);
  const out: Row = {};
  for (const [col, v] of Object.entries(dbRow)) {
    const prop = m.properties.get(col);
    if (!prop) continue;
    out[prop] = m.intColumns.has(col) && typeof v === 'string' ? Number(v) : v;
  }
  return out;
}

async function getRow(client: PoolClient, entity: string, id: string): Promise<Row | null> {
  const m = meta(entity);
  const r = await client.query(`SELECT * FROM ${q(m.sqlName)} WHERE id = $1`, [id]);
  return r.rows[0] ? toRow(entity, r.rows[0] as Record<string, unknown>) : null;
}

async function insertRow(client: PoolClient, entity: string, row: Row): Promise<void> {
  const m = meta(entity);
  const cols: string[] = [];
  const vals: unknown[] = [];
  for (const [prop, v] of Object.entries(row)) {
    const col = m.columns.get(prop);
    if (!col) throw new Error(`Unknown column ${entity}.${prop}`);
    cols.push(q(col));
    vals.push(m.jsonColumns.has(col) && v !== null && v !== undefined ? JSON.stringify(v) : v);
  }
  await client.query(`INSERT INTO ${q(m.sqlName)} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})`, vals);
}

async function updateRow(client: PoolClient, entity: string, id: string, patch: Row): Promise<void> {
  const m = meta(entity);
  const sets: string[] = [];
  const vals: unknown[] = [];
  for (const [prop, v] of Object.entries(patch)) {
    const col = m.columns.get(prop);
    if (!col) throw new Error(`Unknown column ${entity}.${prop}`);
    vals.push(m.jsonColumns.has(col) && v !== null && v !== undefined ? JSON.stringify(v) : v);
    sets.push(`${q(col)} = $${vals.length}`);
  }
  vals.push(id);
  await client.query(`UPDATE ${q(m.sqlName)} SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
}

/* ---------------- Devices and tokens ---------------- */

export const sha256 = (s: string): string => crypto.createHash('sha256').update(s).digest('hex');

export interface DeviceAuth {
  readonly deviceId: string;
  readonly branchId: string;
  readonly code: string;
}

export async function authenticateDevice(pool: Pool, token: string | null, now: number): Promise<DeviceAuth | null> {
  if (!token) return null;
  const r = await pool.query(
    `UPDATE device_credentials SET last_seen_at = $2 WHERE token_hash = $1 AND revoked_at IS NULL RETURNING device_id, branch_id, code`,
    [sha256(token), now],
  );
  const row = r.rows[0] as { device_id: string; branch_id: string; code: string } | undefined;
  return row ? { deviceId: row.device_id, branchId: row.branch_id, code: row.code } : null;
}

/**
 * Machine-readable reasons a request was refused. The till turns these into translated
 * messages (apps/desktop/src/main/sync/http.ts); the English message is for logs.
 */
export type SyncErrorCode =
  | 'enrol_code_invalid'
  | 'enrol_device_enrolled'
  | 'enrol_device_code_taken'
  | 'enrol_no_shop'
  | 'device_unauthorised'
  | 'rate_limited'
  | 'too_large'
  | 'bad_request'
  | 'change_rejected';

export class SyncHttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: SyncErrorCode = 'bad_request',
  ) {
    super(message);
    this.name = 'SyncHttpError';
  }
}

/** Create a one-time enrolment code (dashboard). Returns the code in clear ONCE. */
export async function createEnrolmentCode(pool: Pool, input: { branchId: string; deviceName: string; createdBy: string; now: number; ttlMs?: number }): Promise<string> {
  const code = crypto.randomInt(0, 1e8).toString().padStart(8, '0') + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  await pool.query(`INSERT INTO enrolment_codes (code_hash, branch_id, device_name, created_by, created_at, expires_at) VALUES ($1, $2, $3, $4, $5, $6)`, [
    sha256(code),
    input.branchId,
    input.deviceName,
    input.createdBy,
    input.now,
    input.now + (input.ttlMs ?? 24 * 3_600_000),
  ]);
  return code;
}

export async function enrol(pool: Pool, req: EnrolRequest, now: number): Promise<EnrolResponse> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ORG_LOCK_KEY]);
    const codeRow = (await client.query(`SELECT * FROM enrolment_codes WHERE code_hash = $1 FOR UPDATE`, [sha256(req.code)])).rows[0] as
      | { branch_id: string; device_name: string; used_at: string | null; expires_at: string }
      | undefined;
    if (!codeRow || codeRow.used_at !== null || Number(codeRow.expires_at) < now) throw new SyncHttpError(401, 'Invalid or expired enrolment code', 'enrol_code_invalid');
    // A fresh till joins by downloading the shop. With nothing uploaded yet it would end up with
    // no users and nobody could log in, so refuse and leave the code unused: the first till is
    // set up offline as a new shop and enrolled from Settings -> Sync.
    if (!req.device && !(await client.query(`SELECT 1 FROM users WHERE deleted_at IS NULL LIMIT 1`)).rowCount) {
      throw new SyncHttpError(409, 'The cloud has no shop yet: enrol the first till from Settings -> Sync', 'enrol_no_shop');
    }
    const taken = (await client.query(`SELECT device_id, code, revoked_at FROM device_credentials`)).rows as { device_id: string; code: string; revoked_at: string | null }[];
    // A till the owner disconnected may come back with a new code (DECISIONS T86): same row, new token, so
    // what it already sent stays known and it carries on from where it stopped. Its old token stays dead.
    const own = taken.find((t) => t.device_id === req.device?.deviceId);
    const rejoins = !!own && own.revoked_at !== null;
    let deviceId: string;
    let deviceCode: string;
    let deviceName: string;
    if (req.device) {
      if (own && !rejoins) throw new SyncHttpError(409, 'This till is already enrolled; revoke it first', 'enrol_device_enrolled');
      if (taken.some((t) => t.code === req.device?.deviceCode && t.device_id !== req.device.deviceId)) throw new SyncHttpError(409, `Device code ${req.device.deviceCode} is used by another till`, 'enrol_device_code_taken');
      deviceId = req.device.deviceId;
      deviceCode = req.device.deviceCode;
      deviceName = req.device.deviceName;
    } else {
      deviceId = crypto.randomUUID();
      let n = 1;
      while (taken.some((t) => t.code === `T${n}`)) n++;
      deviceCode = `T${n}`;
      deviceName = codeRow.device_name;
    }
    const token = crypto.randomBytes(32).toString('base64url');
    if (rejoins) {
      await client.query(`UPDATE device_credentials SET token_hash = $2, revoked_at = NULL, app_version = $3 WHERE device_id = $1`, [deviceId, sha256(token), req.appVersion]);
    } else {
      await client.query(
        `INSERT INTO device_credentials (device_id, branch_id, name, code, token_hash, created_at, app_version) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [deviceId, codeRow.branch_id, deviceName, deviceCode, sha256(token), now, req.appVersion],
      );
    }
    await client.query(`UPDATE enrolment_codes SET used_at = $2, device_id = $3 WHERE code_hash = $1`, [sha256(req.code), now, deviceId]);
    await client.query('COMMIT');
    return { deviceId, deviceCode, deviceName, branchId: codeRow.branch_id, token, serverTime: now };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/* ---------------- Push ---------------- */

async function nextSeq(client: PoolClient): Promise<number> {
  const r = await client.query(`SELECT nextval(pg_get_serial_sequence('change_log', 'server_seq')) AS s`);
  return Number((r.rows[0] as { s: string }).s);
}

async function appendLog(client: PoolClient, seq: number, c: Pick<ChangeRecord, 'changeId' | 'deviceId' | 'localSeq' | 'entity' | 'entityId' | 'op' | 'payload' | 'deviceTime'>, now: number): Promise<void> {
  await client.query(
    `INSERT INTO change_log (server_seq, change_id, device_id, local_seq, entity, entity_id, op, payload, device_time, received_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [seq, c.changeId, c.deviceId, c.localSeq, c.entity, c.entityId, c.op, JSON.stringify(c.payload), c.deviceTime, now],
  );
}

/** Record a conflict as a normal synced row (so every till and the dashboard see it). */
async function recordConflict(client: PoolClient, branchId: string, kind: string, entity: string, entityId: string, otherEntityId: string | null, details: Record<string, unknown>, now: number): Promise<void> {
  const seq = await nextSeq(client);
  const row: Row = {
    id: crypto.randomUUID(),
    branchId,
    createdAt: now,
    createdBy: null,
    originDeviceId: SERVER_DEVICE_ID,
    updatedAt: now,
    deletedAt: null,
    serverSeq: seq,
    kind,
    entity,
    entityId,
    otherEntityId,
    details,
    resolvedAt: null,
    resolvedBy: null,
    resolution: null,
  };
  await insertRow(client, 'sync_conflicts', row);
  const { serverSeq: _s, ...payload } = row;
  await appendLog(client, seq, { changeId: crypto.randomUUID(), deviceId: SERVER_DEVICE_ID, localSeq: seq, entity: 'sync_conflicts', entityId: row.id as string, op: 'insert', payload, deviceTime: now }, now);
}

export async function handlePush(pool: Pool, device: DeviceAuth, req: PushRequest, now: number): Promise<PushResponse> {
  const client = await pool.connect();
  const results: PushResult[] = [];
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ORG_LOCK_KEY]);
    for (const c of req.changes) {
      if (c.deviceId !== device.deviceId) {
        results.push({ localSeq: c.localSeq, status: 'rejected', serverSeq: null, reason: 'change belongs to another device' });
        continue;
      }
      const dup = (await client.query(`SELECT server_seq FROM change_log WHERE (device_id = $1 AND local_seq = $2) OR change_id = $3 LIMIT 1`, [c.deviceId, c.localSeq, c.changeId])).rows[0] as
        | { server_seq: string }
        | undefined;
      if (dup) {
        results.push({ localSeq: c.localSeq, status: 'duplicate', serverSeq: Number(dup.server_seq) });
        continue;
      }
      await client.query('SAVEPOINT change');
      try {
        const seq = await nextSeq(client);
        const existing = await getRow(client, c.entity, c.entityId);
        const d = decide({ change: c, existing, serverSeq: seq });
        if (d.kind === 'reject') throw new SyncHttpError(422, d.reason, 'change_rejected');
        if (d.kind === 'insert') await insertRow(client, c.entity, d.row);
        if (d.kind === 'update') await updateRow(client, c.entity, c.entityId, d.patch);
        await appendLog(client, seq, c, now);
        // Two tills created the same barcode / code offline: keep both, flag for a manager.
        if (d.kind === 'insert') {
          const key = naturalKey(c.entity, d.row);
          if (key) {
            const m = meta(c.entity);
            const col = m.columns.get(key.field) as string;
            const other = (await client.query(`SELECT id FROM ${q(m.sqlName)} WHERE ${q(col)} = $1 AND id <> $2 AND deleted_at IS NULL LIMIT 1`, [key.value, c.entityId])).rows[0] as { id: string } | undefined;
            if (other) await recordConflict(client, device.branchId, `duplicate_${key.field}`, c.entity, c.entityId, other.id, { [key.field]: key.value }, now);
          }
        }
        await client.query('RELEASE SAVEPOINT change');
        results.push({ localSeq: c.localSeq, status: d.kind === 'ignore' ? 'duplicate' : 'accepted', serverSeq: seq });
      } catch (err) {
        await client.query('ROLLBACK TO SAVEPOINT change');
        const reason = err instanceof Error ? err.message : String(err);
        // Keep the rejected change itself so nothing is lost; a manager decides.
        await recordConflict(client, device.branchId, 'rejected_change', c.entity, c.entityId, null, { reason, change: c }, now);
        // Remember we handled it, so a retry is a duplicate rather than a new conflict.
        await appendLog(client, await nextSeq(client), { ...c, entity: 'sync_conflicts', op: 'insert', entityId: `rejected:${c.changeId}`, payload: { rejected: true } }, now);
        results.push({ localSeq: c.localSeq, status: 'rejected', serverSeq: null, reason });
      }
    }
    const acked = req.changes.reduce((m, c) => Math.max(m, c.localSeq), 0);
    await client.query(
      `UPDATE device_credentials SET last_push_at = $2, last_acked_local_seq = GREATEST(last_acked_local_seq, $3), pending_reported = $4, app_version = $5 WHERE device_id = $1`,
      [device.deviceId, now, acked, req.pending, req.appVersion],
    );
    await client.query('COMMIT');
    return { ackedLocalSeq: acked, results, serverTime: now };
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/* ---------------- Pull ---------------- */

export async function handlePull(pool: Pool, device: DeviceAuth, since: number, limit: number, now: number): Promise<PullResponse> {
  const r = await pool.query(`SELECT * FROM change_log WHERE server_seq > $1 ORDER BY server_seq LIMIT $2`, [since, limit]);
  const rows = r.rows as { server_seq: string; change_id: string; device_id: string; local_seq: string; entity: string; entity_id: string; op: string; payload: Record<string, unknown>; device_time: string }[];
  const changes: ServerChange[] = rows
    .filter((x) => x.device_id !== device.deviceId && !(x.entity === 'sync_conflicts' && x.entity_id.startsWith('rejected:')))
    .map((x) => ({
      serverSeq: Number(x.server_seq),
      changeId: x.change_id,
      deviceId: x.device_id,
      localSeq: Number(x.local_seq),
      entity: x.entity as ServerChange['entity'],
      entityId: x.entity_id,
      op: x.op as ServerChange['op'],
      payload: x.payload,
      deviceTime: Number(x.device_time),
    }));
  const last = rows.at(-1);
  await pool.query(`UPDATE device_credentials SET last_pull_at = $2 WHERE device_id = $1`, [device.deviceId, now]);
  return { changes, nextSince: last ? Number(last.server_seq) : since, hasMore: rows.length === limit, serverTime: now };
}

/* ---------------- Snapshot ---------------- */

export async function handleSnapshot(pool: Pool, q0: { pinnedSeq: number; entity?: string | undefined; after?: string | undefined; limit: number }, now: number): Promise<SnapshotResponse> {
  let pinnedSeq = q0.pinnedSeq;
  if (pinnedSeq === 0) {
    const r = await pool.query(`SELECT COALESCE(MAX(server_seq), 0) AS s FROM change_log`);
    pinnedSeq = Number((r.rows[0] as { s: string }).s);
  }
  const order: readonly string[] = SNAPSHOT_ORDER;
  let idx = q0.entity ? order.indexOf(q0.entity) : 0;
  if (idx < 0) throw new SyncHttpError(400, 'Unknown entity');
  let after = q0.entity ? q0.after : undefined;
  // Skip empty tables so one request makes progress.
  for (; idx < order.length; idx++) {
    const entity = order[idx] as string;
    const m = meta(entity);
    const r = await pool.query(`SELECT * FROM ${q(m.sqlName)} WHERE ($1::text IS NULL OR id > $1) ORDER BY id LIMIT $2`, [after ?? null, q0.limit]);
    if (r.rows.length > 0) {
      const rows = (r.rows as Record<string, unknown>[]).map((row) => toRow(entity, row));
      const full = r.rows.length === q0.limit;
      const lastId = String(rows[rows.length - 1]?.id);
      const nextEntity = order[idx + 1];
      return {
        pinnedSeq,
        entity: entity as SnapshotResponse['entity'],
        rows,
        next: full ? { entity: entity as EntityName, after: lastId } : nextEntity ? { entity: nextEntity as EntityName } : null,
        serverTime: now,
      };
    }
    after = undefined;
  }
  return { pinnedSeq, entity: null, rows: [], next: null, serverTime: now };
}

/* ---------------- Rate limiting ---------------- */

/** Fixed-window limiter in Postgres (works across Vercel instances). True = allowed. */
export async function rateLimit(pool: Pool, key: string, limit: number, windowMs: number, now: number): Promise<boolean> {
  const r = await pool.query(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, $2, 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start <= $2 - $3 THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start <= $2 - $3 THEN $2 ELSE rate_limits.window_start END
     RETURNING count`,
    [key, now, windowMs],
  );
  return Number((r.rows[0] as { count: string }).count) <= limit;
}

/* ---------------- Test and dashboard helpers ---------------- */

/** All rows of an entity as sync rows, ordered by id (used by convergence tests). */
export async function dumpEntity(pool: Pool, entity: string): Promise<Row[]> {
  const m = meta(entity);
  const r = await pool.query(`SELECT * FROM ${q(m.sqlName)} ORDER BY id`);
  return (r.rows as Record<string, unknown>[]).map((row) => toRow(entity, row));
}

/** Apply the cloud migration SQL files (drizzle-kit output) to an empty database. */
export async function applySqlMigrations(pool: Pool, files: readonly string[]): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS __migrations (tag text PRIMARY KEY, applied_at bigint NOT NULL)`);
  for (const sqlText of files) {
    const tag = crypto.createHash('sha256').update(sqlText).digest('hex').slice(0, 16);
    const done = await pool.query(`SELECT 1 FROM __migrations WHERE tag = $1`, [tag]);
    if (done.rowCount) continue;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const stmt of sqlText.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)) await client.query(stmt);
      await client.query(`INSERT INTO __migrations (tag, applied_at) VALUES ($1, $2)`, [tag, Date.now()]);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }
  }
}
