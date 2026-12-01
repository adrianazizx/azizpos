import { z } from 'zod';
import { SYNCED_ENTITY_NAMES } from './entities';

/** Hard limits for one push or pull batch (spec §12: <= 500 changes, ~1 MB). */
export const MAX_BATCH_CHANGES = 500;
export const MAX_BATCH_BYTES = 1_000_000;

export const entityName = z.enum(SYNCED_ENTITY_NAMES);
export const changeOp = z.enum(['insert', 'update', 'delete']);

/** One change made on a device, as stored in its outbox and sent to the server. */
export const changeRecord = z.object({
  changeId: z.uuid(),
  deviceId: z.string().min(1).max(64),
  localSeq: z.number().int().positive(),
  entity: entityName,
  entityId: z.string().min(1).max(64),
  op: changeOp,
  /** insert: the full row. update: only the changed fields (+ updatedAt). delete: { deletedAt }. */
  payload: z.record(z.string(), z.unknown()),
  deviceTime: z.number().int(),
});
export type ChangeRecord = z.infer<typeof changeRecord>;

/** A change as returned by pull, stamped with its server order. */
export const serverChange = changeRecord.extend({ serverSeq: z.number().int().positive() });
export type ServerChange = z.infer<typeof serverChange>;

export const pushRequest = z.object({
  changes: z.array(changeRecord).max(MAX_BATCH_CHANGES),
  /** How many changes are still waiting on the device after this batch. */
  pending: z.number().int().nonnegative(),
  appVersion: z.string().max(40),
});
export type PushRequest = z.infer<typeof pushRequest>;

export const pushResult = z.object({
  localSeq: z.number().int().positive(),
  status: z.enum(['accepted', 'duplicate', 'rejected']),
  /** Server order of the change; null when rejected (rejections are kept as sync conflicts, never dropped). */
  serverSeq: z.number().int().positive().nullable(),
  reason: z.string().optional(),
});
export type PushResult = z.infer<typeof pushResult>;

export const pushResponse = z.object({
  /** Highest local sequence the server has durably handled; the device may mark everything up to it as pushed. */
  ackedLocalSeq: z.number().int().nonnegative(),
  results: z.array(pushResult),
  serverTime: z.number().int(),
});
export type PushResponse = z.infer<typeof pushResponse>;

export const pullQuery = z.object({
  since: z.coerce.number().int().nonnegative(),
  limit: z.coerce.number().int().min(1).max(MAX_BATCH_CHANGES).default(MAX_BATCH_CHANGES),
});

export const pullResponse = z.object({
  changes: z.array(serverChange),
  /** Cursor to send as `since` next time. */
  nextSince: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  serverTime: z.number().int(),
});
export type PullResponse = z.infer<typeof pullResponse>;

export const snapshotQuery = z.object({
  /** Server sequence the snapshot is pinned to (0 = start a new snapshot). */
  pinnedSeq: z.coerce.number().int().nonnegative().default(0),
  entity: entityName.optional(),
  /** Last id returned for this entity (keyset pagination). */
  after: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(MAX_BATCH_CHANGES).default(MAX_BATCH_CHANGES),
});

export const snapshotResponse = z.object({
  pinnedSeq: z.number().int().nonnegative(),
  entity: entityName.nullable(),
  rows: z.array(z.record(z.string(), z.unknown())),
  /** Where to continue: same entity after `after`, or the next entity; null when done. */
  next: z.object({ entity: entityName, after: z.string().optional() }).nullable(),
  serverTime: z.number().int(),
});
export type SnapshotResponse = z.infer<typeof snapshotResponse>;

export const enrolRequest = z.object({
  code: z.string().min(6).max(64),
  appVersion: z.string().max(40),
  /**
   * A till that was already set up offline keeps its identity: it sends its device id and
   * code. A fresh till omits this and receives an identity from the server.
   */
  device: z
    .object({ deviceId: z.string().min(1).max(64), deviceCode: z.string().regex(/^[A-Z0-9]{1,4}$/), deviceName: z.string().min(1).max(60) })
    .optional(),
});
export type EnrolRequest = z.infer<typeof enrolRequest>;

export const enrolResponse = z.object({
  deviceId: z.string(),
  deviceCode: z.string(),
  deviceName: z.string(),
  branchId: z.string(),
  token: z.string(),
  serverTime: z.number().int(),
});
export type EnrolResponse = z.infer<typeof enrolResponse>;

export const healthResponse = z.object({
  ok: z.boolean(),
  db: z.object({ ok: z.boolean(), latencyMs: z.number().nullable(), error: z.string().nullable() }),
  serverTime: z.number().int(),
  version: z.string(),
  region: z.string().nullable(),
});
export type HealthResponse = z.infer<typeof healthResponse>;
