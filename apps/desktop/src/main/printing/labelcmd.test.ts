import { describe, expect, it } from 'vitest';
import { labelDots, packBits, tsplLabel, zplLabel } from './labelcmd';

/** 10 x 2 RGBA: first row black, second row white except its first pixel. */
function image(): Uint8Array {
  const px = new Uint8Array(10 * 2 * 4);
  for (let i = 0; i < 20; i++) {
    const black = i < 10 || i === 10;
    px.set(black ? [0, 0, 0, 255] : [255, 255, 255, 255], i * 4);
  }
  return px;
}
const text = (b: Uint8Array) => Buffer.from(b).toString('latin1');
const opts = { width: 400, height: 300, gapMm: 2, dpi: 203, flip: false, copies: 5 };

describe('label printer commands', () => {
  it('converts millimetres to printer dots', () => {
    expect(labelDots(400, 203)).toBe(320);
    expect(labelDots(300, 203)).toBe(240);
    expect(labelDots(400, 300)).toBe(472);
    expect(labelDots(300, 300)).toBe(354);
  });

  it('packs pixels to one bit per dot (1 = black, padded rows)', () => {
    const b = packBits(image(), 10, 2);
    expect(b.bytesPerRow).toBe(2);
    expect([...b.data]).toEqual([0xff, 0xc0, 0x80, 0x00]);
    // Transparent pixels never print.
    const clear = packBits(new Uint8Array(8 * 4), 8, 1);
    expect([...clear.data]).toEqual([0]);
  });

  it('builds a TSPL label: size, gap, direction, inverted bitmap, copies', () => {
    const out = tsplLabel(packBits(image(), 10, 2), opts);
    const s = text(out);
    expect(s.startsWith('SIZE 40 mm,30 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 1\r\nREFERENCE 0,0\r\nCLS\r\nBITMAP 0,0,2,2,0,')).toBe(true);
    const at = s.indexOf('BITMAP 0,0,2,2,0,') + 'BITMAP 0,0,2,2,0,'.length;
    // TSPL prints a 0 bit as black: the bytes are inverted (padding becomes white).
    expect([...out.slice(at, at + 4)]).toEqual([0x00, 0x3f, 0x7f, 0xff]);
    expect(s.endsWith('\r\nPRINT 1,5\r\n')).toBe(true);
    expect(text(tsplLabel(packBits(image(), 10, 2), { ...opts, flip: true, width: 505 }))).toContain('SIZE 50.5 mm,30 mm\r\nGAP 2 mm,0 mm\r\nDIRECTION 0\r\n');
  });

  it('builds a ZPL label: print width and length in dots, ^GFA hex, copies, orientation', () => {
    const s = text(zplLabel(packBits(image(), 10, 2), opts));
    expect(s).toBe('^XA^PW320^LL240^LH0,0^PON^FO0,0^GFA,4,4,2,FFC08000^FS^PQ5^XZ\r\n');
    expect(text(zplLabel(packBits(image(), 10, 2), { ...opts, dpi: 300, flip: true, copies: 0 }))).toContain('^PW472^LL354^LH0,0^POI');
    expect(text(zplLabel(packBits(image(), 10, 2), { ...opts, copies: 0 }))).toContain('^PQ1^XZ');
  });
});
