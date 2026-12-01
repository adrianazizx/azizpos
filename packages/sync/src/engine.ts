/**
 * Background sync engine (desktop). Transport-independent: the same engine can talk to
 * the Vercel API over HTTPS today and to a LAN hub later (spec §12, M9).
 *
 * Never blocks the interface: every call is async and failures only change the status.
 */
import type { ChangeRecord, PullResponse, PushRequest, PushResponse, ServerChange, SnapshotResponse } from '@azizpos/schema';

export interface Transport {
  push(req: PushRequest): Promise<PushResponse>;
  pull(since: number, limit: number): Promise<PullResponse>;
  snapshot(q: { pinnedSeq: number; entity?: string; after?: string; limit: number }): Promise<SnapshotResponse>;
}

/** Thrown by a transport when the device token was refused (revoked or unknown). */
export class UnauthorisedError extends Error {
  constructor(message = 'Device is not authorised') {
    super(message);
    this.name = 'UnauthorisedError';
  }
}

/** The device-side storage the engine drives. Implemented over SQLite in the desktop app. */
export interface LocalSyncStore {
  /** Oldest unpushed changes, in local order, within the batch limits. */
  pendingBatch(maxChanges: number, maxBytes: number): ChangeRecord[];
  pendingCount(): number;
  /** Record server results; mark everything up to ackedLocalSeq as pushed. One transaction. */
  markPushed(response: PushResponse, at: number): void;
  getCursor(): number;
  /** Apply a pulled batch and move the cursor in ONE transaction. */
  applyPulled(changes: readonly ServerChange[], nextSince: number): void;
  /** Bootstrap: has a snapshot been completed? */
  isBootstrapped(): boolean;
  /** Bootstrap: write one page of snapshot rows (insert or replace). One transaction. */
  applySnapshotPage(entity: string, rows: readonly Record<string, unknown>[]): void;
  finishBootstrap(pinnedSeq: number): void;
  setServerTime(serverTime: number, at: number): void;
}

export type SyncState = 'idle' | 'syncing' | 'offline' | 'error' | 'unauthorised' | 'disabled';

export interface SyncStatus {
  readonly state: SyncState;
  readonly pending: number;
  readonly lastSuccessAt: number | null;
  readonly lastAttemptAt: number | null;
  readonly lastError: string | null;
  readonly nextAttemptAt: number | null;
  readonly cursor: number;
}

export interface SyncEngineOptions {
  readonly transport: Transport;
  readonly store: LocalSyncStore;
  readonly appVersion: string;
  readonly intervalMs?: number;
  readonly maxBatchChanges?: number;
  readonly maxBatchBytes?: number;
  readonly now?: () => number;
  readonly random?: () => number;
  readonly onStatus?: (s: SyncStatus) => void;
  readonly setTimer?: (fn: () => void, ms: number) => unknown;
  readonly clearTimer?: (handle: unknown) => void;
}

/** Exponential backoff with full jitter, capped. attempt 0 -> up to base. */
export function backoffDelay(attempt: number, random: () => number, baseMs = 5_000, capMs = 15 * 60_000): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.min(attempt, 20));
  return Math.floor(random() * ceiling);
}

export class SyncEngine {
  private readonly o: Required<Omit<SyncEngineOptions, 'onStatus'>> & Pick<SyncEngineOptions, 'onStatus'>;
  private status: SyncStatus;
  private running: Promise<SyncStatus> | null = null;
  private timer: unknown = null;
  private failures = 0;
  private started = false;

  constructor(opts: SyncEngineOptions) {
    this.o = {
      intervalMs: 60_000,
      maxBatchChanges: 500,
      maxBatchBytes: 900_000,
      now: () => Date.now(),
      random: Math.random,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
      ...opts,
    };
    this.status = {
      state: 'idle',
      pending: this.o.store.pendingCount(),
      lastSuccessAt: null,
      lastAttemptAt: null,
      lastError: null,
      nextAttemptAt: null,
      cursor: this.o.store.getCursor(),
    };
  }

