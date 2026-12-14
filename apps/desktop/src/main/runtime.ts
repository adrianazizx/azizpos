/**
 * The running app: owns the database, the AppContext, printers, sync, backups and updates.
 * The database can be swapped (restore), so everything goes through `runtime.ctx`.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import type { Worker, WorkerOptions } from 'node:worker_threads';
import type { SyncEngine, SyncStatus } from '@azizpos/sync';
import { openSqlite, type Sqlite } from './db/connection';
import { migrate, NewerSchemaError, pendingMigrations } from './db/migrations';
import { AppContext, type Approval, type AppPaths, type Clock } from './services/context';
import { backupSqlite, createBackup, swapInDatabase, verifyBackup } from './services/backup';
import { createSyncEngine, finishJoin, httpTransport, type TokenVault } from './services/sync';
import { getDeviceSettings } from './services/settings';
import { currentShift } from './services/shifts';
import { driverFor, labelPrinterFor, type LabelPrinter, type PrinterDriver } from './printing/drivers';
import type { Permission } from './services/permissions';

export type DbState = { kind: 'ok' } | { kind: 'damaged'; messages: string[] } | { kind: 'newer'; message: string };

export class Runtime extends EventEmitter {
  ctx!: AppContext;
  sqlite!: Sqlite;
  dbState: DbState = { kind: 'ok' };
  engine: SyncEngine | null = null;
  syncStatus: SyncStatus | null = null;
  private approvals = new Map<string, { approval: Approval; expires: number }>();
  private backupTimer: NodeJS.Timeout | null = null;

  constructor(
    readonly paths: AppPaths,
    readonly appVersion: string,
    readonly vault: TokenVault,
    readonly clock: Clock = { now: () => Date.now() },
    /** Creates the integrity-check worker (injected so the runtime stays testable). */
    private readonly integrityWorker: ((o: WorkerOptions) => Worker) | null = null,
  ) {
    super();
  }

  /** Open (or re-open) the database: integrity check, pre-migration backup, migrations. */
  async open(): Promise<void> {
    fs.mkdirSync(path.dirname(this.paths.dbFile), { recursive: true });
    const existed = fs.existsSync(this.paths.dbFile);
    this.sqlite = openSqlite(this.paths.dbFile);
    if (existed) {
      // Cheap synchronous probe: the header and schema must be readable.
      try {
        this.sqlite.prepare('SELECT count(*) FROM sqlite_master').get();
      } catch (err) {
        this.dbState = { kind: 'damaged', messages: [err instanceof Error ? err.message : String(err)] };
        return;
      }
      // The full quick_check reads every page: run it in the background.
      this.checkInBackground();
    }
    try {
      // Back up BEFORE migrating (spec §14): wait for the backup, then migrate.
      const pending = pendingMigrations(this.sqlite);
      if (existed && pending.length > 0) {
        let deviceCode: string | null = null;
        try {
          const row = this.sqlite.prepare(`SELECT value FROM local_state WHERE key = 'device'`).get() as { value: string } | undefined;
          deviceCode = row ? (JSON.parse(row.value) as { deviceCode: string }).deviceCode : null;
        } catch {
          deviceCode = null;
        }
        await backupSqlite(this.sqlite, { dir: this.paths.defaultBackupDir, kind: 'pre-migration', deviceCode, appVersion: this.appVersion, now: Date.now() });
      }
      migrate(this.sqlite);
    } catch (err) {
      if (err instanceof NewerSchemaError) {
        this.dbState = { kind: 'newer', message: err.message };
        return;
      }
      throw err;
    }
    this.dbState = { kind: 'ok' };
    this.ctx = new AppContext(this.sqlite, this.clock, this.paths);
    this.startBackground();
  }

  /** Full integrity check off the main thread; a damaged database switches to recovery. */
  private checkInBackground(): void {
    if (!this.integrityWorker) return;
    const worker = this.integrityWorker({ workerData: { dbFile: this.paths.dbFile } });
    worker.once('message', (r: { ok: boolean; messages: string[] }) => {
      if (!r.ok) {
        this.dbState = { kind: 'damaged', messages: r.messages };
        this.emit('db-damaged', r.messages);
      }
      void worker.terminate();
    });
    worker.once('error', () => void worker.terminate());
  }

  close(): void {
    this.stopBackground();
    try {
      this.sqlite?.close();
    } catch {
      /* already closed */
    }
  }

  /* ---------------- Printing ---------------- */

  printer(): PrinterDriver {
    return driverFor(getDeviceSettings(this.ctx).printerDriver);
  }

  labelPrinter(): LabelPrinter {
    return labelPrinterFor(getDeviceSettings(this.ctx).labelDriver);
  }

  /* ---------------- Approvals (one-time, held in the main process) ---------------- */

  storeApproval(approval: Approval): string {
    const token = crypto.randomBytes(16).toString('hex');
    this.approvals.set(token, { approval, expires: Date.now() + 2 * 60_000 });
    return token;
  }

  /** Consume an approval token for exactly this permission. */
  takeApproval(token: string | null | undefined, permission: Permission): Approval | null {
    if (!token) return null;
    const a = this.approvals.get(token);
    this.approvals.delete(token);
    if (!a || a.expires < Date.now() || a.approval.permission !== permission) return null;
    return a.approval;
  }

  /* ---------------- Sync ---------------- */

  startSync(): void {
    this.engine?.stop();
    this.engine = null;
    if (!this.ctx?.isSetUp()) return;
    const dev = getDeviceSettings(this.ctx);
    if (!dev.syncEnabled || !dev.apiUrl || !this.vault.get()) return;
    this.engine = createSyncEngine(this.ctx, {
      transport: httpTransport(this.ctx, this.vault),
      appVersion: this.appVersion,
      onStatus: (s) => {
        this.syncStatus = s;
        if (s.state === 'idle' && this.ctx.getLocal<boolean>('needsDeviceSeed')) finishJoin(this.ctx);
        this.emit('sync-status', s);
      },
    });
    this.syncStatus = this.engine.getStatus();
    this.engine.start();
  }

  /* ---------------- Background: daily backup ---------------- */

  private startBackground(): void {
    this.stopBackground();
    const tick = () => {
      if (!this.ctx?.isSetUp()) return;
      const last = this.ctx.sqlite.prepare(`SELECT MAX(at) AS at FROM backups_log WHERE ok = 1 AND kind IN ('auto','shift-close','manual')`).get() as { at: number | null };
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (!last.at || last.at < today.getTime()) {
        void createBackup(this.ctx, 'auto', this.appVersion).catch((e: unknown) => this.emit('backup-error', String(e)));
      }
    };
    this.backupTimer = setInterval(tick, 30 * 60_000);
    setTimeout(tick, 60_000);
  }

  private stopBackground(): void {
    if (this.backupTimer) clearInterval(this.backupTimer);
    this.backupTimer = null;
    this.engine?.stop();
  }

  /* ---------------- Restore ---------------- */

  /** Restore a verified backup: close, swap, reopen. A pre-restore backup is taken first when possible. */
  async restore(gzFile: string): Promise<void> {
    const verified = await verifyBackup(gzFile);
    if (this.dbState.kind === 'ok' && this.ctx) {
      if (currentShift(this.ctx)) throw new Error('Close the shift before restoring');
      await createBackup(this.ctx, 'pre-restore', this.appVersion).catch(() => undefined);
    }
    this.close();
    swapInDatabase(verified, this.paths.dbFile);
    await this.open();
    this.startSync();
  }
}
