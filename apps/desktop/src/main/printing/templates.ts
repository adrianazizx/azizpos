/**
 * Printable HTML (spec §8): 80/58 mm receipt, A4/A5 invoice, party statement, barcode labels.
 * Rendered by Chromium so Arabic shaping is always correct. Self-contained: the font is
 * embedded, no network.
 */
import { divRound, formatMoney, formatScaled, toArabicDigits, type Money, type SypUnit, type DigitStyle } from '@azizpos/core';
import { code128Svg } from './code128';

export interface PrintFormat {
  readonly sypUnit: SypUnit;
  readonly digits: DigitStyle;
  readonly lang: 'ar' | 'en';
}

export interface ShopHeader {
  readonly nameAr: string;
  readonly nameEn: string;
  readonly address: string;
  readonly phone: string;
  readonly footer: string;
  readonly logoDataUrl: string | null;
}

export interface ReceiptLine {
  readonly name: string;
  readonly unit: string;
  readonly qtyE3: number;
  readonly unitPriceE4: number;
  readonly net: number;
  readonly discount: number;
  /** Extra lines under the item: batch and expiry, serial numbers. */
  readonly details?: readonly string[];
}

export interface ReceiptData {
  readonly shop: ShopHeader;
  readonly title: string;
  readonly number: string;
  readonly date: number;
  readonly cashier: string;
  readonly customer: string | null;
  readonly currency: 'USD' | 'SYP';
  readonly rateE4: number;
  readonly lines: readonly ReceiptLine[];
  readonly gross: number;
  readonly discounts: number;
  readonly tax: number;
  readonly total: number;
  readonly otherTotal: Money;
  readonly payments: readonly { readonly label: string; readonly money: Money }[];
  readonly change: Money | null;
  readonly debt: Money | null;
  readonly balances: readonly Money[];
  readonly labels: Readonly<Record<string, string>>;
  readonly isCopy?: boolean;
}

export const esc = (s: unknown): string =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function digits(text: string, f: PrintFormat): string {
  return f.digits === 'arab' ? toArabicDigits(text) : text;
}

const money = (m: Money, f: PrintFormat) => esc(formatMoney(m, { sypUnit: f.sypUnit, digits: f.digits, lang: f.lang }));
const qty = (e3: number, f: PrintFormat) => esc(digits(formatScaled(BigInt(e3), 3).replace(/\.?0+$/, ''), f));
const unitPrice = (e4: number, currency: 'USD' | 'SYP', f: PrintFormat) => {
  // Show unit prices with the precision people expect: 2 decimals (or whole old pounds).
  return money({ currency, minor: Number(divRound(BigInt(e4), 100n)) }, f);
};
const rateText = (rateE4: number, f: PrintFormat) => esc(digits(formatScaled(BigInt(rateE4), f.sypUnit === 'old' ? 2 : 4).replace(/\.?0+$/, ''), f));
const dateText = (t: number, f: PrintFormat) => esc(digits(new Date(t).toLocaleString(f.lang === 'ar' ? 'ar-SY-u-nu-latn' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }), f));

function baseCss(fontCss: string, page: string): string {
  return `${fontCss}
  @page { size: ${page}; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; }
  body { font-family: 'AzizSans', Tahoma, Arial, sans-serif; color: #000; -webkit-print-color-adjust: exact; }
  table { width: 100%; border-collapse: collapse; }
  .c { text-align: center; } .e { text-align: end; } .b { font-weight: 700; }
  .muted { color: #333; }
  .detail { font-size: 0.88em; overflow-wrap: anywhere; }
  hr { border: 0; border-top: 1px dashed #000; margin: 4px 0; }`;
}

function page(html: string, css: string, lang: 'ar' | 'en'): string {
  return `<!doctype html><html lang="${lang}" dir="${lang === 'ar' ? 'rtl' : 'ltr'}"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:"><style>${css}</style></head><body>${html}</body></html>`;
}

function header(shop: ShopHeader, lang: 'ar' | 'en'): string {
  const name = lang === 'ar' ? shop.nameAr : shop.nameEn || shop.nameAr;
  return `${shop.logoDataUrl ? `<div class="c"><img src="${esc(shop.logoDataUrl)}" style="max-width:60%;max-height:70px"></div>` : ''}
  <div class="c b" style="font-size:1.25em">${esc(name)}</div>
  ${shop.address ? `<div class="c muted">${esc(shop.address)}</div>` : ''}
  ${shop.phone ? `<div class="c muted">${esc(shop.phone)}</div>` : ''}`;
}

