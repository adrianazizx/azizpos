/**
 * Electron main process. Security (spec §3): context isolation on, node integration off,
 * sandboxed renderer, strict CSP, no remote content, no navigation, no new windows,
 * every permission request denied. The renderer reaches data only through one typed IPC
 * channel whose inputs are validated with Zod.
 */
import path from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, safeStorage, session, shell } from 'electron';
import { ZodError } from 'zod';
import { Runtime } from './runtime';
import { dispatch } from './ipc/handlers';
import { AppError } from './services/errors';
import { Updater } from './updater';
import createIntegrityWorker from './db/integrity.worker?nodeWorker';
import type { TokenVault } from './services/sync';

const isDev = !app.isPackaged && !!process.env.ELECTRON_RENDERER_URL;
// The dev server needs Vite's inline React refresh preamble and its blob worker (see the matching
// index.html rewrite in electron.vite.config.ts); built and packaged apps never get these.
const CSP = [
  "default-src 'self'",
  isDev ? "script-src 'self' 'unsafe-inline'; worker-src 'self' blob:" : "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  isDev ? "connect-src 'self' ws://localhost:* http://localhost:*" : "connect-src 'self'",
  "frame-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const dataDir = process.env.AZIZPOS_DATA_DIR ?? path.join(app.getPath('userData'), 'data');
let win: BrowserWindow | null = null;
let runtime: Runtime;

/** Device token encrypted with the OS (DPAPI on Windows) and kept in the database. */
function vault(): TokenVault {
  const key = 'deviceToken';
  return {
    get() {
      if (runtime.dbState.kind !== 'ok') return null;
      const stored = runtime.ctx.getLocal<string>(key);
      if (!stored) return null;
      const buf = Buffer.from(stored, 'base64');
      return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    },
    set(token: string) {
      const enc = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(token) : Buffer.from(token, 'utf8');
      runtime.ctx.setLocal(key, enc.toString('base64'));
    },
    clear() {
      runtime.ctx.setLocal(key, null);
    },
  };
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1366,
    height: 800,
    minWidth: 1024,
    minHeight: 640,
    show: false,
    backgroundColor: '#f5f7f6',
    title: 'AzizPOS',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: !app.isPackaged,
    },
  });
  win.once('ready-to-show', () => {
    win?.maximize();
    win?.show();
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!isDev || !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '')) e.preventDefault();
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url);
    return { action: 'deny' };
  });
  if (isDev) void win.loadURL(process.env.ELECTRON_RENDERER_URL as string);
  else void win.loadFile(path.join(import.meta.dirname, '../renderer/index.html'));
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_wc, _perm, cb) => cb(false));
  session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
    cb({ responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [CSP] } });
  });

  runtime = new Runtime(
    { dataDir, dbFile: path.join(dataDir, 'shop.db'), defaultBackupDir: path.join(dataDir, 'backups') },
    app.getVersion(),
    vault(),
    { now: () => Date.now() },
    createIntegrityWorker,
  );
  await runtime.open();
  runtime.startSync();
  const updater = new Updater(runtime, () => win);
  runtime.on('sync-status', (s) => win?.webContents.send('event', { type: 'sync-status', status: s }));
  runtime.on('db-damaged', () => win?.webContents.send('event', { type: 'db-damaged' }));

  ipcMain.handle('api', async (event, method: unknown, args: unknown) => {
    if (event.senderFrame?.url && !(event.senderFrame.url.startsWith('file://') || (isDev && event.senderFrame.url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '')))) {
      return { ok: false, error: { code: 'errors.forbidden' } };
    }
    if (typeof method !== 'string') return { ok: false, error: { code: 'errors.unknown_method' } };
    try {
      if (method === 'update.check') return { ok: true, value: (await updater.check(), updater.state) };
      if (method === 'update.state') return { ok: true, value: updater.state };
      if (method === 'update.install') return { ok: true, value: updater.install() };
      if (method === 'update.fromFile') return { ok: true, value: await updater.installFromFile() };
      return { ok: true, value: await dispatch(runtime, method, args, win) };
    } catch (err) {
      if (err instanceof AppError) return { ok: false, error: { code: err.code, params: err.params } };
      if (err instanceof ZodError) return { ok: false, error: { code: 'errors.invalid_input', params: { detail: err.issues[0]?.message ?? '' } } };
      // The money core refuses a number it cannot hold exactly (packages/core/src/money/round.ts).
      if (err instanceof RangeError && /safe integer/i.test(err.message)) return { ok: false, error: { code: 'errors.number_too_big' } };
      console.error(`[api] ${method}`, err);
      return { ok: false, error: { code: 'errors.unexpected', params: { detail: err instanceof Error ? err.message : String(err) } } };
    }
  });

  createWindow();
  setTimeout(() => void updater.check(), 30_000);
  setInterval(() => void updater.check(), 6 * 3_600_000);
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  runtime?.close();
  app.quit();
});

app.on('web-contents-created', (_e, contents) => {
  contents.on('will-attach-webview', (ev) => ev.preventDefault());
});
