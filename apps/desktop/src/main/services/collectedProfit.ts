/**
 * Profit counted when the money arrives (DECISIONS T92): per day, the cash customers paid, the profit
 * it earned once the cost of each invoice was covered, and the operating expenses. Read-only, USD cents.
 *
 * Profit earned in a day = profit on that day's sales - the change in the profit still waiting in
 * customers' debts (`profitWaiting` in core). So when nobody owes anything, the days add up to
 * exactly what "Profit by item" shows.
 */
import { profitWaiting, type CreditInvoice, type CreditReturn } from '@azizpos/core';
import type { AppContext } from './context';
import { LINE_USD, OPERATING_EXPENSE, SIGN } from './sqlparts';

export interface CollectedDay {
  /** Local calendar day, "YYYY-MM-DD" (as `sales_by_day`). */
  readonly day: string;
  /** Paid at the till on sales, less change and cash refunds. */
  atSaleUsd: number;
  /** Receipts against customers' accounts, less what was paid back to them. */
  debtsUsd: number;
  /** Profit on the day's sales less returns, paid or not. */
  salesProfitUsd: number;
  /** Profit whose money arrived. */
  earnedUsd: number;
  expensesUsd: number;
}

const DAY = (col: string) => `date(${col} / 1000, 'unixepoch', 'localtime')`;

/** One customer: movements of what they owe, and their invoices on credit, all in date order. */
interface Account {
  readonly moves: { readonly date: number; readonly day: string; readonly amount: number }[];
  readonly invoices: (CreditInvoice & { readonly returns: CreditReturn[] })[];
}

/** Every customer's account up to `to`. Debts are kept in USD (D10); a SYP balance has no invoice behind it. */
function creditAccounts(ctx: AppContext, to: number): Map<string, Account> {
  const accounts = new Map<string, Account>();
  const account = (partyId: string): Account => {
    let a = accounts.get(partyId);
    if (!a) accounts.set(partyId, (a = { moves: [], invoices: [] }));
    return a;
  };
  // A manual entry (a debt written off) brings no money: the debt it removes stays unpaid here.
  const moves = ctx.sqlite
    .prepare(
      `SELECT jl.party_id AS partyId, jl.entry_date AS date, ${DAY('jl.entry_date')} AS day, jl.amount AS amount
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id
         JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
        WHERE a.role = 'receivable' AND jl.currency = 'USD' AND jl.party_id IS NOT NULL AND jl.entry_date <= ?
          AND (d.type IS NULL OR d.type <> 'journal_voucher')
        ORDER BY jl.entry_date`,
    )
    .all(to) as { partyId: string; date: number; day: string; amount: number }[];
  for (const m of moves) account(m.partyId).moves.push(m);

  const invoices = new Map<string, Account['invoices'][number]>();
  const sold = ctx.sqlite
    .prepare(
      `SELECT d.id AS id, d.party_id AS partyId, d.doc_date AS date, d.debt_usd AS onAccountUsd, SUM(${LINE_USD}) AS netUsd, SUM(dl.cost_usd) AS costUsd
         FROM documents d JOIN document_lines dl ON dl.document_id = d.id
        WHERE d.type = 'sales_invoice' AND d.debt_usd > 0 AND d.party_id IS NOT NULL AND d.doc_date <= ?
        GROUP BY d.id ORDER BY d.doc_date, d.rowid`,
    )
    .all(to) as (Omit<CreditInvoice, 'returns'> & { id: string; partyId: string })[];
  for (const { id, partyId, ...s } of sold) {
    const inv = { ...s, returns: [] };
    invoices.set(id, inv);
    account(partyId).invoices.push(inv);
  }

  const returned = ctx.sqlite
    .prepare(
      `SELECT d.original_document_id AS invoiceId, o.party_id AS partyId, d.doc_date AS date, ${DAY('d.doc_date')} AS day,
              -d.debt_usd AS onAccountUsd, SUM(${LINE_USD}) AS netUsd, SUM(dl.cost_usd) AS costUsd
         FROM documents d JOIN documents o ON o.id = d.original_document_id JOIN document_lines dl ON dl.document_id = d.id
        WHERE d.type = 'sales_return' AND o.debt_usd > 0 AND d.doc_date <= ?
        GROUP BY d.id`,
    )
    .all(to) as (CreditReturn & { invoiceId: string; partyId: string; day: string })[];
  for (const { invoiceId, partyId, day, ...r } of returned) {
    invoices.get(invoiceId)?.returns.push(r);
    // A return paid back in cash moves no debt, but it changes what waits: look at that day too.
    account(partyId).moves.push({ date: r.date, day, amount: 0 });
  }
  for (const a of accounts.values()) a.moves.sort((x, y) => x.date - y.date);
  return accounts;
}

