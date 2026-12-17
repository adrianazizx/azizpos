/**
 * Debt ageing (receivables and payables), shared by the till's ageing report and the owner
 * dashboard so both show the same overdue amounts.
 *
 * The balance is matched against the newest charges first (first in, first out: payments settle
 * the oldest debt), and each matched part is aged by its charge's date. What no charge explains
 * (an opening balance) counts as oldest.
 */
export interface LedgerLine {
  /** Signed amount in minor units as booked (debit positive). */
  readonly amount: number;
  readonly date: number;
}

export interface AgedBalance {
  readonly balance: number;
  /** 0-30, 31-60, 61-90 and over 90 days old at `asOf`. */
  readonly b0: number;
  readonly b30: number;
  readonly b60: number;
  readonly b90: number;
}

const DAY = 86_400_000;

/**
 * Age one party's lines in one currency. `sign` is 1 for what a customer owes (debits) and -1 for
 * what is owed to a supplier (credits). Lines must be in date order. Null when nothing is owed.
 */
export function ageBalance(lines: readonly LedgerLine[], sign: 1 | -1, asOf: number): AgedBalance | null {
  const balance = lines.reduce((a, l) => a + l.amount * sign, 0);
  if (balance <= 0) return null;
  const buckets = { b0: 0, b30: 0, b60: 0, b90: 0 };
  let left = balance;
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i] as LedgerLine;
    const charge = l.amount * sign;
    if (charge <= 0 || left <= 0) continue;
    const take = Math.min(charge, left);
    left -= take;
    const age = (asOf - l.date) / DAY;
    if (age <= 30) buckets.b0 += take;
    else if (age <= 60) buckets.b30 += take;
    else if (age <= 90) buckets.b60 += take;
    else buckets.b90 += take;
  }
  buckets.b90 += left;
  return { balance, ...buckets };
}

/** The part older than 60 days (the owner's "overdue"). */
export const overdueOf = (a: AgedBalance): number => a.b60 + a.b90;
