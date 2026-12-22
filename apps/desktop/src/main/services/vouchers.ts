/**
 * Vouchers and books (spec §5, §7): receipts and payments against party balances (with
 * realised exchange differences for non-USD balances), expenses, cash transfers between
 * boxes, currency exchange, manual journals, opening balances, revaluation of non-USD
 * balances, year-end closing and the lock date.
 */
import { z } from 'zod';
import { and, asc, eq, isNull, sql } from 'drizzle-orm';
import { accounts, cashBoxes, documentLines, documentPayments, documents, journalEntries, journalLines } from '@azizpos/db/sqlite';
import {
  postCashTransfer,
  postCurrencyExchange,
  postExpense,
  postManualJournal,
  postOpeningBalances,
  postPartySettlement,
  postRevaluation,
  postReversal,
  postYearEndClosing,
  type AccountRole,
  type JournalLine,
  type RevaluationTarget,
  usdEquivalent,
} from '@azizpos/core';
import type { AppContext, Approval } from './context';
import { AppError, assert } from './errors';
import { cashBoxBalance } from './accounts';
import { balancesFor } from './parties';
import { documentRows, withPaid } from './documents';
import { isReversible, REVERSIBLE_TYPES, type RecentVoucher } from '../../shared/documents';
import { persistPosted } from './posting';
import { requireRate } from './rates';
import { setShopSetting } from './settings';
import { tillBoxes } from './shifts';

const currency = z.enum(['USD', 'SYP']);
const money = z.object({ currency, minor: z.number().int().nonnegative() });

function boxesFor(ctx: AppContext, ids?: { USD?: string | null; SYP?: string | null } | null) {
  const till = tillBoxes(ctx);
  return { USD: ids?.USD ?? till.USD.id, SYP: ids?.SYP ?? till.SYP.id };
}

function rateFor(ctx: AppContext, override?: number | null): number {
  return override ?? requireRate(ctx).rateE4;
}

/* ---------------- Receipts and payments ---------------- */

