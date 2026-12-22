/**
 * Selling (spec §8): pricing a cart, parking and resuming drafts, posting sales with tenders
 * in two currencies, credit sales (debts in USD), discounts capped by role, price overrides,
 * and returns against the original invoice.
 *
 * Prices are always computed HERE from the catalog and the current rate; the screen sends
 * only items, units, quantities and discounts.
 */
import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { documentLines, documentPayments, documents, drafts, itemUnits, items, parties } from '@azizpos/db/sqlite';
import {
  BPS,
  cashRound,
  computeInvoice,
  convert,
  issueForSale,
  normalizeArabic,
  postSale,
  receiveForReturn,
  sellingUnitPrice,
  settle,
  type InvoiceLineTotals,
  type InvoiceTotals,
  type Money,
  type SettlementResult,
  type UnitAmount,
  type Currency,
} from '@azizpos/core';
import { cartSchema, paymentSchema, returnSchema, type Cart, type Payment } from '../../shared/sales';
import type { DocumentListRow } from '../../shared/documents';
import type { AppContext, Approval } from './context';
import { AppError, assert } from './errors';
import { findPrice, searchItems, stockOnHand } from './catalog';
import { documentRows, withPaid } from './documents';
import { customerDebtUsd } from './parties';
import { checkLinePrices } from './costs';
import { persistPosted, getCostState } from './posting';
import { currentRate, requireRate } from './rates';
import { getShopSetting } from './settings';
import { requireOpenShift, tillBoxes } from './shifts';
import { WAREHOUSE_MAIN_ID } from './setup';
import { newId } from './ids';
import { clearCurrent, loadCurrent, saveCurrent } from './drafts';
import { batchesInStock, joinSerials, normalizeSerial, resolveTracking, splitSerials, type BatchStock } from './tracking';

export interface PricedLine {
  itemId: string;
  unitId: string;
  code: string;
  nameAr: string;
  nameEn: string | null;
  unitNameAr: string;
  unitNameEn: string | null;
  factorE3: number;
  qtyE3: number;
  baseQtyE3: number;
  priceCurrency: 'USD' | 'SYP';
  originalPriceE4: number;
  /** The listed price in the document currency (also when overridden); null when the item has no price at this level. */
  listedPriceE4: number | null;
  unitPriceE4: number;
  overridden: boolean;
  /** The item has no price at this level and none was typed: priced at zero, and the sale cannot be paid (DECISIONS T63). */
  noPrice: boolean;
  taxBps: number;
  discount: Cart['lines'][number]['discount'];
  totals: InvoiceLineTotals;
  stockQtyE3: number;
  trackBatches: boolean;
  trackSerials: boolean;
  /** The batch this line will be sold from (chosen, or first to expire), and its expiry. */
  batchNo: string | null;
  expiryDate: number | null;
  /** Batches with stock in this till's warehouse, first to expire first. */
  batches: BatchStock[];
  serials: string[];
}

export interface PricedCart {
  currency: 'USD' | 'SYP';
  rateE4: number;
  lines: PricedLine[];
  totals: InvoiceTotals;
  /** Total in the other currency (display; SYP is cash-rounded). */
  otherTotal: Money;
  /** All discounts as a share of gross, basis points. */
  discountBps: number;
  priceLevelId: string;
}

function warehouseOf(ctx: AppContext): string {
  const dev = ctx.repo.getById('devices', ctx.identity().deviceId);
  return dev?.defaultWarehouseId ?? WAREHOUSE_MAIN_ID;
}

