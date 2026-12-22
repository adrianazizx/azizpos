/**
 * Printing service: builds receipt/invoice/statement/label HTML from posted data and hands
 * it to the configured PrinterDriver or LabelPrinter. Drivers are injected so tests can capture output.
 */
import { z } from 'zod';
import { eq, inArray } from 'drizzle-orm';
import { documentLines, documentPayments, documents, itemUnits, items, parties, users } from '@azizpos/db/sqlite';
import { cashRound, convert, type Money } from '@azizpos/core';
import font400 from '@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff2?inline';
import font700 from '@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff2?inline';
import type { AppContext, Approval } from './context';
import { AppError } from './errors';
import { getDeviceSettings, getShopSettings, setDeviceSettings } from './settings';
import { balancesFor, partyStatement } from './parties';
import { PRINT_LABELS } from '../printing/labels';
import { invoiceHtml, receiptHtml, shiftReportHtml, statementHtml, type PrintFormat, type ReceiptData, type ShopHeader } from '../printing/templates';
import { visibleShiftReport } from './shifts';
import { trackingDetails } from './tracking';
import type { LabelPrinter, PrinterDriver } from '../printing/drivers';
import { labelDocumentHtml, sampleLabelData, type LabelItemData, type LabelTemplate } from '../../shared/labels';
import { isPrintableBarcode } from '../../shared/barcode';
import { labelItemData, labelTemplate, labelTemplateSchema } from './labels';

export const FONT_CSS = `@font-face{font-family:'AzizSans';font-weight:400;src:url(${font400}) format('woff2')}@font-face{font-family:'AzizSans';font-weight:700;src:url(${font700}) format('woff2')}`;

export function printFormat(ctx: AppContext, lang?: 'ar' | 'en'): PrintFormat {
  const s = getShopSettings(ctx);
  return { sypUnit: s['currency.sypUnit'], digits: s['currency.digits'], lang: lang ?? getDeviceSettings(ctx).language };
}

function shopHeader(ctx: AppContext): ShopHeader {
  const s = getShopSettings(ctx);
  return { nameAr: s['shop.nameAr'], nameEn: s['shop.nameEn'], address: s['shop.address'], phone: s['shop.phone'], footer: s['shop.receiptFooter'], logoDataUrl: s['shop.logoDataUrl'] };
}

