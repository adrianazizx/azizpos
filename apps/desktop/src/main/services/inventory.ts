/**
 * Purchasing and stock (spec §6): purchase invoices and returns, transfers, adjustments,
 * stocktakes, opening stock, warehouses. Weighted-average cost in USD; purchases in SYP are
 * costed at the purchase document's rate (E7). Supplier balances stay in the purchase
 * document's currency (DECISIONS D10 assumption).
 */
import { z } from 'zod';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { itemUnits, items, stockMovements, warehouses } from '@azizpos/db/sqlite';
import { computeInvoice, postAdjustment, postPurchase, postTransfer, settle, stocktakeVariance, type CashRoundingConfig } from '@azizpos/core';
import { discountSchema } from '../../shared/sales';
import type { AppContext, Approval } from './context';
import { AppError, assert } from './errors';
import { getCostState, persistPosted } from './posting';
import { requireRate } from './rates';
import { tillBoxes } from './shifts';
import { WAREHOUSE_MAIN_ID } from './setup';
import { getShopSetting } from './settings';
import { resolveTracking, trackingFields, type LineTracking } from './tracking';
import { clearCurrent, loadCurrent, saveCurrent } from './drafts';

const NO_CASH_ROUNDING: CashRoundingConfig = { USD: { stepMinor: 1, direction: 'nearest' }, SYP: { stepMinor: 1, direction: 'nearest' } };
const currency = z.enum(['USD', 'SYP']);

function unitsOf(ctx: AppContext, unitIds: string[]) {
  const rows = unitIds.length ? ctx.db.select().from(itemUnits).where(inArray(itemUnits.id, [...new Set(unitIds)])).all() : [];
  return (id: string, itemId: string) => {
    const u = rows.find((r) => r.id === id && r.itemId === itemId);
    if (!u) throw new AppError('errors.invalid_unit');
    return u;
  };
}

const baseQty = (qtyE3: number, factorE3: number) => Number((BigInt(qtyE3) * BigInt(factorE3)) / 1000n);

export function warehouseOrDefault(ctx: AppContext, id?: string | null): string {
  if (id) {
    const w = ctx.repo.getById('warehouses', id);
    assert(w && !w.deletedAt && w.active, 'errors.not_found');
    return id;
  }
  const dev = ctx.repo.getById('devices', ctx.identity().deviceId);
  return dev?.defaultWarehouseId ?? WAREHOUSE_MAIN_ID;
}

/* ---------------- Purchases ---------------- */

export const purchaseInput = z.object({
  kind: z.enum(['purchase', 'return']),
  partyId: z.string().nullable().optional(),
  currency,
  warehouseId: z.string().nullable().optional(),
  lines: z
    .array(
      z.object({
        itemId: z.string(),
        unitId: z.string(),
        qtyE3: z.number().int().positive(),
        unitCostE4: z.number().int().nonnegative(),
        discount: discountSchema.nullable().optional(),
        ...trackingFields,
      }),
    )
    .min(1)
    .max(1000),
  discount: discountSchema.nullable().optional(),
  payment: z.object({
    tenders: z.array(z.object({ currency, minor: z.number().int().nonnegative() })).max(10),
    changeCurrency: currency,
    credit: z.boolean().default(false),
  }),
  supplierInvoiceNo: z.string().max(60).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
  /** Exchange rate on the supplier's invoice; defaults to the shop's current rate. */
  rateE4: z.number().int().positive().nullable().optional(),
});

