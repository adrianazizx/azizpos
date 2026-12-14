/**
 * Label printer command builders (pure, no I/O). The label is rendered by Chromium to a bitmap
 * first (Arabic is shaped correctly), then sent as one image:
 *  - TSPL: TSC, Xprinter, Gprinter and most other roll label printers;
 *  - ZPL: Zebra.
 * Quantity uses the printer's own copy counter, so a label is rendered once whatever the count.
 */
import { concat } from './escpos';

export interface Bits {
  readonly width: number;
  readonly height: number;
  readonly bytesPerRow: number;
  /** 1 bit per dot, most significant bit first, 1 = black. */
  readonly data: Uint8Array;
}

/** Dots for a length in tenths of a millimetre at a resolution (rounded to the nearest dot). */
export function labelDots(tenthsMm: number, dpi: number): number {
  return Math.floor((tenthsMm * dpi + 127) / 254);
}

/** BGRA (or RGBA) pixels to 1-bit dots: dark and opaque = black. */
export function packBits(pixels: Uint8Array, width: number, height: number, threshold = 160): Bits {
  const bytesPerRow = Math.ceil(width / 8);
  const data = new Uint8Array(bytesPerRow * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const lum = ((pixels[i] as number) * 114 + (pixels[i + 1] as number) * 587 + (pixels[i + 2] as number) * 299) / 1000;
      if ((pixels[i + 3] as number) > 128 && lum < threshold) data[y * bytesPerRow + (x >> 3)]! |= 0x80 >> (x & 7);
    }
  }
  return { width, height, bytesPerRow, data };
}

const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const mmText = (tenths: number): string => String(tenths / 10);

export interface LabelCommandOptions {
  /** Sticker size in tenths of a millimetre. */
  readonly width: number;
  readonly height: number;
  readonly gapMm: number;
  readonly dpi: number;
  readonly flip: boolean;
  readonly copies: number;
}

/** One TSPL label. TSPL bitmaps print a 0 bit as black, so the bits are inverted. */
export function tsplLabel(bits: Bits, o: LabelCommandOptions): Uint8Array {
  const inverted = bits.data.map((b) => ~b & 0xff);
  return concat([
    ascii(`SIZE ${mmText(o.width)} mm,${mmText(o.height)} mm\r\nGAP ${o.gapMm} mm,0 mm\r\nDIRECTION ${o.flip ? 0 : 1}\r\nREFERENCE 0,0\r\nCLS\r\n`),
    ascii(`BITMAP 0,0,${bits.bytesPerRow},${bits.height},0,`),
    inverted,
    ascii(`\r\nPRINT 1,${Math.max(1, o.copies)}\r\n`),
  ]);
}

/** One ZPL label: the bitmap as ^GFA hex (1 = black). */
export function zplLabel(bits: Bits, o: LabelCommandOptions): Uint8Array {
  const total = bits.data.length;
  let hex = '';
  for (const b of bits.data) hex += (b < 16 ? '0' : '') + b.toString(16).toUpperCase();
  return ascii(
    `^XA^PW${labelDots(o.width, o.dpi)}^LL${labelDots(o.height, o.dpi)}^LH0,0${o.flip ? '^POI' : '^PON'}` +
      `^FO0,0^GFA,${total},${total},${bits.bytesPerRow},${hex}^FS^PQ${Math.max(1, o.copies)}^XZ\r\n`,
  );
}
