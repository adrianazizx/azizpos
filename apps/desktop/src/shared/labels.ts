/**
 * Label templates and their renderer, shared by the template designer (renderer) and printing
 * (main), so what the owner designs is exactly what prints. Pure: no I/O.
 *
 * Geometry is in tenths of a millimetre (integers), measured from the sticker's top-left corner:
 * a sticker is a physical thing, so left and right do not flip in Arabic.
 */
import { divRound, formatMoney, priceCheckUrl, toArabicDigits, type DigitStyle, type Money, type SypUnit } from '@azizpos/core';
import { barcodeBars, isPrintableBarcode } from './barcode';
import { ean13CheckDigit } from './barcode/ean13';
import { qrLayout, qrSvg } from './barcode/qr';
import { DEFAULT_API_URL } from './cloud';

export const LABEL_FIELDS = ['nameAr', 'nameEn', 'code', 'barcode', 'qr', 'price', 'unit', 'category', 'notes', 'shopName', 'shopPhone', 'printDate', 'customText'] as const;
export type LabelField = (typeof LABEL_FIELDS)[number];
export type LabelAlign = 'left' | 'center' | 'right';

export interface LabelElement {
  readonly id: string;
  readonly field: LabelField;
  /** Position and size in tenths of a millimetre. */
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  /** Font size in points (for a barcode: the digits under it). */
  readonly fontPt: number;
  readonly bold: boolean;
  readonly align: LabelAlign;
  /** Text printed before the value, e.g. "السعر: ". */
  readonly prefix: string;
  /** For customText. */
  readonly text?: string;
  /** For price: null = the shop's default price level. */
  readonly priceLevelId?: string | null;
  /** For barcode: print the digits under the bars. */
  readonly showDigits?: boolean;
}

export interface LabelTemplate {
  readonly id: string;
  readonly name: string;
  /** Sticker size in tenths of a millimetre. */
  readonly width: number;
  readonly height: number;
  readonly elements: readonly LabelElement[];
}

/** Everything a label can show for one item and unit. */
export interface LabelItemData {
  readonly nameAr: string;
  readonly nameEn: string | null;
  readonly code: string;
  readonly barcode: string;
  readonly unit: string;
  /** Pieces in the unit, as text ("12"), or null for the base unit. */
  readonly unitFactor: string | null;
  readonly category: string | null;
  readonly notes: string | null;
  /** The customer price-check link the `qr` element carries (DECISIONS T79); '' prints no QR. */
  readonly priceCheckUrl: string;
  /** Unit price per price level id (unit amounts e4), null when the level has no price. */
  readonly prices: Readonly<Record<string, { readonly currency: 'USD' | 'SYP'; readonly priceE4: number } | null>>;
  readonly defaultPriceLevelId: string;
  readonly shopName: string;
  readonly shopPhone: string;
  readonly date: number;
}

export interface LabelFormat {
  readonly sypUnit: SypUnit;
  readonly digits: DigitStyle;
  readonly lang: 'ar' | 'en';
}

/** Sticker sizes offered as presets (tenths of a millimetre). */
export const LABEL_SIZE_PRESETS: readonly (readonly [number, number])[] = [
  [400, 300],
  [500, 300],
  [500, 250],
  [380, 250],
  [580, 400],
  [1000, 500],
];

export const LABEL_LIMITS = { minWidth: 150, maxWidth: 1100, minHeight: 100, maxHeight: 1100, minFont: 4, maxFont: 40, minBox: 20, maxElements: 40, maxTemplates: 30 } as const;

export const DEFAULT_LABEL_TEMPLATE_ID = 'label-name-barcode';

export const PRICE_QR_TEMPLATE_ID = 'label-price-qr';

/**
 * The customer price-check sticker (DECISIONS T79): the name, the QR code and a hint. No printed
 * price: the SYP price follows the rate, which is why the customer scans for it.
 */
export const PRICE_QR_TEMPLATE: LabelTemplate = {
  id: PRICE_QR_TEMPLATE_ID,
  name: 'رمز السعر QR 40×30',
  width: 400,
  height: 300,
  elements: [
    { id: 'name', field: 'nameAr', x: 15, y: 8, w: 370, h: 62, fontPt: 8, bold: true, align: 'center', prefix: '' },
    { id: 'qr', field: 'qr', x: 110, y: 72, w: 180, h: 180, fontPt: 7, bold: false, align: 'center', prefix: '' },
    { id: 'hint', field: 'customText', x: 15, y: 256, w: 370, h: 38, fontPt: 6, bold: false, align: 'center', prefix: '', text: 'امسح الرمز لمعرفة السعر' },
  ],
};