export function previewPurchase(ctx: AppContext, raw: unknown) {
  const input = purchaseInput.parse(raw);
  const rate = input.rateE4 ?? requireRate(ctx).rateE4;
  const totals = computeInvoice({
    currency: input.currency,
    lines: input.lines.map((l) => ({ qtyE3: l.qtyE3, unitPrice: { currency: input.currency, e4: l.unitCostE4 }, discount: l.discount ?? null })),
    discount: input.discount ?? null,
    cashRounding: NO_CASH_ROUNDING,
  });
  const settlement = settle({
    total: totals.total,
    rate,
    tenders: input.payment.tenders.filter((t) => t.minor > 0),
    changeCurrency: input.payment.changeCurrency,
    cashRounding: getShopSetting(ctx, 'currency.cashRounding'),
    flow: input.kind === 'purchase' ? 'out' : 'in',
    creditCurrency: input.payment.credit ? input.currency : null,
  });
  return { input, rate, totals, settlement };
}

export function postPurchaseDocument(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  ctx.require('purchase.post', approval);
  const { input, rate, totals, settlement } = previewPurchase(ctx, raw);
  if (input.payment.credit) assert(input.partyId, 'errors.credit_needs_supplier');
  if (!settlement.settled) throw new AppError('errors.not_paid');
  const unit = unitsOf(
    ctx,
    input.lines.map((l) => l.unitId),
  );
  const warehouseId = warehouseOrDefault(ctx, input.warehouseId);
  const boxes = tillBoxes(ctx);
  const cashBoxes = { USD: boxes.USD.id, SYP: boxes.SYP.id };
  const lines = input.lines.map((l) => {
    const u = unit(l.unitId, l.itemId);
    return { ...l, factorE3: u.factorE3, baseQtyE3: baseQty(l.qtyE3, u.factorE3) };
  });
  const tracking = resolveTracking(
    ctx,
    lines.map((l) => ({ ...l, direction: input.kind === 'purchase' ? 'in' : 'out' })),
    warehouseId,
  ).lines;

  return ctx.repo.tx(() => {
    const r = postPurchase({
      kind: input.kind,
      totals,
      lines: lines.map((l) => ({ itemId: l.itemId, baseQtyE3: l.baseQtyE3 })),
      warehouseId,
      rate,
      partyId: input.partyId ?? null,
      settlement,
      cashBoxes,
      costs: (id) => getCostState(ctx, id),
    });
    const posted = persistPosted(ctx, {
      type: input.kind === 'purchase' ? 'purchase_invoice' : 'purchase_return',
      header: {
        partyId: input.partyId ?? null,
        warehouseId,
        currency: input.currency,
        rateE4: rate,
        gross: totals.gross.minor,
        lineDiscounts: totals.lineDiscounts.minor,
        invoiceDiscount: totals.invoiceDiscount.minor,
        net: totals.net.minor,
        tax: totals.tax.minor,
        total: totals.total.minor,
        totalUsd: settlement.total.usd.minor,
        settlementRounding: settlement.rounding.minor,
        settlementRoundingUsd: settlement.roundingUsd.minor,
        debtCurrency: settlement.debt?.money.currency ?? null,
        debtAmount: settlement.debt?.money.minor ?? 0,
        debtUsd: settlement.debt?.usd.minor ?? 0,
        notes: input.notes ?? null,
        data: input.supplierInvoiceNo ? { supplierInvoiceNo: input.supplierInvoiceNo } : null,
      },
      lines: lines.map((l, i) => ({
        itemId: l.itemId,
        unitId: l.unitId,
        qtyE3: l.qtyE3,
        factorE3: l.factorE3,
        baseQtyE3: l.baseQtyE3,
        unitPriceE4: l.unitCostE4,
        priceCurrency: input.currency,
        originalPriceE4: l.unitCostE4,
        discountKind: l.discount?.kind ?? null,
        discountValue: l.discount ? (l.discount.kind === 'percent' ? l.discount.bps : l.discount.minor) : null,
        lineDiscount: totals.lines[i]!.lineDiscount.minor,
        invoiceDiscountShare: totals.lines[i]!.invoiceDiscountShare.minor,
        net: totals.lines[i]!.net.minor,
        costUsd: r.lineCosts[i] ?? 0,
        currency: input.currency,
        amount: totals.lines[i]!.net.minor,
        ...tracking[i],
      })),
      payments: [
        ...settlement.tenders.map((p) => ({ kind: 'tender' as const, cashBoxId: cashBoxes[p.money.currency], currency: p.money.currency, amount: input.kind === 'purchase' ? -p.money.minor : p.money.minor, rateE4: rate, usd: input.kind === 'purchase' ? -p.usd.minor : p.usd.minor })),
        ...(settlement.change
          ? [{ kind: 'change' as const, cashBoxId: cashBoxes[settlement.change.money.currency], currency: settlement.change.money.currency, amount: input.kind === 'purchase' ? settlement.change.money.minor : -settlement.change.money.minor, rateE4: rate, usd: input.kind === 'purchase' ? settlement.change.usd.minor : -settlement.change.usd.minor }]
          : []),
      ],
      movements: r.movements,
      costStates: r.costStates,
      journal: r.journal,
    });
    ctx.audit(input.kind === 'purchase' ? 'purchase.post' : 'purchase.return', { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { totalUsd: settlement.total.usd.minor } });
    clearCurrent(ctx, 'purchase');
    return posted;
  });
}

