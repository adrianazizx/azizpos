/**
 * Repricing tool (spec §5): after a rate change, update SYP prices in bulk — by a percentage,
 * or to restore a target USD margin over cost — with a before/after preview. Only prices whose
 * currency is SYP are touched (USD prices follow the rate automatically).
 */
import { z } from 'zod';
import { and, eq, isNull } from 'drizzle-orm';
import { itemCostState, itemUnits, items, prices } from '@azizpos/db/sqlite';
import { BPS, convertUnit, divRound, num, big, roundToMultiple } from '@azizpos/core';
import type { AppContext, Approval } from './context';
import { requireRate } from './rates';
import { getShopSetting } from './settings';

export const repriceInput = z.object({
  priceLevelId: z.string(),
  mode: z.enum(['percent', 'margin']),
  /** percent: change in basis points (+1000 = +10%). margin: target margin over cost in bps. */
  bps: z.number().int().min(-9_000).max(100_000),
  categoryId: z.string().nullable().optional(),
});

export interface RepriceRow {
  priceId: string;
  itemId: string;
  code: string;
  nameAr: string;
  oldE4: number;
  newE4: number;
  costUsdE4: number;
}

export function previewReprice(ctx: AppContext, raw: unknown): RepriceRow[] {
  const input = repriceInput.parse(raw);
  const rate = requireRate(ctx).rateE4;
  const step = big(getShopSetting(ctx, 'currency.priceRounding').stepMinor) * 100n; // minor -> e4
  const rows = ctx.db
    .select({ priceId: prices.id, itemId: items.id, code: items.code, nameAr: items.nameAr, priceE4: prices.priceE4, factorE3: itemUnits.factorE3, lastCost: itemCostState.lastUnitCostE4 })
    .from(prices)
    .innerJoin(items, eq(items.id, prices.itemId))
    .innerJoin(itemUnits, eq(itemUnits.id, prices.unitId))
    .leftJoin(itemCostState, eq(itemCostState.itemId, items.id))
    .where(and(eq(prices.priceLevelId, input.priceLevelId), eq(prices.currency, 'SYP'), isNull(prices.deletedAt), isNull(items.deletedAt), input.categoryId ? eq(items.categoryId, input.categoryId) : undefined))
    .all();
  return rows
    .map((r) => {
      const costUsdE4 = num(divRound(big(r.lastCost ?? 0) * big(r.factorE3), 1000n));
      let target: bigint;
      if (input.mode === 'percent') target = divRound(big(r.priceE4) * (BPS + big(input.bps)), BPS);
      else {
        // Price that gives cost x (1 + margin) in USD, converted at today's rate.
        const usdE4 = divRound(big(costUsdE4) * (BPS + big(input.bps)), BPS);
        target = big(convertUnit({ currency: 'USD', e4: num(usdE4) }, 'SYP', rate, 'ceil').e4);
      }
      const newE4 = num(roundToMultiple(target, step, input.mode === 'margin' ? 'ceil' : 'half-up'));
      return { priceId: r.priceId, itemId: r.itemId, code: r.code, nameAr: r.nameAr, oldE4: r.priceE4, newE4, costUsdE4 };
    })
    .filter((r) => r.newE4 !== r.oldE4 && !(input.mode === 'margin' && r.costUsdE4 === 0));
}

export function applyReprice(ctx: AppContext, raw: unknown, approval?: Approval | null): number {
  ctx.require('price.edit', approval);
  const rows = previewReprice(ctx, raw);
  ctx.repo.tx(() => {
    for (const r of rows) ctx.repo.update('prices', r.priceId, { priceE4: r.newE4 });
    ctx.audit('price.reprice', { approval: approval ?? null, details: { input: raw as Record<string, unknown>, count: rows.length } });
  });
  return rows.length;
}

/** A manager marks a sync conflict as resolved (with a note). */
export function resolveConflict(ctx: AppContext, input: { id: string; resolution: string }): void {
  ctx.require('sync.manage');
  ctx.repo.tx(() => {
    ctx.repo.update('sync_conflicts', input.id, { resolvedAt: ctx.now(), resolvedBy: ctx.requireSession().userId, resolution: input.resolution.slice(0, 500) });
    ctx.audit('sync.conflict_resolved', { entity: 'sync_conflicts', entityId: input.id, details: { resolution: input.resolution } });
  });
}
