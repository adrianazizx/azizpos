/**
 * Shifts (spec §8): open with counted cash per currency, X report at any time, close with
 * counted cash and variance, Z report. A counted amount that differs from the till's ledger
 * balance is posted as a "shift variance" document (cash over/short), so the books always
 * match the drawer.
 */
import { z } from 'zod';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { cashBoxes, shifts } from '@azizpos/db/sqlite';
import { buildEntry, type LineSpec } from '@azizpos/core';
import type { AppContext, Approval } from './context';
import { AppError, assert } from './errors';
import { cashBoxBalance } from './accounts';
import { persistPosted } from './posting';
import { requireRate } from './rates';
import { getShopSetting } from './settings';

export function tillBoxes(ctx: AppContext): { USD: typeof cashBoxes.$inferSelect; SYP: typeof cashBoxes.$inferSelect } {
  const { deviceId } = ctx.identity();
  const rows = ctx.db
    .select()
    .from(cashBoxes)
    .where(and(eq(cashBoxes.deviceId, deviceId), eq(cashBoxes.kind, 'till'), eq(cashBoxes.active, true), isNull(cashBoxes.deletedAt)))
    .all();
  const USD = rows.find((r) => r.currency === 'USD');
  const SYP = rows.find((r) => r.currency === 'SYP');
  if (!USD || !SYP) throw new AppError('errors.cash_box_missing');
  return { USD, SYP };
}

export function currentShift(ctx: AppContext) {
  const { deviceId } = ctx.identity();
  return (
    ctx.db
      .select()
      .from(shifts)
      .where(and(eq(shifts.deviceId, deviceId), eq(shifts.status, 'open'), isNull(shifts.deletedAt)))
      .orderBy(desc(shifts.openedAt))
      .get() ?? null
  );
}

export function requireOpenShift(ctx: AppContext) {
  const s = currentShift(ctx);
  if (!s) throw new AppError('errors.no_open_shift');
  return s;
}

const countsInput = z.object({ USD: z.number().int().nonnegative(), SYP: z.number().int().nonnegative() });

/** Post the difference between counted and expected cash as a variance document. */
function postVariance(ctx: AppContext, shiftId: string, variances: { boxId: string; currency: 'USD' | 'SYP'; variance: number }[], memo: string): void {
  const nonZero = variances.filter((v) => v.variance !== 0);
  if (nonZero.length === 0) return;
  const rate = requireRate(ctx).rateE4;
  const specs: LineSpec[] = [];
  for (const v of nonZero) {
    const amount = { currency: v.currency, minor: Math.abs(v.variance) };
    specs.push({ role: 'cash', cashBoxId: v.boxId, amount, side: v.variance > 0 ? 'dr' : 'cr', memo });
    specs.push({ role: 'cash_over_short', amount, side: v.variance > 0 ? 'cr' : 'dr', memo });
  }
  persistPosted(ctx, { type: 'shift_variance', header: { currency: 'USD', rateE4: rate, shiftId, notes: memo }, journal: buildEntry(specs, rate), memo });
}

export function openShift(ctx: AppContext, raw: { counts: unknown; confirmedRateE4?: number | null }) {
  ctx.require('shift.manage');
  const session = ctx.requireSession();
  const counts = countsInput.parse(raw.counts);
  assert(!currentShift(ctx), 'errors.shift_already_open');
  const rate = requireRate(ctx);
  if (getShopSetting(ctx, 'currency.confirmRateOnShiftOpen')) {
    assert(raw.confirmedRateE4 === rate.rateE4, 'errors.confirm_rate');
  }
  const boxes = tillBoxes(ctx);
  return ctx.repo.tx(() => {
    const shift = ctx.repo.insert('shifts', { deviceId: ctx.identity().deviceId, userId: session.userId, openedAt: ctx.now(), closedAt: null, closedBy: null, status: 'open', rateConfirmedE4: raw.confirmedRateE4 ?? null });
    const variances = (['USD', 'SYP'] as const).map((c) => {
      const expected = cashBoxBalance(ctx, boxes[c].id).amount;
      const variance = counts[c] - expected;
      ctx.repo.insert('cash_counts', { shiftId: shift.id, kind: 'open', cashBoxId: boxes[c].id, currency: c, counted: counts[c], expected, variance });
      return { boxId: boxes[c].id, currency: c, variance };
    });
    postVariance(ctx, shift.id, variances, 'shift open count');
    ctx.audit('shift.open', { entity: 'shifts', entityId: shift.id, details: { counts, variances } });
    return shift;
  });
}