/** Price every line of a cart at the current rate. A line with no price is flagged (noPrice), not thrown, so the till still shows the cart. */
export function priceCart(ctx: AppContext, raw: unknown): PricedCart {
  const cart = cartSchema.parse(raw);
  const rate = requireRate(ctx).rateE4;
  const retail = getShopSetting(ctx, 'sales.defaultPriceLevelId');
  const party = cart.partyId ? ctx.repo.getById('parties', cart.partyId) : undefined;
  const priceLevelId = cart.priceLevelId ?? party?.defaultPriceLevelId ?? retail;
  const priceRounding = getShopSetting(ctx, 'currency.priceRounding');
  const cashRounding = getShopSetting(ctx, 'currency.cashRounding');

  const itemIds = [...new Set(cart.lines.map((l) => l.itemId))];
  const itemRows = itemIds.length ? ctx.db.select().from(items).where(inArray(items.id, itemIds)).all() : [];
  const unitRows = cart.lines.length ? ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, [...new Set(cart.lines.map((l) => l.unitId))])).all() : [];
  const stock = stockOnHand(ctx, itemIds);
  const warehouseId = warehouseOf(ctx);
  const batchCache = new Map<string, BatchStock[]>();
  const batchesOf = (itemId: string) => {
    if (!batchCache.has(itemId)) batchCache.set(itemId, batchesInStock(ctx, itemId, warehouseId));
    return batchCache.get(itemId)!;
  };

  const lines = cart.lines.map((l) => {
    const item = itemRows.find((i) => i.id === l.itemId);
    const unit = unitRows.find((u) => u.id === l.unitId && u.itemId === l.itemId);
    if (!item || !unit) throw new AppError('errors.not_found');
    if (!item.active) throw new AppError('errors.item_inactive', { code: item.code });
    const price = findPrice(ctx, l.itemId, l.unitId, priceLevelId, retail);
    const overridden = l.priceOverrideE4 !== null && l.priceOverrideE4 !== undefined;
    const noPrice = !price && !overridden;
    const original: UnitAmount = price ? { currency: price.currency, e4: price.priceE4 } : { currency: cart.currency, e4: 0 };
    const listed: UnitAmount | null = price ? sellingUnitPrice(original, cart.currency, rate, priceRounding) : null;
    // No price and none typed (T63): priced at zero, and the sale cannot be paid.
    const unitPrice: UnitAmount = overridden ? { currency: cart.currency, e4: l.priceOverrideE4 as number } : (listed ?? { currency: cart.currency, e4: 0 });
    return {
      item,
      unit,
      input: l,
      original,
      listed,
      unitPrice,
      overridden,
      noPrice,
      baseQtyE3: Number((BigInt(l.qtyE3) * BigInt(unit.factorE3)) / 1000n),
    };
  });

  const totals = computeInvoice({
    currency: cart.currency,
    lines: lines.map((x) => ({ qtyE3: x.input.qtyE3, unitPrice: x.unitPrice, discount: x.input.discount ?? null, taxBps: x.item.taxBps })),
    discount: cart.discount ?? null,
    cashRounding,
  });

  const other = cart.currency === 'USD' ? 'SYP' : 'USD';
  const otherExact = convert(totals.total, other, rate);
  const otherTotal = other === 'SYP' ? cashRound(otherExact, cashRounding, 'in') : otherExact;
  const discounts = totals.lineDiscounts.minor + totals.invoiceDiscount.minor;
  const discountBps = totals.gross.minor === 0 ? 0 : Number((BigInt(discounts) * BPS) / BigInt(totals.gross.minor));

  return {
    currency: cart.currency,
    rateE4: rate,
    priceLevelId,
    lines: lines.map((x, i) => {
      const batches = x.item.trackBatches ? batchesOf(x.item.id) : [];
      const chosen = x.input.batchNo ? batches.find((b) => b.batchNo === x.input.batchNo) : batches[0];
      return {
        itemId: x.item.id,
        unitId: x.unit.id,
        code: x.item.code,
        nameAr: x.item.nameAr,
        nameEn: x.item.nameEn,
        unitNameAr: x.unit.nameAr,
        unitNameEn: x.unit.nameEn,
        factorE3: x.unit.factorE3,
        qtyE3: x.input.qtyE3,
        baseQtyE3: x.baseQtyE3,
        priceCurrency: x.original.currency,
        originalPriceE4: x.original.e4,
        listedPriceE4: x.listed?.e4 ?? null,
        unitPriceE4: x.unitPrice.e4,
        overridden: x.overridden,
        noPrice: x.noPrice,
        taxBps: x.item.taxBps,
        discount: x.input.discount ?? null,
        totals: totals.lines[i] as InvoiceLineTotals,
        stockQtyE3: stock.get(x.item.id) ?? 0,
        trackBatches: x.item.trackBatches,
        trackSerials: x.item.trackSerials,
        batchNo: x.item.trackBatches ? (x.input.batchNo || chosen?.batchNo || null) : null,
        expiryDate: x.item.trackBatches ? (chosen?.expiryDate ?? null) : null,
        batches,
        serials: x.item.trackSerials ? (x.input.serials ?? []).map(normalizeSerial).filter(Boolean) : [],
      };
    }),
    totals,
    otherTotal,
    discountBps,
  };
}

/** Preview the payment dialog: change, remaining due in each currency, rounding. */
export function previewPayment(ctx: AppContext, rawCart: unknown, rawPayment: unknown): { priced: PricedCart; settlement: SettlementResult } {
  const priced = priceCart(ctx, rawCart);
  const unpriced = priced.lines.find((l) => l.noPrice);
  if (unpriced) throw new AppError('errors.no_price', { code: unpriced.code });
  const payment = paymentSchema.parse(rawPayment);
  const settlement = settle({
    total: priced.totals.total,
    rate: priced.rateE4,
    tenders: payment.tenders.filter((t) => t.minor > 0),
    changeCurrency: payment.changeCurrency,
    cashRounding: getShopSetting(ctx, 'currency.cashRounding'),
    creditCurrency: payment.credit ? 'USD' : null,
  });
  return { priced, settlement };
}