/** Narrow thermal receipt (80 mm or 58 mm roll). */
export function receiptHtml(d: ReceiptData, f: PrintFormat, opts: { widthMm: 58 | 80; fontCss: string }): string {
  const L = d.labels;
  const w = opts.widthMm === 80 ? 72 : 48;
  const lines = d.lines
    .map(
      (l) => `<tr><td colspan="3" class="b">${esc(l.name)}</td></tr>
      <tr><td>${qty(l.qtyE3, f)} ${esc(l.unit)} × ${unitPrice(l.unitPriceE4, d.currency, f)}</td><td></td><td class="e">${money({ currency: d.currency, minor: l.net }, f)}</td></tr>
      ${(l.details ?? []).map((x) => `<tr><td colspan="3" class="muted detail">${esc(digits(x, f))}</td></tr>`).join('')}
      ${l.discount ? `<tr><td colspan="2" class="muted">${esc(L.discount)}</td><td class="e muted">-${money({ currency: d.currency, minor: l.discount }, f)}</td></tr>` : ''}`,
    )
    .join('');
  const row = (label: string, value: string, bold = false) => `<tr class="${bold ? 'b' : ''}"><td>${esc(label)}</td><td class="e">${value}</td></tr>`;
  const html = `<div style="width:${w}mm;margin:0 auto;padding:2mm 0;font-size:${opts.widthMm === 80 ? 12 : 10}px">
    ${header(d.shop, f.lang)}
    <hr>
    <div class="c b">${esc(d.title)}${d.isCopy ? ` — ${esc(L.copy)}` : ''}</div>
    <table><tr><td>${esc(L.number)}: ${esc(d.number)}</td><td class="e">${dateText(d.date, f)}</td></tr>
    <tr><td>${esc(L.cashier)}: ${esc(d.cashier)}</td><td class="e">${esc(L.rate)}: ${rateText(d.rateE4, f)}</td></tr>
    ${d.customer ? `<tr><td colspan="2">${esc(L.customer)}: ${esc(d.customer)}</td></tr>` : ''}</table>
    <hr><table>${lines}</table><hr>
    <table>
      ${d.discounts ? row(L.discounts as string, `-${money({ currency: d.currency, minor: d.discounts }, f)}`) : ''}
      ${d.tax ? row(L.tax as string, money({ currency: d.currency, minor: d.tax }, f)) : ''}
      ${row(L.total as string, money({ currency: d.currency, minor: d.total }, f), true)}
      ${row(L.totalOther as string, money(d.otherTotal, f))}
    </table><hr>
    <table>
      ${d.payments.map((p) => row(p.label, money(p.money, f))).join('')}
      ${d.change ? row(L.change as string, money(d.change, f), true) : ''}
      ${d.debt ? row(L.onAccount as string, money(d.debt, f), true) : ''}
      ${d.balances.map((b) => row(L.balance as string, money(b, f))).join('')}
    </table>
    <hr><div class="c">${esc(d.shop.footer)}</div>
  </div>`;
  return page(html, baseCss(opts.fontCss, `${opts.widthMm}mm auto`), f.lang);
}

