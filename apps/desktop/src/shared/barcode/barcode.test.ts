import { describe, expect, it } from 'vitest';
import { barcodeBars, isPrintableBarcode } from './index';
import { ean13CheckDigit, ean13Modules, isEan13 } from './ean13';

describe('EAN-13', () => {
  it('computes check digits of known codes', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1);
    expect(ean13CheckDigit('590123412345')).toBe(7);
    expect(ean13CheckDigit('200000000000')).toBe(8);
    expect(() => ean13CheckDigit('12345')).toThrow(RangeError);
  });

  it('accepts only 13 digits with the right check digit', () => {
    expect(isEan13('4006381333931')).toBe(true);
    expect(isEan13('4006381333932')).toBe(false);
    expect(isEan13('400638133393')).toBe(false);
    expect(isEan13('A006381333931')).toBe(false);
  });

  it('encodes 95 modules: guards, left parity chosen by the first digit, right set', () => {
    const m = ean13Modules('5901234123457');
    expect(m).toHaveLength(95);
    expect(m.slice(0, 3)).toBe('101');
    expect(m.slice(45, 50)).toBe('01010');
    expect(m.slice(92)).toBe('101');
    // First digit 5 -> parity LGGLLG over 9 0 1 2 3 4.
    expect(m.slice(3, 45)).toBe('0001011' + '0100111' + '0110011' + '0010011' + '0111101' + '0011101');
    // Right side 1 2 3 4 5 7 in the R set.
    expect(m.slice(50, 92)).toBe('1100110' + '1101100' + '1000010' + '1011100' + '1001110' + '1000100');
  });
});

describe('barcode bars', () => {
  it('draws a valid EAN-13 as EAN-13 with its quiet zones (11 + 95 + 7 modules)', () => {
    const b = barcodeBars('5901234123457');
    expect(b.kind).toBe('ean13');
    expect(b.modules).toBe(113);
    const ones = [...ean13Modules('5901234123457')].filter((c) => c === '1').length;
    expect(b.bars.reduce((a, [, w]) => a + w, 0)).toBe(ones);
    expect(b.bars[0]).toEqual([11, 1]);
  });

  it('draws anything else as Code 128 (10-module quiet zones)', () => {
    expect(barcodeBars('4006381333932').kind).toBe('code128');
    const b = barcodeBars('A-1001'); // start B + 6 + check + stop = 8 x 11 + 13
    expect(b.kind).toBe('code128');
    expect(b.modules).toBe(101 + 20);
    expect(b.bars[0]?.[0]).toBe(10);
  });

  it('knows which values can be printed', () => {
    expect(isPrintableBarcode('A-1001')).toBe(true);
    expect(isPrintableBarcode('')).toBe(false);
    expect(isPrintableBarcode('مادة')).toBe(false);
  });
});