export interface Approvals {
  readonly discount?: Approval | null;
  readonly priceOverride?: Approval | null;
  readonly credit?: Approval | null;
  readonly creditOverLimit?: Approval | null;
  readonly negativeStock?: Approval | null;
}

/** Post a sale. Everything (document, stock, journal, outbox) is saved in one transaction. */
export function postSaleDocument(ctx: AppContext, rawCart: unknown, rawPayment: unknown, approvals: Approvals = {}) {
  ctx.require('sale.create');
  const session = ctx.requireSession();
  const cart: Cart = cartSchema.parse(rawCart);
  const payment: Payment = paymentSchema.parse(rawPayment);
  assert(cart.lines.length > 0, 'errors.empty_cart');
  requireOpenShift(ctx);
  const { priced, settlement } = previewPayment(ctx, cart, payment);

  if (priced.lines.some((l) => l.overridden)) ctx.require('sale.price_override', approvals.priceOverride);
  if (priced.discountBps > session.maxDiscountBps) ctx.require('sale.discount_above_limit', approvals.discount);
  if (payment.credit) {
    assert(cart.partyId, 'errors.credit_needs_customer');
    ctx.require('sale.credit', approvals.credit);
    const party = ctx.repo.getById('parties', cart.partyId);
    assert(party && party.kind !== 'supplier', 'errors.not_a_customer');
    if (party.creditLimitUsd !== null && settlement.debt) {
      const after = customerDebtUsd(ctx, party.id) + settlement.debt.usd.minor;
      if (after > party.creditLimitUsd) ctx.require('sale.credit_over_limit', approvals.creditOverLimit);
    }
  }
  if (!settlement.settled) throw new AppError('errors.not_paid');

  const warehouseId = warehouseOf(ctx);
  const tracking = resolveTracking(
    ctx,
    priced.lines.map((l, i) => ({ itemId: l.itemId, baseQtyE3: l.baseQtyE3, direction: 'out' as const, batchNo: cart.lines[i]?.batchNo ?? null, serials: cart.lines[i]?.serials ?? null })),
    warehouseId,
    { unknownSerial: 'report' },
  );
  if (!getShopSetting(ctx, 'sales.allowNegativeStock')) {
    const need = new Map<string, number>();
    for (const l of priced.lines) need.set(l.itemId, (need.get(l.itemId) ?? 0) + l.baseQtyE3);
    for (const [itemId, q] of need) {
      const have = priced.lines.find((l) => l.itemId === itemId)?.stockQtyE3 ?? 0;
      if (have < q) ctx.require('stock.adjust', approvals.negativeStock);
    }
    // A serial number this till does not have in stock is treated like negative stock.
    if (tracking.unknownSerials.length) ctx.require('stock.adjust', approvals.negativeStock);
  }

  const boxes = tillBoxes(ctx);
  const cashBoxes = { USD: boxes.USD.id, SYP: boxes.SYP.id };
  // Overridden lines sold below cost are named in the audit (DECISIONS T62); no lookup without overrides.
  const overriddenLines = priced.lines.filter((l) => l.overridden);
  const belowCost = overriddenLines.length
    ? checkLinePrices(ctx, { currency: priced.currency, lines: overriddenLines.map((l) => ({ itemId: l.itemId, unitId: l.unitId, qtyE3: l.qtyE3, unitPriceE4: l.unitPriceE4, discount: l.discount })) }).map((c) => c.below)
    : [];

  return ctx.repo.tx(() => {
    const stock = issueForSale(
      priced.lines.map((l) => ({ itemId: l.itemId, baseQtyE3: l.baseQtyE3 })),
      warehouseId,
      (id) => getCostState(ctx, id),
    );
    const journal = postSale({ kind: 'sale', totals: priced.totals, settlement, partyId: cart.partyId ?? null, cashBoxes, lineCosts: stock.lineCosts });
    const t = priced.totals;
    const posted = persistPosted(ctx, {
      type: 'sales_invoice',
      ...(cart.draftId ? { id: cart.draftId } : {}),
      header: {
        partyId: cart.partyId ?? null,
        warehouseId,
        cashBoxId: boxes[priced.currency].id,
        priceLevelId: priced.priceLevelId,
        currency: priced.currency,
        rateE4: priced.rateE4,
        gross: t.gross.minor,
        lineDiscounts: t.lineDiscounts.minor,
        invoiceDiscount: t.invoiceDiscount.minor,
        net: t.net.minor,
        tax: t.tax.minor,
        roundingAdjustment: t.roundingAdjustment.minor,
        total: t.total.minor,
        totalUsd: settlement.total.usd.minor,
        settlementRounding: settlement.rounding.minor,
        settlementRoundingUsd: settlement.roundingUsd.minor,
        debtCurrency: settlement.debt?.money.currency ?? null,
        debtAmount: settlement.debt?.money.minor ?? 0,
        debtUsd: settlement.debt?.usd.minor ?? 0,
        notes: cart.notes ?? null,
        data: cart.discount ? { invoiceDiscount: cart.discount } : null,
      },
      lines: priced.lines.map((l, i) => ({
        itemId: l.itemId,
        unitId: l.unitId,
        qtyE3: l.qtyE3,
        factorE3: l.factorE3,
        baseQtyE3: l.baseQtyE3,
        priceCurrency: l.priceCurrency,
        originalPriceE4: l.originalPriceE4,
        unitPriceE4: l.unitPriceE4,
        discountKind: l.discount?.kind ?? null,
        discountValue: l.discount ? (l.discount.kind === 'percent' ? l.discount.bps : l.discount.minor) : null,
        lineDiscount: l.totals.lineDiscount.minor,
        invoiceDiscountShare: l.totals.invoiceDiscountShare.minor,
        net: l.totals.net.minor,
        taxBps: l.taxBps,
        tax: l.totals.tax.minor,
        costUsd: stock.lineCosts[i]?.minor ?? 0,
        currency: priced.currency,
        amount: l.totals.net.minor,
        ...tracking.lines[i],
      })),
      payments: [
        ...settlement.tenders.map((p) => ({ kind: 'tender' as const, cashBoxId: cashBoxes[p.money.currency], currency: p.money.currency, amount: p.money.minor, rateE4: priced.rateE4, usd: p.usd.minor })),
        ...(settlement.change
          ? [{ kind: 'change' as const, cashBoxId: cashBoxes[settlement.change.money.currency], currency: settlement.change.money.currency, amount: settlement.change.money.minor, rateE4: priced.rateE4, usd: settlement.change.usd.minor }]
          : []),
      ],
      movements: stock.movements,
      costStates: stock.costStates,
      journal,
    });
    if (priced.discountBps > 0) ctx.audit('sale.discount', { entity: 'documents', entityId: posted.id, approval: approvals.discount ?? null, details: { discountBps: priced.discountBps } });
    if (overriddenLines.length) {
      ctx.audit('sale.price_override', { entity: 'documents', entityId: posted.id, approval: approvals.priceOverride ?? null, details: { lines: overriddenLines.map((l, i) => ({ itemId: l.itemId, from: l.originalPriceE4, to: l.unitPriceE4, belowCost: belowCost[i] ?? null })) } });
    }
    if (cart.draftId) ctx.db.delete(drafts).where(eq(drafts.id, cart.draftId)).run();
    clearCurrent(ctx, 'sale');
    return { ...posted, settlement, priced };
  });
}