export const settlementVoucherInput = z.object({
  kind: z.enum(['receipt', 'payment']),
  partyId: z.string(),
  ledger: z.enum(['receivable', 'payable']),
  balanceCurrency: currency,
  tenders: z.array(money).min(1).max(10),
  cashBoxes: z.object({ USD: z.string().nullable().optional(), SYP: z.string().nullable().optional() }).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export function postSettlementVoucher(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  ctx.require('voucher.post', approval);
  const input = settlementVoucherInput.parse(raw);
  const rate = rateFor(ctx);
  const party = ctx.repo.getById('parties', input.partyId);
  assert(party, 'errors.not_found');
  const balance = (balancesFor(ctx, [input.partyId]).get(input.partyId) ?? []).find((b) => b.ledger === input.ledger && b.currency === input.balanceCurrency);
  const carried =
    input.balanceCurrency === 'USD' || !balance
      ? null
      : {
          balance: { currency: input.balanceCurrency, minor: Math.abs(balance.amount) },
          carryingUsd: { currency: 'USD' as const, minor: Math.abs(balance.usd) },
        };
  if (input.balanceCurrency !== 'USD' && (!carried || carried.balance.minor === 0)) throw new AppError('errors.no_balance_to_settle');
  const boxes = boxesFor(ctx, input.cashBoxes);
  return ctx.repo.tx(() => {
    const r = postPartySettlement({ kind: input.kind, partyId: input.partyId, role: input.ledger, balanceCurrency: input.balanceCurrency, carried, tenders: input.tenders, cashBoxes: boxes, rate });
    const posted = persistPosted(ctx, {
      type: input.kind === 'receipt' ? 'receipt_voucher' : 'payment_voucher',
      header: {
        partyId: input.partyId,
        currency: input.balanceCurrency,
        rateE4: rate,
        total: r.settled.minor,
        totalUsd: r.journal.filter((l) => l.role === 'cash').reduce((a, l) => a + Math.abs(l.usd), 0),
        notes: input.notes ?? null,
        data: { ledger: input.ledger, exchangeGainUsd: r.exchangeGainUsd.minor },
      },
      payments: input.tenders.map((t) => {
        const usd = usdEquivalent(t, rate).minor;
        return { kind: 'tender' as const, cashBoxId: boxes[t.currency], currency: t.currency, amount: input.kind === 'receipt' ? t.minor : -t.minor, rateE4: rate, usd: input.kind === 'receipt' ? usd : -usd };
      }),
      journal: r.journal,
    });
    ctx.audit(`voucher.${input.kind}`, { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { partyId: input.partyId, settled: r.settled, exchangeGainUsd: r.exchangeGainUsd.minor } });
    return { ...posted, settled: r.settled, exchangeGainUsd: r.exchangeGainUsd };
  });
}

/* ---------------- Expenses ---------------- */

export const expenseInput = z.object({
  lines: z.array(z.object({ accountId: z.string(), amount: money, memo: z.string().max(200).nullable().optional() })).min(1).max(50),
  tenders: z.array(money).min(1).max(10),
  cashBoxes: z.object({ USD: z.string().nullable().optional(), SYP: z.string().nullable().optional() }).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export function postExpenseVoucher(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  ctx.require('voucher.post', approval);
  const input = expenseInput.parse(raw);
  for (const l of input.lines) {
    const a = ctx.repo.getById('accounts', l.accountId);
    assert(a && a.type === 'expense' && !a.isGroup, 'errors.not_an_expense_account');
  }
  const rate = rateFor(ctx);
  const boxes = boxesFor(ctx, input.cashBoxes);
  return ctx.repo.tx(() => {
    const journal = postExpense({ lines: input.lines, tenders: input.tenders, cashBoxes: boxes, rate });
    const posted = persistPosted(ctx, {
      type: 'expense_voucher',
      header: { currency: input.tenders[0]!.currency, rateE4: rate, total: input.tenders.reduce((a, t) => a + t.minor, 0), totalUsd: journal.filter((l) => l.role === 'expense').reduce((a, l) => a + l.usd, 0), notes: input.notes ?? null },
      lines: input.lines.map((l) => ({ accountId: l.accountId, currency: l.amount.currency, amount: l.amount.minor, notes: l.memo ?? null })),
      payments: input.tenders.map((t) => ({ kind: 'tender' as const, cashBoxId: boxes[t.currency], currency: t.currency, amount: -t.minor, rateE4: rate, usd: -usdEquivalent(t, rate).minor })),
      journal,
    });
    ctx.audit('voucher.expense', { entity: 'documents', entityId: posted.id, approval: approval ?? null });
    return posted;
  });
}

/* ---------------- Cash transfer and currency exchange ---------------- */

export function postCashTransferVoucher(ctx: AppContext, raw: unknown) {
  ctx.require('voucher.post');
  const input = z.object({ fromBoxId: z.string(), toBoxId: z.string(), amount: money, notes: z.string().max(500).nullable().optional() }).parse(raw);
  const from = ctx.repo.getById('cash_boxes', input.fromBoxId);
  const to = ctx.repo.getById('cash_boxes', input.toBoxId);
  assert(from && to && from.id !== to.id, 'errors.invalid_cash_boxes');
  assert(from.currency === input.amount.currency && to.currency === input.amount.currency, 'errors.cash_box_currency');
  const rate = rateFor(ctx);
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, {
      type: 'cash_transfer',
      header: { cashBoxId: from.id, toCashBoxId: to.id, currency: input.amount.currency, rateE4: rate, total: input.amount.minor, notes: input.notes ?? null },
      journal: postCashTransfer({ fromBoxId: from.id, toBoxId: to.id, amount: input.amount, rate }),
    });
    ctx.audit('voucher.cash_transfer', { entity: 'documents', entityId: posted.id, details: { amount: input.amount } });
    return posted;
  });
}

export function postCurrencyExchangeVoucher(ctx: AppContext, raw: unknown) {
  ctx.require('voucher.post');
  const input = z.object({ fromBoxId: z.string(), out: money, toBoxId: z.string(), in: money, notes: z.string().max(500).nullable().optional() }).parse(raw);
  const from = ctx.repo.getById('cash_boxes', input.fromBoxId);
  const to = ctx.repo.getById('cash_boxes', input.toBoxId);
  assert(from && to, 'errors.invalid_cash_boxes');
  assert(from.currency === input.out.currency && to.currency === input.in.currency && input.in.currency !== input.out.currency, 'errors.cash_box_currency');
  const rate = rateFor(ctx);
  return ctx.repo.tx(() => {
    const journal = postCurrencyExchange({ fromBoxId: from.id, out: input.out, toBoxId: to.id, in: input.in, rate });
    const usdSide = input.out.currency === 'USD' ? input.out : input.in;
    const sypSide = input.out.currency === 'SYP' ? input.out : input.in;
    const dealRate = Number((BigInt(sypSide.minor) * 10_000n + BigInt(usdSide.minor) / 2n) / BigInt(Math.max(1, usdSide.minor)));
    const posted = persistPosted(ctx, {
      type: 'currency_exchange',
      header: { cashBoxId: from.id, toCashBoxId: to.id, currency: input.out.currency, rateE4: rate, total: input.out.minor, notes: input.notes ?? null, data: { in: input.in, out: input.out, dealRateE4: dealRate } },
      journal,
    });
    ctx.audit('voucher.currency_exchange', { entity: 'documents', entityId: posted.id, details: { out: input.out, in: input.in, dealRateE4: dealRate, shopRateE4: rate } });
    return posted;
  });
}

/* ---------------- Manual journal and opening balances ---------------- */

export const journalVoucherInput = z.object({
  lines: z
    .array(
      z.object({
        accountId: z.string(),
        partyId: z.string().nullable().optional(),
        cashBoxId: z.string().nullable().optional(),
        currency,
        /** Signed: debit positive, credit negative. */
        amount: z.number().int(),
        memo: z.string().max(200).nullable().optional(),
      }),
    )
    .min(2)
    .max(200),
  notes: z.string().max(1000).nullable().optional(),
});

export function postJournalVoucher(ctx: AppContext, raw: unknown) {
  ctx.require('journal.post');
  const input = journalVoucherInput.parse(raw);
  const rate = rateFor(ctx);
  const journal = postManualJournal(
    input.lines.map((l) => {
      const a = ctx.repo.getById('accounts', l.accountId);
      assert(a && !a.isGroup, 'errors.invalid_account');
      return { role: (a.role as AccountRole | null) ?? 'expense', accountId: l.accountId, partyId: l.partyId ?? null, cashBoxId: l.cashBoxId ?? null, amount: { currency: l.currency, minor: l.amount }, memo: l.memo ?? null };
    }),
    rate,
  );
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, { type: 'journal_voucher', header: { currency: 'USD', rateE4: rate, notes: input.notes ?? null }, journal });
    ctx.audit('voucher.journal', { entity: 'documents', entityId: posted.id });
    return posted;
  });
}

