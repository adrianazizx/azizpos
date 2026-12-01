/**
 * Start-up integrity check in a worker thread, so a large database on a slow hard disk
 * never delays the first screen (spec §14 + the 5-second cold-start target).
 */
import { parentPort, workerData } from 'node:worker_threads';
import Database from 'better-sqlite3';

const { dbFile } = workerData as { dbFile: string };
try {
  const db = new Database(dbFile, { readonly: true, fileMustExist: true });
  const rows = db.pragma('quick_check') as { quick_check: string }[];
  db.close();
  const messages = rows.map((r) => r.quick_check);
  parentPort?.postMessage({ ok: messages.length === 1 && messages[0] === 'ok', messages: messages.slice(0, 10) });
} catch (err) {
  parentPort?.postMessage({ ok: false, messages: [err instanceof Error ? err.message : String(err)] });
}
