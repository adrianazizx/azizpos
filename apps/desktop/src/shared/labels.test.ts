import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LABEL_TEMPLATES,
  LABEL_FIELDS,
  LABEL_SIZE_PRESETS,
  barcodeLayout,
  labelDocumentHtml,
  labelFieldText,
  labelHtml,
  newLabelElement,
  type LabelElement,
  type LabelItemData,
} from './labels';

const LEVEL = 'retail';
const data: LabelItemData = {
  nameAr: 'شامبو <ممتاز> & ناعم',
  nameEn: 'Shampoo',
  code: 'A-1001',
  barcode: '5901234123457',
  unit: 'كرتونة',
  unitFactor: '12',
  category: 'عناية',
  notes: null,
  prices: { [LEVEL]: { currency: 'USD', priceE4: 25_000 }, wholesale: null },
  defaultPriceLevelId: LEVEL,
  shopName: 'متجر',
  shopPhone: '0944',
  date: Date.UTC(2026, 10, 30, 12, 0, 0),
};
const f = { sypUnit: 'new' as const, digits: 'latn' as const, lang: 'ar' as const };
const el = (field: LabelElement['field'], extra: Partial<LabelElement> = {}): LabelElement => ({ ...newLabelElement(field, { width: 400, height: 300 }, field), ...extra });

describe('label fields', () => {
  it('shows each product property', () => {
    expect(labelFieldText(el('nameAr'), data, f)).toBe(data.nameAr);
    expect(labelFieldText(el('nameEn'), data, f)).toBe('Shampoo');
    expect(labelFieldText(el('code'), data, f)).toBe('A-1001');
    expect(labelFieldText(el('unit'), data, f)).toBe('كرتونة ×12');
    expect(labelFieldText(el('category'), data, f)).toBe('عناية');
    expect(labelFieldText(el('notes'), data, f)).toBe('');
    expect(labelFieldText(el('shopName'), data, f)).toBe('متجر');
    expect(labelFieldText(el('customText', { text: 'صنع في سوريا' }), data, f)).toBe('صنع في سوريا');
    expect(labelFieldText(el('printDate'), data, f)).toBe('30/11/2026');
    expect(labelFieldText(el('printDate'), data, { ...f, digits: 'arab' })).toBe('٣٠/١١/٢٠٢٦');
  });

  it('prints the price of the chosen level in its own currency, nothing when there is none', () => {
    expect(labelFieldText(el('price'), data, f)).toContain('2.50');
    expect(labelFieldText(el('price', { priceLevelId: LEVEL }), data, f)).toContain('2.50');
    expect(labelFieldText(el('price', { priceLevelId: 'wholesale' }), data, f)).toBe('');
    expect(labelFieldText(el('price', { priceLevelId: 'missing' }), data, f)).toBe('');
  });
});

describe('barcode width', () => {
  it('uses whole printer dots: 2 dots per module for EAN-13 on a 40 mm label at 203 dpi', () => {
    const l = barcodeLayout('5901234123457', 370, 203);
    expect(l).toMatchObject({ dots: 2, fits: true });
    expect(l.widthMm).toBeCloseTo((113 * 2 * 25.4) / 203, 6);
    // 300 dpi: 3 dots (0.254 mm), the same bar width as 2 dots at 203 dpi.
    expect(barcodeLayout('5901234123457', 370, 300).dots).toBe(3);
    expect(barcodeLayout('5901234123457', 900, 203).dots).toBe(3);
  });

  it('reports a code too long for its box, and one that cannot be printed', () => {
    expect(barcodeLayout('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 200, 203).fits).toBe(false);
    expect(barcodeLayout('مادة', 370, 203)).toMatchObject({ dots: 0, fits: false });
  });
});

describe('label HTML', () => {
  const t = DEFAULT_LABEL_TEMPLATES[1]!;

  it('places every element in millimetres and escapes text', () => {
    const html = labelHtml(t, data, f, 203);
    expect(html).toContain('width:40mm;height:30mm');
    expect(html).toContain('left:1.5mm;top:0.8mm;width:37mm;height:7mm');
    expect(html).toContain('شامبو &lt;ممتاز&gt; &amp; ناعم');
    expect(html).not.toContain('<ممتاز>');
    expect(html).toContain('2.50');
    expect(html).toContain('<svg');
    expect(html).toContain('>5901234123457</div>');
  });

  it('adds the prefix and leaves an element empty when it has no value', () => {
    const html = labelHtml({ ...t, elements: [el('price', { prefix: 'السعر: ', priceLevelId: 'wholesale' }), el('code', { prefix: 'رمز: ' })] }, data, f, 203);
    expect(html).not.toContain('السعر: ');
    expect(html).toContain('رمز: A-1001');
  });

  it('one page per sticker on a roll; tiled on A4', () => {
    const roll = labelDocumentHtml(t, [data, data, data], f, { dpi: 203, fontCss: '', layout: 'roll' });
    expect(roll).toContain('@page { size: 40mm 30mm; margin: 0');
    expect(roll.match(/class="lbl"/g)).toHaveLength(3);
    expect(roll).toContain('dir="rtl"');
    const a4 = labelDocumentHtml(t, [data], f, { dpi: 203, fontCss: '', layout: 'a4' });
    expect(a4).toContain('size: A4');
    expect(a4).toContain('class="sheet"');
  });

  it('new elements of every field land inside every preset sticker', () => {
    for (const [width, height] of LABEL_SIZE_PRESETS) {
      for (const field of LABEL_FIELDS) {
        const e = newLabelElement(field, { width, height }, 'x');
        expect(e.x + e.w).toBeLessThanOrEqual(width);
        expect(e.y + e.h).toBeLessThanOrEqual(height);
        expect(e.x).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
