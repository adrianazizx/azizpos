/**
 * Updates (spec §14): from GitHub Releases via electron-updater, or from a USB stick with no
 * internet. Never installs during an open shift; always asks the user first.
 */
import { app, dialog, type BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import electronUpdater from 'electron-updater';
import type { Runtime } from './runtime';
import { currentShift } from './services/shifts';

const { autoUpdater } = electronUpdater;

export type UpdateState = { kind: 'idle' } | { kind: 'checking' } | { kind: 'available'; version: string } | { kind: 'downloading'; percent: number } | { kind: 'ready'; version: string } | { kind: 'error'; message: string };

export class Updater {
  state: UpdateState = { kind: 'idle' };
  constructor(
    private readonly rt: Runtime,
    private readonly win: () => BrowserWindow | null,
  ) {
    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = false;
    autoUpdater.on('checking-for-update', () => this.set({ kind: 'checking' }));
    autoUpdater.on('update-available', (i) => this.set({ kind: 'available', version: i.version }));
    autoUpdater.on('update-not-available', () => this.set({ kind: 'idle' }));
    autoUpdater.on('download-progress', (p) => this.set({ kind: 'downloading', percent: Math.floor(p.percent) }));
    autoUpdater.on('update-downloaded', (i) => this.set({ kind: 'ready', version: i.version }));
    autoUpdater.on('error', (e) => this.set({ kind: 'error', message: e.message }));
  }

  private set(s: UpdateState) {
    this.state = s;
    this.win()?.webContents.send('event', { type: 'update-status', state: s });
  }

  async check(): Promise<void> {
    if (!app.isPackaged) return;
    try {
      await autoUpdater.checkForUpdates();
    } catch (e) {
      this.set({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  }

  private shiftOpen(): boolean {
    return this.rt.dbState.kind === 'ok' && this.rt.ctx.isSetUp() && !!currentShift(this.rt.ctx);
  }

  /** Install the downloaded update now (after asking). Refused during an open shift. */
  install(): { ok: boolean; reason?: string } {
    if (this.shiftOpen()) return { ok: false, reason: 'errors.update_shift_open' };
    if (this.state.kind !== 'ready') return { ok: false, reason: 'errors.update_not_ready' };
    this.rt.close();
    autoUpdater.quitAndInstall(false, true);
    return { ok: true };
  }

  /** Install a new version from a file (USB stick): the NSIS installer .exe. */
  async installFromFile(): Promise<{ ok: boolean; reason?: string }> {
    if (this.shiftOpen()) return { ok: false, reason: 'errors.update_shift_open' };
    const win = this.win();
    const r = await dialog.showOpenDialog(win ?? undefined!, { filters: [{ name: 'AzizPOS installer', extensions: ['exe'] }], properties: ['openFile'] });
    if (r.canceled || !r.filePaths[0]) return { ok: false, reason: 'cancelled' };
    const file = r.filePaths[0];
    if (!/azizpos/i.test(file)) return { ok: false, reason: 'errors.update_wrong_file' };
    this.rt.close();
    spawn(file, ['--updated'], { detached: true, stdio: 'ignore' }).unref();
    app.quit();
    return { ok: true };
  }
}