/** Full-page invoice (A4 or A5). */
export function invoiceHtml(d: ReceiptData, f: PrintFormat, opts: { size: 'A4' | 'A5'; fontCss: string }): string {
  const L = d.labels;
  const lines = d.lines
    .map(
      (l, i) => `<tr><td>${esc(digits(String(i + 1), f))}</td><td>${esc(l.name)}${(l.details ?? []).map((x) => `<div class="muted detail">${esc(digits(x, f))}</div>`).join('')}</td><td>${esc(l.unit)}</td><td class="e">${qty(l.qtyE3, f)}</td>
      <td class="e">${unitPrice(l.unitPriceE4, d.currency, f)}</td><td class="e">${l.discount ? money({ currency: d.currency, minor: l.discount }, f) : ''}</td>
      <td class="e">${money({ currency: d.currency, minor: l.net }, f)}</td></tr>`,
    )
    .join('');
  const html = `<div style="padding:12mm;font-size:${opts.size === 'A4' ? 12 : 10}px">
    ${header(d.shop, f.lang)}
    <h2 class="c">${esc(d.title)}</h2>
    <table style="margin-bottom:6mm"><tr><td>${esc(L.number)}: <b>${esc(d.number)}</b></td><td class="e">${dateText(d.date, f)}</td></tr>
      <tr><td>${esc(L.customer)}: ${esc(d.customer ?? '—')}</td><td class="e">${esc(L.rate)}: ${rateText(d.rateE4, f)}</td></tr></table>
    <table class="grid" border="1" cellpadding="4">
      <thead><tr><th>#</th><th>${esc(L.item)}</th><th>${esc(L.unit)}</th><th>${esc(L.qty)}</th><th>${esc(L.price)}</th><th>${esc(L.discount)}</th><th>${esc(L.amount)}</th></tr></thead>
      <tbody>${lines}</tbody>
    </table>
    <table style="width:50%;margin-inline-start:auto;margin-top:4mm">
      <tr><td>${esc(L.subtotal)}</td><td class="e">${money({ currency: d.currency, minor: d.gross }, f)}</td></tr>
      ${d.discounts ? `<tr><td>${esc(L.discounts)}</td><td class="e">-${money({ currency: d.currency, minor: d.discounts }, f)}</td></tr>` : ''}
      <tr class="b"><td>${esc(L.total)}</td><td class="e">${money({ currency: d.currency, minor: d.total }, f)}</td></tr>
      <tr><td>${esc(L.totalOther)}</td><td class="e">${money(d.otherTotal, f)}</td></tr>
      ${d.debt ? `<tr class="b"><td>${esc(L.onAccount)}</td><td class="e">${money(d.debt, f)}</td></tr>` : ''}
    </table>
    <p class="c muted" style="margin-top:10mm">${esc(d.shop.footer)}</p></div>`;
  return page(html, baseCss(opts.fontCss, opts.size) + ' .grid th{background:#eee}', f.lang);
}

export interface ShiftReportData {
  readonly shop: ShopHeader;
  readonly closed: boolean;
  readonly device: string;
  readonly openedBy: string;
  readonly closedBy: string | null;
  readonly openedAt: number;
  readonly closedAt: number | null;
  readonly printedAt: number;
  readonly rateE4: number;
  readonly salesUsd: number;
  readonly returnsUsd: number;
  readonly creditSalesUsd: number;
  readonly discountsUsd: number;
  readonly documents: readonly { readonly label: string; readonly count: number; readonly totalUsd: number }[];
  readonly cash: readonly { readonly currency: 'USD' | 'SYP'; readonly opening: number; readonly movement: number; readonly expected: number; readonly counted: number | null; readonly variance: number | null }[];
  readonly labels: Readonly<Record<string, string>>;
}

/** X report (shift still open) or Z report (closed) on the receipt printer. */
export function shiftReportHtml(d: ShiftReportData, f: PrintFormat, opts: { widthMm: 58 | 80; fontCss: string }): string {
  const L = d.labels;
  const w = opts.widthMm === 80 ? 72 : 48;
  const usd = (minor: number) => money({ currency: 'USD', minor }, f);
  const row = (label: string, value: string, bold = false) => `<tr class="${bold ? 'b' : ''}"><td>${esc(label)}</td><td class="e">${value}</td></tr>`;
  const cash = d.cash
    .map((c) => {
      const m = (v: number | null) => (v === null ? '—' : money({ currency: c.currency, minor: v }, f));
      return `<tr><td colspan="2" class="b">${esc(c.currency === 'USD' ? L.usd : L.syp)}</td></tr>
      ${row(L.openingCash as string, m(c.opening))}${row(L.movement as string, m(c.movement))}${row(L.expected as string, m(c.expected), true)}
      ${c.counted === null ? '' : row(L.counted as string, m(c.counted)) + row(L.variance as string, m(c.variance), true)}`;
    })
    .join('');
  const html = `<div style="width:${w}mm;margin:0 auto;padding:2mm 0;font-size:${opts.widthMm === 80 ? 12 : 10}px">
    ${header(d.shop, f.lang)}
    <hr>
    <div class="c b" style="font-size:1.1em">${esc(d.closed ? L.zReport : L.xReport)}</div>
    <table>
      ${row(L.device as string, esc(d.device))}
      ${row(L.openedBy as string, esc(d.openedBy))}
      ${row(L.openedAt as string, dateText(d.openedAt, f))}
      ${d.closedAt ? row(L.closedAt as string, dateText(d.closedAt, f)) : ''}
      ${d.closedBy ? row(L.closedBy as string, esc(d.closedBy)) : ''}
      ${row(L.rate as string, rateText(d.rateE4, f))}
    </table>
    <hr>
    <div class="muted">${esc(L.usdNote)}</div>
    <table>
      ${row(L.sales as string, usd(d.salesUsd), true)}
      ${row(L.returns as string, usd(d.returnsUsd))}
      ${row(L.creditSales as string, usd(d.creditSalesUsd))}
      ${row(L.discounts as string, usd(d.discountsUsd))}
    </table>
    ${d.documents.length ? `<hr><div class="b">${esc(L.documents)}</div><table>${d.documents.map((x) => `<tr><td>${esc(x.label)}</td><td class="c">${esc(digits(String(x.count), f))}</td><td class="e">${usd(x.totalUsd)}</td></tr>`).join('')}</table>` : ''}
    <hr><div class="b">${esc(L.cash)}</div>
    <table>${cash}</table>
    <hr>
    <table>${row(L.printedAt as string, dateText(d.printedAt, f))}</table>
    ${d.closed ? `<div style="margin-top:8mm">${esc(L.signature)}: ____________</div>` : ''}
  </div>`;
  return page(html, baseCss(opts.fontCss, `${opts.widthMm}mm auto`), f.lang);
}

