/**
 * QR codes for labels (DECISIONS T79), shared by the label designer (renderer) and printing
 * (main). Encoding is `uqr` (pure, no dependencies); drawing and sizing are ours, like the
 * EAN-13 and Code 128 bars in this folder.
 */
import { encode } from 'uqr';

/** Light modules around the symbol, as the QR standard asks. */
export const QR_QUIET_ZONE = 4;

export interface QrSymbol {
  /** Modules per side, quiet zone excluded. */
  readonly size: number;
  /** Rows of modules, true = dark. */
  readonly dark: readonly (readonly boolean[])[];
}

/** Error correction M (15%): a scuffed or creased sticker still reads. */
export function qrSymbol(text: string): QrSymbol {
  const r = encode(text, { ecc: 'M', border: 0 });
  return { size: r.size, dark: r.data };
}

export interface QrLayout {
  /** One module in printer dots (0 when the box is too small for even one dot). */
  readonly dots: number;
  /** Side of the whole symbol, quiet zone included, in millimetres. */
  readonly sideMm: number;
  /** At least 2 dots a module: a phone camera reads it at shelf distance. */
  readonly fits: boolean;
}

/** The biggest symbol that fits the box with every module a whole number of printer dots. */
export function qrLayout(text: string, boxWidthTenths: number, boxHeightTenths: number, dpi: number): QrLayout {
  const modules = qrSymbol(text).size + 2 * QR_QUIET_ZONE;
  const side = Math.min(boxWidthTenths, boxHeightTenths);
  // modules × k dots × 25.4 mm/inch ÷ dpi ≤ side (tenths of a mm ÷ 10), in integers.
  const k = Math.floor((side * dpi) / (modules * 254));
  if (k < 1) return { dots: 0, sideMm: side / 10, fits: false };
  return { dots: k, sideMm: (modules * k * 25.4) / dpi, fits: k >= 2 };
}

/** The symbol as SVG, quiet zone included: one path of dark runs on white. */
export function qrSvg(text: string, sideMm: number): string {
  const q = qrSymbol(text);
  const total = q.size + 2 * QR_QUIET_ZONE;
  let d = '';
  q.dark.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      let w = 1;
      while (row[x + w]) w++;
      d += `M${x + QR_QUIET_ZONE} ${y + QR_QUIET_ZONE}h${w}v1h-${w}z`;
      x += w - 1;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" style="width:${sideMm}mm;height:${sideMm}mm;flex:none"><rect width="${total}" height="${total}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
