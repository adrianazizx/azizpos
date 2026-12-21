import { describe, expect, it } from 'vitest';
import { priceCheckUrl } from '@azizpos/core';
import {
  DEFAULT_LABEL_TEMPLATES,
  LABEL_FIELDS,
  PRICE_QR_TEMPLATE,
  PRICE_QR_TEMPLATE_ID,
  effectiveLabelTemplates,
  priceQrTemplateId,
  LABEL_SIZE_PRESETS,
  barcodeLayout,
  labelDocumentHtml,
  labelFieldText,
  labelHtml,
  newLabelElement,
  type LabelElement,
  type LabelItemData,
  type LabelTemplate,
} from './labels';
import { qrLayout, qrSymbol } from './barcode/qr';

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
  priceCheckUrl: priceCheckUrl('https://azizpos.vercel.app', '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70'),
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
    expect(labelFieldText(el('qr'), data, f)).toBe(data.priceCheckUrl);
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

describe('price-check QR code (T79)', () => {
  it('a 51-character link is a 33-module symbol; modules are whole printer dots', () => {
    expect(data.priceCheckUrl).toHaveLength(51);
    expect(qrSymbol(data.priceCheckUrl).size).toBe(33);
    // 33 + 2 × 4 quiet modules = 41; an 18 mm box: 3 dots a module at 203 dpi, 5 at 300.
    const at203 = qrLayout(data.priceCheckUrl, 180, 180, 203);
    expect(at203).toMatchObject({ dots: 3, fits: true });
    expect(at203.sideMm).toBeCloseTo((41 * 3 * 25.4) / 203, 6);
    expect(qrLayout(data.priceCheckUrl, 180, 180, 300).dots).toBe(5);
    // The smaller side decides.
    expect(qrLayout(data.priceCheckUrl, 370, 180, 203).dots).toBe(3);
    // Under 2 dots a module a phone may not read it.
    expect(qrLayout(data.priceCheckUrl, 60, 60, 203)).toMatchObject({ dots: 1, fits: false });
    expect(qrLayout(data.priceCheckUrl, 30, 30, 203)).toMatchObject({ dots: 0, fits: false });
  });

  it('the price QR sticker prints the name, the code and the hint, and no price', () => {
    const html = labelHtml(PRICE_QR_TEMPLATE, data, f, 203);
    expect(html).toContain('شامبو &lt;ممتاز&gt; &amp; ناعم');
    expect(html).toContain('class="qr"');
    expect(html).toMatch(/<path d="M4 4h7v1h-7z/); // the top-left finder pattern starts after the quiet zone
    expect(html).toContain('امسح الرمز لمعرفة السعر');
    expect(html).not.toContain('2.50');
    for (const e of PRICE_QR_TEMPLATE.elements) {
      expect(e.x + e.w).toBeLessThanOrEqual(PRICE_QR_TEMPLATE.width);
      expect(e.y + e.h).toBeLessThanOrEqual(PRICE_QR_TEMPLATE.height);
    }
    expect(labelHtml(PRICE_QR_TEMPLATE, { ...data, priceCheckUrl: '' }, f, 203)).not.toContain('<svg');
  });

  it('every shop is offered a QR sticker, once', () => {
    const own: LabelTemplate = { id: 'own', name: 'Own', width: 400, height: 300, elements: [el('nameAr')] };
    const ownQr: LabelTemplate = { id: 'own-qr', name: 'Own QR', width: 500, height: 300, elements: [el('qr')] };
    expect(effectiveLabelTemplates(undefined)).toBe(DEFAULT_LABEL_TEMPLATES);
    expect(effectiveLabelTemplates([])).toBe(DEFAULT_LABEL_TEMPLATES);
    expect(DEFAULT_LABEL_TEMPLATES.filter((x) => x.id === PRICE_QR_TEMPLATE_ID)).toHaveLength(1);
    expect(effectiveLabelTemplates([own]).map((x) => x.id)).toEqual(['own', PRICE_QR_TEMPLATE_ID]);
    expect(effectiveLabelTemplates([own, ownQr]).map((x) => x.id)).toEqual(['own', 'own-qr']);
    expect(priceQrTemplateId(effectiveLabelTemplates([own]))).toBe(PRICE_QR_TEMPLATE_ID);
    expect(priceQrTemplateId([own, ownQr])).toBe('own-qr');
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