/* ---------------- Drafts (parked invoices) ---------------- */

export function parkCart(ctx: AppContext, rawCart: unknown, label?: string | null): string {
  ctx.require('sale.create');
  const cart = cartSchema.parse(rawCart);
  const session = ctx.requireSession();
  const id = cart.draftId ?? newId();
  const rate = requireRate(ctx).rateE4;
  const data = { cart: { ...cart, draftId: id }, rateE4: rate };
  const now = ctx.now();
  ctx.repo.tx(() => {
    ctx.db
      .insert(drafts)
      .values({ id, type: 'sales_invoice', userId: session.userId, label: label ?? null, data, createdAt: now, updatedAt: now })
      .onConflictDoUpdate({ target: drafts.id, set: { data, ...(label ? { label } : {}), updatedAt: now } })
      .run();
    clearCurrent(ctx, 'sale');
  });
  return id;
}

/* ---------------- The open cart (kept across screens, logouts and power cuts) ---------------- */

/** Keep the cashier's open cart; an empty cart removes it. */
export function saveCurrentCart(ctx: AppContext, rawCart: unknown): void {
  ctx.require('sale.create');
  const cart = cartSchema.parse(rawCart);
  saveCurrent(ctx, 'sale', cart.lines.length === 0 ? null : { cart, rateE4: currentRate(ctx)?.rateE4 ?? null });
}

