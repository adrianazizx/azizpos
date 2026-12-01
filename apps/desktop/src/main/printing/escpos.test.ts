import { describe, expect, it } from 'vitest';
import { code128Modules, code128Svg, code128Values } from './code128';
import { concat, drawerPulse, feedAndCut, init, rasterFromBitmap } from './escpos';

describe('code 128', () => {
  it("computes the checksum: 104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7 = 879 ≡ 55 (mod 103)", () => {
    const v = code128Values('PJJ123C');
    expect(v[0]).toBe(104);
    expect(v[v.length - 2]).toBe(55); // check symbol
    expect(v[v.length - 1]).toBe(106);
  });
  it('uses set C for even-length digits and every symbol is 11 modules (stop is 13)', () => {
    const v = code128Values('62110000');
    expect(v[0]).toBe(105);
    expect(v.slice(1, 5)).toEqual([62, 11, 0, 0]);
    const modules = code128Modules('62110000');
    expect(modules.reduce((a, b) => a + b, 0)).toBe(11 * (v.length - 1) + 13);
    expect(code128Svg('A1')).toContain('<svg');
    expect(() => code128Values('')).toThrow();
    expect(() => code128Values('ع')).toThrow();
  });
});

describe('escpos', () => {
  it('builds commands', () => {
    expect([...drawerPulse()]).toEqual([0x1b, 0x70, 0, 25, 250]);
    expect([...init()]).toEqual([0x1b, 0x40]);
    expect(feedAndCut(2)[2]).toBe(2);
  });
  it('rasterises a bitmap into GS v 0 bands', () => {
    // 10 x 2 image: first pixel black, rest white.
    const px = new Uint8Array(10 * 2 * 4).fill(255);
    px[0] = 0;
    px[1] = 0;
    px[2] = 0;
    const r = rasterFromBitmap(px, 10, 2);
    expect([...r.slice(0, 8)]).toEqual([0x1d, 0x76, 0x30, 0, 2, 0, 2, 0]);
    expect(r[8]).toBe(0x80);
    expect(r.length).toBe(8 + 4);
    expect(concat([Uint8Array.of(1), Uint8Array.of(2, 3)])).toEqual(Uint8Array.of(1, 2, 3));
  });
});