/** Everything a receipt or invoice needs, from the posted document. */
export function receiptData(ctx: AppContext, documentId: string, lang: 'ar' | 'en' = 'ar'): ReceiptData {
  const doc = ctx.db.select().from(documents).where(eq(documents.id, documentId)).get();
  if (!doc) throw new AppError('errors.not_found');
  const L = PRINT_LABELS[lang];
  const lines = ctx.db.select().from(documentLines).where(eq(documentLines.documentId, doc.id)).orderBy(documentLines.lineNo).all();
  const itemIds = lines.map((l) => l.itemId).filter((x): x is string => !!x);
  const unitIds = lines.map((l) => l.unitId).filter((x): x is string => !!x);
  const itemRows = itemIds.length ? ctx.db.select().from(items).where(inArray(items.id, itemIds)).all() : [];
  const unitRows = unitIds.length ? ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, unitIds)).all() : [];
  const pays = ctx.db.select().from(documentPayments).where(eq(documentPayments.documentId, doc.id)).all();
  const cashier = doc.userId ? ctx.db.select().from(users).where(eq(users.id, doc.userId)).get() : undefined;
  const party = doc.partyId ? ctx.db.select().from(parties).where(eq(parties.id, doc.partyId)).get() : undefined;
  const other = doc.currency === 'USD' ? 'SYP' : 'USD';
  const otherExact = convert({ currency: doc.currency, minor: doc.total }, other, doc.rateE4);
  const otherTotal = other === 'SYP' ? cashRound(otherExact, getShopSettings(ctx)['currency.cashRounding'], 'in') : otherExact;
  const isOut = doc.type === 'sales_return';
  const name = (r: { nameAr: string; nameEn: string | null } | undefined) => (r ? (lang === 'en' && r.nameEn ? r.nameEn : r.nameAr) : '');
  const typeTitle = (L as Record<string, string>)[doc.type] ?? doc.type;
  const tender = (cur: 'USD' | 'SYP') => (isOut ? (cur === 'USD' ? L.refundUsd : L.refundSyp) : cur === 'USD' ? L.paidUsd : L.paidSyp);

  return {
    shop: shopHeader(ctx),
    title: typeTitle,
    number: doc.number ?? '',
    date: doc.docDate,
    cashier: cashier?.displayName ?? '',
    customer: party ? name(party) : null,
    currency: doc.currency,
    rateE4: doc.rateE4,
    lines: lines.map((l) => ({
      name: name(itemRows.find((i) => i.id === l.itemId)),
      unit: name(unitRows.find((u) => u.id === l.unitId)),
      qtyE3: l.qtyE3,
      unitPriceE4: l.unitPriceE4,
      net: l.net,
      discount: l.lineDiscount,
      details: trackingDetails(l, L),
    })),
    gross: doc.gross,
    discounts: doc.lineDiscounts + doc.invoiceDiscount,
    tax: doc.tax,
    total: doc.total,
    otherTotal,
    payments: pays.filter((p) => p.kind === 'tender').map((p) => ({ label: tender(p.currency), money: { currency: p.currency, minor: Math.abs(p.amount) } })),
    change: (() => {
      const c = pays.find((p) => p.kind === 'change');
      return c ? { currency: c.currency, minor: Math.abs(c.amount) } : null;
    })(),
    debt: doc.debtAmount && doc.debtCurrency ? { currency: doc.debtCurrency, minor: Math.abs(doc.debtAmount) } : null,
    balances: party
      ? (balancesFor(ctx, [party.id]).get(party.id) ?? []).filter((b) => b.ledger === 'receivable' && b.amount !== 0).map((b): Money => ({ currency: b.currency, minor: b.amount }))
      : [],
    labels: L,
  };
}

export function documentHtml(ctx: AppContext, documentId: string, format: 'receipt' | 'A4' | 'A5', opts: { copy?: boolean; lang?: 'ar' | 'en' } = {}): string {
  const f = printFormat(ctx, opts.lang);
  const data = { ...receiptData(ctx, documentId, f.lang), isCopy: !!opts.copy };
  if (format === 'receipt') return receiptHtml(data, f, { widthMm: getDeviceSettings(ctx).paperWidthMm, fontCss: FONT_CSS });
  return invoiceHtml(data, f, { size: format, fontCss: FONT_CSS });
}

export async function printDocument(ctx: AppContext, driver: PrinterDriver, documentId: string, format: 'receipt' | 'A4' | 'A5' = 'receipt', opts: { copy?: boolean } = {}): Promise<void> {
  const dev = getDeviceSettings(ctx);
  const html = documentHtml(ctx, documentId, format, opts);
  await driver.print({ html, printerName: dev.printerName, page: format === 'receipt' ? 'roll' : format, widthMm: dev.paperWidthMm, copies: format === 'receipt' ? dev.receiptCopies : 1 });
  if (opts.copy) ctx.audit('print.copy', { entity: 'documents', entityId: documentId });
}

/** X report (open shift) or Z report (closed shift) as a receipt. */
export function shiftReportDocHtml(ctx: AppContext, shiftId?: string | null, lang?: 'ar' | 'en'): string {
  const f = printFormat(ctx, lang);
  const L = PRINT_LABELS[f.lang];
  const r = visibleShiftReport(ctx, shiftId ?? undefined);
  const userName = (id: string | null) => (id ? (ctx.db.select({ n: users.displayName }).from(users).where(eq(users.id, id)).get()?.n ?? '') : '');
  const device = ctx.repo.getById('devices', r.shift.deviceId);
  return shiftReportHtml(
    {
      shop: shopHeader(ctx),
      closed: r.shift.status !== 'open',
      device: device ? `${device.code} — ${device.name}` : '',
      openedBy: userName(r.shift.userId),
      closedBy: r.shift.closedBy ? userName(r.shift.closedBy) : null,
      openedAt: r.shift.openedAt,
      closedAt: r.shift.closedAt,
      printedAt: ctx.now(),
      rateE4: r.rate,
      salesUsd: r.salesUsd,
      returnsUsd: r.returnsUsd,
      creditSalesUsd: r.creditSalesUsd,
      discountsUsd: r.discountsUsd,
      documents: r.documents.map((d) => ({ label: (L as Record<string, string>)[d.type] ?? d.type, count: d.count, totalUsd: d.totalUsd })),
      cash: (['USD', 'SYP'] as const).map((c) => ({ currency: c, ...r.cash[c] })),
      labels: L,
    },
    f,
    { widthMm: getDeviceSettings(ctx).paperWidthMm, fontCss: FONT_CSS },
  );
}