  getStatus(): SyncStatus {
    return this.status;
  }

  private update(patch: Partial<SyncStatus>): void {
    this.status = { ...this.status, ...patch };
    this.o.onStatus?.(this.status);
  }

  /** Run one full sync (bootstrap if needed, push everything, pull everything). Coalesces concurrent calls. */
  syncNow(): Promise<SyncStatus> {
    if (this.running) return this.running;
    this.running = this.run().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    this.schedule(0);
  }

  stop(): void {
    this.started = false;
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.timer = null;
  }

  /** Call when the network comes back: sync soon instead of waiting for the backoff. */
  onReconnect(): void {
    this.failures = 0;
    if (this.started) this.schedule(0);
  }

  private schedule(ms: number): void {
    if (!this.started) return;
    if (this.timer !== null) this.o.clearTimer(this.timer);
    this.update({ nextAttemptAt: this.o.now() + ms });
    this.timer = this.o.setTimer(() => {
      this.timer = null;
      void this.syncNow().then((s) => {
        if (s.state === 'unauthorised') return;
        const delay = s.state === 'idle' ? this.o.intervalMs : backoffDelay(this.failures, this.o.random);
        this.schedule(Math.max(delay, 1_000));
      });
    }, ms);
  }

  private async run(): Promise<SyncStatus> {
    const { store, transport } = this.o;
    this.update({ state: 'syncing', lastAttemptAt: this.o.now(), pending: store.pendingCount() });
    try {
      if (!store.isBootstrapped()) await this.bootstrap();

      // Push until the outbox is empty.
      for (;;) {
        const batch = store.pendingBatch(this.o.maxBatchChanges, this.o.maxBatchBytes);
        if (batch.length === 0) break;
        const res = await transport.push({ changes: batch, pending: Math.max(0, store.pendingCount() - batch.length), appVersion: this.o.appVersion });
        store.markPushed(res, this.o.now());
        store.setServerTime(res.serverTime, this.o.now());
        const last = batch[batch.length - 1] as ChangeRecord;
        if (res.ackedLocalSeq < last.localSeq) throw new Error('Server did not acknowledge the whole batch');
        this.update({ pending: store.pendingCount() });
      }

      // Pull until caught up.
      for (;;) {
        const since = store.getCursor();
        const res = await transport.pull(since, this.o.maxBatchChanges);
        store.applyPulled(res.changes, res.nextSince);
        store.setServerTime(res.serverTime, this.o.now());
        this.update({ cursor: res.nextSince });
        if (!res.hasMore) break;
      }

      this.failures = 0;
      this.update({ state: 'idle', lastSuccessAt: this.o.now(), lastError: null, pending: store.pendingCount() });
    } catch (err) {
      if (err instanceof UnauthorisedError) {
        this.update({ state: 'unauthorised', lastError: err.message });
      } else {
        this.failures += 1;
        const message = err instanceof Error ? err.message : String(err);
        const offline = /fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|network|timeout|aborted/i.test(message);
        this.update({ state: offline ? 'offline' : 'error', lastError: message, pending: store.pendingCount() });
      }
    }
    return this.status;
  }

  private async bootstrap(): Promise<void> {
    const { store, transport } = this.o;
    let pinnedSeq = 0;
    let entity: string | undefined;
    let after: string | undefined;
    for (;;) {
      const page = await transport.snapshot({ pinnedSeq, ...(entity ? { entity } : {}), ...(after ? { after } : {}), limit: this.o.maxBatchChanges });
      pinnedSeq = page.pinnedSeq;
      if (page.entity && page.rows.length > 0) store.applySnapshotPage(page.entity, page.rows);
      if (!page.next) break;
      entity = page.next.entity;
      after = page.next.after;
    }
    store.finishBootstrap(pinnedSeq);
  }
}
