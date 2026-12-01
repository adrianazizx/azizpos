/**
 * Backup and restore (spec §14).
 *
 * A backup is the SQLite online backup of the live database, gzip-compressed, with a
 * SHA-256 checksum stored in a small manifest next to it:
 *   azizpos-<device>-<yyyymmdd-hhmmss>-<kind>.db.gz
 *   azizpos-<device>-<yyyymmdd-hhmmss>-<kind>.json   { sha256, sizeBytes, schemaVersion, ... }
 * Restore verifies the checksum FIRST, decompresses to a temp file, runs an integrity check
 * and refuses a schema newer than this app before anything is replaced.
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { pipeline } from 'node:stream/promises';
import { desc } from 'drizzle-orm';
import { backupsLog } from '@azizpos/db/sqlite';
import { fullIntegrityCheck, openSqlite } from '../db/connection';
import { currentSchemaVersion, SCHEMA_VERSION } from '../db/migrations';
import type { AppContext } from './context';
import { AppError } from './errors';
import { getDeviceSettings } from './settings';
import { newId } from './ids';

export type BackupKind = 'auto' | 'manual' | 'pre-migration' | 'shift-close' | 'pre-restore';

export interface BackupManifest {
  readonly format: 'azizpos-backup-1';
  readonly file: string;
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly createdAt: number;
  readonly kind: BackupKind;
  readonly schemaVersion: number;
  readonly deviceCode: string | null;
  readonly appVersion: string;
}

export function backupDir(ctx: AppContext): string {
  return getDeviceSettings(ctx).backupDir ?? ctx.paths.defaultBackupDir;
}

function stamp(t: number): string {
  const d = new Date(t);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * Flush a file to disk. Opened read-write: on Windows, FlushFileBuffers (behind fsync) is
 * refused with EPERM on a read-only handle.
 */
export function fsyncFile(file: string): void {
  const fd = fs.openSync(file, 'r+');
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export async function sha256File(file: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), hash);
  return hash.digest('hex');
}

/**
 * Back up a database file (by its open handle) into `dir`. Works for any open
 * better-sqlite3 handle, so it can run before migrations too.
 */
