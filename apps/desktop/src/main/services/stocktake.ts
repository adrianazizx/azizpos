/**
 * Counting the stock (DECISIONS T85). The count lives in the local `drafts` table like the open sale (T53):
 * each number is saved as it is typed or scanned, so another screen, a logout or a power cut loses nothing
 * and the till can sell in between.
 *
 * Every count remembers what the system had AT THAT MOMENT. The difference posted is counted minus that, so
 * a piece sold after its shelf was counted is not taken for a missing one.
 */
import { z } from 'zod';
import type { Stocktake, StocktakeLine } from '../../shared/stocktake';
import { lookupBarcode } from './catalog';
import type { AppContext, Approval } from './context';
import { clearCurrent, loadCurrent, saveCurrent } from './drafts';
import { AppError, assert } from './errors';
import { postStocktake, stocktakeSheet, warehouseOrDefault, warehouseQty } from './inventory';
import { getCostState } from './posting';

const draftSchema = z.object({
  warehouseId: z.string(),
  categoryId: z.string().nullable(),
  startedAt: z.number(),
  counts: z.record(z.string(), z.object({ countedQtyE3: z.number().int().nonnegative(), systemQtyE3: z.number().int(), at: z.number() })),
});
type Draft = z.infer<typeof draftSchema>;

/** Counting changes nothing in the books: whoever works on stock may do it. Posting has its own permission. */
function requireCounter(ctx: AppContext): void {
  if (!ctx.can('stocktake.post')) ctx.require('stock.adjust');
}

function load(ctx: AppContext): { draft: Draft; updatedAt: number } | null {
  const d = loadCurrent(ctx, 'stocktake');
  const parsed = d ? draftSchema.safeParse(d.data) : null;
  return d && parsed?.success ? { draft: parsed.data, updatedAt: d.updatedAt } : null;
}

function mustLoad(ctx: AppContext): Draft {
  const d = load(ctx);
  if (!d) throw new AppError('errors.no_stocktake');
  return d.draft;
}

const valueOf = (ctx: AppContext, itemId: string, deltaQtyE3: number) =>
  ctx.can('cost.view') ? Number((BigInt(deltaQtyE3) * BigInt(getCostState(ctx, itemId).lastUnitCostE4)) / 100_000n) || 0 : null;

function lineOf(ctx: AppContext, item: { id: string; code: string; nameAr: string; nameEn: string | null }, count: Draft['counts'][string] | undefined, liveQtyE3: number): StocktakeLine {
  const base = { id: item.id, code: item.code, nameAr: item.nameAr, nameEn: item.nameEn };
  if (!count) return { ...base, systemQtyE3: liveQtyE3, countedQtyE3: null, deltaQtyE3: null, valueUsd: null };
  const delta = count.countedQtyE3 - count.systemQtyE3;
  return { ...base, systemQtyE3: count.systemQtyE3, countedQtyE3: count.countedQtyE3, deltaQtyE3: delta, valueUsd: valueOf(ctx, item.id, delta) };
}

/** The user's count in progress, or null. Items counted from outside the chosen category are listed too. */
export function currentStocktake(ctx: AppContext): Stocktake | null {
  requireCounter(ctx);
  const d = load(ctx);
  if (!d) return null;
  const { draft, updatedAt } = d;
  const sheet = stocktakeSheet(ctx, { warehouseId: draft.warehouseId, categoryId: draft.categoryId }).lines;
  const listed = new Set(sheet.map((l) => l.id));
  const qty = warehouseQty(ctx, draft.warehouseId);
  const extra = Object.keys(draft.counts).filter((id) => !listed.has(id)).map((id) => ctx.repo.getById('items', id)).filter((i): i is NonNullable<typeof i> => !!i && !i.deletedAt);
  return {
    warehouseId: draft.warehouseId,
    categoryId: draft.categoryId,
    startedAt: draft.startedAt,
    updatedAt,
    lines: [...sheet, ...extra].map((i) => lineOf(ctx, i, draft.counts[i.id], qty.get(i.id) ?? 0)),
  };
}