export const DEFAULT_LABEL_TEMPLATES: readonly LabelTemplate[] = [
  {
    id: DEFAULT_LABEL_TEMPLATE_ID,
    name: 'اسم وباركود 40×30',
    width: 400,
    height: 300,
    elements: [
      { id: 'name', field: 'nameAr', x: 15, y: 12, w: 370, h: 85, fontPt: 9, bold: true, align: 'center', prefix: '' },
      { id: 'barcode', field: 'barcode', x: 15, y: 105, w: 370, h: 180, fontPt: 7, bold: false, align: 'center', prefix: '', showDigits: true },
    ],
  },
  {
    id: 'label-name-price-barcode',
    name: 'اسم وسعر وباركود 40×30',
    width: 400,
    height: 300,
    elements: [
      { id: 'name', field: 'nameAr', x: 15, y: 8, w: 370, h: 70, fontPt: 8, bold: true, align: 'center', prefix: '' },
      { id: 'price', field: 'price', x: 15, y: 80, w: 370, h: 55, fontPt: 11, bold: true, align: 'center', prefix: '', priceLevelId: null },
      { id: 'barcode', field: 'barcode', x: 15, y: 140, w: 370, h: 150, fontPt: 7, bold: false, align: 'center', prefix: '', showDigits: true },
    ],
  },
  PRICE_QR_TEMPLATE,
];

/** Whether a template prints the price-check QR code. */
export const hasQr = (t: Pick<LabelTemplate, 'elements'>): boolean => t.elements.some((e) => e.field === 'qr');

/**
 * The templates to offer: the saved ones (the built-in ones until the owner saves any), plus the
 * price-check sticker while none of them has a QR code, so every shop can print one (T79).
 */
export function effectiveLabelTemplates(saved: readonly LabelTemplate[] | null | undefined): readonly LabelTemplate[] {
  const list = saved && saved.length > 0 ? saved : DEFAULT_LABEL_TEMPLATES;
  return list.some(hasQr) ? list : [...list, PRICE_QR_TEMPLATE];
}

/** The template the item page's "print price QR" opens: the first with a QR code. */
export function priceQrTemplateId(templates: readonly LabelTemplate[]): string {
  return templates.find(hasQr)?.id ?? PRICE_QR_TEMPLATE_ID;
}

/** A new element of a field, placed in the sticker with a sensible size. */
export function newLabelElement(field: LabelField, template: Pick<LabelTemplate, 'width' | 'height'>, id: string): LabelElement {
  if (field === 'qr') {
    const side = Math.max(LABEL_LIMITS.minBox, Math.min(template.width - 30, template.height - 20, 200));
    return { id, field, x: Math.max(0, Math.floor((template.width - side) / 2)), y: Math.max(0, Math.floor((template.height - side) / 2)), w: side, h: side, fontPt: 7, bold: false, align: 'center', prefix: '' };
  }
  const barcode = field === 'barcode';
  const w = Math.min(template.width - 30, barcode ? 360 : 300);
  const h = Math.min(template.height - 20, barcode ? 160 : field === 'price' ? 60 : 50);
  return {
    id,
    field,
    x: Math.max(0, Math.floor((template.width - w) / 2)),
    y: Math.max(0, Math.floor((template.height - h) / 2)),
    w,
    h,
    fontPt: barcode ? 7 : field === 'price' ? 11 : 8,
    bold: field === 'nameAr' || field === 'nameEn' || field === 'price',
    align: 'center',
    prefix: '',
    ...(field === 'customText' ? { text: '' } : {}),
    ...(field === 'price' ? { priceLevelId: null } : {}),
    ...(barcode ? { showDigits: true } : {}),
  };
}

export const escHtml = (s: unknown): string =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const mm = (tenths: number): string => `${tenths / 10}mm`;
/** 1 pt = 0.3528 mm; one line of text takes about 1.2 em. */
const lineHeightTenths = (fontPt: number): number => (fontPt * 3528 * 12) / 10_000;