export async function backupSqlite(
  sqlite: AppContext['sqlite'],
  opts: { dir: string; kind: BackupKind; deviceCode: string | null; appVersion: string; now: number },
): Promise<BackupManifest> {
  fs.mkdirSync(opts.dir, { recursive: true });
  const base = `azizpos-${opts.deviceCode ?? 'new'}-${stamp(opts.now)}-${opts.kind}`;
  const tmp = path.join(os.tmpdir(), `${base}-${process.pid}.db`);
  const gz = path.join(opts.dir, `${base}.db.gz`);
  try {
    await sqlite.backup(tmp);
    await pipeline(fs.createReadStream(tmp), zlib.createGzip({ level: 6 }), fs.createWriteStream(gz));
    // fsync the backup so it survives a power cut right after.
    fsyncFile(gz);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  const manifest: BackupManifest = {
    format: 'azizpos-backup-1',
    file: path.basename(gz),
    sha256: await sha256File(gz),
    sizeBytes: fs.statSync(gz).size,
    createdAt: opts.now,
    kind: opts.kind,
    schemaVersion: currentSchemaVersion(sqlite),
    deviceCode: opts.deviceCode,
    appVersion: opts.appVersion,
  };
  fs.writeFileSync(path.join(opts.dir, `${base}.json`), JSON.stringify(manifest, null, 2));
  return manifest;
}

export async function createBackup(ctx: AppContext, kind: BackupKind, appVersion: string): Promise<BackupManifest> {
  if (kind === 'manual') ctx.require('backup.create');
  const dir = backupDir(ctx);
  const deviceCode = ctx.isSetUp() ? ctx.identity().deviceCode : null;
  try {
    const manifest = await backupSqlite(ctx.sqlite, { dir, kind, deviceCode, appVersion, now: ctx.now() });
    ctx.db.insert(backupsLog).values({ id: newId(), at: manifest.createdAt, kind, path: path.join(dir, manifest.file), sizeBytes: manifest.sizeBytes, sha256: manifest.sha256, ok: true }).run();
    if (ctx.isSetUp()) ctx.audit('backup.create', { details: { kind, file: manifest.file, sizeBytes: manifest.sizeBytes } });
    pruneBackups(dir, getDeviceSettings(ctx).backupKeep);
    return manifest;
  } catch (err) {
    ctx.db.insert(backupsLog).values({ id: newId(), at: ctx.now(), kind, path: dir, sizeBytes: 0, sha256: '', ok: false, error: String(err) }).run();
    throw err;
  }
}

/** Keep the newest `keep` backups of each kind except pre-migration/pre-restore (keep 3 of those). */
export function pruneBackups(dir: string, keep: number): void {
  const manifests = listBackupFiles(dir);
  const byKind = new Map<string, BackupManifest[]>();
  for (const m of manifests) byKind.set(m.kind, [...(byKind.get(m.kind) ?? []), m]);
  for (const [kind, list] of byKind) {
    const limit = kind === 'pre-migration' || kind === 'pre-restore' ? 3 : Math.max(1, keep);
    for (const old of list.slice(limit)) {
      fs.rmSync(path.join(dir, old.file), { force: true });
      fs.rmSync(path.join(dir, old.file.replace(/\.db\.gz$/, '.json')), { force: true });
    }
  }
}

/** Backups found in a folder (newest first), from their manifests. */
export function listBackupFiles(dir: string): BackupManifest[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.startsWith('azizpos-') && f.endsWith('.json'))
    .map((f) => {
      try {
        return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as BackupManifest;
      } catch {
        return null;
      }
    })
    .filter((m): m is BackupManifest => !!m && m.format === 'azizpos-backup-1' && fs.existsSync(path.join(dir, m.file)))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function backupHistory(ctx: AppContext, limit = 50) {
  return ctx.db.select().from(backupsLog).orderBy(desc(backupsLog.at)).limit(limit).all();
}

export interface VerifiedBackup {
  readonly manifest: BackupManifest;
  /** Decompressed, integrity-checked database ready to swap in. */
  readonly tempDbFile: string;
}

/** Verify checksum, decompress, check integrity and schema. Nothing live is touched. */
export async function verifyBackup(gzFile: string): Promise<VerifiedBackup> {
  const manifestFile = gzFile.replace(/\.db\.gz$/, '.json');
  if (!fs.existsSync(gzFile) || !fs.existsSync(manifestFile)) throw new AppError('errors.backup_missing');
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as BackupManifest;
  const actual = await sha256File(gzFile);
  if (actual !== manifest.sha256) throw new AppError('errors.backup_checksum');
  const tempDbFile = path.join(os.tmpdir(), `azizpos-restore-${process.pid}-${Date.now()}.db`);
  await pipeline(fs.createReadStream(gzFile), zlib.createGunzip(), fs.createWriteStream(tempDbFile));
  const db = openSqlite(tempDbFile);
  try {
    const check = fullIntegrityCheck(db);
    if (!check.ok) throw new AppError('errors.backup_corrupt');
    if (currentSchemaVersion(db) > SCHEMA_VERSION) throw new AppError('errors.backup_newer_schema');
  } finally {
    db.close();
  }
  return { manifest, tempDbFile };
}

/**
 * Swap a verified backup in place of the live database file. The caller must have CLOSED
 * the live database first and reopens it afterwards. WAL/SHM files of the old database are
 * removed so they cannot be replayed onto the restored one.
 */
export function swapInDatabase(verified: VerifiedBackup, dbFile: string): void {
  for (const suffix of ['-wal', '-shm']) fs.rmSync(dbFile + suffix, { force: true });
  fs.rmSync(verified.tempDbFile + '-wal', { force: true });
  fs.rmSync(verified.tempDbFile + '-shm', { force: true });
  const staging = dbFile + '.restoring';
  fs.copyFileSync(verified.tempDbFile, staging);
  fsyncFile(staging);
  fs.renameSync(staging, dbFile);
  fs.rmSync(verified.tempDbFile, { force: true });
}