export const startInput = z.object({ warehouseId: z.string().nullable().optional(), categoryId: z.string().nullable().optional() });

/** Start counting a warehouse, or one category of it. A count already in progress is kept and returned. */
export function startStocktake(ctx: AppContext, raw: unknown): Stocktake {
  requireCounter(ctx);
  const input = startInput.parse(raw);
  if (!load(ctx)) {
    const draft: Draft = { warehouseId: warehouseOrDefault(ctx, input.warehouseId), categoryId: input.categoryId ?? null, startedAt: ctx.now(), counts: {} };
    saveCurrent(ctx, 'stocktake', draft);
  }
  return currentStocktake(ctx) as Stocktake;
}

export const countInput = z.object({
  itemId: z.string().min(1),
  /** The number counted; null removes the count. */
  countedQtyE3: z.number().int().min(0).max(1_000_000_000_000).nullable(),
});

/** Save one count (or clear it) and return the line as it now stands. */
export function countItem(ctx: AppContext, raw: unknown): StocktakeLine {
  requireCounter(ctx);
  const input = countInput.parse(raw);
  const draft = mustLoad(ctx);
  const item = ctx.repo.getById('items', input.itemId);
  assert(item && !item.deletedAt, 'errors.not_found');
  const live = warehouseQty(ctx, draft.warehouseId, [input.itemId]).get(input.itemId) ?? 0;
  const counts = { ...draft.counts };
  if (input.countedQtyE3 === null) delete counts[input.itemId];
  else counts[input.itemId] = { countedQtyE3: input.countedQtyE3, systemQtyE3: live, at: ctx.now() };
  saveCurrent(ctx, 'stocktake', { ...draft, counts });
  return lineOf(ctx, item, counts[input.itemId], live);
}

/**
 * A scan during the count: finds the item, and with `add` counts one more of the scanned unit (a carton's
 * barcode adds the pieces in it). Null when nothing has this code.
 */
export function scanCount(ctx: AppContext, raw: { code: string; add: boolean }): StocktakeLine | null {
  requireCounter(ctx);
  const draft = mustLoad(ctx);
  const hit = lookupBarcode(ctx, raw.code)[0];
  if (!hit) return null;
  if (raw.add) return countItem(ctx, { itemId: hit.itemId, countedQtyE3: (draft.counts[hit.itemId]?.countedQtyE3 ?? 0) + hit.factorE3 });
  const item = ctx.repo.getById('items', hit.itemId);
  assert(item, 'errors.not_found');
  return lineOf(ctx, item, draft.counts[hit.itemId], warehouseQty(ctx, draft.warehouseId, [hit.itemId]).get(hit.itemId) ?? 0);
}

/** Post the differences and end the count, in one transaction. Null when every count matched. */
export function postCurrentStocktake(ctx: AppContext, notes: string | null, approval?: Approval | null) {
  ctx.require('stocktake.post', approval);
  const draft = mustLoad(ctx);
  const counts = Object.entries(draft.counts).map(([itemId, c]) => ({ itemId, countedQtyE3: c.countedQtyE3, systemQtyE3: c.systemQtyE3 }));
  assert(counts.length > 0, 'errors.nothing_counted');
  return ctx.repo.tx(() => {
    const posted = postStocktake(ctx, { warehouseId: draft.warehouseId, counts, notes }, approval);
    clearCurrent(ctx, 'stocktake');
    if (!posted) ctx.audit('stock.stocktake_matched', { details: { counted: counts.length, warehouseId: draft.warehouseId } });
    return posted;
  });
}

/** Throw the count away (the screen asks first). */
export function discardStocktake(ctx: AppContext): void {
  requireCounter(ctx);
  const draft = load(ctx)?.draft;
  if (!draft) return;
  ctx.repo.tx(() => {
    clearCurrent(ctx, 'stocktake');
    ctx.audit('stock.stocktake_discard', { details: { counted: Object.keys(draft.counts).length } });
  });
}