export const openingBalancesInput = z.object({
  lines: z
    .array(
      z.object({
        kind: z.enum(['receivable', 'payable', 'cash']),
        partyId: z.string().nullable().optional(),
        cashBoxId: z.string().nullable().optional(),
        currency,
        /** Positive = normal balance (customer owes us, we owe supplier, cash on hand). */
        amount: z.number().int(),
      }),
    )
    .min(1)
    .max(20_000),
  rateE4: z.number().int().positive().nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});

export function postOpeningBalancesDocument(ctx: AppContext, raw: unknown) {
  ctx.require('journal.post');
  const input = openingBalancesInput.parse(raw);
  const rate = rateFor(ctx, input.rateE4);
  const journal = postOpeningBalances(
    input.lines.map((l) => ({ kind: l.kind, partyId: l.partyId ?? null, cashBoxId: l.cashBoxId ?? null, amount: { currency: l.currency, minor: l.amount } })),
    rate,
  );
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, { type: 'opening_balances', header: { currency: 'USD', rateE4: rate, notes: input.notes ?? null }, journal });
    ctx.audit('voucher.opening_balances', { entity: 'documents', entityId: posted.id, details: { lines: input.lines.length } });
    return posted;
  });
}

/* ---------------- Reversal ---------------- */

export const reversalInput = z.object({ id: z.string().min(1), reason: z.string().trim().min(2).max(500) });

/**
 * Undo a wrong voucher with an opposite one (DECISIONS T84): same type, same accounts, party and cash
 * boxes, every amount negated at the rate it was posted with. The first voucher stays as it is (posted
 * history is insert-only); the new one points to it, so a voucher is reversed once and a reversal never.
 * Whoever may post a manual entry may do this, or a manager approves it.
 */