/** The cashier's open cart, re-priced at today's rate like a resumed parked cart. */
export function currentCart(ctx: AppContext): { cart: Cart; savedRateE4: number | null; currentRateE4: number | null; rateChanged: boolean } | null {
  ctx.require('sale.create');
  const d = loadCurrent(ctx, 'sale');
  if (!d) return null;
  const parsed = cartSchema.safeParse(d.data.cart);
  if (!parsed.success || parsed.data.lines.length === 0) return null;
  const saved = typeof d.data.rateE4 === 'number' ? d.data.rateE4 : null;
  const current = currentRate(ctx)?.rateE4 ?? null;
  return { cart: parsed.data, savedRateE4: saved, currentRateE4: current, rateChanged: saved !== null && current !== null && saved !== current };
}

export function listParked(ctx: AppContext) {
  const partyName = (id: string | null | undefined) => (id ? (ctx.repo.getById('parties', id)?.nameAr ?? null) : null);
  return ctx.db
    .select()
    .from(drafts)
    .where(eq(drafts.type, 'sales_invoice'))
    .orderBy(desc(drafts.updatedAt))
    .all()
    .map((d) => {
      const data = d.data as { cart: Cart; rateE4: number };
      return { id: d.id, label: d.label, userId: d.userId, updatedAt: d.updatedAt, lineCount: data.cart.lines.length, currency: data.cart.currency, partyName: partyName(data.cart.partyId) };
    });
}

/** Resume a parked cart. It is re-priced at today's rate; the cashier is told if the rate changed. */
export function resumeParked(ctx: AppContext, id: string): { cart: Cart; parkedRateE4: number; currentRateE4: number; rateChanged: boolean } {
  const d = ctx.db.select().from(drafts).where(eq(drafts.id, id)).get();
  if (!d) throw new AppError('errors.not_found');
  const data = d.data as { cart: Cart; rateE4: number };
  const current = requireRate(ctx).rateE4;
  return { cart: data.cart, parkedRateE4: data.rateE4, currentRateE4: current, rateChanged: data.rateE4 !== current };
}

export function voidDraft(ctx: AppContext, id: string, approval?: Approval | null): void {
  const d = ctx.db.select().from(drafts).where(eq(drafts.id, id)).get();
  if (!d) return;
  const data = d.data as { cart: Cart };
  if (data.cart.lines.length > 0) ctx.require('sale.void_draft', approval);
  ctx.repo.tx(() => {
    ctx.db.delete(drafts).where(eq(drafts.id, id)).run();
    ctx.audit('sale.void_draft', { details: { draftId: id, lines: data.cart.lines.length }, approval: approval ?? null });
  });
}

/* ---------------- Returns ---------------- */

export function findInvoice(ctx: AppContext, idOrNumber: string) {
  const doc =
    ctx.db.select().from(documents).where(eq(documents.id, idOrNumber)).get() ??
    ctx.db
      .select()
      .from(documents)
      .where(and(eq(documents.number, idOrNumber.trim().toUpperCase()), eq(documents.type, 'sales_invoice')))
      .get();
  if (!doc || doc.type !== 'sales_invoice') throw new AppError('errors.not_found');
  const lines = ctx.db.select().from(documentLines).where(eq(documentLines.documentId, doc.id)).orderBy(documentLines.lineNo).all();
  const returned = ctx.sqlite
    .prepare(
      `SELECT dl.original_line_id AS lineId, SUM(dl.qty_e3) AS qty FROM document_lines dl JOIN documents d ON d.id = dl.document_id
        WHERE d.type = 'sales_return' AND d.original_document_id = ? GROUP BY dl.original_line_id`,
    )
    .all(doc.id) as { lineId: string; qty: number }[];
  const returnedSerials = ctx.sqlite
    .prepare(
      `SELECT dl.original_line_id AS lineId, dl.serial_no AS serials FROM document_lines dl JOIN documents d ON d.id = dl.document_id
        WHERE d.type = 'sales_return' AND d.original_document_id = ? AND dl.serial_no IS NOT NULL`,
    )
    .all(doc.id) as { lineId: string; serials: string }[];
  const itemRows = lines.length ? ctx.db.select().from(items).where(inArray(items.id, lines.map((l) => l.itemId as string))).all() : [];
  const unitRows = lines.length ? ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, lines.map((l) => l.unitId as string))).all() : [];
  return {
    document: doc,
    payment: invoicePayment(ctx, doc),
    lines: lines.map((l) => {
      const it = itemRows.find((i) => i.id === l.itemId);
      const un = unitRows.find((u) => u.id === l.unitId);
      return {
        ...l,
        nameAr: it?.nameAr ?? '',
        nameEn: it?.nameEn ?? null,
        code: it?.code ?? '',
        unitNameAr: un?.nameAr ?? '',
        returnedQtyE3: returned.find((r) => r.lineId === l.id)?.qty ?? 0,
        serials: splitSerials(l.serialNo),
        returnedSerials: returnedSerials.filter((r) => r.lineId === l.id).flatMap((r) => splitSerials(r.serials)),
      };
    }),
  };
}

