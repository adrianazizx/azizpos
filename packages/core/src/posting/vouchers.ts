/**
 * Voucher posting rules: receipts, payments, expenses, cash transfers, currency exchange,
 * manual journals, opening balances, revaluation and year-end closing.
 */
import { big, num } from '../money/round';
import { type Currency, type Money } from '../money/money';
import { convert, usdEquivalent, type Rate } from '../money/rate';
import { revalue, settleCarried, type BalanceSide, type CarriedBalance } from '../money/exchange';
import { buildEntry, line, usdImbalance, type AccountRole, type JournalLine, type LineSpec } from './journal';

export type CashBoxes = { readonly USD: string; readonly SYP: string };

export interface PartySettlementInput {
  /** receipt: a customer pays the shop. payment: the shop pays a supplier (or refunds a customer). */
  readonly kind: 'receipt' | 'payment';
  readonly partyId: string;
  /** Which ledger: receivable (customers) or payable (suppliers). */
  readonly role: 'receivable' | 'payable';
  /** The currency of the balance being settled. Customer balances are USD (owner decision D10). */
  readonly balanceCurrency: Currency;
  /** Required when settling a non-USD balance: its current amount and USD carrying value. */
  readonly carried?: CarriedBalance | null;
  readonly tenders: readonly Money[];
  readonly cashBoxes: CashBoxes;
  readonly rate: Rate;
}

export interface PartySettlementResult {
  readonly journal: JournalLine[];
  /** Amount of the balance settled, in the balance currency. */
  readonly settled: Money;
  /** Realised exchange gain (+) / loss (-) in USD (non-USD balances only). */
  readonly exchangeGainUsd: Money;
}

/**
 * Receipt or payment against a party balance.
 *  - USD balance paid in any currency: the balance falls by the USD value of the cash at
 *    today's rate (E4). No exchange difference.
 *  - SYP balance: the balance falls by the SYP amount; the USD carrying value released is
 *    proportional; the difference against today's value is a realised exchange
 *    difference (E3).
 */
export function postPartySettlement(input: PartySettlementInput): PartySettlementResult {
  const { rate } = input;
  const cashSide = input.kind === 'receipt' ? 'dr' : 'cr';
  const partySide = input.kind === 'receipt' ? 'cr' : 'dr';
  const specs: LineSpec[] = input.tenders
    .filter((t) => t.minor !== 0)
    .map((t) => ({ role: 'cash' as const, cashBoxId: input.cashBoxes[t.currency], amount: t, side: cashSide }));

  const settledMinor = input.tenders.reduce((a, t) => a + big(convert(t, input.balanceCurrency, rate).minor), 0n);
  const settled: Money = { currency: input.balanceCurrency, minor: num(settledMinor) };

  if (input.balanceCurrency === 'USD') {
    // Value the party line exactly as the cash lines so nothing is left over.
    const usdValue = input.tenders.reduce((a, t) => a + big(usdEquivalent(t, rate).minor), 0n);
    const amount: Money = { currency: 'USD', minor: num(usdValue) };
    specs.push({ role: input.role, partyId: input.partyId, amount, side: partySide });
    return { journal: buildEntry(specs, rate), settled: amount, exchangeGainUsd: { currency: 'USD', minor: 0 } };
  }

  if (!input.carried) throw new Error('A carried balance is required to settle a non-USD balance');
  const side: BalanceSide = input.role === 'receivable' ? 'asset' : 'liability';
  // The balance may be smaller than the payment (overpayment): release at most what is carried.
  const r = settleCarried(input.carried, settled, rate, side);
  specs.push({ role: input.role, partyId: input.partyId, amount: settled, side: partySide, usd: r.releasedUsd });
  const journal = buildEntry(specs, rate, 'exchange_differences');
  return { journal, settled, exchangeGainUsd: r.gainUsd };
}

export interface ExpenseInput {
  readonly lines: readonly { readonly accountId: string; readonly amount: Money; readonly memo?: string | null }[];
  readonly tenders: readonly Money[];
  readonly cashBoxes: CashBoxes;
  readonly rate: Rate;
}

/** Expense voucher: Dr expense accounts, Cr cash. */
export function postExpense(input: ExpenseInput): JournalLine[] {
  const specs: LineSpec[] = [
    ...input.lines.map((l) => ({ role: 'expense' as const, accountId: l.accountId, amount: l.amount, side: 'dr' as const, memo: l.memo ?? null })),
    ...input.tenders.map((t) => ({ role: 'cash' as const, cashBoxId: input.cashBoxes[t.currency], amount: t, side: 'cr' as const })),
  ];
  return buildEntry(specs, input.rate);
}

/** Move cash between two boxes of the same currency (till -> safe). */
export function postCashTransfer(input: { fromBoxId: string; toBoxId: string; amount: Money; rate: Rate }): JournalLine[] {
  return buildEntry(
    [
      { role: 'cash', cashBoxId: input.toBoxId, amount: input.amount, side: 'dr' },
      { role: 'cash', cashBoxId: input.fromBoxId, amount: input.amount, side: 'cr' },
    ],
    input.rate,
  );
}

/**
 * Currency exchange voucher: give `out` from one box, receive `in` into another.
 * Both are valued at the document rate; if the deal's own rate differs, the difference
 * is a realised exchange gain or loss.
 */
export function postCurrencyExchange(input: { fromBoxId: string; out: Money; toBoxId: string; in: Money; rate: Rate }): JournalLine[] {
  if (input.out.currency === input.in.currency) throw new Error('A currency exchange needs two different currencies');
  return buildEntry(
    [
      { role: 'cash', cashBoxId: input.toBoxId, amount: input.in, side: 'dr' },
      { role: 'cash', cashBoxId: input.fromBoxId, amount: input.out, side: 'cr' },
    ],
    input.rate,
    'exchange_differences',
  );
}