export function reverseVoucher(ctx: AppContext, raw: unknown, approval?: Approval | null) {
  const input = reversalInput.parse(raw);
  const doc = ctx.db.select().from(documents).where(eq(documents.id, input.id)).get();
  assert(doc && doc.status === 'posted', 'errors.not_found');
  assert(isReversible(doc.type) && !doc.originalDocumentId, 'errors.not_reversible');
  ctx.require('journal.post', approval);
  const before = ctx.db.select({ number: documents.number }).from(documents).where(and(eq(documents.originalDocumentId, doc.id), eq(documents.status, 'posted'))).get();
  if (before) throw new AppError('errors.already_reversed', { number: before.number ?? '' });

  const lines = ctx.db.select().from(documentLines).where(eq(documentLines.documentId, doc.id)).orderBy(asc(documentLines.lineNo)).all();
  const pays = ctx.db.select().from(documentPayments).where(eq(documentPayments.documentId, doc.id)).all();
  const entries = ctx.db
    .select({ l: journalLines, role: accounts.role })
    .from(journalLines)
    .innerJoin(journalEntries, eq(journalEntries.id, journalLines.entryId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(eq(journalEntries.documentId, doc.id))
    .orderBy(asc(journalLines.lineNo))
    .all();
  const journal = postReversal(
    entries.map(({ l, role }): JournalLine => ({ role: (role as AccountRole | null) ?? 'expense', accountId: l.accountId, cashBoxId: l.cashBoxId, partyId: l.partyId, currency: l.currency, amount: l.amount, rate: l.rateE4, usd: l.usd, memo: null })),
  );
  // On a statement the line reads "↩ T1-2026-000003 — the reason".
  const memo = `↩ ${doc.number ?? ''} — ${input.reason}`;
  const gain = doc.data?.['exchangeGainUsd'];
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, {
      type: doc.type,
      header: {
        partyId: doc.partyId,
        cashBoxId: doc.cashBoxId,
        toCashBoxId: doc.toCashBoxId,
        originalDocumentId: doc.id,
        currency: doc.currency,
        rateE4: doc.rateE4,
        total: -doc.total || 0,
        totalUsd: -doc.totalUsd || 0,
        notes: input.reason,
        data: { ...(doc.data ?? {}), ...(typeof gain === 'number' ? { exchangeGainUsd: -gain || 0 } : {}), reversal: true },
      },
      lines: lines.map((l) => ({ accountId: l.accountId, partyId: l.partyId, currency: l.currency, amount: -l.amount || 0, notes: l.notes })),
      payments: pays.map((p) => ({ kind: p.kind, cashBoxId: p.cashBoxId, currency: p.currency, amount: -p.amount || 0, rateE4: p.rateE4, usd: -p.usd || 0 })),
      journal,
      memo,
    });
    ctx.audit('voucher.reverse', { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { originalId: doc.id, number: doc.number, type: doc.type, reason: input.reason } });
    return posted;
  });
}

/** The newest vouchers, for the list under the voucher forms: open one to see it or undo it. */
export function recentVouchers(ctx: AppContext, limit = 30): RecentVoucher[] {
  ctx.requireSession();
  if (!ctx.can('voucher.post') && !ctx.can('journal.post')) ctx.require('reports.view');
  const rows = documentRows(ctx, { types: REVERSIBLE_TYPES, limit });
  const about = ctx.sqlite.prepare(
    `SELECT GROUP_CONCAT(label, '، ') AS label FROM (SELECT DISTINCT a.name_ar AS label FROM document_lines dl JOIN accounts a ON a.id = dl.account_id WHERE dl.document_id = ?)`,
  );
  const boxes = ctx.sqlite.prepare(`SELECT f.name_ar AS f, t.name_ar AS t FROM documents d LEFT JOIN cash_boxes f ON f.id = d.cash_box_id LEFT JOIN cash_boxes t ON t.id = d.to_cash_box_id WHERE d.id = ?`);
  const notes = ctx.sqlite.prepare(`SELECT COALESCE(d.notes, (SELECT dl.notes FROM document_lines dl WHERE dl.document_id = d.id AND dl.notes IS NOT NULL ORDER BY dl.line_no LIMIT 1)) AS n FROM documents d WHERE d.id = ?`);
  return withPaid(ctx, rows).map((r) => {
    const b = r.type === 'cash_transfer' || r.type === 'currency_exchange' ? (boxes.get(r.id) as { f: string | null; t: string | null }) : null;
    return {
      ...r,
      about: r.party?.nameAr ?? (b ? [b.f, b.t].filter(Boolean).join(' ← ') : ((about.get(r.id) as { label: string | null }).label ?? '')),
      notes: (notes.get(r.id) as { n: string | null }).n,
    };
  });
}

/* ---------------- Exchange differences ---------------- */

