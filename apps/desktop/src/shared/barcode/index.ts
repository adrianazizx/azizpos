/**
 * Barcode geometry for labels, shared by the label designer (renderer) and printing (main):
 * a valid EAN-13 is drawn as EAN-13, anything else as Code 128.
 */
import { code128Modules } from './code128';
import { ean13Modules, isEan13 } from './ean13';

export interface BarcodeBars {
  readonly kind: 'ean13' | 'code128';
  /** Total width in modules, quiet zones included. */
  readonly modules: number;
  /** Bars as [start, width] in modules from the left edge (quiet zone included). */
  readonly bars: readonly (readonly [number, number])[];
}

export function barcodeBars(value: string): BarcodeBars {
  if (isEan13(value)) {
    const m = ean13Modules(value);
    const quietL = 11;
    const bars: [number, number][] = [];
    for (let i = 0; i < m.length; i++) {
      if (m[i] !== '1') continue;
      let w = 1;
      while (m[i + w] === '1') w++;
      bars.push([quietL + i, w]);
      i += w - 1;
    }
    return { kind: 'ean13', modules: quietL + m.length + 7, bars };
  }
  const widths = code128Modules(value);
  const quiet = 10;
  const bars: [number, number][] = [];
  let x = quiet;
  widths.forEach((w, i) => {
    if (i % 2 === 0) bars.push([x, w]);
    x += w;
  });
  return { kind: 'code128', modules: x + quiet, bars };
}

/** Whether a value can be drawn at all (Code 128 takes printable ASCII only). */
export function isPrintableBarcode(value: string): boolean {
  return value.length > 0 && /^[\x20-\x7e]+$/.test(value);
}