export interface ManualLine {
  readonly role?: AccountRole;
  readonly accountId: string;
  readonly partyId?: string | null;
  readonly cashBoxId?: string | null;
  /** Signed: debit positive, credit negative. */
  readonly amount: Money;
  readonly memo?: string | null;
}

export class UnbalancedEntryError extends Error {
  constructor(readonly residueUsd: number) {
    super(`The entry does not balance in USD (off by ${residueUsd} cents)`);
    this.name = 'UnbalancedEntryError';
  }
}

/**
 * Manual journal voucher. Must balance in USD; only conversion leftovers of at most one
 * cent per line are absorbed by Rounding Differences.
 */
export function postManualJournal(lines: readonly ManualLine[], rate: Rate): JournalLine[] {
  const specs: LineSpec[] = lines.map((l) => ({
    role: l.role ?? 'expense',
    accountId: l.accountId,
    partyId: l.partyId ?? null,
    cashBoxId: l.cashBoxId ?? null,
    amount: { currency: l.amount.currency, minor: Math.abs(l.amount.minor) },
    side: l.amount.minor >= 0 ? 'dr' : 'cr',
    memo: l.memo ?? null,
  }));
  const residue = usdImbalance(specs.map((sp) => line(sp, rate)));
  if (Math.abs(residue) > lines.length) throw new UnbalancedEntryError(residue);
  return buildEntry(specs, rate, 'rounding_differences');
}

export interface OpeningBalanceLine {
  readonly kind: 'receivable' | 'payable' | 'cash';
  readonly partyId?: string | null;
  readonly cashBoxId?: string | null;
  /** Positive = normal balance (customer owes us / we owe supplier / cash on hand). */
  readonly amount: Money;
}

/** Opening balances: parties and cash boxes against the Opening Balances equity account. */
export function postOpeningBalances(lines: readonly OpeningBalanceLine[], rate: Rate): JournalLine[] {
  const specs: LineSpec[] = [];
  for (const l of lines) {
    if (l.amount.minor === 0) continue;
    const abs: Money = { currency: l.amount.currency, minor: Math.abs(l.amount.minor) };
    const normalDebit = l.kind !== 'payable';
    const debit = l.amount.minor > 0 ? normalDebit : !normalDebit;
    specs.push({ role: l.kind, partyId: l.partyId ?? null, cashBoxId: l.cashBoxId ?? null, amount: abs, side: debit ? 'dr' : 'cr' });
    specs.push({ role: 'opening_balance', amount: abs, side: debit ? 'cr' : 'dr' });
  }
  return buildEntry(specs, rate);
}

export interface RevaluationTarget {
  readonly role: 'cash' | 'receivable' | 'payable';
  readonly partyId?: string | null;
  readonly cashBoxId?: string | null;
  readonly carried: CarriedBalance;
}

/**
 * Post unrealised exchange differences at period end (E5). Each non-USD balance is brought
 * to its value at `newRate`; the change goes to Exchange Differences. Amount columns are
 * zero: only the USD value moves.
 */
export function postRevaluation(targets: readonly RevaluationTarget[], newRate: Rate): { journal: JournalLine[]; totalGainUsd: Money } {
  const specs: LineSpec[] = [];
  let total = 0n;
  for (const t of targets) {
    if (t.carried.balance.currency === 'USD') continue;
    const side: BalanceSide = t.role === 'payable' ? 'liability' : 'asset';
    const r = revalue(t.carried, newRate, side);
    if (r.gainUsd.minor === 0) continue;
    total += big(r.gainUsd.minor);
    // Asset gain = value up = debit; liability gain = value down = debit as well.
    const debit = r.gainUsd.minor > 0;
    const usd: Money = { currency: 'USD', minor: Math.abs(r.gainUsd.minor) };
    specs.push({
      role: t.role,
      partyId: t.partyId ?? null,
      cashBoxId: t.cashBoxId ?? null,
      amount: { currency: t.carried.balance.currency, minor: 0 },
      usd,
      side: debit ? 'dr' : 'cr',
    });
    specs.push({ role: 'exchange_differences', amount: usd, side: debit ? 'cr' : 'dr' });
  }
  return { journal: buildEntry(specs, newRate, 'exchange_differences'), totalGainUsd: { currency: 'USD', minor: num(total) } };
}

/**
 * Year-end closing: bring every income and expense account to zero (in USD) against
 * Retained Earnings. `balances` are signed USD cents (debit positive) per account.
 */
export function postYearEndClosing(balances: readonly { readonly accountId: string; readonly role: AccountRole; readonly usd: number }[], rate: Rate): JournalLine[] {
  const specs: LineSpec[] = [];
  for (const b of balances) {
    if (b.usd === 0) continue;
    specs.push({ role: b.role, accountId: b.accountId, amount: { currency: 'USD', minor: Math.abs(b.usd) }, side: b.usd > 0 ? 'cr' : 'dr' });
  }
  return buildEntry(specs, rate, 'retained_earnings');
}

/**
 * Undo a posted voucher (DECISIONS T84): the same entry with every sign turned round, line by line, at
 * the rate and USD value it was posted with. Nothing is converted again, so the two entries cancel to
 * the cent on every account, party and cash box, whatever the rate is today.
 */
export function postReversal(lines: readonly JournalLine[]): JournalLine[] {
  const turn = (v: number) => (v === 0 ? 0 : -v);
  return lines.map((l) => ({ ...l, amount: turn(l.amount), usd: turn(l.usd) }));
}