/** Non-USD balances (cash boxes and parties) with their carrying value and value at `rateE4`. */
export function unrealisedDifferences(ctx: AppContext, rateE4?: number) {
  const rate = rateE4 ?? requireRate(ctx).rateE4;
  const targets: (RevaluationTarget & { name: string; valueUsd: number; gainUsd: number })[] = [];
  const boxes = ctx.db.select().from(cashBoxes).where(and(eq(cashBoxes.currency, 'SYP'), isNull(cashBoxes.deletedAt))).all();
  for (const b of boxes) {
    const bal = cashBoxBalance(ctx, b.id);
    if (bal.amount === 0 && bal.usd === 0) continue;
    const valueUsd = Number((BigInt(bal.amount) * 10_000n + BigInt(rate) / 2n) / BigInt(rate));
    targets.push({ role: 'cash', cashBoxId: b.id, name: b.nameAr, carried: { balance: { currency: 'SYP', minor: bal.amount }, carryingUsd: { currency: 'USD', minor: bal.usd } }, valueUsd, gainUsd: valueUsd - bal.usd });
  }
  const partyRows = ctx.sqlite
    .prepare(
      `SELECT jl.party_id AS partyId, a.role AS role, SUM(jl.amount) AS amount, SUM(jl.usd) AS usd, p.name_ar AS name
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN parties p ON p.id = jl.party_id
        WHERE jl.currency = 'SYP' AND a.role IN ('receivable','payable') GROUP BY jl.party_id, a.role HAVING SUM(jl.amount) <> 0 OR SUM(jl.usd) <> 0`,
    )
    .all() as { partyId: string; role: 'receivable' | 'payable'; amount: number; usd: number; name: string }[];
  for (const p of partyRows) {
    const sign = p.role === 'payable' ? -1 : 1; // carried values are magnitudes
    const amount = p.amount * sign;
    const usd = p.usd * sign;
    const valueUsd = Number((BigInt(amount) * 10_000n + BigInt(rate) / 2n) / BigInt(rate));
    targets.push({ role: p.role, partyId: p.partyId, name: p.name, carried: { balance: { currency: 'SYP', minor: amount }, carryingUsd: { currency: 'USD', minor: usd } }, valueUsd, gainUsd: (valueUsd - usd) * sign });
  }
  return { rateE4: rate, targets, totalGainUsd: targets.reduce((a, t) => a + t.gainUsd, 0) };
}

/** Post the unrealised differences at period end (report-only until someone does this). */
export function postRevaluationDocument(ctx: AppContext, approval?: Approval | null) {
  ctx.require('journal.post', approval);
  const { rateE4, targets } = unrealisedDifferences(ctx);
  const r = postRevaluation(targets, rateE4);
  if (r.journal.length === 0) return null;
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, { type: 'revaluation', header: { currency: 'USD', rateE4, totalUsd: r.totalGainUsd.minor, total: r.totalGainUsd.minor }, journal: r.journal });
    ctx.audit('books.revaluation', { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { gainUsd: r.totalGainUsd.minor } });
    return posted;
  });
}

/* ---------------- Year end and lock date ---------------- */

export function postYearEnd(ctx: AppContext, input: { yearEndDate: number }, approval?: Approval | null) {
  ctx.require('lockdate.set', approval);
  const rows = ctx.sqlite
    .prepare(
      `SELECT a.id AS accountId, a.role AS role, SUM(jl.usd) AS usd FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
        WHERE a.type IN ('income','expense') AND jl.entry_date <= ? GROUP BY a.id HAVING SUM(jl.usd) <> 0`,
    )
    .all(input.yearEndDate) as { accountId: string; role: AccountRole | null; usd: number }[];
  const rate = requireRate(ctx).rateE4;
  const journal = postYearEndClosing(
    rows.map((r) => ({ accountId: r.accountId, role: r.role ?? 'expense', usd: r.usd })),
    rate,
  );
  return ctx.repo.tx(() => {
    const posted = persistPosted(ctx, { type: 'year_end_closing', header: { currency: 'USD', rateE4: rate, data: { yearEndDate: input.yearEndDate } }, journal });
    setShopSetting(ctx, 'books.lockDate', input.yearEndDate);
    ctx.audit('books.year_end', { entity: 'documents', entityId: posted.id, approval: approval ?? null, details: { yearEndDate: input.yearEndDate } });
    return posted;
  });
}

export function setLockDate(ctx: AppContext, lockDate: number | null, approval?: Approval | null): void {
  ctx.require('lockdate.set', approval);
  ctx.repo.tx(() => {
    setShopSetting(ctx, 'books.lockDate', lockDate);
    ctx.audit('books.lock_date', { approval: approval ?? null, details: { lockDate } });
  });
}

export function listCashBoxes(ctx: AppContext) {
  return ctx.db
    .select()
    .from(cashBoxes)
    .where(isNull(cashBoxes.deletedAt))
    .all()
    .map((b) => ({ ...b, balance: cashBoxBalance(ctx, b.id) }));
}

export function expenseAccounts(ctx: AppContext) {
  return ctx.db
    .select()
    .from(accounts)
    .where(and(eq(accounts.type, 'expense'), eq(accounts.isGroup, false), isNull(accounts.deletedAt), sql`(${accounts.role} IS NULL OR ${accounts.role} = 'expense')`))
    .all();
}