/**
 * The purchase being typed in, kept as the screen's own form state (text as typed) so it survives
 * moving to another screen or a restart. Posting removes it in the same transaction.
 */
export function saveCurrentPurchase(ctx: AppContext, form: Record<string, unknown> | null): void {
  ctx.require('purchase.post');
  if (form && JSON.stringify(form).length > 1_000_000) throw new AppError('errors.invalid_input', { detail: 'too large' });
  saveCurrent(ctx, 'purchase', form);
}

export function currentPurchase(ctx: AppContext): Record<string, unknown> | null {
  ctx.require('purchase.post');
  return loadCurrent(ctx, 'purchase')?.data ?? null;
}

/* ---------------- Adjustments, opening stock, stocktake ---------------- */

export const adjustmentInput = z.object({
  kind: z.enum(['adjustment', 'opening']),
  warehouseId: z.string().nullable().optional(),
  lines: z.array(z.object({ itemId: z.string(), deltaQtyE3: z.number().int(), costUsd: z.number().int().nonnegative().nullable().optional(), ...trackingFields })).min(1).max(5000),
  notes: z.string().max(1000).nullable().optional(),
});

const NO_TRACKING: LineTracking = { batchNo: null, expiryDate: null, serialNo: null };

/**
 * Post an adjustment, opening stock or stocktake. `tracking: 'skip'` (stocktake counts and the
 * import wizard) records no batch or serial: those quantities stay untracked (DECISIONS T40).
 */
export function postAdjustmentDocument(ctx: AppContext, raw: unknown, approval?: Approval | null, type: 'stock_adjustment' | 'opening_stock' | 'stocktake' = 'stock_adjustment', opts: { tracking?: 'enforce' | 'skip' } = {}) {
  ctx.require(type === 'stocktake' ? 'stocktake.post' : 'stock.adjust', approval);
  const input = adjustmentInput.parse(raw);
  const docType = input.kind === 'opening' ? 'opening_stock' : type;
  const warehouseId = warehouseOrDefault(ctx, input.warehouseId);
  const rate = requireRate(ctx).rateE4;
  const moving = input.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.deltaQtyE3 !== 0);
  const resolved =
    opts.tracking === 'skip'
      ? []
      : resolveTracking(
          ctx,
          moving.map(({ l }) => ({ ...l, baseQtyE3: Math.abs(l.deltaQtyE3), direction: l.deltaQtyE3 > 0 ? 'in' : 'out' })),
          warehouseId,
        ).lines;
  const tracking = input.lines.map((_, i) => resolved[moving.findIndex((x) => x.i === i)] ?? NO_TRACKING);
  return ctx.repo.tx(() => {
    const r = postAdjustment({ kind: input.kind, lines: input.lines, warehouseId, rate, costs: (id) => getCostState(ctx, id) });
    const totalUsd = r.movements.reduce((a, m) => a + m.costUsd, 0);
    const posted = persistPosted(ctx, {
      type: docType,
      header: { warehouseId, currency: 'USD', rateE4: rate, total: totalUsd, totalUsd, notes: input.notes ?? null },
      lines: input.lines.map((l, i) => ({ itemId: l.itemId, qtyE3: l.deltaQtyE3, baseQtyE3: l.deltaQtyE3, factorE3: 1000, costUsd: r.lineCosts[i] ?? 0, currency: 'USD' as const, amount: r.lineCosts[i] ?? 0, ...tracking[i] })),
      movements: r.movements,
      costStates: r.costStates,
      journal: r.journal,
    });
    ctx.audit(`stock.${docType}`, { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { lines: input.lines.length, valueUsd: totalUsd } });
    return posted;
  });
}

