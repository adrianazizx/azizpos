/**
 * Profit a customer has not paid for yet (DECISIONS T92). The owner counts profit when the money
 * arrives, and the money of an invoice covers the cost of its goods first:
 *
 *   earned on an invoice  = what was paid on it - its cost, never below zero
 *   waiting on an invoice = its profit - what is earned = min(still owed, profit)
 *
 * Vouchers are not tied to invoices, so what is still owed on each one follows the ageing rule
 * (ageing.ts): payments settle the oldest debt, the balance is what is left of the newest.
 */
export interface CreditReturn {
  readonly date: number;
  /** What the return took off the customer's account (positive USD cents). */
  readonly onAccountUsd: number;
  readonly netUsd: number;
  readonly costUsd: number;
}

export interface CreditInvoice {
  readonly date: number;
  /** What the invoice left on the customer's account (USD cents). */
  readonly onAccountUsd: number;
  readonly netUsd: number;
  readonly costUsd: number;
  /** Returns of this invoice, in any order. */
  readonly returns: readonly CreditReturn[];
}

/**
 * Profit still waiting in one customer's debt at `asOf`, in USD cents. `invoices` are the customer's
 * invoices sold (partly) on credit, in date order; `owedUsd` is what they owe at `asOf`.
 *
 * An invoice sold at a loss has nothing waiting: its loss counts in full on the day of the sale.
 * A debt no invoice explains (an opening balance) carries no known profit.
 */
export function profitWaiting(invoices: readonly CreditInvoice[], owedUsd: number, asOf: number): number {
  let left = owedUsd;
  let waiting = 0;
  for (let i = invoices.length - 1; i >= 0 && left > 0; i--) {
    const inv = invoices[i] as CreditInvoice;
    if (inv.date > asOf) continue;
    let onAccount = inv.onAccountUsd;
    let profit = inv.netUsd - inv.costUsd;
    for (const r of inv.returns) {
      if (r.date > asOf) continue;
      onAccount -= r.onAccountUsd;
      profit -= r.netUsd - r.costUsd;
    }
    const owed = Math.min(left, Math.max(0, onAccount));
    left -= owed;
    waiting += Math.min(owed, Math.max(0, profit));
  }
  return waiting;
}
