/**
 * The change reducer shared by the desktop (applying pulled changes to SQLite) and the
 * cloud (applying pushed changes to Postgres). It is a PURE decision function: each side
 * looks up the existing row itself, asks `decide`, and executes the decision in its own
 * transaction. This keeps one set of rules while SQLite runs synchronously and Postgres
 * asynchronously.
 *
 * Rules (docs/SYNC_PROTOCOL.md):
 *  - Insert-only entities (posted documents and their lines, payments, stock movements,
 *    journal entries/lines, rates, audit rows, cash counts) accept inserts only. Re-applying
 *    an identical insert is ignored (idempotent replay). Anything else is rejected and kept
 *    as a sync conflict, never silently dropped.
 *  - Master data is last-writer-wins PER FIELD in server arrival order. Device clocks are
 *    never compared. Identity columns are never changed by a patch.
 *  - Deletes are soft (deletedAt).
 */
import { isInsertOnly, validateInsert, validatePatch, type ChangeRecord } from '@azizpos/schema';

export type Row = Record<string, unknown>;

/** Columns a patch may never change. */
export const IDENTITY_FIELDS = ['id', 'branchId', 'createdAt', 'createdBy', 'originDeviceId', 'serverSeq'] as const;
const identity = new Set<string>(IDENTITY_FIELDS);

export interface DecideInput {
  readonly change: Pick<ChangeRecord, 'entity' | 'entityId' | 'op' | 'payload'>;
  readonly existing: Row | null;
  readonly serverSeq: number;
  /**
   * Desktop only: fields this device changed more recently than `serverSeq`
   * (pending in its outbox, or pushed and ordered after this change). They are kept,
   * because the device's own value wins at the server. 'all' protects every field.
   */
  readonly protectedFields?: ReadonlySet<string> | 'all';
}

export type Decision =
  | { readonly kind: 'insert'; readonly row: Row }
  | { readonly kind: 'update'; readonly patch: Row }
  | { readonly kind: 'ignore'; readonly reason: string }
  | { readonly kind: 'reject'; readonly reason: string };

function sameContent(a: Row, b: Row): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (k === 'serverSeq') continue;
    const va = a[k] ?? null;
    const vb = b[k] ?? null;
    if (JSON.stringify(va) !== JSON.stringify(vb)) return false;
  }
  return true;
}

function toPatch(fields: Row, serverSeq: number, protectedFields: DecideInput['protectedFields']): Decision {
  if (protectedFields === 'all') return { kind: 'ignore', reason: 'all fields changed locally more recently' };
  const patch: Row = {};
  for (const [k, v] of Object.entries(fields)) {
    if (identity.has(k)) continue;
    if (protectedFields?.has(k)) continue;
    patch[k] = v;
  }
  if (Object.keys(patch).length === 0) return { kind: 'ignore', reason: 'nothing to change' };
  patch.serverSeq = serverSeq;
  return { kind: 'update', patch };
}

export function decide(input: DecideInput): Decision {
  const { change, existing, serverSeq } = input;
  const insertOnly = isInsertOnly(change.entity);

  if (change.op === 'insert') {
    const v = validateInsert(change.entity, change.payload);
    if (!v.ok) return { kind: 'reject', reason: `invalid insert: ${v.error}` };
    if (v.row.id !== change.entityId) return { kind: 'reject', reason: 'entityId does not match payload id' };
    if (!existing) return { kind: 'insert', row: { ...v.row, serverSeq } };
    if (insertOnly) {
      return sameContent(existing, v.row)
        ? { kind: 'ignore', reason: 'replay of an identical insert' }
        : { kind: 'reject', reason: 'insert-only row already exists with different content' };
    }
    // Master data inserted twice (e.g. deterministic seed rows): merge as an update.
    return toPatch(v.row, serverSeq, input.protectedFields);
  }

  if (insertOnly) return { kind: 'reject', reason: `${change.op} is not allowed on insert-only entity ${change.entity}` };
  if (!existing) return { kind: 'reject', reason: `${change.op} of a row that does not exist` };

  if (change.op === 'update') {
    const v = validatePatch(change.entity, change.payload);
    if (!v.ok) return { kind: 'reject', reason: `invalid update: ${v.error}` };
    return toPatch(v.row, serverSeq, input.protectedFields);
  }

  // delete (soft)
  const v = validatePatch(change.entity, change.payload);
  if (!v.ok || typeof v.row.deletedAt !== 'number') return { kind: 'reject', reason: 'a delete must carry deletedAt' };
  return toPatch({ deletedAt: v.row.deletedAt, updatedAt: v.row.updatedAt ?? v.row.deletedAt }, serverSeq, input.protectedFields);
}

/**
 * Natural keys that must be unique among live rows. Two devices creating the same
 * barcode or code offline keep BOTH rows; the store records a sync conflict for a manager.
 */
export const NATURAL_KEYS: Readonly<Record<string, string>> = {
  items: 'code',
  barcodes: 'barcode',
  parties: 'code',
  users: 'username',
};

export function naturalKey(entity: string, row: Row): { field: string; value: string } | null {
  const field = NATURAL_KEYS[entity];
  if (!field) return null;
  const value = row[field];
  return typeof value === 'string' && value !== '' ? { field, value } : null;
}