export interface StatementData {
  readonly shop: ShopHeader;
  readonly title: string;
  readonly partyName: string;
  readonly currency: 'USD' | 'SYP';
  readonly from: number | null;
  readonly to: number | null;
  readonly opening: number;
  readonly closing: number;
  readonly lines: readonly { date: number; number: string | null; type: string; debit: number; credit: number; balance: number }[];
  readonly labels: Readonly<Record<string, string>>;
}

export function statementHtml(d: StatementData, f: PrintFormat, fontCss: string): string {
  const L = d.labels;
  const m = (minor: number) => money({ currency: d.currency, minor }, f);
  const rows = d.lines
    .map((l) => `<tr><td>${dateText(l.date, f)}</td><td>${esc(l.number ?? '')}</td><td>${esc(l.type)}</td><td class="e">${l.debit ? m(l.debit) : ''}</td><td class="e">${l.credit ? m(l.credit) : ''}</td><td class="e">${m(l.balance)}</td></tr>`)
    .join('');
  const html = `<div style="padding:12mm;font-size:11px">${header(d.shop, f.lang)}<h2 class="c">${esc(d.title)}</h2>
    <p><b>${esc(d.partyName)}</b> — ${esc(d.currency)}</p>
    <table border="1" cellpadding="4"><thead><tr><th>${esc(L.date)}</th><th>${esc(L.number)}</th><th>${esc(L.type)}</th><th>${esc(L.debit)}</th><th>${esc(L.credit)}</th><th>${esc(L.balance)}</th></tr></thead>
    <tbody><tr><td colspan="5">${esc(L.opening)}</td><td class="e">${m(d.opening)}</td></tr>${rows}
    <tr class="b"><td colspan="5">${esc(L.closing)}</td><td class="e">${m(d.closing)}</td></tr></tbody></table></div>`;
  return page(html, baseCss(fontCss, 'A4'), f.lang);
}

export interface LabelData {
  readonly name: string;
  readonly price: Money | null;
  readonly barcode: string;
  readonly copies: number;
}

/** Barcode labels: an A4 sheet (3 x 8) or a roll of 50 x 30 mm labels. */
export function labelsHtml(labels: readonly LabelData[], f: PrintFormat, opts: { layout: 'a4-3x8' | 'roll-50x30'; fontCss: string }): string {
  const cells = labels.flatMap((l) => Array.from({ length: Math.max(1, l.copies) }, () => l));
  const cell = (l: LabelData) => `<div class="label"><div class="name">${esc(l.name)}</div>
    <div class="bc">${code128Svg(l.barcode, { moduleWidth: 1.2, height: 34 })}</div><div class="code">${esc(l.barcode)}</div>
    ${l.price ? `<div class="price">${money(l.price, f)}</div>` : ''}</div>`;
  const a4 = opts.layout === 'a4-3x8';
  const css = `${baseCss(opts.fontCss, a4 ? 'A4' : '50mm 30mm')}
    .sheet { display: grid; grid-template-columns: ${a4 ? 'repeat(3, 70mm)' : '50mm'}; ${a4 ? 'grid-auto-rows: 37mm; padding: 0 0;' : ''} }
    .label { ${a4 ? 'height:37mm;' : 'height:30mm;page-break-after:always;'} padding: 1.5mm; overflow: hidden; text-align: center; font-size: 9px; }
    .label .name { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .label .bc svg { max-width: 100%; height: 34px; } .label .code { font-size: 8px; direction: ltr; }
    .label .price { font-size: 13px; font-weight: 700; }`;
  return page(`<div class="sheet">${cells.map(cell).join('')}</div>`, css, f.lang);
}
