/**
 * Exchange rates (spec §5). Append-only; typed by hand by a user with `rate.set`.
 * Changing the rate affects new documents only; posted documents keep their stamped rate.
 */
import { and, desc, eq, isNull, lte } from 'drizzle-orm';
import { exchangeRates } from '@azizpos/db/sqlite';
import { rateChangeBps } from '@azizpos/core';
import type { AppContext, Approval } from './context';
import { AppError } from './errors';

export interface CurrentRate {
  readonly id: string;
  readonly rateE4: number;
  readonly effectiveAt: number;
  readonly setBy: string;
  readonly ageMs: number;
}

export function currentRate(ctx: AppContext, at?: number): CurrentRate | null {
  const when = at ?? ctx.now();
  const row = ctx.db
    .select()
    .from(exchangeRates)
    .where(and(eq(exchangeRates.kind, 'single'), lte(exchangeRates.effectiveAt, when), isNull(exchangeRates.deletedAt)))
    .orderBy(desc(exchangeRates.effectiveAt), desc(exchangeRates.id))
    .get();
  // A rate set "in the future" by a wrong clock on another till must not hide the latest rate.
  const latest =
    row ??
    ctx.db.select().from(exchangeRates).where(eq(exchangeRates.kind, 'single')).orderBy(desc(exchangeRates.effectiveAt)).get();
  if (!latest) return null;
  return { id: latest.id, rateE4: latest.rateE4, effectiveAt: latest.effectiveAt, setBy: latest.setBy, ageMs: Math.max(0, ctx.now() - latest.effectiveAt) };
}

export function requireRate(ctx: AppContext): CurrentRate {
  const r = currentRate(ctx);
  if (!r) throw new AppError('errors.no_rate');
  return r;
}

export function rateHistory(ctx: AppContext, limit = 200) {
  return ctx.db.select().from(exchangeRates).orderBy(desc(exchangeRates.effectiveAt)).limit(limit).all();
}

export function previewRateChange(ctx: AppContext, newRateE4: number) {
  const cur = requireRate(ctx);
  return { oldRateE4: cur.rateE4, newRateE4, changeBps: rateChangeBps(cur.rateE4, newRateE4) };
}

/** Set a new rate. Audited with old, new and % change. */
export function setRate(ctx: AppContext, input: { rateE4: number; note?: string | null }, approval?: Approval | null) {
  ctx.require('rate.set', approval);
  if (!Number.isSafeInteger(input.rateE4) || input.rateE4 <= 0) throw new AppError('errors.invalid_rate');
  const s = ctx.requireSession();
  return ctx.repo.tx(() => {
    const old = currentRate(ctx);
    const row = ctx.repo.insert('exchange_rates', { kind: 'single', rateE4: input.rateE4, effectiveAt: ctx.now(), setBy: approval?.approvedBy ?? s.userId, note: input.note ?? null });
    ctx.audit('rate.set', {
      entity: 'exchange_rates',
      entityId: row.id,
      approval: approval ?? null,
      details: { oldRateE4: old?.rateE4 ?? null, newRateE4: input.rateE4, changeBps: old ? rateChangeBps(old.rateE4, input.rateE4) : null },
    });
    return row;
  });
}