/** Anyone signed in may print a shift report, as anyone may view one (also after a manager-approved close). */
export async function printShiftReport(ctx: AppContext, driver: PrinterDriver, shiftId?: string | null): Promise<void> {
  ctx.requireSession();
  const dev = getDeviceSettings(ctx);
  await driver.print({ html: shiftReportDocHtml(ctx, shiftId), printerName: dev.printerName, page: 'roll', widthMm: dev.paperWidthMm, copies: 1 });
}

/**
 * Open the drawer after a cash sale (no audit: the sale itself is the record). The drawer opens through the
 * receipt printer, so a till with no printer chosen has no drawer to open: nothing to do and nothing to report.
 */
export async function kickDrawerForSale(ctx: AppContext, driver: PrinterDriver): Promise<void> {
  const dev = getDeviceSettings(ctx);
  if (dev.openDrawerOnCash && dev.printerName) await driver.openDrawer(dev.printerName);
}

/** Open the drawer without a sale: needs permission, always audited (spec §2.7). */
export async function openDrawerNoSale(ctx: AppContext, driver: PrinterDriver, reason: string | null, approval?: Approval | null): Promise<void> {
  ctx.require('drawer.open_no_sale', approval);
  const { printerName } = getDeviceSettings(ctx);
  if (!printerName) throw new AppError('errors.no_drawer_printer');
  ctx.audit('drawer.open_no_sale', { approval: approval ?? null, details: { reason } });
  await driver.openDrawer(printerName);
}

export function statementDocHtml(ctx: AppContext, input: { partyId: string; currency: 'USD' | 'SYP'; from?: number | null; to?: number | null; lang?: 'ar' | 'en' }): string {
  const f = printFormat(ctx, input.lang);
  const L = PRINT_LABELS[f.lang];
  const party = ctx.repo.getById('parties', input.partyId);
  if (!party) throw new AppError('errors.not_found');
  const st = partyStatement(ctx, { partyId: input.partyId, currency: input.currency, from: input.from ?? null, to: input.to ?? null });
  return statementHtml(
    {
      shop: shopHeader(ctx),
      title: L.statement,
      partyName: f.lang === 'en' && party.nameEn ? party.nameEn : party.nameAr,
      currency: input.currency,
      from: input.from ?? null,
      to: input.to ?? null,
      opening: st.opening,
      closing: st.closing,
      lines: st.lines.map((l) => ({ date: l.date, number: l.number, type: l.type ? ((L as Record<string, string>)[l.type] ?? l.type) : '', debit: l.debit, credit: l.credit, balance: l.balance })),
      labels: L,
    },
    f,
    FONT_CSS,
  );
}

/* ---------------- Labels ---------------- */

export const printLabelsInput = z
  .object({
    templateId: z.string().max(60).nullable().optional(),
    items: z.array(z.object({ itemId: z.string().min(1), unitId: z.string().nullable().optional(), copies: z.number().int().min(1).max(999) })).min(1).max(500),
    target: z.enum(['label', 'a4']),
  })
  .refine((x) => x.items.reduce((a, i) => a + i.copies, 0) <= 2000, { message: 'too many labels' });

/** Items as label data, refusing one whose label would carry no usable barcode. */
function labelEntries(ctx: AppContext, t: LabelTemplate, list: readonly { itemId: string; unitId?: string | null; copies: number }[], lang: 'ar' | 'en'): { data: LabelItemData; copies: number }[] {
  const needsBarcode = t.elements.some((e) => e.field === 'barcode');
  return list.map((x) => {
    const data = labelItemData(ctx, x.itemId, x.unitId, lang);
    if (needsBarcode && !isPrintableBarcode(data.barcode)) throw new AppError('errors.label_needs_barcode', { item: data.nameAr, unit: data.unit });
    return { data, copies: x.copies };
  });
}

