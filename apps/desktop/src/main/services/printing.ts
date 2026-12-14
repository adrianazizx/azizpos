/**
 * Printing service: builds receipt/invoice/statement/label HTML from posted data and hands
 * it to the configured PrinterDriver. The driver is injected so tests can capture output.
 */
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { barcodes, documentLines, documentPayments, documents, itemUnits, items, parties, prices, users } from '@azizpos/db/sqlite';
import { cashRound, convert, type Money } from '@azizpos/core';
import font400 from '@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff2?inline';
import font700 from '@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff2?inline';
import type { AppContext, Approval } from './context';
import { AppError } from './errors';
import { getDeviceSettings, getShopSettings } from './settings';
import { balancesFor, partyStatement } from './parties';
import { PRINT_LABELS } from '../printing/labels';
import { invoiceHtml, labelsHtml, receiptHtml, shiftReportHtml, statementHtml, type LabelData, type PrintFormat, type ReceiptData, type ShopHeader } from '../printing/templates';
import { shiftReport } from './shifts';
import { trackingDetails } from './tracking';
import type { PrinterDriver } from '../printing/drivers';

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
  const r = shiftReport(ctx, shiftId ?? undefined);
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

/** Open the drawer after a cash sale (no audit: the sale itself is the record). */
export async function kickDrawerForSale(ctx: AppContext, driver: PrinterDriver): Promise<void> {
  const dev = getDeviceSettings(ctx);
  if (dev.openDrawerOnCash) await driver.openDrawer(dev.printerName);
}

/** Open the drawer without a sale: needs permission, always audited (spec §2.7). */
export async function openDrawerNoSale(ctx: AppContext, driver: PrinterDriver, reason: string | null, approval?: Approval | null): Promise<void> {
  ctx.require('drawer.open_no_sale', approval);
  ctx.audit('drawer.open_no_sale', { approval: approval ?? null, details: { reason } });
  await driver.openDrawer(getDeviceSettings(ctx).printerName);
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

/** Labels for items: barcode of the chosen unit (or the item code) and the retail price of that unit. */
export function labelsDocHtml(ctx: AppContext, input: { items: { itemId: string; unitId?: string | null; copies: number }[]; layout: 'a4-3x8' | 'roll-50x30'; priceLevelId: string; lang?: 'ar' | 'en' }): string {
  const f = printFormat(ctx, input.lang);
  const labels: LabelData[] = input.items.map((x) => {
    const item = ctx.repo.getById('items', x.itemId);
    if (!item) throw new AppError('errors.not_found');
    const unit =
      (x.unitId ? ctx.db.select().from(itemUnits).where(eq(itemUnits.id, x.unitId)).get() : undefined) ??
      ctx.db.select().from(itemUnits).where(and(eq(itemUnits.itemId, x.itemId), eq(itemUnits.isBase, true), isNull(itemUnits.deletedAt))).get();
    const bc = unit ? ctx.db.select().from(barcodes).where(and(eq(barcodes.itemId, x.itemId), eq(barcodes.unitId, unit.id), isNull(barcodes.deletedAt))).get() : undefined;
    const price = unit ? ctx.db.select().from(prices).where(and(eq(prices.itemId, x.itemId), eq(prices.unitId, unit.id), eq(prices.priceLevelId, input.priceLevelId), isNull(prices.deletedAt))).get() : undefined;
    return {
      name: f.lang === 'en' && item.nameEn ? item.nameEn : item.nameAr,
      barcode: bc?.barcode ?? item.code,
      price: price ? { currency: price.currency, minor: Number((BigInt(price.priceE4) + 50n) / 100n) } : null,
      copies: x.copies,
    };
  });
  return labelsHtml(labels, f, { layout: input.layout, fontCss: FONT_CSS });
}
