/**
 * Printer drivers (spec §8). Both print the same HTML so Arabic is shaped by Chromium:
 *  - HtmlPrinterDriver: silent print through the Windows printer driver.
 *  - EscPosPrinterDriver: renders the HTML to a bitmap and sends ESC/POS raster bytes RAW.
 * Both can pulse the cash drawer by sending ESC/POS bytes RAW to the printer.
 */
import { BrowserWindow } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { concat, drawerPulse, feedAndCut, init, rasterFromBitmap } from './escpos';

export interface PrintJob {
  readonly html: string;
  readonly printerName: string | null;
  /** 'roll' for receipts and roll labels, otherwise a sheet size. */
  readonly page: 'roll' | 'A4' | 'A5';
  readonly widthMm?: 58 | 80;
  readonly copies?: number;
}

export interface PrinterDriver {
  readonly kind: 'html' | 'escpos';
  print(job: PrintJob): Promise<void>;
  openDrawer(printerName: string | null): Promise<void>;
}

const POWERSHELL_RAW = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System; using System.Runtime.InteropServices;
public class AzizRawPrint {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFO { [MarshalAs(UnmanagedType.LPWStr)] public string pDocName; [MarshalAs(UnmanagedType.LPWStr)] public string pOutputFile; [MarshalAs(UnmanagedType.LPWStr)] public string pDataType; }
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern bool OpenPrinter(string name, out IntPtr h, IntPtr d);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool ClosePrinter(IntPtr h);
  [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)] public static extern int StartDocPrinter(IntPtr h, int level, [In] DOCINFO di);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndDocPrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool StartPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool EndPagePrinter(IntPtr h);
  [DllImport("winspool.drv", SetLastError = true)] public static extern bool WritePrinter(IntPtr h, byte[] b, int n, out int w);
  public static void Send(string printer, byte[] data) {
    IntPtr h; if (!OpenPrinter(printer, out h, IntPtr.Zero)) throw new Exception("OpenPrinter failed: " + Marshal.GetLastWin32Error());
    try { var di = new DOCINFO(); di.pDocName = "AzizPOS"; di.pDataType = "RAW";
      if (StartDocPrinter(h, 1, di) == 0) throw new Exception("StartDocPrinter failed: " + Marshal.GetLastWin32Error());
      StartPagePrinter(h); int written; WritePrinter(h, data, data.Length, out written); EndPagePrinter(h); EndDocPrinter(h);
    } finally { ClosePrinter(h); }
  }
}
"@
[AzizRawPrint]::Send($env:AZIZ_PRINTER, [IO.File]::ReadAllBytes($env:AZIZ_FILE))
`;

/**
 * Send bytes RAW to a printer. Windows: winspool through PowerShell (no native module).
 * Printer name and file are passed as environment variables, never on the command line.
 */
export async function sendRaw(printerName: string, bytes: Uint8Array): Promise<void> {
  const file = path.join(os.tmpdir(), `azizpos-raw-${process.pid}-${Date.now()}.bin`);
  fs.writeFileSync(file, bytes);
  try {
    await new Promise<void>((resolve, reject) => {
      const child =
        process.platform === 'win32'
          ? spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(POWERSHELL_RAW, 'utf16le').toString('base64')], {
              env: { ...process.env, AZIZ_PRINTER: printerName, AZIZ_FILE: file },
              windowsHide: true,
            })
          : spawn('lp', ['-d', printerName, '-o', 'raw', file]);
      let err = '';
      child.stderr?.on('data', (d) => (err += String(d)));
      child.on('error', reject);
      child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`Raw print failed (${code}): ${err.trim()}`))));
    });
  } finally {
    fs.rmSync(file, { force: true });
  }
}

async function withHiddenWindow<T>(width: number, html: string, fn: (win: BrowserWindow) => Promise<T>): Promise<T> {
  const win = new BrowserWindow({
    show: false,
    width,
    height: 800,
    useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, offscreen: false },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    return await fn(win);
  } finally {
    win.destroy();
  }
}

export class HtmlPrinterDriver implements PrinterDriver {
  readonly kind = 'html' as const;
  async print(job: PrintJob): Promise<void> {
    const widthPx = job.page === 'roll' ? ((job.widthMm ?? 80) * 96) / 25.4 : 794;
    await withHiddenWindow(Math.ceil(widthPx), job.html, async (win) => {
      const heightPx = (await win.webContents.executeJavaScript('document.documentElement.scrollHeight')) as number;
      const pageSize =
        job.page === 'roll'
          ? { width: (job.widthMm ?? 80) * 1000, height: Math.max(50_000, Math.ceil((heightPx * 25.4 * 1000) / 96) + 5_000) }
          : job.page;
      await new Promise<void>((resolve, reject) => {
        win.webContents.print(
          { silent: true, printBackground: true, deviceName: job.printerName ?? '', margins: { marginType: 'none' }, pageSize, copies: job.copies ?? 1 },
          (ok, reason) => (ok ? resolve() : reject(new Error(`Print failed: ${reason}`))),
        );
      });
    });
  }
  async openDrawer(printerName: string | null): Promise<void> {
    if (!printerName) throw new Error('No printer configured for the cash drawer');
    await sendRaw(printerName, drawerPulse());
  }
}

export class EscPosPrinterDriver implements PrinterDriver {
  readonly kind = 'escpos' as const;
  async print(job: PrintJob): Promise<void> {
    if (!job.printerName) throw new Error('No printer configured');
    const dots = (job.widthMm ?? 80) === 80 ? 576 : 384;
    const bytes = await withHiddenWindow(dots, job.html, async (win) => {
      const height = (await win.webContents.executeJavaScript('document.documentElement.scrollHeight')) as number;
      win.setContentSize(dots, height);
      const image = await win.webContents.capturePage({ x: 0, y: 0, width: dots, height });
      const size = image.getSize();
      return rasterFromBitmap(new Uint8Array(image.toBitmap()), size.width, size.height);
    });
    const copies = Math.max(1, job.copies ?? 1);
    const parts: Uint8Array[] = [];
    for (let i = 0; i < copies; i++) parts.push(init(), bytes, feedAndCut());
    await sendRaw(job.printerName, concat(parts));
  }
  async openDrawer(printerName: string | null): Promise<void> {
    if (!printerName) throw new Error('No printer configured for the cash drawer');
    await sendRaw(printerName, concat([init(), drawerPulse()]));
  }
}

export function driverFor(kind: 'html' | 'escpos'): PrinterDriver {
  return kind === 'escpos' ? new EscPosPrinterDriver() : new HtmlPrinterDriver();
}