async function sendLabels(ctx: AppContext, printer: LabelPrinter, t: LabelTemplate, entries: readonly { data: LabelItemData; copies: number }[], f: PrintFormat): Promise<void> {
  const dev = getDeviceSettings(ctx);
  if (!dev.labelPrinterName) throw new AppError('errors.no_label_printer');
  const doc = (list: readonly LabelItemData[]) => labelDocumentHtml(t, list, f, { dpi: dev.labelDpi, fontCss: FONT_CSS, layout: 'roll' });
  await printer.print({
    printerName: dev.labelPrinterName,
    width: t.width,
    height: t.height,
    gapMm: dev.labelGapMm,
    dpi: dev.labelDpi,
    flip: dev.labelFlip,
    labels: entries.map((e) => ({ html: () => doc([e.data]), copies: e.copies })),
    sheetHtml: () => doc(entries.flatMap((e) => Array.from({ length: e.copies }, () => e.data))),
  });
}

/**
 * Print labels with a template: on the label printer (one sticker per label) or tiled on A4
 * through the main printer's Windows driver. Returns how many labels were sent.
 */
export async function printLabels(ctx: AppContext, labelPrinter: LabelPrinter, sheetPrinter: PrinterDriver, raw: unknown): Promise<number> {
  ctx.requireSession();
  const input = printLabelsInput.parse(raw);
  const f = printFormat(ctx);
  const t = labelTemplate(ctx, input.templateId);
  const entries = labelEntries(ctx, t, input.items, f.lang);
  const count = entries.reduce((a, e) => a + e.copies, 0);
  if (input.target === 'a4') {
    const dev = getDeviceSettings(ctx);
    const expanded = entries.flatMap((e) => Array.from({ length: e.copies }, () => e.data));
    await sheetPrinter.print({ html: labelDocumentHtml(t, expanded, f, { dpi: dev.labelDpi, fontCss: FONT_CSS, layout: 'a4' }), printerName: dev.printerName, page: 'A4' });
  } else {
    await sendLabels(ctx, labelPrinter, t, entries, f);
  }
  setDeviceSettings(ctx, { lastLabelTemplateId: t.id });
  return count;
}

/** One label with sample data on the label printer, to set the printer up. */
export async function printTestLabel(ctx: AppContext, labelPrinter: LabelPrinter, templateId?: string | null): Promise<void> {
  ctx.requireSession();
  const f = printFormat(ctx);
  await sendLabels(ctx, labelPrinter, labelTemplate(ctx, templateId), [{ data: sampleData(ctx, f.lang), copies: 1 }], f);
}

function sampleData(ctx: AppContext, lang: 'ar' | 'en'): LabelItemData {
  const s = getShopSettings(ctx);
  return sampleLabelData({ name: lang === 'en' && s['shop.nameEn'] ? s['shop.nameEn'] : s['shop.nameAr'], phone: s['shop.phone'] }, s['sales.defaultPriceLevelId'], ctx.now());
}

/**
 * One label exactly as it prints, as a data: URL for an <iframe>: a saved template (or a template
 * being designed), for an item and unit or sample data.
 */
export function labelPreviewUrl(ctx: AppContext, input: { templateId?: string | null; template?: unknown; itemId?: string | null; unitId?: string | null }): string {
  ctx.requireSession();
  const f = printFormat(ctx);
  const t: LabelTemplate = input.template !== undefined && input.template !== null ? labelTemplateSchema.parse(input.template) : labelTemplate(ctx, input.templateId);
  const data = input.itemId ? labelItemData(ctx, input.itemId, input.unitId, f.lang) : sampleData(ctx, f.lang);
  const html = labelDocumentHtml(t, [data], f, { dpi: getDeviceSettings(ctx).labelDpi, fontCss: FONT_CSS, layout: 'roll' });
  return `data:text/html;charset=utf-8;base64,${Buffer.from(html, 'utf8').toString('base64')}`;
}