export interface ShiftReport {
  shift: typeof shifts.$inferSelect;
  /** Per currency: counted at open, cash in/out during the shift, expected now. */
  cash: Record<'USD' | 'SYP', { opening: number; movement: number; expected: number; counted: number | null; variance: number | null }>;
  documents: { type: string; count: number; totalUsd: number }[];
  tenders: { currency: 'USD' | 'SYP'; kind: 'tender' | 'change'; amount: number }[];
  salesUsd: number;
  returnsUsd: number;
  creditSalesUsd: number;
  discountsUsd: number;
  rate: number;
}

/**
 * Compare a count with what the drawer should hold, before closing (DECISIONS T83). The till shows the
 * expected amount only in the answer, and every check is audited, so counting again after seeing the
 * difference leaves a trace.
 */
export function checkCounts(ctx: AppContext, raw: unknown): Record<'USD' | 'SYP', { expected: number; counted: number; variance: number }> {
  ctx.require('shift.manage');
  const counts = countsInput.parse(raw);
  const shift = requireOpenShift(ctx);
  const boxes = tillBoxes(ctx);
  const of = (c: 'USD' | 'SYP') => {
    const expected = cashBoxBalance(ctx, boxes[c].id).amount;
    return { expected, counted: counts[c], variance: counts[c] - expected };
  };
  const out = { USD: of('USD'), SYP: of('SYP') };
  ctx.audit('shift.count_check', { entity: 'shifts', entityId: shift.id, details: { counts, variances: { USD: out.USD.variance, SYP: out.SYP.variance } } });
  return out;
}

/** What the drawer of an open shift should hold is hidden from users who only sell (DECISIONS T83). */
export const seesExpectedCash = (ctx: AppContext) => ctx.can('reports.view') || ctx.can('voucher.post');

/** A shift report as the current user may see it: a cashier counts an open drawer without knowing the answer. */
export type VisibleShiftReport = Omit<ShiftReport, 'cash'> & { cash: Record<'USD' | 'SYP', { opening: number; movement: number | null; expected: number | null; counted: number | null; variance: number | null }>; blind: boolean };

export function visibleShiftReport(ctx: AppContext, shiftId?: string): VisibleShiftReport {
  const r = shiftReport(ctx, shiftId);
  if (r.shift.status !== 'open' || seesExpectedCash(ctx)) return { ...r, blind: false };
  const hide = (c: 'USD' | 'SYP') => ({ ...r.cash[c], movement: null, expected: null });
  return { ...r, cash: { USD: hide('USD'), SYP: hide('SYP') }, tenders: [], blind: true };
}

