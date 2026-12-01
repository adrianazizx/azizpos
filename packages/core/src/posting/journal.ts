import { big, num } from '../money/round';
import { type Currency, type Money } from '../money/money';
import { usdEquivalent, type Rate } from '../money/rate';

/**
 * Accounts are referenced by ROLE in the posting rules. The desktop maps each
 * role (plus currency, for cash) to a row of the chart of accounts.
 */
export const ACCOUNT_ROLES = [
  'cash', // a cash box; the line's currency and cashBoxId pick which
  'receivable',
  'payable',
  'inventory',
  'sales',
  'sales_returns',
  'cogs',
  'discount_given',
  'discount_received',
  'tax_payable',
  'expense',
  'capital',
  'opening_balance',
  'stock_adjustment',
  'exchange_differences',
  'rounding_differences',
  'cash_over_short',
  'retained_earnings',
] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

export interface JournalLine {
  readonly role: AccountRole;
  /** Specific account id when the role alone is not enough (expense accounts, manual vouchers). */
  readonly accountId?: string | null;
  readonly cashBoxId?: string | null;
  readonly partyId?: string | null;
  readonly currency: Currency;
  /** Signed minor units in `currency`: debit positive, credit negative. */
  readonly amount: number;
  readonly rate: Rate;
  /** Signed USD cents equivalent. The entry balances on this column. */
  readonly usd: number;
  readonly memo?: string | null;
}

export interface LineSpec {
  readonly role: AccountRole;
  readonly amount: Money;
  /** 'dr' or 'cr'. */
  readonly side: 'dr' | 'cr';
  readonly accountId?: string | null;
  readonly cashBoxId?: string | null;
  readonly partyId?: string | null;
  /** Override the USD equivalent (e.g. a carried value released at its historical amount). */
  readonly usd?: Money;
  readonly memo?: string | null;
}

/** Build a journal line from a spec, valuing it at the rate. Zero lines are dropped by `buildEntry`. */
export function line(spec: LineSpec, rate: Rate): JournalLine {
  const sign = spec.side === 'dr' ? 1 : -1;
  const usd = spec.usd ?? usdEquivalent(spec.amount, rate);
  return {
    role: spec.role,
    accountId: spec.accountId ?? null,
    cashBoxId: spec.cashBoxId ?? null,
    partyId: spec.partyId ?? null,
    currency: spec.amount.currency,
    amount: spec.amount.minor === 0 ? 0 : sign * spec.amount.minor,
    rate,
    usd: usd.minor === 0 ? 0 : sign * usd.minor,
    memo: spec.memo ?? null,
  };
}

export function usdImbalance(lines: readonly JournalLine[]): number {
  return num(lines.reduce((a, l) => a + big(l.usd), 0n));
}

/**
 * Turn line specs into a balanced entry. Whatever USD residue remains from
 * converting each line separately is posted to `residueRole`
 * (Rounding Differences by default). Lines that are zero in both columns are dropped.
 */
export function buildEntry(
  specs: readonly LineSpec[],
  rate: Rate,
  residueRole: AccountRole = 'rounding_differences',
): JournalLine[] {
  const lines = specs.map((s) => line(s, rate)).filter((l) => l.amount !== 0 || l.usd !== 0);
  const residue = usdImbalance(lines);
  if (residue !== 0) {
    lines.push({
      role: residueRole,
      accountId: null,
      cashBoxId: null,
      partyId: null,
      currency: 'USD',
      amount: -residue,
      rate,
      usd: -residue,
      memo: null,
    });
  }
  return lines;
}

export function isBalanced(lines: readonly JournalLine[]): boolean {
  return usdImbalance(lines) === 0;
}