export function warehouseQty(ctx: AppContext, warehouseId: string, itemIds?: string[]): Map<string, number> {
  const rows = ctx.db
    .select({ itemId: stockMovements.itemId, q: sql<number>`sum(${stockMovements.qtyE3})` })
    .from(stockMovements)
    .where(and(eq(stockMovements.warehouseId, warehouseId), itemIds && itemIds.length ? inArray(stockMovements.itemId, itemIds) : undefined))
    .groupBy(stockMovements.itemId)
    .all();
  return new Map(rows.map((r) => [r.itemId, r.q]));
}

/** Count sheet: every active item with its system quantity in the warehouse. */
export function stocktakeSheet(ctx: AppContext, input: { warehouseId?: string | null; categoryId?: string | null }) {
  const warehouseId = warehouseOrDefault(ctx, input.warehouseId);
  const rows = ctx.db
    .select({ id: items.id, code: items.code, nameAr: items.nameAr, nameEn: items.nameEn })
    .from(items)
    .where(and(isNull(items.deletedAt), eq(items.active, true), input.categoryId ? eq(items.categoryId, input.categoryId) : undefined))
    .orderBy(asc(items.code))
    .all();
  const qty = warehouseQty(ctx, warehouseId);
  return { warehouseId, lines: rows.map((r) => ({ ...r, systemQtyE3: qty.get(r.id) ?? 0 })) };
}

export const stocktakeInput = z.object({
  warehouseId: z.string().nullable().optional(),
  /** `systemQtyE3`: the stock when the item was counted (T85); without it, the stock now. */
  counts: z.array(z.object({ itemId: z.string(), countedQtyE3: z.number().int().nonnegative(), systemQtyE3: z.number().int().optional() })).min(1).max(100_000),
  notes: z.string().max(1000).nullable().optional(),
});

/** Variance preview: counted vs system, valued at average cost. */
export function previewStocktake(ctx: AppContext, raw: unknown) {
  const input = stocktakeInput.parse(raw);
  const warehouseId = warehouseOrDefault(ctx, input.warehouseId);
  const qty = warehouseQty(
    ctx,
    warehouseId,
    input.counts.map((c) => c.itemId),
  );
  const systemOf = (c: (typeof input.counts)[number]) => c.systemQtyE3 ?? qty.get(c.itemId) ?? 0;
  const variance = stocktakeVariance(input.counts.map((c) => ({ itemId: c.itemId, systemQtyE3: systemOf(c), countedQtyE3: c.countedQtyE3 })));
  return {
    warehouseId,
    lines: variance.map((v, i) => {
      const s = getCostState(ctx, v.itemId);
      const valueUsd = Number((BigInt(v.deltaQtyE3) * BigInt(s.lastUnitCostE4)) / 100_000n);
      return { itemId: v.itemId, systemQtyE3: systemOf(input.counts[i]!), countedQtyE3: input.counts[i]!.countedQtyE3, deltaQtyE3: v.deltaQtyE3, valueUsd };
    }),
  };
}