/** The days of a period on which something was sold, collected or spent, oldest first. */
export function collectedByDay(ctx: AppContext, from: number, to: number): CollectedDay[] {
  const days = new Map<string, CollectedDay>();
  const at = (day: string): CollectedDay => {
    let d = days.get(day);
    if (!d) days.set(day, (d = { day, atSaleUsd: 0, debtsUsd: 0, salesProfitUsd: 0, earnedUsd: 0, expensesUsd: 0 }));
    return d;
  };

  const sales = ctx.sqlite
    .prepare(
      `SELECT ${DAY('d.doc_date')} AS day, SUM(${SIGN} * ${LINE_USD}) - SUM(${SIGN} * dl.cost_usd) AS profit
         FROM document_lines dl JOIN documents d ON d.id = dl.document_id
        WHERE d.type IN ('sales_invoice','sales_return') AND d.doc_date BETWEEN ? AND ? GROUP BY day`,
    )
    .all(from, to) as { day: string; profit: number }[];
  for (const s of sales) {
    at(s.day).salesProfitUsd = s.profit;
    at(s.day).earnedUsd = s.profit;
  }

  // Sales store the change as its own row, to take off; vouchers store the signed cash (documents.ts).
  const cash = ctx.sqlite
    .prepare(
      `SELECT ${DAY('d.doc_date')} AS day, d.type IN ('sales_invoice','sales_return') AS atSale, SUM(CASE WHEN d.type IN ('sales_invoice','sales_return') AND p.kind = 'change' THEN -p.usd ELSE p.usd END) AS usd
         FROM document_payments p JOIN documents d ON d.id = p.document_id
        WHERE d.doc_date BETWEEN ? AND ?
          AND (d.type IN ('sales_invoice','sales_return') OR (d.type IN ('receipt_voucher','payment_voucher')
               AND COALESCE(json_extract(d.data, '$.ledger'), CASE d.type WHEN 'receipt_voucher' THEN 'receivable' ELSE 'payable' END) = 'receivable'))
        GROUP BY day, atSale`,
    )
    .all(from, to) as { day: string; atSale: 0 | 1; usd: number }[];
  for (const c of cash) at(c.day)[c.atSale ? 'atSaleUsd' : 'debtsUsd'] = c.usd;

  const expenses = ctx.sqlite
    .prepare(
      `SELECT ${DAY('jl.entry_date')} AS day, SUM(jl.usd) AS usd
         FROM journal_lines jl JOIN accounts a ON a.id = jl.account_id JOIN journal_entries je ON je.id = jl.entry_id LEFT JOIN documents d ON d.id = je.document_id
        WHERE ${OPERATING_EXPENSE} AND jl.entry_date BETWEEN ? AND ? GROUP BY day`,
    )
    .all(from, to) as { day: string; usd: number }[];
  for (const e of expenses) at(e.day).expensesUsd = e.usd;

  for (const { moves, invoices } of creditAccounts(ctx, to).values()) {
    let owed = 0;
    let i = 0;
    while (i < moves.length && moves[i]!.date < from) owed += moves[i++]!.amount;
    if (i === moves.length) continue; // nothing happened on this account in the period
    let waiting = profitWaiting(invoices, owed, from - 1);
    while (i < moves.length) {
      const { day } = moves[i]!;
      let last = 0;
      for (; i < moves.length && moves[i]!.day === day; i++) {
        owed += moves[i]!.amount;
        last = moves[i]!.date;
      }
      const now = profitWaiting(invoices, owed, last);
      if (now !== waiting) at(day).earnedUsd -= now - waiting;
      waiting = now;
    }
  }

  return [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1));
}