const RETURNABLE_SHOWN = 30;

/**
 * Invoices to return from (DECISIONS T89): the newest ones, or those matching what the customer remembers —
 * the end of the number ("3" finds …000003), their name or phone, or an item that is on it (scanned or typed).
 */
export function searchInvoices(ctx: AppContext, query: string): DocumentListRow[] {
  ctx.requireSession();
  if (!ctx.can('sale.create') && !ctx.can('sale.return')) ctx.require('reports.view');
  const q = normalizeArabic(query).trim();
  const rows = (where: { ids?: readonly string[] }) => withPaid(ctx, documentRows(ctx, { types: ['sales_invoice'], limit: RETURNABLE_SHOWN, ...where }));
  if (!q) return rows({});
  const ids = new Set<string>();
  const add = (sqlText: string, args: readonly string[]) => {
    const r = ctx.sqlite.prepare(`SELECT d.id AS id FROM documents d ${sqlText} ORDER BY d.doc_date DESC LIMIT ${RETURNABLE_SHOWN}`).all(...args) as { id: string }[];
    for (const x of r) ids.add(x.id);
  };
  const posted = `d.type = 'sales_invoice' AND d.status = 'posted'`;
  const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');
  const digits = q.replace(/\D/g, '');
  if (/^\d{1,6}$/.test(q)) add(`WHERE ${posted} AND d.number LIKE ?`, [`%-${q.padStart(6, '0')}`]);
  else if (q.includes('-')) add(`WHERE ${posted} AND d.number LIKE ?`, [`%${q.toUpperCase().replace(/[%_]/g, '')}%`]);
  const people = ctx.db
    .select()
    .from(parties)
    .where(isNull(parties.deletedAt))
    .all()
    .filter((p) => normalizeArabic(`${p.code} ${p.nameAr} ${p.nameEn ?? ''}`).includes(q) || (digits.length >= 3 && normalizeArabic(p.phone ?? '').replace(/\D/g, '').includes(digits)))
    .slice(0, 50)
    .map((p) => p.id);
  if (people.length) add(`WHERE ${posted} AND d.party_id IN (${marks(people.length)})`, people);
  if (q.length >= 2) {
    const itemIds = searchItems(ctx, { query, limit: 20, includeInactive: true }).map((i) => i.id);
    if (itemIds.length) add(`WHERE ${posted} AND EXISTS (SELECT 1 FROM document_lines dl WHERE dl.document_id = d.id AND dl.item_id IN (${marks(itemIds.length)}))`, itemIds);
  }
  return rows({ ids: [...ids] });
}

/** An amount in another currency, valued at the given rate (sign kept). */
function valueIn(m: Money, c: Currency, rateE4: number): number {
  if (m.currency === c) return m.minor;
  const v = convert({ currency: m.currency, minor: m.minor < 0 ? -m.minor : m.minor }, c, rateE4).minor;
  return m.minor < 0 ? -v : v;
}

export interface InvoicePayment {
  /** Cash the customer paid on the invoice, net of change, in the invoice currency (each payment at its own rate). */
  paid: number;
  /** Cash already handed back by earlier returns of this invoice, net, in the invoice currency. */
  refunded: number;
  /** What was left on the customer's account when the invoice was posted (USD cents). */
  debtUsd: number;
  /**
   * The most cash a return may still hand back: paid - refunded. Set only for invoices sold
   * (partly) on credit; the rest of such a return comes off the customer's account. Null = no cap.
   */
  cashLimit: number | null;
}

/** What a customer paid on a sales invoice and what its returns have already refunded. */
function invoicePayment(ctx: AppContext, doc: { id: string; currency: Currency; debtUsd: number }): InvoicePayment {
  const returnIds = ctx.db.select({ id: documents.id }).from(documents).where(and(eq(documents.type, 'sales_return'), eq(documents.originalDocumentId, doc.id))).all().map((r) => r.id);
  const pays = ctx.db.select().from(documentPayments).where(inArray(documentPayments.documentId, [doc.id, ...returnIds])).all();
  let paid = 0;
  let refunded = 0;
  for (const p of pays) {
    // Stored USD equivalents are what the books carry, so a USD invoice uses them as they are.
    const v = p.currency === doc.currency ? p.amount : doc.currency === 'USD' ? p.usd : valueIn({ currency: p.currency, minor: p.amount }, doc.currency, p.rateE4);
    // Sale rows are positive (tender in, change out); return rows are stored negative.
    const cashIn = p.kind === 'tender' ? v : -v;
    if (p.documentId === doc.id) paid += cashIn;
    else refunded -= cashIn;
  }
  const remaining = paid - refunded;
  return { paid, refunded, debtUsd: doc.debtUsd, cashLimit: doc.debtUsd > 0 ? (remaining > 0 ? remaining : 0) : null };
}