/** The text an element shows for an item ('' when there is nothing to show). */
export function labelFieldText(el: LabelElement, d: LabelItemData, f: LabelFormat): string {
  const digits = (s: string) => (f.digits === 'arab' ? toArabicDigits(s) : s);
  switch (el.field) {
    case 'nameAr':
      return d.nameAr;
    case 'nameEn':
      return d.nameEn ?? '';
    case 'code':
      return d.code;
    case 'barcode':
      return d.barcode;
    case 'qr':
      return d.priceCheckUrl;
    case 'unit':
      return d.unitFactor ? `${d.unit} ×${digits(d.unitFactor)}` : d.unit;
    case 'category':
      return d.category ?? '';
    case 'notes':
      return d.notes ?? '';
    case 'shopName':
      return d.shopName;
    case 'shopPhone':
      return d.shopPhone;
    case 'customText':
      return el.text ?? '';
    case 'printDate': {
      const t = new Date(d.date);
      return digits(`${String(t.getDate()).padStart(2, '0')}/${String(t.getMonth() + 1).padStart(2, '0')}/${t.getFullYear()}`);
    }
    case 'price': {
      const p = d.prices[el.priceLevelId ?? d.defaultPriceLevelId];
      if (!p) return '';
      const money: Money = { currency: p.currency, minor: Number(divRound(BigInt(p.priceE4), 100n)) };
      return formatMoney(money, { sypUnit: f.sypUnit, digits: f.digits, lang: f.lang });
    }
  }
}

export interface BarcodeLayout {
  /** Width of one module in printer dots (0 when it does not fit even at one dot). */
  readonly dots: number;
  /** Width of the whole symbol (quiet zones included) in millimetres. */
  readonly widthMm: number;
  readonly fits: boolean;
}

/**
 * Bars are a whole number of printer dots wide (3, 2 or 1), so every bar prints the same width
 * and scanners read it; the widest that fits in the box wins.
 */
export function barcodeLayout(value: string, boxWidthTenths: number, dpi: number): BarcodeLayout {
  if (!isPrintableBarcode(value)) return { dots: 0, widthMm: 0, fits: false };
  const modules = barcodeBars(value).modules;
  for (const k of [3, 2, 1]) {
    // modules × k dots × 25.4 mm/inch ÷ dpi ≤ box width (tenths of a mm ÷ 10), in integers.
    if (modules * k * 254 <= boxWidthTenths * dpi) return { dots: k, widthMm: (modules * k * 25.4) / dpi, fits: true };
  }
  return { dots: 0, widthMm: boxWidthTenths / 10, fits: false };
}

