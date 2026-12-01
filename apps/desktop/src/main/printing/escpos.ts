/** ESC/POS byte builders. Pure: no I/O. */

export const ESC = 0x1b;
export const GS = 0x1d;

/** Initialise the printer. */
export const init = (): Uint8Array => Uint8Array.of(ESC, 0x40);

/** Pulse the cash drawer connected to the printer (pin 2, 50 ms on / 500 ms off). */
export const drawerPulse = (pin: 0 | 1 = 0): Uint8Array => Uint8Array.of(ESC, 0x70, pin, 25, 250);

/** Feed n lines and do a partial cut. */
export const feedAndCut = (lines = 4): Uint8Array => Uint8Array.of(ESC, 0x64, lines, GS, 0x56, 0x01);

/**
 * Convert a BGRA (or RGBA) bitmap to 1-bit raster bands (GS v 0). Arabic text is rendered by
 * Chromium into the bitmap first, so shaping is always correct.
 */
export function rasterFromBitmap(pixels: Uint8Array, width: number, height: number, opts: { threshold?: number; bandHeight?: number } = {}): Uint8Array {
  const threshold = opts.threshold ?? 160;
  const band = opts.bandHeight ?? 255;
  const bytesPerRow = Math.ceil(width / 8);
  const chunks: Uint8Array[] = [];
  for (let y0 = 0; y0 < height; y0 += band) {
    const rows = Math.min(band, height - y0);
    const header = Uint8Array.of(GS, 0x76, 0x30, 0, bytesPerRow & 0xff, (bytesPerRow >> 8) & 0xff, rows & 0xff, (rows >> 8) & 0xff);
    const data = new Uint8Array(bytesPerRow * rows);
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < width; x++) {
        const i = ((y0 + y) * width + x) * 4;
        // Luminance from the colour channels (order does not matter much for black/white receipts).
        const lum = ((pixels[i] as number) * 114 + (pixels[i + 1] as number) * 587 + (pixels[i + 2] as number) * 299) / 1000;
        const alpha = pixels[i + 3] as number;
        if (alpha > 128 && lum < threshold) data[y * bytesPerRow + (x >> 3)]! |= 0x80 >> (x & 7);
      }
    }
    chunks.push(header, data);
  }
  return concat(chunks);
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