/** X report (open shift) or Z report (closed shift). */
export function shiftReport(ctx: AppContext, shiftId?: string): ShiftReport {
  const shift = shiftId ? ctx.repo.getById('shifts', shiftId) : currentShift(ctx);
  if (!shift) throw new AppError('errors.no_open_shift');
  const counts = ctx.sqlite.prepare('SELECT kind, currency, counted, expected, variance FROM cash_counts WHERE shift_id = ?').all(shift.id) as { kind: string; currency: 'USD' | 'SYP'; counted: number; expected: number; variance: number }[];
  const movement = ctx.sqlite
    .prepare(
      `SELECT jl.currency AS currency, COALESCE(SUM(jl.amount), 0) AS amount
         FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN documents d ON d.id = je.document_id
         JOIN cash_boxes cb ON cb.id = jl.cash_box_id
        WHERE d.shift_id = ? AND cb.kind = 'till' AND cb.device_id = ? AND d.type <> 'shift_variance'
        GROUP BY jl.currency`,
    )
    .all(shift.id, shift.deviceId) as { currency: 'USD' | 'SYP'; amount: number }[];
  const cash = {} as ShiftReport['cash'];
  for (const c of ['USD', 'SYP'] as const) {
    const open = counts.find((x) => x.kind === 'open' && x.currency === c);
    const close = counts.find((x) => x.kind === 'close' && x.currency === c);
    const opening = open?.counted ?? 0;
    const mv = movement.find((m) => m.currency === c)?.amount ?? 0;
    cash[c] = { opening, movement: mv, expected: opening + mv, counted: close?.counted ?? null, variance: close ? close.counted - (opening + mv) : null };
  }
  const documents = ctx.sqlite
    .prepare("SELECT type, COUNT(*) AS count, COALESCE(SUM(total_usd), 0) AS totalUsd FROM documents WHERE shift_id = ? AND type <> 'shift_variance' GROUP BY type")
    .all(shift.id) as { type: string; count: number; totalUsd: number }[];
  const tenders = ctx.sqlite
    .prepare('SELECT p.currency AS currency, p.kind AS kind, SUM(p.amount) AS amount FROM document_payments p JOIN documents d ON d.id = p.document_id WHERE d.shift_id = ? GROUP BY p.currency, p.kind')
    .all(shift.id) as ShiftReport['tenders'];
  const sums = ctx.sqlite
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN type = 'sales_invoice' THEN total_usd END), 0) AS salesUsd,
              COALESCE(SUM(CASE WHEN type = 'sales_return' THEN total_usd END), 0) AS returnsUsd,
              COALESCE(SUM(CASE WHEN type = 'sales_invoice' THEN debt_usd END), 0) AS creditSalesUsd
         FROM documents WHERE shift_id = ?`,
    )
    .get(shift.id) as { salesUsd: number; returnsUsd: number; creditSalesUsd: number };
  const discounts = ctx.sqlite
    .prepare(
      `SELECT COALESCE(SUM(jl.usd), 0) AS usd FROM journal_lines jl JOIN journal_entries je ON je.id = jl.entry_id JOIN documents d ON d.id = je.document_id
        JOIN accounts a ON a.id = jl.account_id WHERE d.shift_id = ? AND a.role = 'discount_given'`,
    )
    .get(shift.id) as { usd: number };
  return { shift, cash, documents, tenders, ...sums, discountsUsd: discounts.usd, rate: requireRate(ctx).rateE4 };
}

export function closeShift(ctx: AppContext, raw: { counts: unknown }, approval?: Approval | null) {
  ctx.require('shift.manage', approval);
  const counts = countsInput.parse(raw.counts);
  const shift = requireOpenShift(ctx);
  const boxes = tillBoxes(ctx);
  return ctx.repo.tx(() => {
    const variances = (['USD', 'SYP'] as const).map((c) => {
      const expected = cashBoxBalance(ctx, boxes[c].id).amount;
      const variance = counts[c] - expected;
      ctx.repo.insert('cash_counts', { shiftId: shift.id, kind: 'close', cashBoxId: boxes[c].id, currency: c, counted: counts[c], expected, variance });
      return { boxId: boxes[c].id, currency: c, variance, expected };
    });
    postVariance(ctx, shift.id, variances, 'shift close count');
    ctx.repo.update('shifts', shift.id, { status: 'closed', closedAt: ctx.now(), closedBy: ctx.requireSession().userId });
    ctx.audit('shift.close', { entity: 'shifts', entityId: shift.id, approval: approval ?? null, details: { counts, variances } });
    return shiftReport(ctx, shift.id);
  });
}

export function listShifts(ctx: AppContext, limit = 50) {
  return ctx.db.select().from(shifts).where(isNull(shifts.deletedAt)).orderBy(desc(shifts.openedAt)).limit(limit).all();
}
