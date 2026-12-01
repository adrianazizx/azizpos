/**
 * Account resolution and balances. Posting rules refer to accounts by role; this maps a
 * role (and cash box, or an explicit account) to a chart-of-accounts row.
 */
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { accounts, cashBoxes, journalLines } from '@azizpos/db/sqlite';
import type { AccountRole, JournalLine } from '@azizpos/core';
import type { AppContext } from './context';
import { AppError } from './errors';

export function accountForRole(ctx: AppContext, role: AccountRole): string {
  const row = ctx.db
    .select({ id: accounts.id })
    .from(accounts)
    .where(and(eq(accounts.role, role), eq(accounts.isGroup, false), isNull(accounts.deletedAt)))
    .orderBy(asc(accounts.code))
    .get();
  if (!row) throw new AppError('errors.account_missing', { role });
  return row.id;
}

export function cashBoxAccount(ctx: AppContext, cashBoxId: string): string {
  const box = ctx.db.select({ accountId: cashBoxes.accountId }).from(cashBoxes).where(eq(cashBoxes.id, cashBoxId)).get();
  if (!box) throw new AppError('errors.cash_box_missing');
  return box.accountId;
}

/** Resolve the account of every journal line. */
export function resolveAccounts(ctx: AppContext, lines: readonly JournalLine[]): (JournalLine & { accountId: string })[] {
  const cache = new Map<string, string>();
  return lines.map((l) => {
    if (l.accountId) return { ...l, accountId: l.accountId };
    if (l.role === 'cash') {
      if (!l.cashBoxId) throw new AppError('errors.cash_box_missing');
      return { ...l, accountId: cashBoxAccount(ctx, l.cashBoxId) };
    }
    let id = cache.get(l.role);
    if (!id) {
      id = accountForRole(ctx, l.role);
      cache.set(l.role, id);
    }
    return { ...l, accountId: id };
  });
}

export function listAccounts(ctx: AppContext) {
  return ctx.db.select().from(accounts).where(isNull(accounts.deletedAt)).orderBy(asc(accounts.code)).all();
}

/** Party balance per currency on its ledgers: amount and USD carrying value (debit positive). */
export function partyBalances(ctx: AppContext, partyId: string) {
  return ctx.db
    .select({
      accountId: journalLines.accountId,
      currency: journalLines.currency,
      amount: sql<number>`sum(${journalLines.amount})`,
      usd: sql<number>`sum(${journalLines.usd})`,
    })
    .from(journalLines)
    .where(eq(journalLines.partyId, partyId))
    .groupBy(journalLines.accountId, journalLines.currency)
    .all();
}

/** Cash box balance in its own currency and USD carrying value. */
export function cashBoxBalance(ctx: AppContext, cashBoxId: string): { amount: number; usd: number } {
  const r = ctx.db
    .select({ amount: sql<number>`coalesce(sum(${journalLines.amount}), 0)`, usd: sql<number>`coalesce(sum(${journalLines.usd}), 0)` })
    .from(journalLines)
    .where(eq(journalLines.cashBoxId, cashBoxId))
    .get();
  return { amount: r?.amount ?? 0, usd: r?.usd ?? 0 };
}