function barcodeSvg(value: string, widthMm: number): string {
  const b = barcodeBars(value);
  const rects = b.bars.map(([x, w]) => `<rect x="${x}" y="0" width="${w}" height="10"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${b.modules} 10" preserveAspectRatio="none" shape-rendering="crispEdges" style="width:${widthMm}mm;flex:1 1 0;min-height:0"><g fill="#000">${rects}</g></svg>`;
}

const flexAlign = (a: LabelAlign) => (a === 'left' ? 'flex-start' : a === 'right' ? 'flex-end' : 'center');

/** Inner HTML of one element (the box itself is positioned by `labelHtml`). */
export function elementInnerHtml(el: LabelElement, d: LabelItemData, f: LabelFormat, dpi: number): string {
  if (el.field === 'qr') {
    if (!d.priceCheckUrl) return '';
    const layout = qrLayout(d.priceCheckUrl, el.w, el.h, dpi);
    return `<div class="qr" style="align-items:${flexAlign(el.align)}">${qrSvg(d.priceCheckUrl, layout.sideMm)}</div>`;
  }
  if (el.field === 'barcode') {
    if (!isPrintableBarcode(d.barcode)) return '';
    const layout = barcodeLayout(d.barcode, el.w, dpi);
    const digits = el.showDigits ? `<div class="digits">${escHtml(el.prefix)}${escHtml(d.barcode)}</div>` : '';
    return `<div class="bc" style="align-items:${flexAlign(el.align)}">${barcodeSvg(d.barcode, layout.widthMm)}${digits}</div>`;
  }
  const value = labelFieldText(el, d, f);
  if (!value) return '';
  const lines = Math.max(1, Math.floor(el.h / lineHeightTenths(el.fontPt)));
  return `<div class="tx" dir="auto" style="-webkit-line-clamp:${lines}">${escHtml(el.prefix)}${escHtml(value)}</div>`;
}

export function elementStyle(el: LabelElement): string {
  return `left:${mm(el.x)};top:${mm(el.y)};width:${mm(el.w)};height:${mm(el.h)};font-size:${el.fontPt}pt;font-weight:${el.bold ? 700 : 400};text-align:${el.align}`;
}

/** CSS for labels; `scope` prefixes every rule (the designer scopes it to its canvas). */
export function labelCss(scope = ''): string {
  const s = scope ? `${scope} ` : '';
  return `${s}.lbl { position: relative; overflow: hidden; background: #fff; color: #000; font-family: 'AzizSans', 'Noto Sans Arabic', Tahoma, Arial, sans-serif; }
  ${s}.el { position: absolute; display: flex; flex-direction: column; justify-content: center; overflow: hidden; line-height: 1.2; }
  ${s}.tx { display: -webkit-box; -webkit-box-orient: vertical; overflow: hidden; overflow-wrap: anywhere; white-space: pre-wrap; }
  ${s}.bc { display: flex; flex-direction: column; height: 100%; }
  ${s}.qr { display: flex; flex-direction: column; justify-content: center; height: 100%; }
  ${s}.digits { direction: ltr; letter-spacing: 0.04em; line-height: 1.1; white-space: nowrap; }`;
}

/** One sticker. */
export function labelHtml(t: LabelTemplate, d: LabelItemData, f: LabelFormat, dpi: number): string {
  const els = t.elements.map((el) => `<div class="el" style="${elementStyle(el)}">${elementInnerHtml(el, d, f, dpi)}</div>`).join('');
  return `<div class="lbl" style="width:${mm(t.width)};height:${mm(t.height)}">${els}</div>`;
}

/**
 * A printable page: 'roll' = one page per sticker (the label printer's own paper size);
 * 'a4' = stickers tiled on A4 sheets. Copies are already expanded in `labels`.
 */
export function labelDocumentHtml(t: LabelTemplate, labels: readonly LabelItemData[], f: LabelFormat, opts: { dpi: number; fontCss: string; layout: 'roll' | 'a4' }): string {
  const roll = opts.layout === 'roll';
  const css = `${opts.fontCss}
  @page { size: ${roll ? `${mm(t.width)} ${mm(t.height)}` : 'A4'}; margin: ${roll ? '0' : '8mm'}; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #fff; -webkit-print-color-adjust: exact; }
  ${labelCss()}
  ${roll ? '.lbl { page-break-after: always; break-after: page; } .lbl:last-child { page-break-after: auto; break-after: auto; }' : '.sheet { display: flex; flex-wrap: wrap; gap: 2mm; } .lbl { outline: 0.1mm dashed #bbb; break-inside: avoid; }'}`;
  const body = labels.map((d) => labelHtml(t, d, f, opts.dpi)).join('');
  return `<!doctype html><html lang="${f.lang}" dir="${f.lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"><style>${css}</style></head><body>${roll ? body : `<div class="sheet">${body}</div>`}</body></html>`;
}

const SAMPLE_BARCODE_BODY = '200123456789';
/** A made-up item id, so the sample QR code has the real link's size. */
const SAMPLE_ITEM_ID = '0193f2a4-7c1e-7b3a-9f4d-2e6c8a1b5d70';

/** Data for designing a template and for the test label, when no real item is chosen. */
export function sampleLabelData(shop: { name: string; phone: string }, defaultPriceLevelId: string, date: number): LabelItemData {
  return {
    nameAr: 'شامبو بالأعشاب ٤٠٠ مل',
    nameEn: 'Herbal shampoo 400 ml',
    code: 'A-1001',
    barcode: `${SAMPLE_BARCODE_BODY}${ean13CheckDigit(SAMPLE_BARCODE_BODY)}`,
    unit: 'قطعة',
    unitFactor: null,
    category: 'العناية الشخصية',
    notes: null,
    priceCheckUrl: priceCheckUrl(DEFAULT_API_URL, SAMPLE_ITEM_ID),
    prices: { [defaultPriceLevelId]: { currency: 'USD', priceE4: 25_000 } },
    defaultPriceLevelId,
    shopName: shop.name,
    shopPhone: shop.phone,
    date,
  };
}