export function postStocktake(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  const input = stocktakeInput.parse(raw);
  const preview = previewStocktake(ctx, input);
  const lines = preview.lines.filter((l) => l.deltaQtyE3 !== 0).map((l) => ({ itemId: l.itemId, deltaQtyE3: l.deltaQtyE3 }));
  if (lines.length === 0) return null;
  return postAdjustmentDocument(ctx, { kind: 'adjustment', warehouseId: preview.warehouseId, lines, notes: input.notes ?? 'stocktake' }, approval, 'stocktake', { tracking: 'skip' });
}

/* ---------------- Transfers ---------------- */

export const transferInput = z.object({
  fromWarehouseId: z.string(),
  toWarehouseId: z.string(),
  lines: z.array(z.object({ itemId: z.string(), unitId: z.string(), qtyE3: z.number().int().positive(), batchNo: trackingFields.batchNo, serials: trackingFields.serials })).min(1).max(5000),
  notes: z.string().max(1000).nullable().optional(),
});

export function postTransferDocument(ctx: AppContext, raw: unknown) {
  ctx.require('stock.adjust');
  const input = transferInput.parse(raw);
  assert(input.fromWarehouseId !== input.toWarehouseId, 'errors.same_warehouse');
  warehouseOrDefault(ctx, input.fromWarehouseId);
  warehouseOrDefault(ctx, input.toWarehouseId);
  const unit = unitsOf(
    ctx,
    input.lines.map((l) => l.unitId),
  );
  const rate = requireRate(ctx).rateE4;
  const lines = input.lines.map((l) => {
    const u = unit(l.unitId, l.itemId);
    return { ...l, factorE3: u.factorE3, baseQtyE3: baseQty(l.qtyE3, u.factorE3) };
  });
  // A transfer's line carries the batch/serials, so both of its movements move them.
  const tracking = resolveTracking(
    ctx,
    lines.map((l) => ({ ...l, direction: 'out' as const })),
    input.fromWarehouseId,
  ).lines;
  return ctx.repo.tx(() => {
    const r = postTransfer({ lines, fromWarehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, costs: (id) => getCostState(ctx, id) });
    const totalUsd = r.lineCosts.reduce((a, b) => a + b, 0);
    return persistPosted(ctx, {
      type: 'stock_transfer',
      header: { warehouseId: input.fromWarehouseId, toWarehouseId: input.toWarehouseId, currency: 'USD', rateE4: rate, total: totalUsd, totalUsd, notes: input.notes ?? null },
      lines: lines.map((l, i) => ({ itemId: l.itemId, unitId: l.unitId, qtyE3: l.qtyE3, factorE3: l.factorE3, baseQtyE3: l.baseQtyE3, costUsd: r.lineCosts[i] ?? 0, ...tracking[i] })),
      movements: r.movements,
      journal: r.journal,
    });
  });
}

/* ---------------- Warehouses ---------------- */

export function listWarehouses(ctx: AppContext) {
  return ctx.db.select().from(warehouses).where(isNull(warehouses.deletedAt)).orderBy(asc(warehouses.code)).all();
}

export function saveWarehouse(ctx: AppContext, raw: unknown): string {
  ctx.require('stock.adjust');
  const input = z.object({ id: z.string().nullable().optional(), code: z.string().trim().min(1).max(20), nameAr: z.string().trim().min(1).max(100), nameEn: z.string().trim().min(1).max(100), active: z.boolean().default(true) }).parse(raw);
  const values = { code: input.code, nameAr: input.nameAr, nameEn: input.nameEn, active: input.active, isDefault: false };
  if (input.id) {
    ctx.repo.update('warehouses', input.id, { code: input.code, nameAr: input.nameAr, nameEn: input.nameEn, active: input.active });
    return input.id;
  }
  return ctx.repo.insert('warehouses', values).id;
}
