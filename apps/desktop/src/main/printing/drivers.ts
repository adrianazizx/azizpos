/**
 * Printer drivers (spec §8). Both print the same HTML so Arabic is shaped by Chromium:
 *  - HtmlPrinterDriver: silent print through the Windows printer driver.
 *  - EscPosPrinterDriver: renders the HTML to a bitmap and sends ESC/POS raster bytes RAW.
 * Both can pulse the cash drawer by sending ESC/POS bytes RAW to the printer.
 */
import { BrowserWindow, screen } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { concat, drawerPulse, feedAndCut, init, rasterFromBitmap } from './escpos';
import { AppError } from '../services/errors';
import { labelDots, packBits, tsplLabel, zplLabel, type Bits } from './labelcmd';

export interface PrintJob {
  readonly html: string;
  readonly printerName: string | null;
  /** 'roll' for receipts, 'label' for one sticker per page, otherwise a sheet size. */
  readonly page: 'roll' | 'A4' | 'A5' | 'label';
  readonly widthMm?: 58 | 80;
  /** Sticker size in tenths of a millimetre, for page 'label'. */
  readonly label?: { readonly width: number; readonly height: number };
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
    const label = job.page === 'label' ? (job.label ?? { width: 400, height: 300 }) : null;
    const widthPx = label ? (label.width * 96) / 254 : job.page === 'roll' ? ((job.widthMm ?? 80) * 96) / 25.4 : 794;
    await withHiddenWindow(Math.ceil(widthPx), job.html, async (win) => {
      const heightPx = (await win.webContents.executeJavaScript('document.documentElement.scrollHeight')) as number;
      const pageSize = label
        ? { width: label.width * 100, height: label.height * 100 }
        : job.page === 'roll'
          ? { width: (job.widthMm ?? 80) * 1000, height: Math.max(50_000, Math.ceil((heightPx * 25.4 * 1000) / 96) + 5_000) }
          : (job.page as 'A4' | 'A5');
      await new Promise<void>((resolve, reject) => {
        win.webContents.print(
          { silent: true, printBackground: true, deviceName: job.printerName ?? '', margins: { marginType: 'none' }, pageSize, copies: job.copies ?? 1 },
          (ok, reason) => (ok ? resolve() : reject(new AppError('errors.print_failed', { reason }, `Print failed: ${reason}`))),
        );
      });
    });
  }
  async openDrawer(printerName: string | null): Promise<void> {
    if (!printerName) throw new AppError('errors.no_drawer_printer');
    await sendRaw(printerName, drawerPulse());
  }
}

export class EscPosPrinterDriver implements PrinterDriver {
  readonly kind = 'escpos' as const;
  async print(job: PrintJob): Promise<void> {
    if (!job.printerName) throw new AppError('errors.no_printer');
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
    if (!printerName) throw new AppError('errors.no_drawer_printer');
    await sendRaw(printerName, concat([init(), drawerPulse()]));
  }
}

export function driverFor(kind: 'html' | 'escpos'): PrinterDriver {
  return kind === 'escpos' ? new EscPosPrinterDriver() : new HtmlPrinterDriver();
}

/* ---------------- Label printers ---------------- */

export interface LabelJob {
  readonly printerName: string;
  /** Sticker size in tenths of a millimetre. */
  readonly width: number;
  readonly height: number;
  readonly gapMm: number;
  readonly dpi: 203 | 300;
  readonly flip: boolean;
  /** One page per distinct label (raw printers render each once and print it `copies` times). Built on demand. */
  readonly labels: readonly { readonly html: () => string; readonly copies: number }[];
  /** Every copy expanded, one sticker per page (for the Windows driver). Built on demand. */
  readonly sheetHtml: () => string;
}

export interface LabelPrinter {
  readonly kind: 'html' | 'tspl' | 'zpl';
  print(job: LabelJob): Promise<void>;
}

/** Through the Windows driver: the page is the sticker size. */
export class HtmlLabelPrinter implements LabelPrinter {
  readonly kind = 'html' as const;
  async print(job: LabelJob): Promise<void> {
    await new HtmlPrinterDriver().print({ html: job.sheetHtml(), printerName: job.printerName, page: 'label', label: { width: job.width, height: job.height } });
  }
}

/**
 * Render one label to printer dots. The zoom makes one CSS millimetre exactly dpi/25.4 device
 * pixels whatever the screen scaling (Windows at 125 % or 150 %), so bars that are a whole
 * number of dots in the template stay whole dots on paper.
 */
async function renderLabelBits(html: string, width: number, height: number, dpi: number): Promise<Bits> {
  const w = labelDots(width, dpi);
  const h = labelDots(height, dpi);
  const scale = screen.getPrimaryDisplay().scaleFactor || 1;
  const win = new BrowserWindow({
    show: false,
    width: Math.ceil(w / scale),
    height: Math.ceil(h / scale),
    useContentSize: true,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, zoomFactor: dpi / 96 / scale },
  });
  try {
    await win.loadURL(`data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`);
    await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)');
    // The window may sit on a screen with another scaling: correct the zoom from what the page sees.
    const ratio = (await win.webContents.executeJavaScript('window.devicePixelRatio')) as number;
    const want = dpi / 96;
    if (Math.abs(ratio - want) / want > 0.01) {
      const dsf = ratio / win.webContents.getZoomFactor();
      win.webContents.setZoomFactor(want / dsf);
      win.setContentSize(Math.ceil(w / dsf), Math.ceil(h / dsf));
    }
    await win.webContents.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    let image = await win.webContents.capturePage();
    const size = image.getSize();
    if (size.width >= w && size.height >= h) {
      if (size.width !== w || size.height !== h) image = image.crop({ x: 0, y: 0, width: w, height: h });
    } else {
      image = image.resize({ width: w, height: h, quality: 'best' });
    }
    return packBits(new Uint8Array(image.toBitmap()), w, h);
  } finally {
    win.destroy();
  }
}

/** Raw TSPL or ZPL straight to the printer (no driver paper settings involved). */
export class RawLabelPrinter implements LabelPrinter {
  constructor(readonly kind: 'tspl' | 'zpl') {}
  async print(job: LabelJob): Promise<void> {
    const parts: Uint8Array[] = [];
    for (const l of job.labels) {
      const bits = await renderLabelBits(l.html(), job.width, job.height, job.dpi);
      const o = { width: job.width, height: job.height, gapMm: job.gapMm, dpi: job.dpi, flip: job.flip, copies: l.copies };
      parts.push(this.kind === 'tspl' ? tsplLabel(bits, o) : zplLabel(bits, o));
    }
    await sendRaw(job.printerName, concat(parts));
  }
}

export function labelPrinterFor(kind: 'html' | 'tspl' | 'zpl'): LabelPrinter {
  return kind === 'html' ? new HtmlLabelPrinter() : new RawLabelPrinter(kind);
}
