/**
 * Persist a posted document in ONE transaction (spec §2.2, §7): header, lines, payments,
 * stock movements, journal entry and lines, cost cache — and, through the repository,
 * an outbox row for each. Either everything is saved or nothing is.
 */
import { and, eq, isNull, sql } from 'drizzle-orm';
import { itemCostState, shifts, stockMovements } from '@azizpos/db/sqlite';
import { isBalanced, type CostState, type JournalLine, type MovementSpec } from '@azizpos/core';
import type { DocumentType } from '@azizpos/db/constants';
import type { NewRow } from '../repo/repo';
import type { AppContext } from './context';
import { resolveAccounts } from './accounts';
import { guardClock, postingTime } from './clock';
import { nextDocumentNumber } from './numbering';
import { getShopSetting } from './settings';
import { AppError } from './errors';

type HeaderInput = Omit<NewRow<'documents'>, 'deviceId' | 'type' | 'status' | 'number' | 'docDate' | 'postedAt' | 'userId'>;
type LineInput = Omit<NewRow<'document_lines'>, 'documentId' | 'lineNo'>;

export interface PostDocumentInput {
  readonly type: DocumentType;
  readonly header: HeaderInput;
  readonly lines?: readonly LineInput[];
  readonly payments?: readonly Omit<NewRow<'document_payments'>, 'documentId'>[];
  readonly movements?: readonly MovementSpec[];
  readonly journal: readonly JournalLine[];
  readonly costStates?: ReadonlyMap<string, CostState>;
  readonly memo?: string | null;
  /** Use this id for the document (e.g. the draft id) instead of a new one. */
  readonly id?: string;
}

export interface PostedDocument {
  readonly id: string;
  readonly number: string;
  readonly docDate: number;
  readonly lineIds: string[];
}

/** Current cost state of an item: quantity and value are the sums of its movements. */
export function getCostState(ctx: AppContext, itemId: string): CostState {
  const sums = ctx.db
    .select({ q: sql<number>`coalesce(sum(${stockMovements.qtyE3}), 0)`, v: sql<number>`coalesce(sum(${stockMovements.costUsd}), 0)` })
    .from(stockMovements)
    .where(eq(stockMovements.itemId, itemId))
    .get();
  const cached = ctx.db.select().from(itemCostState).where(eq(itemCostState.itemId, itemId)).get();
  const qtyE3 = sums?.q ?? 0;
  const valueMinor = sums?.v ?? 0;
  let last = cached?.lastUnitCostE4 ?? 0;
  if (qtyE3 > 0) last = Number((BigInt(valueMinor) * 100_000n + BigInt(qtyE3) / 2n) / BigInt(qtyE3));
  return { qtyE3, valueMinor, lastUnitCostE4: last };
}

/** Remember the last average cost (needed when stock is zero or negative). Local cache. */
export function saveCostState(ctx: AppContext, itemId: string, s: CostState): void {
  ctx.db
    .insert(itemCostState)
    .values({ itemId, qtyE3: s.qtyE3, valueUsd: s.valueMinor, lastUnitCostE4: s.lastUnitCostE4, updatedAt: ctx.now() })
    .onConflictDoUpdate({ target: itemCostState.itemId, set: { qtyE3: s.qtyE3, valueUsd: s.valueMinor, lastUnitCostE4: s.lastUnitCostE4, updatedAt: ctx.now() } })
    .run();
}

export function assertNotLocked(ctx: AppContext, docDate: number): void {
  const lockDate = getShopSetting(ctx, 'books.lockDate');
  if (lockDate !== null && docDate <= lockDate) throw new AppError('errors.period_locked', { lockDate });
}

export function persistPosted(ctx: AppContext, input: PostDocumentInput): PostedDocument {
  const session = ctx.requireSession();
  const identity = ctx.identity();
  guardClock(ctx);
  if (!isBalanced(input.journal)) throw new AppError('errors.unbalanced');

  return ctx.repo.tx(() => {
    const docDate = postingTime(ctx);
    assertNotLocked(ctx, docDate);
    const number = nextDocumentNumber(ctx, input.type, docDate);
    // Documents posted while this till has an open shift belong to that shift.
    const openShift = ctx.db
      .select({ id: shifts.id })
      .from(shifts)
      .where(and(eq(shifts.deviceId, identity.deviceId), eq(shifts.status, 'open'), isNull(shifts.deletedAt)))
      .get();
    const doc = ctx.repo.insert('documents', {
      ...input.header,
      shiftId: input.header.shiftId ?? openShift?.id ?? null,
      ...(input.id ? { id: input.id } : {}),
      deviceId: identity.deviceId,
      type: input.type,
      status: 'posted',
      number,
      docDate,
      postedAt: docDate,
      userId: session.userId,
    });

    const lineIds: string[] = [];
    (input.lines ?? []).forEach((l, i) => {
      const row = ctx.repo.insert('document_lines', { ...l, documentId: doc.id, lineNo: i + 1 });
      lineIds.push(row.id);
    });
    for (const p of input.payments ?? []) ctx.repo.insert('document_payments', { ...p, documentId: doc.id });

    for (const m of input.movements ?? []) {
      ctx.repo.insert('stock_movements', {
        documentId: doc.id,
        lineId: lineIds[m.lineIndex] ?? null,
        itemId: m.itemId,
        warehouseId: m.warehouseId,
        qtyE3: m.qtyE3,
        costUsd: m.costUsd,
        docDate,
      });
    }
    for (const [itemId, s] of input.costStates ?? []) saveCostState(ctx, itemId, s);

    // Every posted document writes a journal entry (spec §7), even when it has no lines.
    const entry = ctx.repo.insert('journal_entries', { documentId: doc.id, entryDate: docDate, rateE4: input.header.rateE4, memo: input.memo ?? null });
    resolveAccounts(ctx, input.journal).forEach((l, i) => {
      ctx.repo.insert('journal_lines', {
        entryId: entry.id,
        lineNo: i + 1,
        accountId: l.accountId,
        partyId: l.partyId ?? null,
        cashBoxId: l.cashBoxId ?? null,
        currency: l.currency,
        amount: l.amount,
        rateE4: l.rate,
        usd: l.usd,
        entryDate: docDate,
        memo: l.memo ?? null,
      });
    });

    return { id: doc.id, number, docDate, lineIds };
  });
}