/** A line sold with serial numbers comes back with the ones the customer returns: one per piece. */
function returnedSerialNo(line: { serials: string[]; returnedSerials: string[]; factorE3: number; nameAr: string; code: string }, qtyE3: number, requested: readonly string[]): string | null {
  if (line.serials.length === 0) return null;
  const pieces = Number((BigInt(qtyE3) * BigInt(line.factorE3)) / 1000n);
  const list = requested.map(normalizeSerial).filter(Boolean);
  if (pieces % 1000 !== 0 || list.length !== pieces / 1000) throw new AppError('errors.serials_count', { code: line.code, need: Math.floor(pieces / 1000), got: list.length });
  const open = new Set(line.serials.filter((s) => !line.returnedSerials.includes(s)));
  for (const s of list) {
    if (!open.delete(s)) throw new AppError('errors.serial_not_on_invoice', { serial: s });
  }
  return joinSerials(list);
}

const share = (value: number, part: number, whole: number) => Number((BigInt(value) * BigInt(part) * 2n + BigInt(whole)) / (2n * BigInt(whole)));

export function postReturnDocument(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  ctx.require('sale.return', approval);
  requireOpenShift(ctx);
  const input = returnSchema.parse(raw);
  const original = findInvoice(ctx, input.originalId);
  const doc = original.document;
  const rate = requireRate(ctx).rateE4;
  const cashRounding = getShopSetting(ctx, 'currency.cashRounding');
  // An invoice sold (partly) on credit hands back at most the cash the customer paid on it;
  // the rest of the return comes off their account.
  const cashLimit = original.payment.cashLimit;
  const toAccount = input.refund.toAccount || cashLimit !== null;
  if (toAccount) assert(doc.partyId, 'errors.credit_needs_customer');

  const picked = input.lines.map((r) => {
    const line = original.lines.find((l) => l.id === r.originalLineId);
    assert(line, 'errors.not_found');
    assert(r.qtyE3 <= line.qtyE3 - line.returnedQtyE3, 'errors.return_exceeds_sold');
    return { line, qtyE3: r.qtyE3, serialNo: returnedSerialNo(line, r.qtyE3, r.serials ?? []) };
  });

  // Return values are the original line values, pro rata. Each piece is rounded once.
  const c = doc.currency;
  const m = (minor: number): Money => ({ currency: c, minor });
  const lineTotals: InvoiceLineTotals[] = picked.map(({ line, qtyE3 }) => {
    const gross = share(Number((BigInt(line.qtyE3) * BigInt(line.unitPriceE4) + 50_000n) / 100_000n), qtyE3, line.qtyE3);
    const net = share(line.net, qtyE3, line.qtyE3);
    const ids = share(line.invoiceDiscountShare, qtyE3, line.qtyE3);
    return { gross: m(gross), lineDiscount: m(gross - net - ids), invoiceDiscountShare: m(ids), net: m(net), tax: m(share(line.tax, qtyE3, line.qtyE3)) };
  });
  const sum = (f: (l: InvoiceLineTotals) => Money) => lineTotals.reduce((a, l) => a + f(l).minor, 0);
  const net = sum((l) => l.net);
  const total = c === 'SYP' ? cashRound(m(net), cashRounding, 'out').minor : net;
  const totals: InvoiceTotals = {
    currency: c,
    lines: lineTotals,
    gross: m(sum((l) => l.gross)),
    lineDiscounts: m(sum((l) => l.lineDiscount)),
    invoiceDiscount: m(sum((l) => l.invoiceDiscountShare)),
    net: m(net),
    tax: m(sum((l) => l.tax)),
    roundingAdjustment: m(total - net),
    total: m(total),
  };

  const settlement = settle({
    total: totals.total,
    rate,
    tenders: input.refund.tenders.filter((t) => t.minor > 0),
    changeCurrency: input.refund.changeCurrency,
    cashRounding,
    flow: 'out',
    creditCurrency: toAccount ? 'USD' : null,
  });
  if (!settlement.settled) throw new AppError('errors.refund_incomplete');
  if (cashLimit !== null) {
    const handedOut = settlement.tenders.reduce((a, t) => a + valueIn(t.money, c, rate), 0) - (settlement.change ? valueIn(settlement.change.money, c, rate) : 0);
    if (handedOut > cashLimit) throw new AppError('errors.refund_exceeds_paid');
  }

  const boxes = tillBoxes(ctx);
  const cashBoxes = { USD: boxes.USD.id, SYP: boxes.SYP.id };
  const warehouseId = doc.warehouseId ?? warehouseOf(ctx);

  return ctx.repo.tx(() => {
    const stock = receiveForReturn(
      picked.map(({ line, qtyE3 }) => ({ itemId: line.itemId as string, baseQtyE3: Number((BigInt(qtyE3) * BigInt(line.factorE3)) / 1000n), costUsd: share(line.costUsd, qtyE3, line.qtyE3) })),
      warehouseId,
      (id) => getCostState(ctx, id),
    );
    // Goods returned into negative stock true up their cost (see costing.receive): inventory
    // rises by cost - adjustment, so COGS is reversed by the same amount.
    const returnedCost = stock.lineCosts.reduce((a, l) => a + l.minor, 0) - stock.cogsAdjustment;
    const journal = postSale({ kind: 'return', totals, settlement, partyId: doc.partyId, cashBoxes, lineCosts: [{ currency: 'USD', minor: returnedCost }] });
    const posted = persistPosted(ctx, {
      type: 'sales_return',
      header: {
        partyId: doc.partyId,
        warehouseId,
        cashBoxId: boxes[c].id,
        originalDocumentId: doc.id,
        currency: c,
        rateE4: rate,
        gross: totals.gross.minor,
        lineDiscounts: totals.lineDiscounts.minor,
        invoiceDiscount: totals.invoiceDiscount.minor,
        net: totals.net.minor,
        tax: totals.tax.minor,
        roundingAdjustment: totals.roundingAdjustment.minor,
        total: totals.total.minor,
        totalUsd: settlement.total.usd.minor,
        settlementRounding: settlement.rounding.minor,
        settlementRoundingUsd: settlement.roundingUsd.minor,
        debtCurrency: settlement.debt?.money.currency ?? null,
        debtAmount: settlement.debt ? -settlement.debt.money.minor : 0,
        debtUsd: settlement.debt ? -settlement.debt.usd.minor : 0,
        notes: input.reason ?? null,
      },
      lines: picked.map(({ line, qtyE3 }, i) => ({
        itemId: line.itemId,
        unitId: line.unitId,
        qtyE3,
        factorE3: line.factorE3,
        baseQtyE3: Number((BigInt(qtyE3) * BigInt(line.factorE3)) / 1000n),
        priceCurrency: line.priceCurrency,
        originalPriceE4: line.originalPriceE4,
        unitPriceE4: line.unitPriceE4,
        lineDiscount: lineTotals[i]!.lineDiscount.minor,
        invoiceDiscountShare: lineTotals[i]!.invoiceDiscountShare.minor,
        net: lineTotals[i]!.net.minor,
        taxBps: line.taxBps,
        tax: lineTotals[i]!.tax.minor,
        costUsd: stock.lineCosts[i]?.minor ?? 0,
        currency: c,
        amount: lineTotals[i]!.net.minor,
        originalLineId: line.id,
        batchNo: line.batchNo,
        expiryDate: line.expiryDate,
        serialNo: picked[i]!.serialNo,
      })),
      payments: [
        ...settlement.tenders.map((p) => ({ kind: 'tender' as const, cashBoxId: cashBoxes[p.money.currency], currency: p.money.currency, amount: -p.money.minor, rateE4: rate, usd: -p.usd.minor })),
        ...(settlement.change ? [{ kind: 'change' as const, cashBoxId: cashBoxes[settlement.change.money.currency], currency: settlement.change.money.currency, amount: -settlement.change.money.minor, rateE4: rate, usd: -settlement.change.usd.minor }] : []),
      ],
      movements: stock.movements,
      costStates: stock.costStates,
      journal,
    });
    ctx.audit('sale.return', { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { originalId: doc.id, number: doc.number, totalUsd: settlement.total.usd.minor } });
    return { ...posted, settlement, totals };
  });
}

/** Recent sales for the history screen. */
export function recentSales(ctx: AppContext, limit = 50) {
  return ctx.db
    .select()
    .from(documents)
    .where(inArray(documents.type, ['sales_invoice', 'sales_return']))
    .orderBy(desc(documents.docDate))
    .limit(limit)
    .all();
}

